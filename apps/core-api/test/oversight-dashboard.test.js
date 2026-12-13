// Needs PostgreSQL. An authority's dashboard: totals across linked institutions, made only from what
// each one shares, grouped by area. A figure an institution does not share is left out, not guessed.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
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

const subscriber = async (type, name, place) => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  await postgresService.query("UPDATE erp_tenants SET type = $2, name = $3 WHERE id = $1", [ctx.institution, type, name]);
  if (place) ok(await ctx.call("PUT", "/institution/profile", place));
  return ctx;
};

// A school with a class, students (by gender), a month of attendance, a dropped student and published results.
const school = async (ctx, people) => {
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "Science" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: "2026-01-01", endsOn: "2026-12-31", isCurrent: true }), 201);
  const section = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 8, name: "A", capacity: 40 }), 201);
  const teacher = ok(await ctx.call("POST", "/teachers", { employeeNo: `T${x}`, fullName: "Shirin Akter", departmentId: dept.id }), 201);
  const course = ok(await ctx.call("POST", "/academics/courses", { code: `BIO${x}`, title: "Biology", departmentId: dept.id, credits: 3 }), 201);
  const klass = ok(await ctx.call("POST", "/academics/classes", { courseId: course.id, sectionId: section.id, teacherId: teacher.id }), 201);
  const students = [];
  for (const [name, gender, status] of people) {
    const s = ok(await ctx.call("POST", "/students", { fullName: name, programId: program.id, sectionId: section.id }), 201);
    await postgresService.query("UPDATE acad_students SET gender = $2, status = $3 WHERE id = $1", [s.id, gender, status]);
    students.push(s);
  }
  return { session, klass, students };
};

test("a ministry sees totals by division and by urban/rural, only from what each school shares", live(async () => {
  const tag = Math.random().toString(36).slice(2, 6);
  const ministry = await subscriber("Ministry / Directorate", `Ministry ${tag}`, null);
  const rowmari = await subscriber("School", `Rowmari High ${tag}`, { division: "Rangpur", district: "Kurigram", upazila: "Rowmari", area: "REMOTE", classrooms: 2, computers: 0, hasElectricity: true, hasInternet: false });
  const gazipur = await subscriber("School", `Gazipur School ${tag}`, { division: "Dhaka", district: "Gazipur", upazila: "Tongi", area: "URBAN", classrooms: 10 });
  const pending = await subscriber("School", `Pending School ${tag}`, { division: "Sylhet", district: "Sylhet" });

  // Rowmari: Rina and Bilkis (girls), Tanim (boy), and Karim who dropped out.
  const a = await school(rowmari, [["Rina Das", "FEMALE", "ACTIVE"], ["Tanim Hasan", "MALE", "ACTIVE"], ["Bilkis Ara", "FEMALE", "ACTIVE"], ["Karim Mia", "MALE", "DROPPED"]]);
  const [rina, tanim, bilkis] = a.students;
  // Five days of attendance: Tanim came once (at risk), the others every day. 11 of 15 present.
  for (let day = 1; day <= 5; day += 1) {
    const sessionId = randomUUID();
    await postgresService.query(
      "INSERT INTO acad_attendance_sessions (id, institution_id, class_id, held_on, slot, taken_by) VALUES ($1, $2, $3, (NOW() AT TIME ZONE 'Asia/Dhaka')::date - $4::int, '1', 'test')",
      [sessionId, rowmari.institution, a.klass.id, day]);
    for (const [student, status] of [[rina, "PRESENT"], [bilkis, "PRESENT"], [tanim, day === 1 ? "PRESENT" : "ABSENT"]]) {
      await postgresService.query("INSERT INTO acad_attendance_marks (session_id, student_id, status) VALUES ($1, $2, $3)", [sessionId, student.id, status]);
    }
  }
  // Published results: 80, 30 and 50 out of 100; the pass mark is 40, so 2 of 3 pass.
  ok(await rowmari.call("POST", "/exams", { sessionId: a.session.id, name: "Final", weight: 100, defaultMaxMarks: 100 }), 201);
  const { assessments } = ok(await rowmari.call("GET", `/exams/classes/${a.klass.id}/assessments`));
  ok(await rowmari.call("PUT", `/exams/assessments/${assessments[0].id}/marks`, { marks: [{ studentId: rina.id, marks: 80 }, { studentId: tanim.id, marks: 30 }, { studentId: bilkis.id, marks: 50 }] }));
  ok(await rowmari.call("POST", `/exams/assessments/${assessments[0].id}/lock`));
  ok(await rowmari.call("POST", `/exams/classes/${a.klass.id}/publish`));
  // Gazipur: two students; it will share enrolment only.
  await school(gazipur, [["Nadia Islam", "FEMALE", "ACTIVE"], ["Arif Khan", "MALE", "ACTIVE"]]);

  // Links: Rowmari shares everything; Gazipur only enrolment and its profile; the third has not answered.
  ok(await ministry.call("POST", "/oversight/requests", { institutionIds: [rowmari.institution, gazipur.institution, pending.institution],
    shares: ["PROFILE", "ENROLMENT", "ATTENDANCE", "RESULTS", "STAFF", "DROPOUT"] }), 201);
  const accept = async (ctx, shares) => {
    const link = ok(await ctx.call("GET", "/institution/authorities")).links[0];
    ok(await ctx.call("POST", `/institution/authorities/${link.id}/accept`, { shares }));
  };
  await accept(rowmari, ["PROFILE", "ENROLMENT", "ATTENDANCE", "RESULTS", "STAFF", "DROPOUT"]);
  await accept(gazipur, ["PROFILE", "ENROLMENT"]);

  assert.strictEqual((await rowmari.call("GET", "/oversight/dashboard")).status, 403, "a school has no authority dashboard");
  const view = ok(await ministry.call("GET", "/oversight/dashboard"));
  assert.deepStrictEqual([view.level, view.groupBy, view.totals.institutions], ["NATIONAL", "Division", 2], "the unanswered school is not counted");
  const t = view.totals;
  assert.deepStrictEqual([t.students, t.studentsFrom, t.girls, t.girlsShare], [5, 2, 3, 60]);
  assert.deepStrictEqual([t.attendanceRate, t.presentFrom, t.atRisk, t.dropped12m], [73.3, 1, 1, 1], "attendance and dropouts come from Rowmari alone");
  assert.deepStrictEqual([t.passRate, t.passed, t.graded], [66.7, 2, 3]);
  assert.deepStrictEqual([t.teachers, t.teachersFrom, t.studentsPerTeacher], [1, 1, 3], "Gazipur did not share staff, so the ratio uses Rowmari only");
  assert.deepStrictEqual([t.classrooms, t.studentsPerClassroom], [12, 0.4]);
  assert.deepStrictEqual([t.hasElectricityShare, t.hasElectricityFrom], [100, 1]);

  assert.deepStrictEqual(view.groups.map((g) => [g.name, g.institutions, g.students]), [["Dhaka", 1, 2], ["Rangpur", 1, 3]]);
  assert.deepStrictEqual(view.areas.map((g) => [g.name, g.attendanceRate]), [["Urban", null], ["Remote", 73.3]]);
  const gz = view.institutions.find((i) => i.name === `Gazipur School ${tag}`);
  assert.deepStrictEqual([gz.figures.students, gz.figures.attendanceRate, gz.figures.teachers], [2, null, null], "what is not shared stays empty");
  assert.deepStrictEqual(view.shareCounts, { PROFILE: 2, ENROLMENT: 2, ATTENDANCE: 1, RESULTS: 1, STAFF: 1, DROPOUT: 1 });

  // Never a person: no names or student numbers anywhere in the answer.
  const text = JSON.stringify(view);
  for (const person of [rina, tanim, bilkis]) {
    assert.ok(!text.includes(person.fullName) && !text.includes(person.studentNo), `${person.fullName} must not appear`);
  }

  // Filters, and a school that narrows its sharing drops out of those figures at once.
  assert.strictEqual(ok(await ministry.call("GET", "/oversight/dashboard?area=REMOTE")).totals.institutions, 1);
  const link = ok(await rowmari.call("GET", "/institution/authorities")).links[0];
  ok(await rowmari.call("PUT", `/institution/authorities/${link.id}/shares`, { shares: ["PROFILE"] }));
  const after = ok(await ministry.call("GET", "/oversight/dashboard"));
  assert.deepStrictEqual([after.totals.students, after.totals.attendanceRate, after.totals.passRate], [2, null, null]);
}));

