// Needs PostgreSQL. The institution profile: where a subscriber is and what it has, kept as fields
// the national dashboard and the resource allocator can count. Figures the modules hold come from them.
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

const FULL = {
  division: "Rangpur", district: "Kurigram", upazila: "Rowmari", area: "REMOTE", eiin: "123456", establishedYear: 1987, ownership: "MPO",
  levels: ["SECONDARY", "HIGHER_SECONDARY"], shifts: 1, classrooms: 1, scienceLabs: 0, computerLabs: 1, computers: 4,
  hasElectricity: true, hasInternet: false, hasSafeWater: true, hasSeparateToilets: true, hasRamp: false, teachersReported: 1, latitude: 25.56, longitude: 89.84,
};

test("a school fills in its profile; figures come from its modules and the gaps are listed", live(async () => {
  const ctx = tenant();
  await ensureUser("ADMIN", ctx.institution);
  const places = ok(await ctx.call("GET", "/institution/profile/places"));
  assert.strictEqual(Object.keys(places.divisions).length, 8);
  assert.strictEqual(Object.values(places.divisions).flat().length, 64);

  let view = ok(await ctx.call("GET", "/institution/profile"));
  assert.strictEqual(view.institution.kind, "EDUCATION");
  assert.strictEqual(view.completeness.percent, 0);
  assert.ok(view.completeness.missing.includes("District"));
  assert.strictEqual(ok(await ctx.call("GET", "/dashboard/summary")).profile.percent, 0, "the admin is reminded on the home page");

  assert.strictEqual((await ctx.call("PUT", "/institution/profile", { ...FULL, district: "Sylhet" })).status, 400, "Sylhet is not in Rangpur division");
  assert.strictEqual((await ctx.call("PUT", "/institution/profile", { ...FULL, district: "Kurigram", division: "" })).status, 400, "district needs its division");
  assert.strictEqual((await ctx.call("PUT", "/institution/profile", { ...FULL, eiin: "12A" })).status, 400);
  assert.strictEqual((await ctx.call("PUT", "/institution/profile", { ...FULL, levels: ["MOON"] })).status, 400);
  assert.strictEqual((await ctx.call("PUT", "/institution/profile", { ...FULL, hasInternet: "yes" })).status, 400, "yes, no or not known");
  assert.strictEqual((await ctx.call("PUT", "/institution/profile", { ...FULL, classrooms: -1 })).status, 400);

  // Two students in the student module; the teacher count is reported (no teacher records yet).
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "Science" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id }), 201);
  ok(await ctx.call("POST", "/students", { fullName: "Tanim Hasan", programId: program.id }), 201);

  view = ok(await ctx.call("PUT", "/institution/profile", FULL));
  assert.deepStrictEqual([view.profile.district, view.profile.area, view.profile.levels, view.profile.hasInternet], ["Kurigram", "REMOTE", ["SECONDARY", "HIGHER_SECONDARY"], false]);
  assert.deepStrictEqual([view.indicators.students, view.indicators.studentsFrom, view.indicators.teachers, view.indicators.teachersFrom], [2, "Student module", 1, "Reported"]);
  assert.deepStrictEqual([view.indicators.studentsPerTeacher, view.indicators.studentsPerClassroom, view.indicators.studentsPerComputer], [2, 2, 0.5]);
  assert.deepStrictEqual(view.completeness, { percent: 100, missing: [] });
  assert.strictEqual(ok(await ctx.call("GET", "/dashboard/summary")).profile.percent, 100);

  // Saving again keeps the earlier version.
  ok(await ctx.call("PUT", "/institution/profile", { ...FULL, computers: 10 }));
  const history = ok(await ctx.call("GET", "/institution/profile/history"));
  assert.deepStrictEqual(history.map((h) => h.snapshot.computers), [10, 4]);

  // Only those who may edit the institution change it; the platform owner can read it.
  const staff = await ensureUser("STAFF", ctx.institution);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'institution.read', 'ALLOW')", [staff]);
  ok(await ctx.call("GET", "/institution/profile", undefined, "STAFF"));
  assert.strictEqual((await ctx.call("PUT", "/institution/profile", FULL, "STAFF")).status, 403);
  const platform = tenant();
  const seen = ok(await platform.call("GET", `/platform/tenants/${ctx.institution}/profile`, undefined, "SUPER_ADMIN"));
  assert.strictEqual(seen.profile.upazila, "Rowmari");
  assert.strictEqual((await platform.call("GET", `/platform/tenants/${ctx.institution}/profile`)).status, 403);
}));

test("a hostel's profile asks only for where it is; its seats come from the hostel module", live(async () => {
  const ctx = tenant();
  await ensureUser("ADMIN", ctx.institution);
  await postgresService.query("UPDATE erp_tenants SET type = 'Hostel' WHERE id = $1", [ctx.institution]);
  ok(await ctx.call("POST", "/hostel/rooms", { hostelName: "Green View", building: "Main", floor: "1st Floor", roomNumber: "101", roomType: "STANDARD", capacity: 3, facilities: [] }), 201);
  const view = ok(await ctx.call("PUT", "/institution/profile", { division: "Dhaka", district: "Gazipur", upazila: "Tongi", area: "URBAN", ownership: "PRIVATE" }));
  assert.strictEqual(view.institution.kind, "ACCOMMODATION");
  assert.deepStrictEqual([view.live.hostelSeats, view.live.residents], [3, 0]);
  assert.deepStrictEqual(view.completeness, { percent: 100, missing: [] }, "no classrooms or labs asked of a hostel");
}));
