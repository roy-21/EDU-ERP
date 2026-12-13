// Needs PostgreSQL, and pg_dump here or in its Docker container. Uses a database and folders of its own.
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { Client } = require("pg");
require("dotenv").config();

const REAL = process.env.ERP_DATABASE_URL || process.env.DATABASE_URL || "postgresql://erp_user:erp_secret@localhost:5432/erp_db";
const NAME = `test_backup_${Date.now()}`;
const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), "cerims-backup-"));
const MAIN = path.join(FOLDER, "main");
const SECOND = path.join(FOLDER, "second");
const urlOf = (name) => Object.assign(new URL(REAL), { pathname: `/${name}` }).toString();
process.env.ERP_DATABASE_URL = urlOf(NAME);
process.env.VOICE_DB_PASSWORD = "";
process.env.BACKUP_DIR = MAIN;
process.env.BACKUP_COPY_DIR = "";
process.env.BACKUP_TIME = "02:30";
process.env.BACKUP_KEEP_DAYS = "30";
process.env.BACKUP_ENABLED = "true";

const { postgresService } = require("../dist/database/postgres");
const { backupService, lastDue, restoreInto, tooOld } = require("../dist/modules/backup/backup.service");
const { findTools, readThrough } = require("../dist/modules/backup/backup.tools");
const { conditionsOf } = require("../dist/modules/monitoring/monitoring.sampler");

let owner = null;
let ready = false;
const dropped = [NAME, `${NAME}_restored`, `${NAME}_damaged`];

test.before(async () => {
  const client = new Client({ connectionString: urlOf("postgres") });
  client.on("error", () => undefined);
  if (!(await client.connect().then(() => true, () => false))) return;
  owner = client;
  await owner.query(`CREATE DATABASE ${NAME}`);
  ready = await postgresService.initialize() && await findTools().then(() => true, () => false);
});
test.after(async () => {
  if (owner) {
    for (const name of dropped) await owner.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await owner.end();
  }
  fs.rmSync(FOLDER, { recursive: true, force: true });
  setImmediate(() => process.exit());
});
const live = (work) => async (t) => (ready ? work(t) : t.skip("PostgreSQL or pg_dump is not here"));

const all = async () => (await postgresService.query("SELECT * FROM sys_backups ORDER BY started_at DESC")).rows;
const makeOne = async () => {
  const started = await backupService.begin("DAILY", "test");
  await started.done;
  return (await postgresService.query("SELECT * FROM sys_backups WHERE id = $1", [started.id])).rows[0];
};
const age = (id, days) => postgresService.query("UPDATE sys_backups SET started_at = NOW() - make_interval(days => $2) WHERE id = $1", [id, days]);
const actor = { institutionId: "inst-001", userId: "u-superadmin", email: "owner@example.com", role: "SUPER_ADMIN" };

test("the daily time is Dhaka's, and a server that was off has missed it", () => {
  // 02:30 in Dhaka is 20:30 the day before in UTC.
  assert.strictEqual(lastDue("02:30", new Date("2026-12-12T20:29:00Z")).toISOString(), "2026-12-11T20:30:00.000Z");
  assert.strictEqual(lastDue("02:30", new Date("2026-12-12T20:30:00Z")).toISOString(), "2026-12-12T20:30:00.000Z");
  assert.strictEqual(lastDue("23:00", new Date("2026-12-12T10:00:00Z")).toISOString(), "2026-12-11T17:00:00.000Z");
});

test("old copies go, the newest three stay whatever their age", () => {
  const now = new Date("2026-12-12T00:00:00Z");
  const copies = [40, 41, 42, 43, 44].map((days) => ({ days, started_at: new Date(now.getTime() - days * 86_400_000) }));
  assert.deepStrictEqual(tooOld(copies, 30, now).map((c) => c.days), [43, 44]);
  assert.deepStrictEqual(tooOld(copies, 43, now).map((c) => c.days), [44]);
});

test("a backup is made, checked, and gives every row back in a new database", live(async () => {
  await postgresService.query("CREATE TABLE proof (id INT PRIMARY KEY, words TEXT, file BYTEA)");
  await postgresService.query("INSERT INTO proof SELECT n, 'বাংলা ' || n, sha256(n::text::bytea) FROM generate_series(1, 5000) n");
  const sum = "SELECT COUNT(*)::int AS n, md5(string_agg(words || encode(file, 'hex'), ',' ORDER BY id)) AS sum FROM proof";
  const before = (await postgresService.query(sum)).rows[0];

  assert.strictEqual(await backupService.isDue(), true, "no copy yet");
  const row = await makeOne();
  assert.strictEqual(row.status, "DONE");
  assert.match(row.file_name, /^cerims-\d{8}-\d{6}\.dump$/);
  assert.deepStrictEqual(fs.readdirSync(MAIN), [row.file_name], "no half-written file is left");
  assert.strictEqual(fs.statSync(path.join(MAIN, row.file_name)).size, Number(row.bytes));
  assert.strictEqual(await backupService.isDue(), false);
  assert.strictEqual(await backupService.trouble(), null);

  const found = await restoreInto(path.join(MAIN, row.file_name), `${NAME}_restored`);
  assert.ok(found.tables > 200 && found.institutions >= 1);
  const copy = new Client({ connectionString: urlOf(`${NAME}_restored`) });
  await copy.connect();
  assert.deepStrictEqual((await copy.query(sum)).rows[0], before);
  await copy.end();

  await assert.rejects(restoreInto(path.join(MAIN, row.file_name), `${NAME}_restored`), /exists already/);
  await assert.rejects(restoreInto(path.join(MAIN, row.file_name), "x; DROP TABLE a"), /small letters/);
}));

