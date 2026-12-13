// Needs PostgreSQL. Every customer is a subscriber who takes only the modules it needs: a school takes
// many, a hostel owner only the Hostel module. Each sees a home page, a portal and request types that
// match what it subscribed to, and nothing else.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
const clients = [];

test.before(async () => {
  await postgresService.initialize();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await new Promise((resolve) => server.close(resolve));
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};

const tenant = () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  return ctx;
};

test("the kinds of subscriber, and what each is offered at sign-up", live(async () => {
  const types = (await (await fetch(`${baseUrl}/public/tenant-types`)).json()).data;
  const hostel = types.find((t) => t.id === "Hostel");
  assert.deepStrictEqual([hostel.kind, hostel.suggested], ["ACCOMMODATION", ["hostel"]]);
  assert.strictEqual(types.find((t) => t.id === "School").kind, "EDUCATION");
  const bad = await fetch(`${baseUrl}/public/register`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ institutionName: "X", institutionCode: "XX", type: "Spaceport", contactName: "A", email: "a@example.com", phone: "01700000000", moduleIds: [] }) });
  assert.strictEqual(bad.status, 400);
}));

test("a hostel on its own: its home page, its residents' portal and requests are about the hostel only", live(async () => {
  const ctx = tenant();
  await ensureUser("ADMIN", ctx.institution);
  const resident = await ensureUser("STUDENT", ctx.institution);
  await postgresService.query("UPDATE erp_tenants SET type = 'Hostel', name = 'Green View Hostel' WHERE id = $1", [ctx.institution]);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = 'R-001', full_name = 'Karim Mia' WHERE id = $1", [resident]);
  // After the test accounts exist (making one subscribes a test institution to everything).
  await postgresService.query("DELETE FROM erp_tenant_modules WHERE tenant_id = $1 AND module_id <> 'hostel'", [ctx.institution]);

  const room = ok(await ctx.call("POST", "/hostel/rooms", { hostelName: "Green View", building: "Main", floor: "1st Floor", roomNumber: "101", roomType: "STANDARD", capacity: 2, facilities: [] }), 201);
  const seats = ok(await ctx.call("GET", `/hostel/rooms/${room.id}`)).seats;
  ok(await ctx.call("POST", "/hostel/allocations", { studentId: "R-001", studentName: "Karim Mia", studentPhone: "01711111111", guardianName: "Rahim",
    guardianPhone: "01700000000", monthlyRent: 4500, startDate: new Date().toISOString().slice(0, 10), seatId: seats[0].id }), 201);

  const me = ok(await ctx.call("GET", "/auth/me"));
  assert.deepStrictEqual([me.tenantType, me.tenantKind], ["Hostel", "ACCOMMODATION"]);

  const home = ok(await ctx.call("GET", "/dashboard/summary"));
  assert.deepStrictEqual(home.institution, { name: "Green View Hostel", type: "Hostel", kind: "ACCOMMODATION" });
  assert.deepStrictEqual(home.cards.map((c) => c.moduleId), ["hostel", "notice"], "only what it subscribed to");
  const hostel = home.cards[0];
  assert.strictEqual(hostel.figures.find((f) => f.label === "Seats filled").value, "1 of 2 (50%)");
  assert.ok(home.notSubscribed > 20, "the admin is told how many more modules could be added");

  const portal = ok(await ctx.call("GET", "/portal/me", undefined, "STUDENT"));
  assert.deepStrictEqual([portal.enrolled, portal.tenantKind, portal.hostel.room.includes("101")], [false, "ACCOMMODATION", true]);
  const requests = ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT"));
  assert.deepStrictEqual(requests.kinds.map((k) => k.id), ["HOSTEL_SEAT"], "a hostel offers a seat request, not a transcript");
  assert.strictEqual((await ctx.call("POST", "/portal/requests", { kind: "TRANSCRIPT", answers: {} }, "STUDENT")).status, 403);
  assert.strictEqual((await ctx.call("GET", "/portal/leaves", undefined, "STUDENT")).status, 403, "no classes, so no leave from them");
  assert.strictEqual((await ctx.call("GET", "/portal/classroom", undefined, "STUDENT")).status, 403);
}));

test("a school: the home page follows each person's modules and permissions; students are enrolled", live(async () => {
  const ctx = tenant();
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "Science" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const rina = ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id }), 201);
  const student = await ensureUser("STUDENT", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2 WHERE id = $1", [student, rina.studentNo]);

  const home = ok(await ctx.call("GET", "/dashboard/summary"));
  const ids = home.cards.map((c) => c.moduleId);
  assert.ok(["student", "attendance", "finance", "lms"].every((id) => ids.includes(id)), ids.join(","));
  assert.ok(!ids.includes("settings") && !ids.includes("system"), "settings live in their own place");
  assert.strictEqual(home.cards.find((c) => c.moduleId === "student").figures[0].value, 1);
  assert.strictEqual(home.notSubscribed, 0);

  // Someone who may open only the hostel sees only the hostel.
  const desk = await ensureUser("STAFF", ctx.institution);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'hostel.read', 'ALLOW')", [desk]);
  const deskHome = ok(await ctx.call("GET", "/dashboard/summary", undefined, "STAFF"));
  assert.ok(deskHome.cards.some((c) => c.moduleId === "hostel"));
  assert.ok(!deskHome.cards.some((c) => c.moduleId === "finance"), "no card for a module this person cannot open");
  assert.strictEqual(deskHome.notSubscribed, 0, "only the admin is told about modules to add");

  const portal = ok(await ctx.call("GET", "/portal/me", undefined, "STUDENT"));
  assert.deepStrictEqual([portal.enrolled, portal.tenantKind], [true, "EDUCATION"]);
  const kinds = ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT")).kinds.map((k) => k.id);
  assert.ok(kinds.includes("TRANSCRIPT") && kinds.includes("HOSTEL_SEAT"));
  ok(await ctx.call("GET", "/portal/leaves", undefined, "STUDENT"));
}));
