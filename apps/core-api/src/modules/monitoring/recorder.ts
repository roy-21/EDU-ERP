import { createHash, randomUUID } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { postgresService } from "../../database/postgres";

// What the server writes down about itself: how many requests each address got and how long they
// took, which requests and background jobs failed, and when each job last ran. Everything is
// gathered in memory and saved in one go every few seconds, so no request waits for it.
//
// Nothing is recorded until startRecording() is called (main.ts does, and the tests of this
// module), so other tests leave no trace in the database.
//
// This file must not import any module: every scheduler imports it.

const FLUSH_MS = 15_000;
const MAX_ERRORS_HELD = 300;
const STEPS = [50, 100, 250, 500, 1000, 2500, 5000, 10000];

type ApiStat = { hour: string; institutionId: string; method: string; route: string; requests: number; clientErrors: number; serverErrors: number; totalMs: number; maxMs: number; steps: number[] };
type ErrorEntry = {
  fingerprint: string; institutionId: string | null; source: "API" | "JOB"; place: string; message: string; stack: string;
  httpStatus: number | null; reference: string; times: number; firstAt: Date; lastAt: Date;
};
type Job = {
  name: string; label: string; about: string; everySeconds: number; registeredAt: Date; runningSince: Date | null; startedAt: Date | null;
  finishedAt: Date | null; okAt: Date | null; ms: number | null; ok: boolean | null; error: string; errorAt: Date | null; failuresInRow: number;
  newRuns: number; newFailures: number; changed: boolean;
};

let recording = false;
let stats = new Map<string, ApiStat>();
let errors = new Map<string, ErrorEntry>();
const jobs = new Map<string, Job>();

// Error texts can quote what a person typed. Addresses, numbers, passwords in connection strings,
// tokens and quoted values are taken out before anything is kept.
export const scrub = (raw: unknown): string =>
  String(raw ?? "")
    .replace(/:\/\/[^@\s/]+@/g, "://[hidden]@")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[token]")
    .replace(/Bearer\s+\S+/gi, "Bearer [token]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/: "[^"]*"/g, ': "[value]"')
    .replace(/=\([^)]*\)/g, "=([value])")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "[id]")
    .replace(/\+?\d[\d -]{6,}\d/g, "[number]");

