import { AsyncLocalStorage } from "async_hooks";
import { Pool, PoolClient } from "pg";
import fs from "fs";
import path from "path";
import { seedIdentity } from "../modules/identity/identity.seed";
import { applySchema } from "./schema-migration";

const SCHEMA_MIGRATION_LOCK = 7420001;

const readOnlyScope = new AsyncLocalStorage<boolean>();

// A busy server (for example a local AI model using every CPU core) can take several seconds
// to open a new database connection, so the wait is generous and idle connections are kept
// a while instead of being reopened for each request.
const CONNECT_TIMEOUT_MS = Number(process.env.DB_CONNECT_TIMEOUT_MS) || 15_000;
const IDLE_TIMEOUT_MS = Number(process.env.DB_IDLE_TIMEOUT_MS) || 60_000;

export const databaseUrl = () =>
  process.env.ERP_DATABASE_URL || process.env.DATABASE_URL || "postgresql://erp_user:erp_secret@localhost:5432/erp_db";

// The Voice & Message Assistant Backend writes call sessions and transcripts straight to the
// shared database, as its own login with rights on those two tables only. Row Level Security
// (see schema.sql) keeps it inside the institution it names for each transaction.
const ensureVoiceServiceRole = async (client: PoolClient) => {
  const password = process.env.VOICE_DB_PASSWORD;
  if (!password) return;
  await client.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'voice_service') THEN CREATE ROLE voice_service LOGIN; END IF;
    END $$`);
  const alter = (await client.query("SELECT format('ALTER ROLE voice_service WITH LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD %L', $1::text) AS sql", [password])).rows[0].sql;
  await client.query(alter);
  // Together, so a call in progress never meets the moment between taking the rights away and giving them back.
  await client.query("BEGIN");
  try {
    await client.query("GRANT USAGE ON SCHEMA public TO voice_service");
    await client.query("REVOKE ALL ON ALL TABLES IN SCHEMA public FROM voice_service");
    await client.query("GRANT SELECT, INSERT, UPDATE ON voice_sessions, voice_turns TO voice_service");
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
};

// PostgreSQL closed a connection nobody was using, for example because it was restarted. The pool
// opens a new one when it is needed; without a listener here the whole server would stop.
const lostConnection = (err: Error) => console.warn("[PostgreSQL] A free connection was closed:", err.message);

class PostgresDatabaseService {
  private pool: Pool | null = null;
  private readOnlyPool: Pool | null = null;
  private isConnected: boolean = false;
  private connectionString: string;

  constructor() {
    const connectionString = databaseUrl();
    this.connectionString = connectionString;

    try {
      this.pool = new Pool({
        connectionString,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        idleTimeoutMillis: IDLE_TIMEOUT_MS,
        max: 20
      });
      this.pool.on("error", lostConnection);
    } catch (err: any) {
      console.warn("Failed to initialize PostgreSQL pool:", err.message);
    }
  }

  /**
   * Initializes PostgreSQL Database and runs DDL schema migrations
   */
  public async initialize(): Promise<boolean> {
    if (!this.pool) return false;

    let client: PoolClient | null = null;
    try {
      client = await this.pool.connect();
      this.isConnected = true;
      console.log("✅ [PostgreSQL] Connected successfully to the CERIMS database.");

      // Run Schema Migration
      const schemaPath = path.join(__dirname, "schema.sql");
      if (fs.existsSync(schemaPath)) {
        const schemaSql = fs.readFileSync(schemaPath, "utf-8");
        // Servers starting together take turns, so their migrations cannot collide.
        await client.query("SELECT pg_advisory_lock($1)", [SCHEMA_MIGRATION_LOCK]);
        let changed = false;
        try {
          changed = await applySchema(client, schemaSql);
          // Inside the lock, so two servers starting together cannot seed twice.
          await seedIdentity(client);
          await ensureVoiceServiceRole(client);
        } finally {
          await client.query("SELECT pg_advisory_unlock($1)", [SCHEMA_MIGRATION_LOCK]);
        }
        console.log(changed ? "✅ [PostgreSQL] Database schema tables migrated successfully." : "✅ [PostgreSQL] Database schema is up to date.");
      }

      // Seed Initial Institution if empty
      const instCheck = await client.query("SELECT COUNT(*) FROM institutions");
      if (parseInt(instCheck.rows[0].count, 10) === 0) {
        await client.query(`
          INSERT INTO institutions (id, code, name, type, currency, status)
          VALUES ('018e3d8f-74a0-7b3e-8c1d-612a4b89ef12', 'DU', 'Dhaka University Campus', 'University', 'BDT', 'ACTIVE');
          
          INSERT INTO system_settings (institution_id, system_name, support_email, currency)
          VALUES ('018e3d8f-74a0-7b3e-8c1d-612a4b89ef12', 'CERIMS', 'support@institution.edu', 'BDT');
        `);
        console.log("🌱 [PostgreSQL] Seeded default institution record.");
      }

      return true;
    } catch (err: any) {
      this.isConnected = false;
      console.warn(
        `⚠️ [PostgreSQL Offline] Could not connect to PostgreSQL, or could not prepare its tables (${err.message}).`
      );
      console.log(
        "💡 [Production Note] Run 'docker compose up -d erp-postgres' to enable full PostgreSQL persistence."
      );
      return false;
    } finally {
      if (client) client.release();
    }
  }

  public isLive(): boolean {
    return this.isConnected;
  }

  // Connections this server holds: open, free, and requests waiting for one.
  public poolStats(): { open: number; free: number; waiting: number; max: number } {
    return { open: this.pool?.totalCount || 0, free: this.pool?.idleCount || 0, waiting: this.pool?.waitingCount || 0, max: this.pool?.options.max || 0 };
  }

  public async query(text: string, params?: any[]): Promise<any> {
    if (!this.pool || !this.isConnected) {
      throw new Error("PostgreSQL is not connected");
    }
    return this.activePool().query(text, params);
  }

  // Runs work so that every query it makes, through any service, goes through a pool whose
  // sessions are read-only. Postgres itself then refuses any write ("cannot execute INSERT in a
  // read-only transaction"), so code reached from here can read but never change data.
  public readOnly<T>(work: () => Promise<T>): Promise<T> {
    if (!this.readOnlyPool) {
      this.readOnlyPool = new Pool({
        connectionString: this.connectionString,
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        idleTimeoutMillis: IDLE_TIMEOUT_MS,
        max: 5,
        options: "-c default_transaction_read_only=on",
      });
      this.readOnlyPool.on("error", lostConnection);
    }
    return readOnlyScope.run(true, work);
  }

  // True inside readOnly(), where code must not even try to write.
  public isReadOnly(): boolean {
    return Boolean(readOnlyScope.getStore());
  }

  private activePool(): Pool {
    return readOnlyScope.getStore() && this.readOnlyPool ? this.readOnlyPool : (this.pool as Pool);
  }

  public async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    if (!this.pool || !this.isConnected) {
      throw new Error("PostgreSQL is not connected");
    }

    const client = await this.activePool().connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
}

export const postgresService = new PostgresDatabaseService();

