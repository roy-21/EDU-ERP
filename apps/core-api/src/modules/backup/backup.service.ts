import { mkdir, readdir, rename, rm, stat, statfs, copyFile } from "node:fs/promises";
import path from "node:path";
import { postgresService } from "../../database/postgres";
import { fail } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { audit, Actor } from "../identity/identity.service";
import { recordError, scrub } from "../monitoring/recorder";
import { connectTo, dumpTo, fillFrom, findTools, readThrough, sha256Of } from "./backup.tools";

// A copy of the whole database, uploaded files included, is written to a file once a day. A copy
// counts only after it has been read back from start to end. Copies older than the number of days
// kept are deleted, but the newest ones always stay, and nothing is deleted while copies fail.

const MB = 1024 * 1024;
const ALWAYS_KEPT = 3;
export const LATE_HOURS = 48;
const TRY_AGAIN_MINUTES = 60;
const FILE_NAME = /^cerims-\d{8}-\d{6}\.dump$/;
const DHAKA_MS = 6 * 3_600_000;

export const settingsNow = () => {
  const at = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(process.env.BACKUP_TIME || "") ? (process.env.BACKUP_TIME as string) : "02:30";
  return {
    enabled: process.env.BACKUP_ENABLED !== "false",
    at,
    keepDays: Math.min(3650, Math.max(1, Math.floor(Number(process.env.BACKUP_KEEP_DAYS)) || 30)),
    folder: path.resolve(process.env.BACKUP_DIR || path.join(__dirname, "../../../../../backups")),
    copyFolder: process.env.BACKUP_COPY_DIR ? path.resolve(process.env.BACKUP_COPY_DIR) : "",
  };
};

type Row = {
  id: string; kind: "DAILY" | "MANUAL"; status: "RUNNING" | "DONE" | "FAILED" | "STOPPED"; asked_by: string; started_at: Date; finished_at: Date | null;
  folder: string; file_name: string; bytes: string | null; sha256: string; database_bytes: string | null; error: string; copied_at: Date | null; copy_error: string; deleted_at: Date | null;
};

// The last time of day a daily copy was due. A server that was off then makes it when it starts.
export const lastDue = (at: string, now = new Date()) => {
  const [hours, minutes] = at.split(":").map(Number);
  const local = now.getTime() + DHAKA_MS;
  const today = Math.floor(local / 86_400_000) * 86_400_000 + (hours * 60 + minutes) * 60_000;
  return new Date((today > local ? today - 86_400_000 : today) - DHAKA_MS);
};

// "copies" are the good ones whose file is there, newest first.
export const tooOld = <T extends { started_at: Date }>(copies: T[], keepDays: number, now = new Date()): T[] =>
  copies.slice(ALWAYS_KEPT).filter((copy) => now.getTime() - copy.started_at.getTime() > keepDays * 86_400_000);

const nameOf = (now: Date) => {
  const text = new Date(now.getTime() + DHAKA_MS).toISOString().replace(/[-:]/g, "");
  return `cerims-${text.slice(0, 8)}-${text.slice(9, 15)}.dump`;
};
const pathOf = (row: Pick<Row, "folder" | "file_name">) => path.join(row.folder, row.file_name);
const sizeOf = async (file: string) => stat(file).then((info) => info.size, () => null);
const gone = async (row: Row) => (await sizeOf(pathOf(row))) !== Number(row.bytes);
const reason = (err: any) => scrub(err?.message || err).slice(0, 1000) || "Unknown error";

const goodCopies = async () => {
  const { rows } = await postgresService.query("SELECT * FROM sys_backups WHERE status = 'DONE' AND deleted_at IS NULL ORDER BY started_at DESC");
  const missing = await Promise.all((rows as Row[]).map(gone));
  return (rows as Row[]).filter((_, index) => !missing[index]);
};

const freeIn = async (folder: string) => {
  const disk = await statfs(folder);
  return Number(disk.bavail) * Number(disk.bsize);
};

const checkSpace = async (folder: string, last: Row | undefined) => {
  const needed = Math.max(200 * MB, Number(last?.bytes || 0) * 2);
  const free = await freeIn(folder);
  if (free < needed) throw new Error(`The disk with the backup folder has only ${Math.round(free / MB)} MB free. A backup needs about ${Math.round(needed / MB)} MB.`);
};

// A half-written file left behind by a server that was stopped. Only one copy is made at a time.
const clearHalfWritten = async (folder: string) => {
  for (const name of await readdir(folder)) if (name.endsWith(".part") && FILE_NAME.test(name.slice(0, -5))) await rm(path.join(folder, name), { force: true });
};

