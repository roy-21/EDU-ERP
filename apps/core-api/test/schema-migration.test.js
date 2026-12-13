// Needs PostgreSQL. Applying schema.sql while people are using the system, in a database of its own.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { Client } = require("pg");
require("dotenv").config();
const { applySchema, checksumOf } = require("../dist/database/schema-migration");

const URL_OF = process.env.ERP_DATABASE_URL || process.env.DATABASE_URL || "postgresql://erp_user:erp_secret@localhost:5432/erp_db";
const NAME = `test_schema_${Date.now()}`;
const clients = [];
let owner = null;

const connect = async (url) => {
  const client = new Client({ connectionString: url });
  client.on("error", () => undefined);
  await client.connect();
  clients.push(client);
  return client;
};
const own = () => {
  const url = new URL(URL_OF);
  url.pathname = `/${NAME}`;
  return connect(url.toString());
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test.before(async () => {
  const client = await connect(URL_OF).catch(() => null);
  if (!client) return;
  await client.query(`CREATE DATABASE ${NAME}`);
  owner = client;
});
test.after(async () => {
  await Promise.all(clients.filter((client) => client !== owner).map((client) => client.end().catch(() => undefined)));
  if (owner) {
    await owner.query(`DROP DATABASE IF EXISTS ${NAME} WITH (FORCE)`);
    await owner.end();
  }
});
const live = (work) => async (t) => (owner ? work(t) : t.skip("PostgreSQL is not running"));

const V1 = "CREATE TABLE IF NOT EXISTS a (id INT);\nCREATE TABLE IF NOT EXISTS b (id INT);\n";
const V2 = `${V1}ALTER TABLE a ADD COLUMN IF NOT EXISTS name TEXT;\nALTER TABLE b ADD COLUMN IF NOT EXISTS name TEXT;\n`;

test("the schema is applied once, and again only when the file changes", live(async () => {
  const db = await own();
  assert.strictEqual(await applySchema(db, V1), true);
  assert.strictEqual(await applySchema(db, V1), false);
  assert.strictEqual(await applySchema(db, V1.replace(/\n/g, "\r\n")), false, "Windows line endings are not a change");
  assert.strictEqual(await applySchema(db, V1, { force: true }), true);

  // Nothing is locked when nothing changed: a person in the middle of a long read is not in the way.
  const reader = await own();
  await reader.query("BEGIN");
  await reader.query("SELECT * FROM a");
  assert.strictEqual(await applySchema(db, V1), false);
  await reader.query("COMMIT");

  // A mistake in a new file leaves everything as it was, and is tried again next time.
  await assert.rejects(applySchema(db, `${V1}CREATE TABLE c (id INT);\nALTER TABLE missing ADD COLUMN x INT;`), /missing/);
  assert.strictEqual((await db.query("SELECT to_regclass('c') AS c")).rows[0].c, null);
  assert.strictEqual((await db.query("SELECT checksum FROM erp_schema_state")).rows[0].checksum, checksumOf(V1));
}));

test("when tables must change, the migration steps back, never the person's request", live(async () => {
  const db = await own();
  const reader = await own();
  await applySchema(db, V1);
  // The person reads b and then a; the migration changes a and then b. Neither could go on.
  await reader.query("BEGIN");
  await reader.query("SELECT * FROM b");
  const migration = applySchema(db, V2);
  await pause(150); // the migration has a now, and waits for b
  await reader.query("SELECT * FROM a");
  await reader.query("COMMIT");
  assert.strictEqual(await migration, true);
  assert.deepStrictEqual((await db.query("SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'name' ORDER BY 1")).rows.map((row) => row.table_name), ["a", "b"]);
  assert.strictEqual((await db.query("SHOW lock_timeout")).rows[0].lock_timeout, "0", "the short wait is only for the migration");
}));

test("the real schema builds an empty database, and can be applied over itself", live(async () => {
  const db = await own();
  await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  const sql = fs.readFileSync(path.join(__dirname, "../dist/database/schema.sql"), "utf8");
  assert.strictEqual(await applySchema(db, sql), true);
  assert.strictEqual(await applySchema(db, sql), false);
  assert.strictEqual(await applySchema(db, sql, { force: true }), true);
}));
