import os from "node:os";
import { postgresService } from "../../database/postgres";
import { fail, oneOf, text } from "../academics/academics.common";
import { isSmsConfigured } from "../applications/applications-notify.service";
import { toIso } from "../hostel/hostel.common";
import { isSmtpConfigured } from "../hostel/hostel-email.service";
import { backupService } from "../backup/backup.service";
import { FILES, QUEUES } from "./monitoring.catalog";
import { currentReading, DISK_FULL_PERCENT, isLate } from "./monitoring.sampler";
import { flush, scrub } from "./recorder";

// Reading what was recorded, and counting the real queues, files and tables live. A super admin
// (whole = true) sees the whole platform; anyone else sees the shared services' state in plain
// words and only their own institution's queues, files, requests and errors.
export type Viewer = { whole: boolean; institutionId: string; name: string };

const scopeOf = (viewer: Viewer) => (viewer.whole ? null : viewer.institutionId);
const percent = (part: number | null, all: number | null) => (part === null || !all ? null : Math.round((part / all) * 1000) / 10);

const STUCK_MINUTES = 30;
const FAILED_DAYS = 7;

const queueCounts = (viewer: Viewer) =>
  Promise.all(QUEUES.map(async (q) => {
    const { rows } = await postgresService.query(
      `SELECT COUNT(*) FILTER (WHERE ${q.waiting})::int AS waiting, COUNT(*) FILTER (WHERE ${q.later || "FALSE"})::int AS later,
         COUNT(*) FILTER (WHERE ${q.failed} AND ${q.failedAt} > NOW() - INTERVAL '${FAILED_DAYS} days')::int AS failed, MIN(${q.since}) FILTER (WHERE ${q.waiting}) AS oldest
       FROM ${q.table} WHERE ($1::text IS NULL OR institution_id = $1)`, [scopeOf(viewer)]);
    const row = rows[0];
    const waitedMinutes = row.oldest ? Math.max(0, Math.round((Date.now() - new Date(row.oldest).getTime()) / 60_000)) : 0;
    return {
      key: q.key, label: q.label, about: q.about, job: q.job, waiting: row.waiting as number, later: row.later as number, failed: row.failed as number,
      oldestAt: toIso(row.oldest), waitedMinutes, stuck: row.waiting > 0 && waitedMinutes > STUCK_MINUTES,
    };
  }));

const fileTotals = async (viewer: Viewer) => {
  const parts = await Promise.all(FILES.map(async (f) => {
    const { rows } = await postgresService.query(
      `SELECT ${f.institution} AS institution_id, COUNT(*)::int AS files, COALESCE(SUM(octet_length(f.${f.column})), 0)::bigint AS bytes
       FROM ${f.table} f ${f.join || ""} WHERE f.${f.column} IS NOT NULL AND ($1::text IS NULL OR ${f.institution} = $1) GROUP BY 1`, [scopeOf(viewer)]);
    return { key: f.key, label: f.label, rows: rows as { institution_id: string | null; files: number; bytes: string }[] };
  }));
  const areas = parts.map((part) => ({
    key: part.key, label: part.label, files: part.rows.reduce((sum, row) => sum + row.files, 0), bytes: part.rows.reduce((sum, row) => sum + Number(row.bytes), 0),
  })).sort((a, b) => b.bytes - a.bytes);
  const byInstitution = new Map<string, { files: number; bytes: number }>();
  parts.flatMap((part) => part.rows).forEach((row) => {
    const key = row.institution_id || "";
    const sum = byInstitution.get(key) || { files: 0, bytes: 0 };
    byInstitution.set(key, { files: sum.files + row.files, bytes: sum.bytes + Number(row.bytes) });
  });
  return { areas, byInstitution };
};

const jobFromRow = (row: any, whole: boolean) => {
  const job = {
    everySeconds: row.every_seconds, registeredAt: new Date(row.registered_at), finishedAt: row.last_finished_at ? new Date(row.last_finished_at) : null,
    runningSince: row.running_since ? new Date(row.running_since) : null,
  };
  const state = !row.enabled ? "OFF" : isLate(job) ? "LATE" : row.last_ok === false ? "FAILING" : job.runningSince ? "RUNNING" : row.last_ok === true ? "OK" : "WAITING";
  return {
    name: row.name, label: row.label, everySeconds: row.every_seconds, state, runningSince: toIso(row.running_since), lastFinishedAt: toIso(row.last_finished_at),
    lastOkAt: toIso(row.last_ok_at), lastMs: row.last_ms, failuresInRow: row.failures_in_row, lastErrorAt: toIso(row.last_error_at),
    ...(whole ? { runs: Number(row.runs), failures: Number(row.failures), lastError: row.last_error } : {}),
  };
};

