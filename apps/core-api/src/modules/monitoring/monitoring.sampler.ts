import { monitorEventLoopDelay } from "node:perf_hooks";
import { statfs } from "node:fs/promises";
import os from "node:os";
import { config } from "../../config/environment";
import { postgresService } from "../../database/postgres";
import { realtime } from "../../realtime/realtime";
import { assistantEngine } from "../assistant/assistant-engine.client";
import { aiStatus } from "../classroom/classroom-ai.service";
import { newId } from "../hostel/hostel.common";
import { backupService } from "../backup/backup.service";
import { notificationService } from "../notifications/notifications.service";
import { flush, jobsNow } from "./recorder";

// Once a minute the server reads its own state: CPU, memory, disk, the database, and whether the AI
// and voice services answer. A problem seen three times in a row becomes an incident and rings the
// super admins' bell; it ends after two good readings. No email is sent: if the server is in
// trouble, email may be the thing that is failing.

const EVERY_MS = 60_000;
const BAD_TO_OPEN = 3;
const GOOD_TO_CLOSE = 2;
export const DISK_FULL_PERCENT = 90;
const JOB_FAILURES = 3;
const KEEP_SAMPLES_DAYS = 7;
const KEEP_STATS_DAYS = 30;

export const INSTANCE = `${os.hostname()}:${config.port}`.slice(0, 100);

// A job has gone quiet when two of its turns passed without one finishing.
export const isLate = (job: { everySeconds: number; registeredAt: Date; finishedAt: Date | null; runningSince: Date | null }, now = Date.now()) => {
  const last = Math.max(job.registeredAt.getTime(), job.finishedAt?.getTime() || 0);
  // One long turn (an AI answer on a CPU can take minutes) is not lateness until half an hour.
  if (job.runningSince) return now - job.runningSince.getTime() > Math.max(30 * 60_000, job.everySeconds * 2000);
  return now - last > job.everySeconds * 2000 + 120_000;
};

const cpuTimes = () =>
  os.cpus().reduce((sum, cpu) => {
    const all = Object.values(cpu.times).reduce((total, value) => total + value, 0);
    return { idle: sum.idle + cpu.times.idle, all: sum.all + all };
  }, { idle: 0, all: 0 });

let lastCpu = cpuTimes();
const loop = monitorEventLoopDelay({ resolution: 20 });

const cpuPercent = async () => {
  let now = cpuTimes();
  if (now.all - lastCpu.all < 1000) {
    await new Promise((resolve) => setTimeout(resolve, 300));
    now = cpuTimes();
  }
  const spent = now.all - lastCpu.all;
  const percent = spent > 0 ? Math.round((1 - (now.idle - lastCpu.idle) / spent) * 1000) / 10 : null;
  lastCpu = now;
  return percent;
};

const diskNow = async () => {
  try {
    const disk = await statfs(process.cwd());
    const total = Number(disk.blocks) * Number(disk.bsize);
    return { total, used: total - Number(disk.bavail) * Number(disk.bsize) };
  } catch {
    return { total: null, used: null };
  }
};