const make = async (row: Row) => {
  const [last] = await goodCopies();
  await mkdir(row.folder, { recursive: true, mode: 0o700 });
  await checkSpace(row.folder, last);
  await clearHalfWritten(row.folder);
  const file = pathOf(row);
  const half = `${file}.part`;
  try {
    const tools = await findTools();
    await dumpTo(tools, half);
    await readThrough(tools, half);
    const sha256 = await sha256Of(half);
    await rename(half, file);
    await postgresService.query(
      "UPDATE sys_backups SET status = 'DONE', finished_at = NOW(), bytes = $2, sha256 = $3, database_bytes = pg_database_size(current_database()) WHERE id = $1", [row.id, await sizeOf(file), sha256]);
  } finally {
    await rm(half, { force: true });
  }
};

// Every kept copy that is not in the second folder yet, so a disk that was unplugged for a week catches up.
const copyElsewhere = async (copyFolder: string) => {
  const waiting = (await goodCopies()).filter((row) => !row.copied_at);
  for (const row of waiting) {
    const there = path.join(copyFolder, row.file_name);
    try {
      // Not made here: a missing folder usually means the other disk is not connected.
      if (!(await stat(copyFolder).then((info) => info.isDirectory(), () => false))) throw new Error("The folder is not there. Is the disk connected?");
      await clearHalfWritten(copyFolder);
      await copyFile(pathOf(row), `${there}.part`);
      if ((await sha256Of(`${there}.part`)) !== row.sha256) throw new Error("The second copy is not the same as the first.");
      await rename(`${there}.part`, there);
      await postgresService.query("UPDATE sys_backups SET copied_at = NOW(), copy_error = '' WHERE id = $1", [row.id]);
    } catch (err) {
      await rm(`${there}.part`, { force: true }).catch(() => undefined);
      await postgresService.query("UPDATE sys_backups SET copy_error = $2 WHERE id = $1", [row.id, reason(err).slice(0, 500)]);
      recordError({ source: "JOB", place: "Second copy of the database backup", err });
      return;
    }
  }
};

const deleteOld = async (keepDays: number, copyFolder: string) => {
  for (const row of tooOld(await goodCopies(), keepDays)) {
    if (!FILE_NAME.test(row.file_name)) continue;
    await rm(pathOf(row), { force: true });
    if (copyFolder) await rm(path.join(copyFolder, row.file_name), { force: true }).catch(() => undefined);
    await postgresService.query("UPDATE sys_backups SET deleted_at = NOW() WHERE id = $1", [row.id]);
  }
  await postgresService.query("DELETE FROM sys_backups WHERE started_at < NOW() - INTERVAL '1 year' AND (status IN ('FAILED', 'STOPPED') OR deleted_at IS NOT NULL)");
};

// Starts a copy. null when one is being made already, here or by another server.
const begin = async (kind: Row["kind"], instance: string, askedBy = "") => {
  const { folder, copyFolder, keepDays } = settingsNow();
  const { rows } = await postgresService.query(
    `INSERT INTO sys_backups (id, kind, status, instance, asked_by, started_at, folder, file_name) VALUES ($1, $2, 'RUNNING', $3, $4, NOW(), $5, $6)
     ON CONFLICT (status) WHERE status = 'RUNNING' DO NOTHING RETURNING *`, [newId(), kind, instance, askedBy.slice(0, 255), folder, nameOf(new Date())]);
  const row = rows[0] as Row | undefined;
  if (!row) return null;
  const done = (async () => {
    try {
      await make(row);
    } catch (err) {
      await postgresService.query("UPDATE sys_backups SET status = 'FAILED', finished_at = NOW(), error = $2 WHERE id = $1", [row.id, reason(err)]);
      throw err;
    }
    if (copyFolder) await copyElsewhere(copyFolder);
    await deleteOld(keepDays, copyFolder);
  })();
  return { id: row.id, done };
};

const shown = (row: Row, missing: boolean) => ({
  id: row.id, kind: row.kind, askedBy: row.asked_by, startedAt: toIso(row.started_at), finishedAt: toIso(row.finished_at), fileName: row.file_name, folder: row.folder,
  state: row.status !== "DONE" ? row.status : row.deleted_at ? "DELETED" : missing ? "MISSING" : "DONE", bytes: row.bytes === null ? null : Number(row.bytes),
  error: row.error, copiedAt: toIso(row.copied_at), copyError: row.copy_error,
});

const lastTry = async () =>
  (await postgresService.query("SELECT * FROM sys_backups WHERE status IN ('DONE', 'FAILED') ORDER BY started_at DESC LIMIT 1")).rows[0] as Row | undefined;