const jobList = async (viewer: Viewer) => {
  const { rows } = await postgresService.query("SELECT * FROM mon_jobs ORDER BY enabled DESC, label");
  return rows.map((row: any) => jobFromRow(row, viewer.whole)) as ReturnType<typeof jobFromRow>[];
};

// "95% finished within": the top of the step the 95th request of a hundred falls in, never more than the longest.
const STEP_LIMITS = [50, 100, 250, 500, 1000, 2500, 5000, 10000];
const within95 = (row: any): number | null => {
  const total = Number(row.requests);
  if (!total) return null;
  let seen = 0;
  for (const limit of STEP_LIMITS) {
    seen += Number(row[`ms_${limit}`]);
    if (seen >= total * 0.95) return Math.min(limit, Number(row.max_ms));
  }
  return Number(row.max_ms);
};

const REQUEST_SUMS = `COALESCE(SUM(requests), 0)::bigint AS requests, COALESCE(SUM(client_errors), 0)::bigint AS client_errors, COALESCE(SUM(server_errors), 0)::bigint AS server_errors,
  COALESCE(SUM(total_ms), 0)::bigint AS total_ms, COALESCE(MAX(max_ms), 0) AS max_ms, ${STEP_LIMITS.map((step) => `SUM(ms_${step})::bigint AS ms_${step}`).join(", ")}`;
const requestRow = (row: any) => ({
  requests: Number(row.requests), clientErrors: Number(row.client_errors), serverErrors: Number(row.server_errors),
  averageMs: Number(row.requests) ? Math.round(Number(row.total_ms) / Number(row.requests)) : null, within95Ms: within95(row), maxMs: Number(row.max_ms),
});

// The message and the place in the code can name things of the system, so only a super admin gets them.
const errorFromRow = (row: any, whole: boolean) => ({
  id: row.id, source: row.source, place: row.place, reference: row.reference, httpStatus: row.http_status, times: row.times, firstAt: toIso(row.first_at), lastAt: toIso(row.last_at),
  status: row.status, cameBack: row.came_back, resolvedAt: toIso(row.resolved_at), resolvedBy: row.resolved_by, note: row.note,
  ...(whole ? { message: row.message, stack: row.stack, institutionName: row.institution_name || "" } : {}),
});

const incidents = async (viewer: Viewer, limit = 20) => {
  const { rows } = await postgresService.query("SELECT * FROM mon_incidents ORDER BY (ended_at IS NULL) DESC, started_at DESC LIMIT $1", [limit]);
  return rows.map((row: any) => ({ id: row.id, label: row.label, detail: viewer.whole ? row.detail : "", startedAt: toIso(row.started_at), endedAt: toIso(row.ended_at) }));
};

