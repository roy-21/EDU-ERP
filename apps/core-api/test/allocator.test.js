// Needs PostgreSQL. The Smart Resource Allocator from core-api's side: indicators come only from
// what each linked institution shares, ai-api gets ids (never names) and core-api's token, and
// every saved run keeps its exact input; an approved run is final. A stand-in ai-api answers here.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
let ai;
const clients = [];
const TOKEN = "test-ai-token";

// Splits the total in proportion to the first non-null criterion, enough to check the plumbing.
const fakeAi = () => {
  const state = { calls: [], down: false };
  state.server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      state.calls.push({ path: req.url, body, token: req.headers["x-service-token"] });
      const reply = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.headers["x-service-token"] !== TOKEN) return reply(401, { detail: "Invalid or missing X-Service-Token" });
      if (state.down) return reply(503, { detail: "busy" });
      const scores = body.institutions.map((i) => i.criteria.computerLoad ?? 0);
      const sum = scores.reduce((a, b) => a + b, 0) || 1;
      const results = body.institutions.map((i, k) => ({ id: i.id, score: scores[k] / sum, rank: k + 1, rankRange: [k + 1, k + 1], coverage: 1,
        allocation: Math.round((body.total * scores[k]) / sum), equalSplit: Math.round(body.total / body.institutions.length), perStudentSplit: 0, reasons: [], excluded: false }));
      reply(200, { method: body.method, weights: body.weights, total: body.total, given: results.reduce((a, r) => a + r.allocation, 0), results,
        stability: { runs: 300, spread: 0.2, seed: 42, averageRankChange: 0 }, comparison: {} });
    });
  });
  return state;
};

test.before(async () => {
  await postgresService.initialize();
  ai = fakeAi();
  await new Promise((resolve) => ai.server.listen(0, "127.0.0.1", resolve));
  process.env.AI_API_URL = `http://127.0.0.1:${ai.server.address().port}/api/v1`;
  process.env.SERVICE_SECRET_AI = TOKEN;
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => ai.server.close(resolve));
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};

const subscriber = async (type, name, place) => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  await postgresService.query("UPDATE erp_tenants SET type = $2, name = $3 WHERE id = $1", [ctx.institution, type, name]);
  if (place) ok(await ctx.call("PUT", "/institution/profile", place));
  return ctx;
};
const students = async (ctx, count) => {
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  for (let k = 0; k < count; k += 1) ok(await ctx.call("POST", "/students", { fullName: `Pupil ${x} ${k}`, programId: program.id }), 201);
};