const within = <T>(work: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer within ${ms / 1000} seconds.`)), ms);
  })]).finally(() => clearTimeout(timer));
};

const databaseNow = async () => {
  const started = performance.now();
  try {
    await within(postgresService.query("SELECT 1"), 10_000);
    const ms = Math.round(performance.now() - started);
    const { rows } = await postgresService.query("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()");
    return { up: true, ms, connections: rows[0].n as number, detail: "" };
  } catch (err: any) {
    return { up: false, ms: null, connections: null, detail: String(err.message).slice(0, 300) };
  }
};

export type ServiceState = { key: string; label: string; up: boolean; ms: number | null; detail: string; since: string };

const timed = async <T>(work: () => Promise<T>) => {
  const started = performance.now();
  const value = await work();
  return { value, ms: Math.round(performance.now() - started) };
};

const aiNow = async () => {
  const { value, ms } = await timed(() => aiStatus() as Promise<any>);
  const detail = !value.reachable ? "The AI service does not answer." : value.chatReady === false ? "It answers, but the AI model is not ready, so AI answers wait." : "";
  return { up: Boolean(value.reachable), ms: value.reachable ? ms : null, detail };
};

const voiceNow = async () => {
  const { value, ms } = await timed(() => assistantEngine.status(true));
  return { up: value.reachable, ms: value.reachable ? ms : null, detail: !value.reachable ? "The voice and message assistant does not answer." : value.llm ? "" : "It answers, but its AI model is not ready." };
};

export type Reading = {
  at: string; cpuPercent: number | null; memUsed: number; memTotal: number; diskUsed: number | null; diskTotal: number | null; processMem: number;
  loopLagMs: number; dbMs: number | null; dbConnections: number | null; liveSockets: number; services: ServiceState[];
};

let latest: Reading | null = null;
let reading: Promise<Reading> | null = null;

export const takeReading = async (): Promise<Reading> => {
  const [cpu, disk, database, ai, voice] = await Promise.all([cpuPercent(), diskNow(), databaseNow(), aiNow(), voiceNow()]);
  const at = new Date().toISOString();
  const lag = Number.isFinite(loop.mean) ? Math.round(loop.percentile(99) / 1e6) : 0;
  loop.reset();
  const service = (key: string, label: string, state: { up: boolean; ms: number | null; detail: string }): ServiceState => {
    const before = latest?.services.find((item) => item.key === key);
    return { key, label, up: state.up, ms: state.ms, detail: state.detail, since: before && before.up === state.up ? before.since : at };
  };
  return {
    at, cpuPercent: cpu, memUsed: os.totalmem() - os.freemem(), memTotal: os.totalmem(), diskUsed: disk.used, diskTotal: disk.total, processMem: process.memoryUsage().rss,
    loopLagMs: lag, dbMs: database.ms, dbConnections: database.connections, liveSockets: realtime.openTabs(),
    services: [service("DATABASE", "Database", database), service("AI", "AI service", ai), service("VOICE", "Voice and message assistant", voice)],
  };
};

// The last reading, or a new one when it is old. Several pages asking together share one.
export const currentReading = async (maxAgeMs = 90_000): Promise<Reading> => {
  if (latest && Date.now() - Date.parse(latest.at) < maxAgeMs) return latest;
  if (!reading) {
    reading = takeReading().then((value) => (latest = value)).finally(() => {
      reading = null;
    });
  }
  return reading;
};

export const saveReading = (r: Reading, instance = INSTANCE) =>
  postgresService.query(
    `INSERT INTO mon_samples (at, instance, cpu_percent, mem_used, mem_total, disk_used, disk_total, process_mem, loop_lag_ms, db_ms, db_connections, live_sockets)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT DO NOTHING`,
    [r.at, instance, r.cpuPercent, r.memUsed, r.memTotal, r.diskUsed, r.diskTotal, r.processMem, r.loopLagMs, r.dbMs, r.dbConnections, r.liveSockets]);

export type Condition = { subject: string; label: string; bad: boolean; detail: string };
const streaks = new Map<string, { bad: number; good: number; since: Date }>();

const superAdmins = async () =>
  (await postgresService.query("SELECT id, institution_id FROM erp_users WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE'")).rows as { id: string; institution_id: string }[];

const minutesText = (from: Date, to: Date) => {
  const minutes = Math.max(1, Math.round((to.getTime() - from.getTime()) / 60_000));
  return minutes < 120 ? `${minutes} minute${minutes === 1 ? "" : "s"}` : `${Math.round(minutes / 60)} hours`;
};

// Opens and closes incidents. The recipients are given by tests; otherwise the super admins.
export const applyConditions = async (conditions: Condition[], recipients?: { id: string; institution_id: string }[]) => {
  const now = new Date();
  for (const c of conditions) {
    const streak = streaks.get(c.subject) || { bad: 0, good: 0, since: now };
    if (c.bad && streak.bad === 0) streak.since = now;
    streak.bad = c.bad ? streak.bad + 1 : 0;
    streak.good = c.bad ? 0 : streak.good + 1;
    streaks.set(c.subject, streak);
    if (streak.bad !== BAD_TO_OPEN && streak.good !== GOOD_TO_CLOSE) continue;

    const opened = streak.bad === BAD_TO_OPEN;
    // The unique open row means only one of several servers opens it, and only one rings.
    const { rows } = opened
      ? await postgresService.query(
        `INSERT INTO mon_incidents (id, subject, label, detail, started_at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (subject) WHERE ended_at IS NULL DO NOTHING RETURNING *`, [newId(), c.subject, c.label, c.detail.slice(0, 600), streak.since])
      : await postgresService.query("UPDATE mon_incidents SET ended_at = $2 WHERE subject = $1 AND ended_at IS NULL RETURNING *", [c.subject, now]);
    const incident = rows[0];
    if (!incident) continue;
    const people = recipients || (await superAdmins());
    await notificationService.send(people.map((person) => ({
      institutionId: person.institution_id, userId: person.id, kind: "SYSTEM", link: "/admin/monitoring", refKey: `monitoring:${incident.id}`,
      title: opened ? `Problem: ${c.label}` : `Working again: ${c.label}`,
      body: opened ? c.detail : `It was in trouble for ${minutesText(new Date(incident.started_at), now)}.`,
    })));
  }
};

export const conditionsOf = (r: Reading, jobs = jobsNow(), backupTrouble: string | null = null): Condition[] => {
  const diskPercent = r.diskTotal ? Math.round(((r.diskUsed || 0) / r.diskTotal) * 100) : 0;
  return [
    ...r.services.map((s) => ({ subject: s.key, label: s.label, bad: !s.up, detail: s.detail })),
    { subject: "DISK", label: "Disk almost full", bad: diskPercent >= DISK_FULL_PERCENT, detail: `The server's disk is ${diskPercent}% full.` },
    { subject: "BACKUP", label: "Database backup", bad: Boolean(backupTrouble), detail: backupTrouble || "" },
    ...jobs.map((job) => {
      const late = isLate(job);
      return {
        subject: `JOB:${job.name}`, label: `Background job: ${job.label}`, bad: late || job.failuresInRow >= JOB_FAILURES,
        detail: late ? "It has not finished a turn for a long time." : `It failed ${job.failuresInRow} times in a row. ${job.error}`,
      };
    }),
  ];
};