// Only the lines that say where in our own code it happened.
const placesIn = (err: any): string =>
  String(err?.stack || "").split("\n").filter((line) => /^\s+at /.test(line) && !/node:internal|node_modules/.test(line)).slice(0, 8)
    .map((line) => line.trim().replace(/\\/g, "/").replace(/\(?(?:file:\/\/\/)?[^\s(]*\/(?:core-api)\//, (match) => (match.startsWith("(") ? "(" : ""))).join("\n").slice(0, 2000);

export const recordError = (entry: { source: "API" | "JOB"; place: string; err: unknown; institutionId?: string | null; httpStatus?: number | null; reference?: string }) => {
  if (!recording) return;
  const err: any = entry.err;
  const message = scrub(err?.message || err || "Unknown error").trim().slice(0, 600) || "Unknown error";
  const institutionId = entry.institutionId || null;
  const place = entry.place.slice(0, 220);
  const fingerprint = createHash("sha256").update([institutionId || "", entry.source, place, message.replace(/\d+/g, "#")].join("|")).digest("hex");
  const known = errors.get(fingerprint);
  const now = new Date();
  if (known) {
    known.times += 1;
    known.lastAt = now;
    known.reference = entry.reference || known.reference;
    return;
  }
  if (errors.size >= MAX_ERRORS_HELD) return;
  errors.set(fingerprint, {
    fingerprint, institutionId, source: entry.source, place, message, stack: placesIn(err), httpStatus: entry.httpStatus ?? null,
    reference: (entry.reference || "").slice(0, 80), times: 1, firstAt: now, lastAt: now,
  });
};

// A caller may send its own reference so one action can be followed across services; anything that
// does not look like one is replaced.
export const referenceFor = (given: unknown): string =>
  typeof given === "string" && /^[\w.:-]{6,80}$/.test(given) ? given : `req_${randomUUID().replace(/-/g, "").slice(0, 16)}`;

const placeOf = (req: Request, status: number): string => {
  const path = (req as any).route?.path;
  if (path) return String(path);
  if (status === 401) return "(not signed in)";
  return status === 404 ? "(no such address)" : "(stopped before the page)";
};

export const requestRecorder = (req: Request, res: Response, next: NextFunction) => {
  if (!recording) return next();
  const started = process.hrtime.bigint();
  // Some older pages answer 5xx themselves instead of passing the error on; their words are kept too.
  const json = res.json.bind(res);
  res.json = (body: any) => {
    if (res.statusCode >= 500 && !res.locals.failure) res.locals.failure = { message: String(body?.error || `Answered ${res.statusCode}`) };
    return json(body);
  };
  res.on("finish", () => {
    const ms = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
    const status = res.statusCode;
    const route = placeOf(req, status).slice(0, 200);
    const institutionId = req.institutionId || "";
    const at = new Date();
    at.setUTCMinutes(0, 0, 0);
    const hour = at.toISOString();
    const key = [hour, institutionId, req.method, route].join("|");
    let stat = stats.get(key);
    if (!stat) {
      stat = { hour, institutionId, method: req.method.slice(0, 10), route, requests: 0, clientErrors: 0, serverErrors: 0, totalMs: 0, maxMs: 0, steps: new Array(STEPS.length + 1).fill(0) };
      stats.set(key, stat);
    }
    // A planned maintenance message is not a fault.
    const planned = status === 503 && /under maintenance/i.test(String(res.locals.failure?.message || ""));
    stat.requests += 1;
    if (status >= 500 && !planned) stat.serverErrors += 1;
    else if (status >= 400) stat.clientErrors += 1;
    stat.totalMs += ms;
    stat.maxMs = Math.max(stat.maxMs, ms);
    const step = STEPS.findIndex((limit) => ms <= limit);
    stat.steps[step === -1 ? STEPS.length : step] += 1;
    if (status >= 500 && !planned) {
      recordError({
        source: "API", place: `${req.method} ${route}`, err: res.locals.failure || { message: `Answered ${status}` }, institutionId: institutionId || null,
        httpStatus: status, reference: String(res.getHeader("X-Correlation-Id") || ""),
      });
    }
  });
  next();
};

export const registerJob = (name: string, label: string, everySeconds: number, about = "") => {
  if (jobs.has(name)) return;
  jobs.set(name, {
    name, label, about, everySeconds: Math.round(everySeconds), registeredAt: new Date(), runningSince: null, startedAt: null, finishedAt: null, okAt: null,
    ms: null, ok: null, error: "", errorAt: null, failuresInRow: 0, newRuns: 0, newFailures: 0, changed: true,
  });
};

// Runs one turn of a registered job and writes down how it went. The error still reaches the caller.
export const runTracked = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
  const job = jobs.get(name);
  if (!job) return work();
  const started = new Date();
  job.runningSince = started;
  job.startedAt = started;
  job.changed = true;
  const finish = (ok: boolean) => {
    job.runningSince = null;
    job.finishedAt = new Date();
    job.ms = job.finishedAt.getTime() - started.getTime();
    job.ok = ok;
    job.newRuns += 1;
    job.changed = true;
  };
  try {
    const result = await work();
    finish(true);
    job.okAt = job.finishedAt;
    job.failuresInRow = 0;
    return result;
  } catch (err: any) {
    finish(false);
    job.error = scrub(err?.message || err).slice(0, 600);
    job.errorAt = job.finishedAt;
    job.failuresInRow += 1;
    job.newFailures += 1;
    recordError({ source: "JOB", place: job.label, err });
    throw err;
  }
};

export const jobsNow = () => [...jobs.values()].map((job) => ({ name: job.name, label: job.label, everySeconds: job.everySeconds, registeredAt: job.registeredAt, finishedAt: job.finishedAt, runningSince: job.runningSince, failuresInRow: job.failuresInRow, error: job.error }));

const mergeBack = (heldStats: Map<string, ApiStat>, heldErrors: Map<string, ErrorEntry>) => {
  for (const [key, old] of heldStats) {
    const now = stats.get(key);
    if (!now) stats.set(key, old);
    else {
      now.requests += old.requests; now.clientErrors += old.clientErrors; now.serverErrors += old.serverErrors; now.totalMs += old.totalMs;
      now.maxMs = Math.max(now.maxMs, old.maxMs);
      now.steps = now.steps.map((value, index) => value + old.steps[index]);
    }
  }
  for (const [key, old] of heldErrors) {
    const now = errors.get(key);
    if (now) {
      now.times += old.times;
      now.firstAt = old.firstAt;
    } else if (errors.size < MAX_ERRORS_HELD) errors.set(key, old);
  }
};

let flushing: Promise<void> | null = null;
export const flush = async (): Promise<void> => {
  // One at a time; a caller who comes meanwhile waits, then saves what gathered since.
  while (flushing) await flushing;
  flushing = saveAll().finally(() => {
    flushing = null;
  });
  return flushing;
};

const saveAll = async () => {
  if (!postgresService.isLive()) return;
  const heldStats = stats;
  const heldErrors = errors;
  const heldJobs = [...jobs.values()].filter((job) => job.changed).map((job) => ({ job, runs: job.newRuns, failures: job.newFailures }));
  if (!heldStats.size && !heldErrors.size && !heldJobs.length) return;
  stats = new Map();
  errors = new Map();
  heldJobs.forEach(({ job }) => (job.changed = false));
  try {
    await postgresService.transaction(async (tx) => {
      // Always in the same order, so two servers saving together cannot block each other.
      for (const s of [...heldStats.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, value]) => value)) {
        await tx.query(
          `INSERT INTO mon_api_stats AS m (hour, institution_id, method, route, requests, client_errors, server_errors, total_ms, max_ms,
             ms_50, ms_100, ms_250, ms_500, ms_1000, ms_2500, ms_5000, ms_10000, ms_more)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
           ON CONFLICT (hour, institution_id, method, route) DO UPDATE SET requests = m.requests + EXCLUDED.requests,
             client_errors = m.client_errors + EXCLUDED.client_errors, server_errors = m.server_errors + EXCLUDED.server_errors,
             total_ms = m.total_ms + EXCLUDED.total_ms, max_ms = GREATEST(m.max_ms, EXCLUDED.max_ms), ms_50 = m.ms_50 + EXCLUDED.ms_50,
             ms_100 = m.ms_100 + EXCLUDED.ms_100, ms_250 = m.ms_250 + EXCLUDED.ms_250, ms_500 = m.ms_500 + EXCLUDED.ms_500,
             ms_1000 = m.ms_1000 + EXCLUDED.ms_1000, ms_2500 = m.ms_2500 + EXCLUDED.ms_2500, ms_5000 = m.ms_5000 + EXCLUDED.ms_5000,
             ms_10000 = m.ms_10000 + EXCLUDED.ms_10000, ms_more = m.ms_more + EXCLUDED.ms_more`,
          [s.hour, s.institutionId, s.method, s.route, s.requests, s.clientErrors, s.serverErrors, s.totalMs, s.maxMs, ...s.steps]);
      }
      for (const e of [...heldErrors.values()].sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : 1))) {
        // An error seen again after someone resolved it opens again and says so. An institution
        // removed meanwhile leaves the error without one.
        await tx.query(
          `INSERT INTO mon_errors AS m (id, fingerprint, institution_id, source, place, message, stack, http_status, reference, times, first_at, last_at)
           VALUES ($1, $2, (SELECT id FROM erp_tenants WHERE id = $3), $4, $5, $6, $7, $8, $9, $10, $11, $12)
           ON CONFLICT (fingerprint) DO UPDATE SET times = m.times + EXCLUDED.times, last_at = GREATEST(m.last_at, EXCLUDED.last_at), reference = EXCLUDED.reference,
             stack = EXCLUDED.stack, http_status = EXCLUDED.http_status, came_back = m.came_back + CASE WHEN m.status = 'RESOLVED' THEN 1 ELSE 0 END, status = 'OPEN'`,
          [randomUUID(), e.fingerprint, e.institutionId, e.source, e.place, e.message, e.stack, e.httpStatus, e.reference, e.times, e.firstAt, e.lastAt]);
      }
      for (const { job, runs, failures } of heldJobs) {
        await tx.query(
          `INSERT INTO mon_jobs AS m (name, label, about, every_seconds, enabled, registered_at, running_since, last_started_at, last_finished_at, last_ok_at, last_ms, last_ok,
             last_error, last_error_at, failures_in_row, runs, failures)
           VALUES ($1, $2, $3, $4, TRUE, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
           ON CONFLICT (name) DO UPDATE SET label = EXCLUDED.label, about = EXCLUDED.about, every_seconds = EXCLUDED.every_seconds, enabled = TRUE,
             registered_at = EXCLUDED.registered_at, running_since = EXCLUDED.running_since, last_started_at = COALESCE(EXCLUDED.last_started_at, m.last_started_at),
             last_finished_at = COALESCE(EXCLUDED.last_finished_at, m.last_finished_at), last_ok_at = COALESCE(EXCLUDED.last_ok_at, m.last_ok_at),
             last_ms = COALESCE(EXCLUDED.last_ms, m.last_ms), last_ok = COALESCE(EXCLUDED.last_ok, m.last_ok),
             last_error = CASE WHEN EXCLUDED.last_error_at IS NULL THEN m.last_error ELSE EXCLUDED.last_error END,
             last_error_at = COALESCE(EXCLUDED.last_error_at, m.last_error_at),
             failures_in_row = CASE WHEN EXCLUDED.last_finished_at IS NULL THEN m.failures_in_row ELSE EXCLUDED.failures_in_row END,
             runs = m.runs + EXCLUDED.runs, failures = m.failures + EXCLUDED.failures`,
          [job.name, job.label, job.about, job.everySeconds, job.registeredAt, job.runningSince, job.startedAt, job.finishedAt, job.okAt, job.ms, job.ok,
            job.error, job.errorAt, job.failuresInRow, runs, failures]);
      }
    });
    heldJobs.forEach(({ job, runs, failures }) => {
      job.newRuns -= runs;
      job.newFailures -= failures;
    });
  } catch (err: any) {
    mergeBack(heldStats, heldErrors);
    heldJobs.forEach(({ job }) => (job.changed = true));
    console.warn("[Monitoring] could not save readings, they are kept and tried again:", err.message);
  }
};

let timer: NodeJS.Timeout | null = null;
export const startRecording = ({ autoSave = true } = {}) => {
  recording = true;
  if (autoSave && !timer) {
    timer = setInterval(() => void flush(), FLUSH_MS);
    timer.unref();
  }
};

// For tests: stop, and forget what was not saved.
export const stopRecording = () => {
  recording = false;
  if (timer) clearInterval(timer);
  timer = null;
  stats = new Map();
  errors = new Map();
  jobs.clear();
};