test("the allocator scores linked institutions from what they share, and keeps every run", live(async () => {
  const tag = Math.random().toString(36).slice(2, 6);
  const ministry = await subscriber("Ministry / Directorate", `Ministry ${tag}`, null);
  const remote = await subscriber("School", `Char School ${tag}`, { division: "Rangpur", district: "Kurigram", area: "REMOTE", computers: 0, classrooms: 2, hasElectricity: false, hasInternet: false, hasSafeWater: true, hasSeparateToilets: true });
  const city = await subscriber("School", `City School ${tag}`, { division: "Dhaka", district: "Dhaka", area: "URBAN", computers: 20, classrooms: 10, hasElectricity: true, hasInternet: true });
  await students(remote, 6);
  await students(city, 10);
  ok(await ministry.call("POST", "/oversight/requests", { institutionIds: [remote.institution, city.institution], shares: ["PROFILE", "ENROLMENT", "STAFF"] }), 201);
  for (const [ctx, shares] of [[remote, ["PROFILE", "ENROLMENT"]], [city, ["PROFILE", "ENROLMENT", "STAFF"]]]) {
    const link = ok(await ctx.call("GET", "/institution/authorities")).links[0];
    ok(await ctx.call("POST", `/institution/authorities/${link.id}/accept`, { shares }));
  }

  const setup = ok(await ministry.call("GET", "/oversight/allocator/setup"));
  assert.ok(setup.criteria.computerLoad && setup.resources.COMPUTERS.weights.computerLoad > 0);
  assert.strictEqual((await remote.call("POST", "/oversight/allocator/preview", { resource: "COMPUTERS", total: 10 })).status, 403, "only an authority");
  assert.strictEqual((await ministry.call("POST", "/oversight/allocator/preview", { resource: "PENCILS", total: 10 })).status, 400);
  assert.strictEqual((await ministry.call("POST", "/oversight/allocator/preview", { resource: "COMPUTERS", total: 10, weights: { enrolment: 0 } })).status, 400, "some weight is needed");

  const before = ai.calls.length;
  const preview = ok(await ministry.call("POST", "/oversight/allocator/preview", { resource: "COMPUTERS", total: 26 }));
  const char = preview.input.find((i) => i.name === `Char School ${tag}`);
  assert.deepStrictEqual([char.students, char.criteria.computerLoad, char.criteria.remoteness, char.criteria.facilitiesGap, char.criteria.teacherLoad, char.criteria.attendanceGap],
    [6, 12, 1, 50, null, null], "no computer counts as half one; half its facilities are missing; it shares no staff or attendance");
  const town = preview.input.find((i) => i.name === `City School ${tag}`);
  assert.deepStrictEqual([town.criteria.computerLoad, town.criteria.remoteness, town.criteria.teacherLoad], [0.5, 0, 20], "City shares staff: 10 students, no teacher counts as half");
  assert.deepStrictEqual(preview.result.coverage.computerLoad, 2);
  assert.strictEqual(ok(await ministry.call("GET", "/oversight/allocator/runs")).length, 0, "a preview saves nothing");

  // ai-api got core-api's token, the default weights, and ids only.
  const call = ai.calls[before];
  assert.deepStrictEqual([call.path, call.token, call.body.weights.computerLoad, call.body.method], ["/api/v1/ai/allocator/run", TOKEN, 0.35, "SAW"]);
  assert.ok(!JSON.stringify(call.body).includes("Char School") && !JSON.stringify(call.body).includes("Pupil"), "no names leave core-api");

  // Save, approve; an approved run is final.
  const run = ok(await ministry.call("POST", "/oversight/allocator/runs", { resource: "COMPUTERS", total: 26, title: "Computers 2027", method: "TOPSIS" }), 201);
  assert.deepStrictEqual([run.title, run.status, run.method, run.institutions, run.result.given], ["Computers 2027", "DRAFT", "TOPSIS", 2, 26]);
  const list = ok(await ministry.call("GET", "/oversight/allocator/runs"));
  assert.deepStrictEqual(list.map((r) => [r.title, r.input]), [["Computers 2027", undefined]], "the list is light; the run has the detail");
  const approved = ok(await ministry.call("POST", `/oversight/allocator/runs/${run.id}/approve`));
  assert.strictEqual(approved.status, "APPROVED");
  assert.strictEqual((await ministry.call("DELETE", `/oversight/allocator/runs/${run.id}`)).status, 409);
  const draft = ok(await ministry.call("POST", "/oversight/allocator/runs", { resource: "BOOKS", total: 100 }), 201);
  ok(await ministry.call("DELETE", `/oversight/allocator/runs/${draft.id}`));
  const { rows } = await postgresService.query("SELECT action FROM erp_audit_log WHERE institution_id = $1 AND entity_type = 'Allocation' ORDER BY created_at", [ministry.institution]);
  assert.deepStrictEqual(rows.map((r) => r.action), ["Created", "Approved", "Created", "Deleted"]);

  // Without ai-api, a clear message.
  ai.down = true;
  const down = await ministry.call("POST", "/oversight/allocator/preview", { resource: "COMPUTERS", total: 5 });
  assert.strictEqual(down.status, 503);
  ai.down = false;
}));