test("totals are kept and reused; 'fresh' works them out again; a copy a day is kept", live(async () => {
  const { refreshStaleStats } = require("../dist/modules/oversight/stats.scheduler");
  const tag = Math.random().toString(36).slice(2, 6);
  const ministry = await subscriber("Ministry / Directorate", `Ministry ${tag}`, null);
  const school1 = await subscriber("School", `Kept School ${tag}`, { division: "Khulna", district: "Khulna" });
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await school1.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
  const program = ok(await school1.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  ok(await school1.call("POST", "/students", { fullName: "First Pupil", programId: program.id }), 201);
  ok(await ministry.call("POST", "/oversight/requests", { institutionIds: [school1.institution], shares: ["ENROLMENT"] }), 201);
  const link = ok(await school1.call("GET", "/institution/authorities")).links[0];
  ok(await school1.call("POST", `/institution/authorities/${link.id}/accept`, {}));

  const first = ok(await ministry.call("GET", "/oversight/dashboard"));
  assert.strictEqual(first.totals.students, 1);
  assert.ok(first.statsAsOf, "the view says how old its figures are");
  ok(await school1.call("POST", "/students", { fullName: "Second Pupil", programId: program.id }), 201);
  assert.strictEqual(ok(await ministry.call("GET", "/oversight/dashboard")).totals.students, 1, "kept totals are reused, not counted again");
  assert.strictEqual(ok(await ministry.call("GET", "/oversight/dashboard?fresh=1")).totals.students, 2, "fresh works them out again");
  const { rows } = await postgresService.query("SELECT stats FROM inst_stats_history WHERE institution_id = $1", [school1.institution]);
  assert.deepStrictEqual([rows.length, rows[0].stats.students], [1, 2], "one copy a day, the latest");
  // The background job leaves test institutions to their tests.
  await postgresService.query("UPDATE inst_stats SET computed_at = NOW() - INTERVAL '2 days' WHERE institution_id = $1", [school1.institution]);
  await refreshStaleStats(1000);
  const { rows: kept } = await postgresService.query("SELECT computed_at < NOW() - INTERVAL '1 day' AS old FROM inst_stats WHERE institution_id = $1", [school1.institution]);
  assert.strictEqual(kept[0].old, true);
}));