// A job that was switched off takes its open incident with it.
const closeForgotten = (subjects: string[]) =>
  postgresService.query("UPDATE mon_incidents SET ended_at = NOW() WHERE ended_at IS NULL AND subject LIKE 'JOB:%' AND NOT (subject = ANY($1))", [subjects]);

export const clearOld = async () => {
  await postgresService.query(`DELETE FROM mon_samples WHERE at < NOW() - INTERVAL '${KEEP_SAMPLES_DAYS} days'`);
  await postgresService.query(
    `DELETE FROM mon_api_stats s WHERE hour < NOW() - INTERVAL '${KEEP_STATS_DAYS} days'
       OR (institution_id <> '' AND NOT EXISTS (SELECT 1 FROM erp_tenants t WHERE t.id = s.institution_id))`);
  await postgresService.query("DELETE FROM mon_errors WHERE last_at < NOW() - CASE WHEN status = 'RESOLVED' THEN INTERVAL '30 days' ELSE INTERVAL '90 days' END");
  await postgresService.query("DELETE FROM mon_incidents WHERE ended_at < NOW() - INTERVAL '180 days'");
};

let busy = false;
let lastCleared = 0;
const tick = async () => {
  if (busy) return;
  busy = true;
  try {
    latest = await takeReading();
    const answering = latest.services.find((s) => s.key === "DATABASE")!.up;
    const conditions = conditionsOf(latest, jobsNow(), answering ? await backupService.trouble() : null);
    const database = conditions.find((c) => c.subject === "DATABASE")!;
    if (database.bad) {
      // Nothing can be written now. The streak is kept in memory, and the outage is recorded when it is over.
      const streak = streaks.get("DATABASE") || { bad: 0, good: 0, since: new Date() };
      if (streak.bad === 0) streak.since = new Date();
      streak.bad += 1;
      streak.good = 0;
      streaks.set("DATABASE", streak);
      return;
    }
    const outage = streaks.get("DATABASE");
    if (outage && outage.bad >= BAD_TO_OPEN) {
      await postgresService.query("INSERT INTO mon_incidents (id, subject, label, detail, started_at, ended_at) VALUES ($1, 'DATABASE', 'Database', 'The database did not answer.', $2, NOW())",
        [newId(), outage.since]);
    }
    streaks.set("DATABASE", { bad: 0, good: GOOD_TO_CLOSE + 1, since: new Date() });
    await saveReading(latest);
    await applyConditions(conditions.filter((c) => c.subject !== "DATABASE"));
    if (Date.now() - lastCleared > 3_600_000) {
      lastCleared = Date.now();
      await closeForgotten(conditions.map((c) => c.subject));
      await clearOld();
    }
  } catch (err: any) {
    console.warn("[Monitoring]", err.message);
  } finally {
    busy = false;
  }
};

export const startMonitoring = () => {
  loop.enable();
  const names = jobsNow().map((job) => job.name);
  postgresService.query("UPDATE mon_jobs SET enabled = (name = ANY($1)), running_since = NULL", [names])
    .then(() => flush())
    .catch((err) => console.warn("[Monitoring]", err.message));
  setTimeout(() => void tick(), 20_000).unref();
  setInterval(() => void tick(), EVERY_MS).unref();
  console.log("[Monitoring] The server reads its own state every minute; super admins are told when something stops working.");
};
