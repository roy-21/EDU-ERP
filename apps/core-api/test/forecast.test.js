// Needs PostgreSQL. Forecasts from core-api's side: early-warning indicators come from the modules a
// school uses, teachers see only their own classes, ai-api gets ids (never names), a snapshot is kept
// per student per day; an authority's teacher-need forecast uses only what institutions share.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
let ai;
const clients = [];
const TOKEN = "test-ai-token";

const fakeAi = () => {
  const state = { calls: [] };
  state.server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      state.calls.push({ path: req.url, body, token: req.headers["x-service-token"] });
      const reply = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.headers["x-service-token"] !== TOKEN) return reply(401, { detail: "Invalid or missing X-Service-Token" });
      if (req.url.endsWith("/forecast/early-warning")) {
        return reply(200, { method: { high: 60 }, students: body.students.map((s) => {
          const score = s.indicators.attendance === null ? 0 : 100 - s.indicators.attendance;
          return { id: s.id, score, level: score >= 60 ? "HIGH" : "LOW", coverage: 1, reasons: [], actions: [] };
        }) });
      }
      if (req.url.endsWith("/forecast/teacher-need")) {
        const institutions = body.institutions.map((i) => {
          const needed = Math.ceil(i.students / body.targetRatio);
          return { id: i.id, growth: 0, teachersNow: i.teachers, neededNow: needed, years: Array.from({ length: body.years }, (_, k) => ({ year: k + 1, students: i.students, needed, shortage: needed - i.teachers })) };
        });
        return reply(200, { targetRatio: body.targetRatio, years: body.years, institutions, totals: [] });
      }
      return reply(404, { detail: "Not found" });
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
const tenant = () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  return ctx;
};

test("early warning: indicators from the school's own records; a teacher sees only their classes", live(async () => {
  const ctx = tenant();
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "Science" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: "2026-01-01", endsOn: "2026-12-31", isCurrent: true }), 201);
  const a = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 8, name: "A", capacity: 40 }), 201);
  const b = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 8, name: "B", capacity: 40 }), 201);
  const teacher = ok(await ctx.call("POST", "/teachers", { employeeNo: `T${x}`, fullName: "Shirin Akter", departmentId: dept.id }), 201);
  const course = ok(await ctx.call("POST", "/academics/courses", { code: `BIO${x}`, title: "Biology", departmentId: dept.id, credits: 3 }), 201);
  const klass = ok(await ctx.call("POST", "/academics/classes", { courseId: course.id, sectionId: a.id, teacherId: teacher.id }), 201);
  const rina = ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id, sectionId: a.id }), 201);
  const tanim = ok(await ctx.call("POST", "/students", { fullName: "Tanim Hasan", programId: program.id, sectionId: a.id }), 201);
  ok(await ctx.call("POST", "/students", { fullName: "Bilkis Ara", programId: program.id, sectionId: b.id }), 201);
  const teacherUser = await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'TEACHER', linked_id = $2 WHERE id = $1", [teacherUser, teacher.employeeNo]);

  // Five school days: Rina always there; Tanim there on the oldest day only (4 absences running).
  for (let day = 1; day <= 5; day += 1) {
    const id = randomUUID();
    await postgresService.query("INSERT INTO acad_attendance_sessions (id, institution_id, class_id, held_on, slot, taken_by) VALUES ($1, $2, $3, (NOW() AT TIME ZONE 'Asia/Dhaka')::date - $4::int, '1', 'test')", [id, ctx.institution, klass.id, day]);
    await postgresService.query("INSERT INTO acad_attendance_marks (session_id, student_id, status) VALUES ($1, $2, 'PRESENT'), ($1, $3, $4)", [id, rina.id, tanim.id, day === 5 ? "PRESENT" : "ABSENT"]);
  }
  // Exam marks: Rina 80%, Tanim 30%.
  ok(await ctx.call("POST", "/exams", { sessionId: session.id, name: "Midterm", weight: 40, defaultMaxMarks: 50 }), 201);
  const { assessments } = ok(await ctx.call("GET", `/exams/classes/${klass.id}/assessments`));
  ok(await ctx.call("PUT", `/exams/assessments/${assessments[0].id}/marks`, { marks: [{ studentId: rina.id, marks: 40 }, { studentId: tanim.id, marks: 15 }] }));
  // An assignment past due: Rina handed it in, Tanim did not.
  const work = ok(await ctx.call("POST", `/lms/classes/${klass.id}/assignments`, { title: "Leaf", submissionType: "TEXT", dueAt: new Date(Date.now() - 86_400_000).toISOString(), status: "PUBLISHED" }), 201);
  await postgresService.query("INSERT INTO lms_submissions (id, institution_id, assignment_id, student_id, body, submitted_at) VALUES ($1, $2, $3, $4, 'done', NOW())", [randomUUID(), ctx.institution, work.id, rina.id]);

  const before = ai.calls.length;
  const all = ok(await ctx.call("GET", "/analytics/early-warning"));
  assert.strictEqual(all.scope, "ALL");
  assert.strictEqual(all.students.length, 3);
  const t = all.students.find((s) => s.name === "Tanim Hasan");
  assert.deepStrictEqual([t.indicators.attendance, t.indicators.absenceStreak, t.indicators.coursePercent, t.indicators.weakCourses, t.indicators.missingWork, t.indicators.feeOverdueDays],
    [20, 4, 30, 1, 1, 0]);
  assert.deepStrictEqual([t.level, all.students[0].name], ["HIGH", "Tanim Hasan"], "the most worrying first");
  const r = all.students.find((s) => s.name === "Rina Das");
  assert.deepStrictEqual([r.indicators.attendance, r.indicators.coursePercent, r.indicators.missingWork], [100, 80, 0]);
  assert.strictEqual(all.counts.HIGH, 1);
  const sent = ai.calls[before];
  assert.strictEqual(sent.token, TOKEN);
  assert.ok(!JSON.stringify(sent.body).includes("Tanim") && !JSON.stringify(sent.body).includes(tanim.studentNo), "ids only leave core-api");

  // The teacher sees section A only.
  const mine = ok(await ctx.call("GET", "/analytics/early-warning", undefined, "TEACHER"));
  assert.deepStrictEqual([mine.scope, mine.students.map((s) => s.name).sort()], ["MY_CLASSES", ["Rina Das", "Tanim Hasan"]]);
  assert.strictEqual((await ctx.call("GET", `/analytics/early-warning/students/${tanim.id}`, undefined, "TEACHER")).status, 200);
  const bilkis = all.students.find((s) => s.name === "Bilkis Ara");
  assert.strictEqual((await ctx.call("GET", `/analytics/early-warning/students/${bilkis.studentId}`, undefined, "TEACHER")).status, 404, "not one of hers");
  const staff = await ensureUser("STAFF", ctx.institution);
  void staff;
  assert.strictEqual((await ctx.call("GET", "/analytics/early-warning", undefined, "STAFF")).status, 403);

  // One snapshot per student per day.
  ok(await ctx.call("GET", "/analytics/early-warning"));
  const { rows } = await postgresService.query("SELECT COUNT(*) AS n FROM risk_snapshots WHERE institution_id = $1", [ctx.institution]);
  assert.strictEqual(Number(rows[0].n), 3);
  const history = ok(await ctx.call("GET", `/analytics/early-warning/students/${tanim.id}`));
  assert.deepStrictEqual([history.length, history[0].level], [1, "HIGH"]);

  // Without the attendance module, attendance is not known (not counted as good).
  await postgresService.query("DELETE FROM erp_tenant_modules WHERE tenant_id = $1 AND module_id = 'attendance'", [ctx.institution]);
  const noAttendance = ok(await ctx.call("GET", "/analytics/early-warning"));
  assert.strictEqual(noAttendance.students.find((s) => s.name === "Tanim Hasan").indicators.attendance, null);
}));