export const backupService = {
  begin,

  // After a restart: a copy this server was making is not being made any more. Another server's is given up after a day.
  async forgetStopped(instance: string) {
    await postgresService.query(
      `UPDATE sys_backups SET status = 'STOPPED', finished_at = NOW(), error = 'The server stopped before this backup was finished.'
       WHERE status = 'RUNNING' AND (instance = $1 OR started_at < NOW() - INTERVAL '1 day')`, [instance]);
  },

  async isDue(now = new Date()) {
    const [last] = await goodCopies();
    if (last && last.started_at >= lastDue(settingsNow().at, now)) return false;
    const tried = await lastTry();
    return !(tried?.status === "FAILED" && now.getTime() - tried.started_at.getTime() < TRY_AGAIN_MINUTES * 60_000);
  },

  // What monitoring watches. null when all is well, otherwise what is wrong, in plain words.
  async trouble(now = new Date()): Promise<string | null> {
    const { enabled, copyFolder } = settingsNow();
    if (!enabled) return null;
    const [[last], tried] = await Promise.all([goodCopies(), lastTry()]);
    if (tried?.status === "FAILED") return `The last backup failed. ${tried.error}`;
    if (!last) return tried ? "No backup file is left in the backup folder." : null;
    const hours = Math.floor((now.getTime() - last.started_at.getTime()) / 3_600_000);
    if (hours >= LATE_HOURS) return `The last good backup is ${Math.floor(hours / 24)} days old.`;
    return copyFolder && last.copy_error ? `The last backup was made, but it could not be copied to the second folder. ${last.copy_error}` : null;
  },

  // Anyone who may open monitoring learns whether the data is safe. Where the files are is a super admin's business.
  async state(whole: boolean) {
    const { enabled, at, keepDays, folder, copyFolder } = settingsNow();
    const [copies, trouble] = await Promise.all([goodCopies(), this.trouble()]);
    const base = { whole, enabled, at, keepDays, lastGoodAt: copies[0] ? toIso(copies[0].started_at) : null, inTrouble: Boolean(trouble) };
    if (!whole) return base;
    const { rows } = await postgresService.query("SELECT * FROM sys_backups ORDER BY started_at DESC LIMIT 60");
    const here = new Set(copies.map((row) => row.id));
    return {
      ...base, trouble: trouble || "", alwaysKept: ALWAYS_KEPT, folder, copyFolder, files: copies.length, bytes: copies.reduce((sum, row) => sum + Number(row.bytes), 0),
      free: await freeIn(folder).catch(() => null), running: rows.some((row: Row) => row.status === "RUNNING"), list: (rows as Row[]).map((row) => shown(row, !here.has(row.id))),
    };
  },

  async makeNow(actor: Actor, whole: boolean, instance: string) {
    if (!whole) fail(403, "Only a super admin can make a backup.");
    const started = await begin("MANUAL", instance, actor.email);
    if (!started) return fail(409, "A backup is being made right now. Wait until it is finished.");
    started.done.catch((err) => recordError({ source: "JOB", place: "Database backup", err }));
    await audit(postgresService, actor, "Created", "Backup", started.id, "Started a backup of the whole database.");
    return { id: started.id };
  },
};

// Puts a backup into a NEW database, so nothing that exists can be overwritten. Used by restore.ts.
export const restoreInto = async (file: string, database: string) => {
  if (!/^[a-z][a-z0-9_]{2,40}$/.test(database)) throw new Error("The new database's name must be small letters, digits and _, for example erp_db_restored.");
  if ((await sizeOf(file)) === null) throw new Error(`There is no file ${file}.`);
  const tools = await findTools();
  await readThrough(tools, file);
  const server = await connectTo("postgres");
  try {
    const { rowCount } = await server.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
    if (rowCount) throw new Error(`The database ${database} exists already. Choose a new name; nothing was changed.`);
    await server.query(`CREATE DATABASE ${database}`);
    try {
      await fillFrom(tools, file, database);
    } catch (err) {
      await server.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
      throw err;
    }
  } finally {
    await server.end();
  }
  const restored = await connectTo(database);
  try {
    const { rows } = await restored.query(
      "SELECT (SELECT COUNT(*)::int FROM pg_tables WHERE schemaname = 'public') AS tables, (SELECT COUNT(*)::int FROM erp_tenants) AS institutions, (SELECT COUNT(*)::int FROM erp_users) AS users");
    return rows[0] as { tables: number; institutions: number; users: number };
  } finally {
    await restored.end();
  }
};