test("a damaged file is refused, and its new database is not left behind", live(async () => {
  const [row] = await all();
  const cut = path.join(FOLDER, "cut.dump");
  fs.writeFileSync(cut, fs.readFileSync(path.join(MAIN, row.file_name)).subarray(0, Number(row.bytes) - 2000));
  await assert.rejects(readThrough(await findTools(), cut));
  await assert.rejects(restoreInto(cut, `${NAME}_damaged`));
  assert.strictEqual((await owner.query("SELECT 1 FROM pg_database WHERE datname = $1", [`${NAME}_damaged`])).rowCount, 0);
}));

test("only one copy is made at a time, and one the server left is given up", live(async () => {
  await postgresService.query("INSERT INTO sys_backups (id, kind, status, instance, started_at, folder, file_name) VALUES ('left', 'DAILY', 'RUNNING', 'this-one', NOW(), $1, 'cerims-20200101-000000.dump')", [MAIN]);
  assert.strictEqual(await backupService.begin("DAILY", "test"), null);
  await assert.rejects(backupService.makeNow(actor, true, "test"), (err) => err.status === 409 || err.statusCode === 409 || /right now/.test(err.message));
  await backupService.forgetStopped("another");
  assert.strictEqual((await postgresService.query("SELECT status FROM sys_backups WHERE id = 'left'")).rows[0].status, "RUNNING");
  await backupService.forgetStopped("this-one");
  assert.strictEqual((await postgresService.query("SELECT status FROM sys_backups WHERE id = 'left'")).rows[0].status, "STOPPED");
  assert.strictEqual(await backupService.trouble(), null, "a restart is not a failed backup");
}));

test("old files are deleted only after a good copy, and other files are left alone", live(async () => {
  const first = (await all()).find((row) => row.status === "DONE");
  fs.writeFileSync(path.join(MAIN, "my-own-notes.txt"), "keep");
  const rows = [first];
  for (let n = 0; n < 2; n += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1100)); // the name has the second in it
    rows.push(await makeOne());
  }
  for (const [index, row] of rows.entries()) await age(row.id, 60 - index);
  assert.match(await backupService.trouble(), /58 days old/);

  // A copy that fails deletes nothing, rings, and is tried again after an hour.
  const file = path.join(FOLDER, "not-a-folder");
  fs.writeFileSync(file, "");
  process.env.BACKUP_DIR = file;
  await assert.rejects(makeOne());
  process.env.BACKUP_DIR = MAIN;
  assert.strictEqual(fs.readdirSync(MAIN).length, 4);
  assert.match(await backupService.trouble(), /The last backup failed/);
  assert.strictEqual(await backupService.isDue(), false);
  assert.strictEqual(await backupService.isDue(new Date(Date.now() + 61 * 60_000)), true);

  const newest = await makeOne();
  const files = fs.readdirSync(MAIN).sort();
  assert.deepStrictEqual(files, [rows[1].file_name, rows[2].file_name, newest.file_name, "my-own-notes.txt"].sort());
  assert.ok((await all()).find((row) => row.id === first.id).deleted_at);
  assert.strictEqual(await backupService.trouble(), null);
}));

test("the second folder gets every copy it missed", live(async () => {
  process.env.BACKUP_COPY_DIR = SECOND;
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await makeOne();
  assert.match(await backupService.trouble(), /could not be copied to the second folder.*Is the disk connected/);
  assert.ok(!fs.existsSync(SECOND), "a missing disk is not replaced by an empty folder");
  fs.mkdirSync(SECOND);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await makeOne();
  assert.strictEqual(await backupService.trouble(), null);
  const dumps = fs.readdirSync(MAIN).filter((name) => name.endsWith(".dump")).sort();
  assert.deepStrictEqual(fs.readdirSync(SECOND).sort(), dumps);
  process.env.BACKUP_COPY_DIR = "";
}));

test("a file that somebody deleted is noticed, and another is made", live(async () => {
  for (const name of fs.readdirSync(MAIN)) fs.rmSync(path.join(MAIN, name));
  assert.strictEqual(await backupService.isDue(), true);
  assert.match(await backupService.trouble(), /No backup file is left/);
  const state = await backupService.state(true);
  assert.strictEqual(state.files, 0);
  assert.ok(state.list.some((row) => row.state === "MISSING"));
}));

test("only a super admin sees where the files are or makes one by hand", live(async () => {
  const others = await backupService.state(false);
  assert.deepStrictEqual(Object.keys(others).sort(), ["at", "enabled", "inTrouble", "keepDays", "lastGoodAt", "whole"]);
  await assert.rejects(backupService.makeNow(actor, false, "test"), /Only a super admin/);
  const { id } = await backupService.makeNow(actor, true, "test");
  for (let n = 0; n < 60 && (await backupService.state(true)).running; n += 1) await new Promise((resolve) => setTimeout(resolve, 500));
  const made = (await backupService.state(true)).list.find((row) => row.id === id);
  assert.deepStrictEqual([made.state, made.kind, made.askedBy], ["DONE", "MANUAL", "owner@example.com"]);
}));

test("the server goes on when PostgreSQL closes its connections", live(async () => {
  await Promise.all([postgresService.query("SELECT 1"), postgresService.query("SELECT 1")]);
  await owner.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1", [NAME]);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.strictEqual((await postgresService.query("SELECT 2 AS n")).rows[0].n, 2);
}));

test("monitoring treats a backup problem like any other", () => {
  const reading = { services: [], diskUsed: 1, diskTotal: 100 };
  const of = (trouble) => conditionsOf(reading, [], trouble).find((c) => c.subject === "BACKUP");
  assert.strictEqual(of(null).bad, false);
  assert.deepStrictEqual([of("It failed.").bad, of("It failed.").detail], [true, "It failed."]);
});