test("teacher need: an authority's forecast uses institutions sharing enrolment and staff", live(async () => {
  const tag = Math.random().toString(36).slice(2, 6);
  const office = tenant();
  await ensureUser("ADMIN", office.institution);
  await postgresService.query("UPDATE erp_tenants SET type = 'District Education Office', name = $2 WHERE id = $1", [office.institution, `DEO ${tag}`]);
  ok(await office.call("PUT", "/institution/profile", { division: "Rangpur", district: "Kurigram" }));
  const schools = [];
  for (const [name, upazila, shares] of [[`Rowmari ${tag}`, "Rowmari", ["ENROLMENT", "STAFF"]], [`Ulipur ${tag}`, "Ulipur", ["ENROLMENT"]]]) {
    const s = tenant();
    await ensureUser("ADMIN", s.institution);
    await postgresService.query("UPDATE erp_tenants SET type = 'School', name = $2 WHERE id = $1", [s.institution, name]);
    ok(await s.call("PUT", "/institution/profile", { division: "Rangpur", district: "Kurigram", upazila, teachersReported: 2 }));
    const x = Math.random().toString(36).slice(2, 6).toUpperCase();
    const dept = ok(await s.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
    const program = ok(await s.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
    for (let k = 0; k < 4; k += 1) ok(await s.call("POST", "/students", { fullName: `Pupil ${k}`, programId: program.id }), 201);
    schools.push({ s, shares });
  }
  // One of Rowmari's four left this year.
  await postgresService.query("UPDATE acad_students SET status = 'DROPPED' WHERE id = (SELECT id FROM acad_students WHERE institution_id = $1 LIMIT 1)", [schools[0].s.institution]);
  ok(await office.call("POST", "/oversight/requests", { institutionIds: schools.map((x) => x.s.institution), shares: ["ENROLMENT", "STAFF"] }), 201);
  for (const { s, shares } of schools) {
    const link = ok(await s.call("GET", "/institution/authorities")).links[0];
    ok(await s.call("POST", `/institution/authorities/${link.id}/accept`, { shares }));
  }
  const before = ai.calls.length;
  const view = ok(await office.call("GET", "/oversight/forecast/teachers?ratio=5&years=2"));
  assert.deepStrictEqual([view.included, view.left, view.groupBy, view.ratio, view.years], [1, 1, "Upazila", 5, 2], "Ulipur shares no staff, so it is left out");
  const sent = ai.calls.slice(before).find((c) => c.path.endsWith("/forecast/teacher-need")).body;
  assert.deepStrictEqual(sent.institutions.map((i) => [i.students, i.teachers, i.admitted12m, i.left12m]), [[3, 2, 4, 1]], "teachers from the profile when there are no teacher records");
  assert.deepStrictEqual(view.groups.map((g) => [g.name, g.years[0].needed, g.years[0].shortage]), [["Rowmari", 1, 0]], "3 students at 5 per teacher need 1; it has 2");
  assert.strictEqual((await schools[0].s.call("GET", "/oversight/forecast/teachers")).status, 403);
}));
