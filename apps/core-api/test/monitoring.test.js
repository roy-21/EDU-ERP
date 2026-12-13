// Needs PostgreSQL. System monitoring: what the server writes down about itself, who may see which
// part, and how problems become incidents. Uses throwaway institutions and its own job and incident
// names, and rings only a throwaway account's bell.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { config } = require("../dist/config/environment");
const { postgresService } = require("../dist/database/postgres");
const recorder = require("../dist/modules/monitoring/recorder");
const sampler = require("../dist/modules/monitoring/monitoring.sampler");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
const clients = [];
const TAG = `test-mon-${Date.now()}`;

test.before(async () => {
  await postgresService.initialize();
  recorder.startRecording({ autoSave: false });
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(async () => {
  recorder.stopRecording();
  if (postgresService.isLive()) {
    const ids = clients.map((client) => client.institution);
    await postgresService.query("DELETE FROM mon_api_stats WHERE institution_id = ANY($1) OR route LIKE $2", [ids, `${TAG}%`]);
    await postgresService.query("DELETE FROM mon_jobs WHERE name LIKE $1", [`${TAG}%`]);
    await postgresService.query("DELETE FROM mon_errors WHERE place LIKE $1", [`%${TAG}%`]);
    await postgresService.query("DELETE FROM mon_incidents WHERE subject LIKE $1", [`${TAG}%`]);
    await postgresService.query("DELETE FROM mon_samples WHERE instance LIKE $1", [`${TAG}%`]);
    await removeInstitutions(ids);
  }
  await new Promise((resolve) => server.close(resolve));
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};
const tenant = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  ctx.adminId = await ensureUser("ADMIN", ctx.institution);
  return ctx;
};
const errorFor = (ctx, message = `column "nope" does not exist for mina@example.com, ${TAG}`) =>
  recorder.recordError({ source: "API", place: `GET /${TAG}`, err: new Error(message), institutionId: ctx.institution, httpStatus: 500, reference: "req_abcdef123456" });

test("requests are counted by their pattern, never by the real address or search words", live(async () => {
  const ctx = await tenant();
  ok(await ctx.call("GET", "/complaints?search=SecretName"));
  assert.strictEqual((await ctx.call("GET", "/complaints/not-a-real-id-778899")).status, 404);
  await recorder.flush();
  const { rows } = await postgresService.query("SELECT method, route, requests, client_errors FROM mon_api_stats WHERE institution_id = $1 ORDER BY route", [ctx.institution]);
  assert.ok(rows.some((row) => row.route === "/complaints" && row.requests === 1));
  assert.ok(rows.some((row) => row.route === "/complaints/:id" && row.client_errors === 1));
  assert.ok(!JSON.stringify(rows).includes("778899") && !JSON.stringify(rows).includes("SecretName"));

  const seen = ok(await ctx.call("GET", "/monitoring/requests?hours=24"));
  assert.strictEqual(seen.whole, false);
  assert.strictEqual(seen.institutions, undefined);
  assert.ok(seen.routes.some((row) => row.route === "/complaints/:id" && row.clientErrors === 1 && row.within95Ms <= row.maxMs));
  assert.strictEqual((await ctx.call("GET", "/monitoring/requests?hours=5")).status, 400);
}));

test("a person sees a reference, never what broke inside; the error log has it", live(async () => {
  const ctx = await tenant();
  // PostgreSQL refuses a zero byte, so this search fails inside the server.
  const { tokenFor } = require("./hostel-helpers");
  const res = await fetch(`${baseUrl}/complaints?search=%00`, {
    headers: { Authorization: `Bearer ${await tokenFor("ADMIN", ctx.institution)}`, "X-Correlation-Id": "fe_1797000000123" },
  });
  const raw = await res.text();
  assert.strictEqual(res.status, 500, raw);
  assert.ok(!/byte sequence|encoding|UTF8|postgres|select/i.test(raw), raw);
  const body = JSON.parse(raw);
  assert.strictEqual(body.reference, res.headers.get("x-correlation-id"));
  assert.ok(body.error.startsWith("Something went wrong on the server.") && body.error.includes(body.reference));
  await recorder.flush();
  const { rows } = await postgresService.query("SELECT message FROM mon_errors WHERE institution_id = $1 AND reference = $2", [ctx.institution, body.reference]);
  assert.strictEqual(rows.length, 1);
  assert.match(rows[0].message, /byte sequence/, "the real reason is kept for the super admin");
}));

test("a failing request is kept once, with private text removed, and comes back after being resolved", live(async () => {
  const ctx = await tenant();
  const other = await tenant();
  errorFor(ctx);
  errorFor(ctx);
  const [mine] = ok(await ctx.call("GET", `/monitoring/errors?search=${TAG}`)).items;
  assert.strictEqual(mine.times, 2);
  assert.strictEqual(mine.reference, "req_abcdef123456");
  // The institution's own admin is told where and when, not the inside of the system.
  assert.strictEqual(mine.message, undefined);
  assert.strictEqual(mine.stack, undefined);

  const whole = ok(await ctx.call("GET", `/monitoring/errors?search=${TAG}`, undefined, "SUPER_ADMIN")).items.find((item) => item.id === mine.id);
  assert.match(whole.message, /column "nope" does not exist for \[email\]/);
  assert.match(whole.stack, /monitoring\.test\.js/);
  assert.ok(!/EDU-ADMIN|Users/.test(whole.stack), whole.stack);

  // Another institution neither sees nor changes it.
  assert.strictEqual(ok(await other.call("GET", `/monitoring/errors?status=ALL&search=${TAG}`)).items.length, 0);
  assert.strictEqual((await other.call("PUT", `/monitoring/errors/${mine.id}/status`, { status: "RESOLVED" })).status, 404);

  const resolved = ok(await ctx.call("PUT", `/monitoring/errors/${mine.id}/status`, { status: "RESOLVED", note: "Fixed the report" }));
  assert.strictEqual(resolved.status, "RESOLVED");
  assert.ok(resolved.resolvedBy);
  assert.strictEqual(ok(await ctx.call("GET", `/monitoring/errors?search=${TAG}`)).items.length, 0);
  errorFor(ctx);
  const [back] = ok(await ctx.call("GET", `/monitoring/errors?search=${TAG}`)).items;
  assert.strictEqual(back.cameBack, 1);
  assert.strictEqual(back.times, 3);
  assert.strictEqual(back.note, "Fixed the report");
}));

test("private values are taken out of error texts", () => {
  const cases = {
    "duplicate key: Key (email)=(mina@example.com) already exists": /\(email\)=\(\[value\]\)|=\(\[value\]\)/,
    'invalid input syntax for type integer: "Mina Das"': /: "\[value\]"/,
    "connect postgresql://erp_user:secret@localhost": /:\/\/\[hidden\]@localhost/,
    "bad Bearer abc.def": /Bearer \[token\]/,
    "call +8801711000001 failed": /call \[number\] failed/,
  };
  for (const [raw, wanted] of Object.entries(cases)) {
    const clean = recorder.scrub(raw);
    assert.match(clean, wanted);
    assert.ok(!/mina|Mina|secret|abc\.def|8801711/.test(clean), clean);
  }
});

test("a body that is not JSON is the caller's mistake, and every answer carries its own reference", live(async () => {
  const bad = await fetch(`${baseUrl}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json" });
  assert.strictEqual(bad.status, 400);
  const [a, b, given, strange] = await Promise.all([
    fetch(`${baseUrl}/health`), fetch(`${baseUrl}/health`), fetch(`${baseUrl}/health`, { headers: { "X-Correlation-Id": "voice-call-12" } }),
    fetch(`${baseUrl}/health`, { headers: { "X-Correlation-Id": "<script>alert(1)</script>" } }),
  ]);
  assert.notStrictEqual(a.headers.get("x-correlation-id"), b.headers.get("x-correlation-id"));
  assert.strictEqual(given.headers.get("x-correlation-id"), "voice-call-12");
  assert.match(strange.headers.get("x-correlation-id"), /^req_/);
}));

test("only people with the permission get in, and the AI and voice services do not", live(async () => {
  const ctx = await tenant();
  for (const page of ["overview", "server", "database", "cache", "queues", "jobs", "storage", "requests", "errors"]) {
    const own = ok(await ctx.call("GET", `/monitoring/${page}`));
    assert.strictEqual(own.whole, false, page);
    assert.strictEqual(ok(await ctx.call("GET", `/monitoring/${page}`, undefined, "SUPER_ADMIN")).whole, true, page);
    assert.strictEqual((await ctx.call("GET", `/monitoring/${page}`, undefined, "TEACHER")).status, 403, page);
    const service = await fetch(`${baseUrl}/monitoring/${page}`, { headers: { "X-Service-Token": config.serviceSecretVoice, "X-Institution-Id": ctx.institution } });
    assert.strictEqual(service.status, 403, page);
  }
  // Nothing about the machine or the other institutions leaks into an institution's own view.
  const own = JSON.stringify([
    ok(await ctx.call("GET", "/monitoring/server")).now, ok(await ctx.call("GET", "/monitoring/database")), ok(await ctx.call("GET", "/monitoring/storage")), ok(await ctx.call("GET", "/monitoring/jobs")),
  ]);
  for (const key of ["cpuModel", "memTotal", "diskTotal", "version", "tables", "institutions", "lastError", "databaseBytes"]) assert.ok(!own.includes(`"${key}":`), key);
}));

test("queues and files are counted from the real tables, each institution its own", live(async () => {
  const ctx = await tenant();
  const other = await tenant();
  const add = (id, status, minutes, error = "") => postgresService.query(
    `INSERT INTO ai_documents (id, institution_id, title, file_name, mime_type, size_bytes, content, status, error, next_attempt_at, created_at)
     VALUES ($1, $2, 'Rules', 'rules.txt', 'text/plain', 5, 'hello', $3, $4, NOW() - ($5::int * INTERVAL '1 minute'), NOW())`, [id, ctx.institution, status, error, minutes]);
  // Not picked up by the running server's job: it is due only in an hour, so it counts as "later".
  await add(`${TAG}-later`, "QUEUED", -60);
  await add(`${TAG}-failed`, "FAILED", 0, "Could not read it for mina@example.com");
  const mine = ok(await ctx.call("GET", "/monitoring/queues"));
  const queue = mine.queues.find((q) => q.key === "assistant-documents");
  assert.deepStrictEqual([queue.waiting, queue.later, queue.failed, queue.stuck], [0, 1, 1, false]);
  assert.strictEqual(mine.failures.length, 1);
  assert.match(mine.failures[0].reason, /Could not read it for \[email\]/);
  const storage = ok(await ctx.call("GET", "/monitoring/storage"));
  assert.deepStrictEqual(storage.total, { files: 2, bytes: 10 });
  assert.strictEqual(storage.areas[0].key, "assistant");

  const theirs = ok(await other.call("GET", "/monitoring/queues"));
  assert.ok(theirs.queues.every((q) => q.waiting === 0 && q.later === 0 && q.failed === 0));
  assert.strictEqual(theirs.failures.length, 0);
  assert.strictEqual(ok(await other.call("GET", "/monitoring/storage")).total.files, 0);
  assert.ok(ok(await ctx.call("GET", "/monitoring/storage", undefined, "SUPER_ADMIN")).institutions.length >= 1);
}));

test("each turn of a background job is written down, and a failure is told once as one error", live(async () => {
  const ctx = await tenant();
  const name = `${TAG}-job`;
  recorder.registerJob(name, `${TAG} job`, 60);
  await recorder.runTracked(name, async () => undefined);
  await recorder.flush();
  const find = async (role) => ok(await ctx.call("GET", "/monitoring/jobs", undefined, role)).jobs.find((job) => job.name === name);
  assert.strictEqual((await find("SUPER_ADMIN")).state, "OK");
  for (const turn of [1, 2]) await assert.rejects(recorder.runTracked(name, async () => { throw new Error(`Turn ${turn} could not reach mina@example.com`); }));
  const failing = await find("SUPER_ADMIN");
  assert.deepStrictEqual([failing.state, failing.runs, failing.failures, failing.failuresInRow], ["FAILING", 3, 2, 2]);
  assert.match(failing.lastError, /Turn 2 could not reach \[email\]/);
  assert.strictEqual((await find()).lastError, undefined);
  const { rows } = await postgresService.query("SELECT times, institution_id FROM mon_errors WHERE place = $1", [`${TAG} job`]);
  assert.deepStrictEqual(rows, [{ times: 2, institution_id: null }]);
  await recorder.runTracked(name, async () => undefined);
  assert.strictEqual((await find("SUPER_ADMIN")).failuresInRow, 0);

  const old = new Date(Date.now() - 3_600_000);
  assert.strictEqual(sampler.isLate({ everySeconds: 60, registeredAt: old, finishedAt: null, runningSince: null }), true);
  assert.strictEqual(sampler.isLate({ everySeconds: 3600, registeredAt: old, finishedAt: null, runningSince: null }), false);
  assert.strictEqual(sampler.isLate({ everySeconds: 5, registeredAt: old, finishedAt: old, runningSince: new Date(Date.now() - 600_000) }), false);
}));

test("a problem seen three times rings once, and ends after two good readings", live(async () => {
  const ctx = await tenant();
  const people = [{ id: ctx.adminId, institution_id: ctx.institution }];
  const subject = `${TAG}-service`;
  const look = (bad) => sampler.applyConditions([{ subject, label: "Test service", bad, detail: "It does not answer." }], people);
  const bell = async () => (await postgresService.query("SELECT title, body, link FROM erp_user_notifications WHERE user_id = $1 AND kind = 'SYSTEM'", [ctx.adminId])).rows;
  const incident = async () => (await postgresService.query("SELECT ended_at FROM mon_incidents WHERE subject = $1", [subject])).rows;
  await look(true);
  await look(true);
  await look(false);
  await look(true);
  await look(true);
  assert.strictEqual((await bell()).length, 0);
  await look(true);
  await look(true);
  assert.deepStrictEqual(await bell(), [{ title: "Problem: Test service", body: "It does not answer.", link: "/admin/monitoring" }]);
  assert.strictEqual((await incident())[0].ended_at, null);
  await look(false);
  assert.strictEqual((await incident())[0].ended_at, null);
  await look(false);
  const after = await bell();
  assert.strictEqual(after.length, 1);
  assert.strictEqual(after[0].title, "Working again: Test service");
  assert.ok((await incident())[0].ended_at);
}));

test("a reading holds the machine's real numbers", live(async () => {
  const reading = await sampler.takeReading();
  assert.ok(reading.cpuPercent >= 0 && reading.cpuPercent <= 100);
  assert.ok(reading.memUsed > 0 && reading.memUsed < reading.memTotal);
  assert.ok(reading.diskUsed > 0 && reading.diskUsed < reading.diskTotal);
  assert.deepStrictEqual(reading.services.map((s) => s.key), ["DATABASE", "AI", "VOICE"]);
  assert.strictEqual(reading.services[0].up, true);
  const full = sampler.conditionsOf({ ...reading, diskUsed: 95, diskTotal: 100 }, []);
  assert.strictEqual(full.find((c) => c.subject === "DISK").bad, true);
  await sampler.saveReading(reading, `${TAG}-pc`);
  const { rows } = await postgresService.query("SELECT cpu_percent FROM mon_samples WHERE instance = $1", [`${TAG}-pc`]);
  assert.strictEqual(rows.length, 1);
}));
