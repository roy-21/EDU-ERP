// Load test for the national features, on a run made by bench/seed.js. Starts core-api in this process
// (no browser, no Next.js) and uses the real ai-api from .env. Writes bench/results/<run>.json and prints
// a Markdown table for the paper.
//
//   node bench/run.js <run> [requests=60] [concurrency=10]
const fs = require("fs");
const http = require("http");
const path = require("path");
const os = require("os");
process.chdir(path.join(__dirname, ".."));
require("dotenv").config();
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { refreshStats } = require("../dist/modules/oversight/oversight-dashboard.service");
const { tokenFor } = require("../test/hostel-helpers");

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
const summary = (times, wallMs) => {
  const sorted = [...times].sort((a, b) => a - b);
  return {
    requests: times.length, p50: Math.round(percentile(sorted, 50)), p95: Math.round(percentile(sorted, 95)), p99: Math.round(percentile(sorted, 99)),
    max: Math.round(sorted[sorted.length - 1]), perSecond: wallMs ? Math.round((times.length / wallMs) * 10000) / 10 : null,
  };
};

(async () => {
  const run = process.argv[2];
  const requests = Number(process.argv[3] || 60);
  const concurrency = Number(process.argv[4] || 10);
  if (!run) throw new Error("Give the run id printed by bench/seed.js.");
  await postgresService.initialize();
  const ministry = `bench-${run}-ministry`;
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const token = await tokenFor("ADMIN", ministry);
  const call = async (method, url, body) => {
    const started = performance.now();
    const res = await fetch(`${base}${url}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${json.error}`);
    return { ms: performance.now() - started, data: json.data };
  };
  const load = async (n, c, fn) => {
    const times = [];
    let next = 0;
    const started = performance.now();
    await Promise.all(Array.from({ length: c }, async () => {
      while (next < n) {
        next += 1;
        times.push((await fn()).ms);
      }
    }));
    return summary(times, performance.now() - started);
  };

  const size = (await postgresService.query(
    `SELECT (SELECT COUNT(*) FROM erp_authority_links WHERE authority_id = $1 AND status = 'ACTIVE') AS institutions,
            (SELECT COUNT(*) FROM acad_students WHERE institution_id LIKE $2) AS students,
            (SELECT COUNT(*) FROM acad_attendance_marks m JOIN acad_attendance_sessions s ON s.id = m.session_id WHERE s.institution_id LIKE $2) AS attendance_marks,
            (SELECT COUNT(*) FROM acad_marks m JOIN acad_assessments a ON a.id = m.assessment_id WHERE a.institution_id LIKE $2) AS exam_marks`,
    [ministry, `bench-${run}-%`])).rows[0];
  const results = {
    run, at: new Date().toISOString(),
    machine: { cpus: os.cpus().length, cpu: os.cpus()[0]?.model, memoryGb: Math.round(os.totalmem() / 1e9), node: process.version, platform: `${os.platform()} ${os.release()}` },
    data: Object.fromEntries(Object.entries(size).map(([k, v]) => [k, Number(v)])),
  };
  console.log(`Run ${run}: ${results.data.institutions} institutions, ${results.data.students} students, ${results.data.attendance_marks} attendance marks.`);

  // 1. The dashboard counting everything now (fresh), three times.
  const cold = [];
  for (let k = 0; k < 3; k += 1) cold.push((await call("GET", "/oversight/dashboard?fresh=1")).ms);
  results.dashboardFresh = summary(cold);
  console.log("  dashboard, counted afresh:", results.dashboardFresh);
  // 2. From kept totals, under load.
  results.dashboardKept = await load(requests, concurrency, () => call("GET", "/oversight/dashboard"));
  console.log("  dashboard, kept totals:", results.dashboardKept);
  // 3. Finding institutions.
  results.directory = await load(requests, concurrency, () => call("GET", "/oversight/directory?q=Bench"));
  console.log("  directory search:", results.directory);
  // 4. Allocator preview (core-api + ai-api), 1,000 computers.
  results.allocatorPreview = await load(10, 2, () => call("POST", "/oversight/allocator/preview", { resource: "COMPUTERS", total: 1000 }));
  console.log("  allocator preview:", results.allocatorPreview);
  // 5. Teacher forecast.
  results.teacherForecast = await load(10, 2, () => call("GET", "/oversight/forecast/teachers?ratio=30&years=3"));
  console.log("  teacher forecast:", results.teacherForecast);
  // 6. Working out one institution's totals.
  const { rows: sample } = await postgresService.query("SELECT institution_id FROM erp_authority_links WHERE authority_id = $1 AND status = 'ACTIVE' LIMIT 30", [ministry]);
  const each = [];
  for (const row of sample) {
    const t = performance.now();
    await refreshStats(row.institution_id);
    each.push(performance.now() - t);
  }
  results.statsPerInstitution = summary(each);
  console.log("  totals for one institution:", results.statsPerInstitution);
  // 7. ai-api's allocator alone, at national sizes.
  const aiBase = process.env.AI_API_URL || "http://localhost:8000/api/v1";
  results.allocatorAlone = {};
  for (const n of [1000, 5000, 10000]) {
    const institutions = Array.from({ length: n }, (_, k) => ({
      id: `i${k}`, students: 50 + (k % 300),
      criteria: { computerLoad: 5 + (k % 97), remoteness: (k % 4) / 3, failRate: k % 60, attendanceGap: k % 35, facilitiesGap: (k % 5) * 25 },
    }));
    const body = { criteria: ["computerLoad", "remoteness", "failRate", "attendanceGap", "facilitiesGap"], weights: { computerLoad: 0.4, remoteness: 0.2, failRate: 0.2, attendanceGap: 0.1, facilitiesGap: 0.1 }, total: 50000, institutions };
    const t = performance.now();
    const res = await fetch(`${aiBase}/ai/allocator/run`, { method: "POST", headers: { "Content-Type": "application/json", "X-Service-Token": process.env.SERVICE_SECRET_AI }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`ai-api ${res.status}`);
    await res.json();
    results.allocatorAlone[n] = Math.round(performance.now() - t);
  }
  console.log("  ai-api allocator alone (ms):", results.allocatorAlone);

  fs.mkdirSync(path.join(__dirname, "results"), { recursive: true });
  fs.writeFileSync(path.join(__dirname, "results", `${run}.json`), JSON.stringify(results, null, 2));
  const row = (name, s) => `| ${name} | ${s.requests} | ${s.p50} | ${s.p95} | ${s.p99} | ${s.perSecond ?? "—"} |`;
  console.log(`\n| Request (${results.data.institutions} institutions, ${results.data.students} students) | n | p50 ms | p95 ms | p99 ms | req/s |\n|---|---|---|---|---|---|`);
  console.log(row("Dashboard, counted afresh", results.dashboardFresh));
  console.log(row(`Dashboard, kept totals (${concurrency} at once)`, results.dashboardKept));
  console.log(row(`Directory search (${concurrency} at once)`, results.directory));
  console.log(row("Allocator preview (core-api + ai-api)", results.allocatorPreview));
  console.log(row("Teacher forecast (core-api + ai-api)", results.teacherForecast));
  console.log(row("Totals for one institution", results.statsPerInstitution));
  console.log(`\nai-api allocator alone: ${Object.entries(results.allocatorAlone).map(([n, ms]) => `${n} institutions ${ms} ms`).join(", ")}`);
  server.close();
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
