import { createHash } from "crypto";
import { PoolClient } from "pg";

// Applies schema.sql without hurting the server that is already answering people.
//
// Changing tables needs a lock on each of them. Two things keep that away from people's requests:
// - The file runs only when it differs from the one this database already has, so an ordinary
//   restart, or a second server starting, locks nothing.
// - When it does run, it never waits long for a table. Postgres ends a deadlock after one second by
//   failing one side, which could be a person's request; giving up sooner and trying again means
//   the one that steps back is the migration. It is one transaction, so a try that stops changes nothing.

const QUICK_TRIES = 25;
const QUICK_WAIT_MS = 300;
// A long report can hold a table for a while; after the quick tries, wait longer for it.
const PATIENT_TRIES = 5;
const PATIENT_WAIT_MS = 10_000;
const LOCK_NOT_AVAILABLE = "55P03";
const DEADLOCK = "40P01";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// The same file checked out on Windows and on Linux differs only in line endings.
export const checksumOf = (sql: string) => createHash("sha256").update(sql.replace(/\r\n/g, "\n")).digest("hex");

const recorded = async (client: PoolClient): Promise<string | null> => {
  const exists = (await client.query("SELECT to_regclass('public.erp_schema_state') IS NOT NULL AS yes")).rows[0].yes;
  return exists ? (await client.query("SELECT checksum FROM erp_schema_state WHERE id = 1")).rows[0]?.checksum || null : null;
};

const runOnce = async (client: PoolClient, sql: string, checksum: string, waitMs: number) => {
  await client.query("BEGIN");
  try {
    await client.query(`SET LOCAL lock_timeout = ${waitMs}`);
    await client.query(sql);
    await client.query("CREATE TABLE IF NOT EXISTS erp_schema_state (id INTEGER PRIMARY KEY CHECK (id = 1), checksum VARCHAR(64) NOT NULL, applied_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW())");
    await client.query("INSERT INTO erp_schema_state (id, checksum) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = NOW()", [checksum]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
};

// Call it holding the migration lock. Says whether anything had to be applied.
// DB_FORCE_SCHEMA=true applies the file even when it is unchanged, for example after a table was lost.
export const applySchema = async (client: PoolClient, sql: string, options: { force?: boolean } = {}): Promise<boolean> => {
  const checksum = checksumOf(sql);
  const force = options.force ?? process.env.DB_FORCE_SCHEMA === "true";
  if (!force && (await recorded(client)) === checksum) return false;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await runOnce(client, sql, checksum, attempt <= QUICK_TRIES ? QUICK_WAIT_MS : PATIENT_WAIT_MS);
      return true;
    } catch (err: any) {
      if (![LOCK_NOT_AVAILABLE, DEADLOCK].includes(err?.code) || attempt >= QUICK_TRIES + PATIENT_TRIES) throw err;
      await pause(100 + Math.random() * 300);
    }
  }
};