export const monitoringService = {
  async overview(viewer: Viewer) {
    await flush();
    const scope = scopeOf(viewer);
    const [reading, queues, jobs, openErrors, requests, recent, backup] = await Promise.all([
      currentReading(),
      queueCounts(viewer),
      jobList(viewer),
      postgresService.query("SELECT COUNT(*)::int AS n FROM mon_errors WHERE status = 'OPEN' AND ($1::text IS NULL OR institution_id = $1)", [scope]),
      postgresService.query(`SELECT ${REQUEST_SUMS} FROM mon_api_stats WHERE hour > NOW() - INTERVAL '24 hours' AND ($1::text IS NULL OR institution_id = $1)`, [scope]),
      incidents(viewer),
      backupService.state(false),
    ]);
    const switchedOn = jobs.filter((job) => job.state !== "OFF");
    return {
      whole: viewer.whole,
      checkedAt: reading.at,
      services: [
        { key: "SERVER", label: "CERIMS server", up: true, ms: null, detail: "", since: new Date(Date.now() - process.uptime() * 1000).toISOString() },
        ...reading.services,
      ],
      backup: { enabled: backup.enabled, lastGoodAt: backup.lastGoodAt, inTrouble: backup.inTrouble },
      setup: { email: isSmtpConfigured(), sms: isSmsConfigured() },
      resources: {
        cpuPercent: reading.cpuPercent, memoryPercent: percent(reading.memUsed, reading.memTotal), diskPercent: percent(reading.diskUsed, reading.diskTotal), diskFullPercent: DISK_FULL_PERCENT,
      },
      queues: { waiting: queues.reduce((sum, q) => sum + q.waiting, 0), failed: queues.reduce((sum, q) => sum + q.failed, 0), stuck: queues.filter((q) => q.stuck).map((q) => q.label) },
      jobs: { total: switchedOn.length, problems: switchedOn.filter((job) => job.state === "LATE" || job.state === "FAILING").map((job) => ({ label: job.label, state: job.state })) },
      openErrors: openErrors.rows[0].n,
      requests: requestRow(requests.rows[0]),
      incidents: recent,
    };
  },

  async server(viewer: Viewer, period?: string) {
    const hours = oneOf(period, "The period", ["1", "6", "24", "168"], "24");
    const minutes = { 1: 1, 6: 5, 24: 15, 168: 60 }[hours];
    const reading = await currentReading();
    const { rows } = await postgresService.query(
      `SELECT to_timestamp(FLOOR(EXTRACT(EPOCH FROM at) / $2::int) * $2::int) AS slot, ROUND(AVG(cpu_percent), 1)::float AS cpu, ROUND(AVG(mem_used::numeric / mem_total * 100), 1)::float AS memory,
         ROUND(AVG(disk_used::numeric / NULLIF(disk_total, 0) * 100), 1)::float AS disk, ROUND(AVG(db_ms))::int AS db_ms
       FROM mon_samples WHERE at > NOW() - ($1::int * INTERVAL '1 hour') GROUP BY 1 ORDER BY 1`, [Number(hours), minutes * 60]);
    return {
      whole: viewer.whole, hours: Number(hours), slotMinutes: minutes,
      now: {
        at: reading.at, cpuPercent: reading.cpuPercent, memoryPercent: percent(reading.memUsed, reading.memTotal), diskPercent: percent(reading.diskUsed, reading.diskTotal), databaseMs: reading.dbMs,
        ...(viewer.whole ? {
          memUsed: reading.memUsed, memTotal: reading.memTotal, diskUsed: reading.diskUsed, diskTotal: reading.diskTotal, processMemory: reading.processMem, loopLagMs: reading.loopLagMs,
          openTabs: reading.liveSockets, uptimeSeconds: Math.round(process.uptime()), machineUptimeSeconds: Math.round(os.uptime()), cpus: os.cpus().length,
          cpuModel: os.cpus()[0]?.model.trim() || "", system: `${os.type()} ${os.release()}`, node: process.version,
        } : {}),
      },
      samples: rows.map((row: any) => ({ at: toIso(row.slot), cpu: row.cpu, memory: row.memory, disk: row.disk, databaseMs: row.db_ms })),
    };
  },

  async database(viewer: Viewer) {
    const reading = await currentReading();
    const answering = reading.services.find((s) => s.key === "DATABASE")!;
    const base = { whole: viewer.whole, up: answering.up, ms: answering.ms, checkedAt: reading.at };
    if (!viewer.whole) return base;
    const rowsOf = async (sql: string): Promise<any[]> => (await postgresService.query(sql)).rows;
    const [[main], states, [longest], tables, [locks]] = await Promise.all([
      rowsOf(`SELECT current_setting('server_version') AS version, pg_postmaster_start_time() AS started, pg_database_size(current_database())::bigint AS bytes,
           current_setting('max_connections')::int AS max_connections,
           d.xact_commit::bigint AS commits, d.xact_rollback::bigint AS rollbacks, d.deadlocks::int AS deadlocks, d.temp_bytes::bigint AS temp_bytes, d.stats_reset
         FROM pg_stat_database d WHERE d.datname = current_database()`),
      rowsOf("SELECT COALESCE(state, 'other') AS state, COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1 ORDER BY 2 DESC"),
      rowsOf(`SELECT ROUND(MAX(EXTRACT(EPOCH FROM clock_timestamp() - query_start)) * 1000)::bigint AS ms FROM pg_stat_activity
         WHERE datname = current_database() AND state = 'active' AND pid <> pg_backend_pid() AND backend_type = 'client backend'`),
      rowsOf(`SELECT relname AS name, n_live_tup::bigint AS rows, n_dead_tup::bigint AS dead, pg_total_relation_size(relid)::bigint AS bytes, GREATEST(last_vacuum, last_autovacuum) AS cleaned
         FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 12`),
      rowsOf("SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"),
    ]);
    return {
      ...base, version: main.version, startedAt: toIso(main.started), bytes: Number(main.bytes), maxConnections: main.max_connections,
      connections: states.map((row) => ({ state: row.state, count: row.n })), pool: postgresService.poolStats(), longestQueryMs: longest.ms === null ? null : Math.max(0, Number(longest.ms)),
      waitingForLock: locks.n, commits: Number(main.commits), rollbacks: Number(main.rollbacks), deadlocks: main.deadlocks, temporaryBytes: Number(main.temp_bytes),
      countedSince: toIso(main.stats_reset),
      tables: tables.map((row) => ({ name: row.name, rows: Number(row.rows), dead: Number(row.dead), bytes: Number(row.bytes), cleanedAt: toIso(row.cleaned) })),
    };
  },

  async cache(viewer: Viewer) {
    if (!viewer.whole) return { whole: false };
    const { rows } = await postgresService.query(
      `SELECT d.blks_hit::bigint AS hit, d.blks_read::bigint AS read, d.stats_reset, current_setting('shared_buffers') AS size,
         (SELECT SUM(idx_blks_hit)::bigint FROM pg_statio_user_indexes) AS index_hit, (SELECT SUM(idx_blks_read)::bigint FROM pg_statio_user_indexes) AS index_read
       FROM pg_stat_database d WHERE d.datname = current_database()`);
    const tables = await postgresService.query(
      `SELECT relname AS name, (heap_blks_hit + COALESCE(toast_blks_hit, 0))::bigint AS hit, (heap_blks_read + COALESCE(toast_blks_read, 0))::bigint AS read
       FROM pg_statio_user_tables WHERE heap_blks_read + COALESCE(toast_blks_read, 0) > 0 ORDER BY 3 DESC LIMIT 12`);
    const rate = (hit: unknown, read: unknown) => percent(Number(hit || 0), Number(hit || 0) + Number(read || 0));
    const main = rows[0];
    return {
      whole: true, size: main.size, hitPercent: rate(main.hit, main.read), indexHitPercent: rate(main.index_hit, main.index_read), countedSince: toIso(main.stats_reset),
      tables: tables.rows.map((row: any) => ({ name: row.name, fromMemory: Number(row.hit), fromDisk: Number(row.read), hitPercent: rate(row.hit, row.read) })),
    };
  },

  async queues(viewer: Viewer) {
    const queues = await queueCounts(viewer);
    const failures = (await Promise.all(QUEUES.filter((q) => q.failed !== "FALSE").map(async (q) => {
      const { rows } = await postgresService.query(
        `SELECT id, ${q.failedAt} AS at, ${q.reason} AS reason FROM ${q.table}
         WHERE ${q.failed} AND ${q.failedAt} > NOW() - INTERVAL '${FAILED_DAYS} days' AND ($1::text IS NULL OR institution_id = $1) ORDER BY ${q.failedAt} DESC LIMIT 20`, [scopeOf(viewer)]);
      return rows.map((row: any) => ({ id: `${q.key}:${row.id}`, queue: q.label, at: toIso(row.at), reason: scrub(row.reason).slice(0, 300) || "No reason was recorded." }));
    }))).flat().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 50);
    return { whole: viewer.whole, stuckMinutes: STUCK_MINUTES, failedDays: FAILED_DAYS, queues, failures };
  },

  async jobs(viewer: Viewer) {
    await flush();
    return { whole: viewer.whole, jobs: await jobList(viewer) };
  },

  async storage(viewer: Viewer) {
    const { areas, byInstitution } = await fileTotals(viewer);
    const total = { files: areas.reduce((sum, a) => sum + a.files, 0), bytes: areas.reduce((sum, a) => sum + a.bytes, 0) };
    if (!viewer.whole) return { whole: false, total, areas };
    const reading = await currentReading();
    const { rows: names } = await postgresService.query("SELECT id, name FROM erp_tenants WHERE id = ANY($1)", [[...byInstitution.keys()]]);
    const { rows: size } = await postgresService.query("SELECT pg_database_size(current_database())::bigint AS bytes, current_setting('archive_mode') AS archive_mode");
    return {
      whole: true, total, areas, databaseBytes: Number(size[0].bytes), diskUsed: reading.diskUsed, diskTotal: reading.diskTotal, archiving: size[0].archive_mode !== "off",
      institutions: [...byInstitution.entries()].map(([id, sum]) => ({ id, name: names.find((row: any) => row.id === id)?.name || "Not linked with an institution", ...sum }))
        .sort((a, b) => b.bytes - a.bytes).slice(0, 20),
    };
  },

  async requests(viewer: Viewer, period?: string) {
    await flush();
    const hours = Number(oneOf(period, "The period", ["24", "168", "720"], "24"));
    const params = [hours, scopeOf(viewer)];
    const where = "WHERE s.hour > NOW() - ($1::int * INTERVAL '1 hour') AND ($2::text IS NULL OR s.institution_id = $2)";
    // By the hour for a day, by the day (Bangladesh time) for longer.
    const slot = hours === 24 ? "s.hour" : "date_trunc('day', s.hour AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka'";
    const rowsOf = async (sql: string): Promise<any[]> => (await postgresService.query(sql, params)).rows;
    const [[total], series, routes, institutions] = await Promise.all([
      rowsOf(`SELECT ${REQUEST_SUMS} FROM mon_api_stats s ${where}`),
      rowsOf(`SELECT ${slot} AS slot, SUM(requests)::int AS requests, SUM(client_errors)::int AS client_errors, SUM(server_errors)::int AS server_errors FROM mon_api_stats s ${where} GROUP BY 1 ORDER BY 1`),
      rowsOf(`SELECT method, route, ${REQUEST_SUMS} FROM mon_api_stats s ${where} GROUP BY method, route ORDER BY SUM(requests) DESC LIMIT 300`),
      viewer.whole
        ? rowsOf(`SELECT s.institution_id, t.name, ${REQUEST_SUMS} FROM mon_api_stats s LEFT JOIN erp_tenants t ON t.id = s.institution_id ${where} GROUP BY s.institution_id, t.name ORDER BY SUM(requests) DESC LIMIT 20`)
        : Promise.resolve(null),
    ]);
    return {
      whole: viewer.whole, at: new Date().toISOString(), hours, slot: hours === 24 ? "hour" : "day", total: requestRow(total),
      series: series.map((row) => ({ at: toIso(row.slot), requests: row.requests, clientErrors: row.client_errors, serverErrors: row.server_errors })),
      routes: routes.map((row) => ({ method: row.method, route: row.route, ...requestRow(row) })),
      ...(institutions ? { institutions: institutions.map((row) => ({ id: row.institution_id, name: row.institution_id ? row.name || "A removed institution" : "Not signed in", ...requestRow(row) })) } : {}),
    };
  },

  async errors(viewer: Viewer, filters: { status?: string; source?: string; search?: string; page?: string }) {
    await flush();
    const status = oneOf(filters.status, "Status", ["OPEN", "RESOLVED", "ALL"], "OPEN");
    const source = oneOf(filters.source, "Source", ["ALL", "API", "JOB"], "ALL");
    const search = text(filters.search, "Search", 100);
    const page = Math.min(1000, Math.max(1, Math.floor(Number(filters.page) || 1)));
    const size = 25;
    const params = [scopeOf(viewer), status, source, search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : ""];
    // Only a super admin can search the message itself, because only they are shown it.
    const where = `WHERE ($1::text IS NULL OR e.institution_id = $1) AND ($2 = 'ALL' OR e.status = $2) AND ($3 = 'ALL' OR e.source = $3)
      AND ($4 = '' OR e.place ILIKE $4 OR e.reference ILIKE $4 ${viewer.whole ? "OR e.message ILIKE $4" : ""})`;
    const [{ rows }, count, open] = await Promise.all([
      postgresService.query(
        `SELECT e.*, t.name AS institution_name FROM mon_errors e LEFT JOIN erp_tenants t ON t.id = e.institution_id ${where}
         ORDER BY e.last_at DESC, e.id LIMIT ${size} OFFSET ${(page - 1) * size}`, params),
      postgresService.query(`SELECT COUNT(*)::int AS n FROM mon_errors e ${where}`, params),
      postgresService.query("SELECT COUNT(*)::int AS n FROM mon_errors WHERE status = 'OPEN' AND ($1::text IS NULL OR institution_id = $1)", [scopeOf(viewer)]),
    ]);
    return { whole: viewer.whole, items: rows.map((row: any) => errorFromRow(row, viewer.whole)), total: count.rows[0].n, open: open.rows[0].n, page, pageSize: size };
  },

  async setErrorStatus(viewer: Viewer, id: string, body: any) {
    const status = oneOf(body?.status, "Status", ["OPEN", "RESOLVED"]);
    const note = text(body?.note, "The note", 500);
    const { rows } = await postgresService.query(
      `UPDATE mon_errors SET status = $3::text, resolved_at = CASE WHEN $3::text = 'RESOLVED' THEN NOW() END, resolved_by = CASE WHEN $3::text = 'RESOLVED' THEN $4 ELSE '' END,
         note = CASE WHEN $5::text = '' THEN note ELSE $5::text END
       WHERE id = $1 AND ($2::text IS NULL OR institution_id = $2) RETURNING *`, [id, scopeOf(viewer), status, viewer.name.slice(0, 255), note]);
    if (!rows[0]) fail(404, "This error was not found.");
    return errorFromRow(rows[0], viewer.whole);
  },
};
