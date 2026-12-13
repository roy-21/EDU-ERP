// Needs PostgreSQL. The guardian's view of a child: choosing among several children, subjects with
// teachers, results against the class (only locked or published marks), what to work on, the
// weekly class routine, and a month of attendance with leave, holidays and off days.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("../dist/app");
const { config } = require("../dist/config/environment");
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

const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: "2026-01-01", endsOn: "2026-12-31", isCurrent: true }), 201);
  const a = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 7, name: "A", capacity: 40 }), 201);
  const b = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 7, name: "B", capacity: 40 }), 201);
  const shirin = ok(await ctx.call("POST", "/teachers", { employeeNo: `T1${x}`, fullName: "Shirin Akter", departmentId: dept.id, designation: "Senior Teacher" }), 201);
  const karim = ok(await ctx.call("POST", "/teachers", { employeeNo: `T2${x}`, fullName: "Abdul Karim", departmentId: dept.id }), 201);
  const bangla = ok(await ctx.call("POST", "/academics/courses", { code: `BAN${x}`, title: "Bangla", departmentId: dept.id, credits: 3 }), 201);
  const math = ok(await ctx.call("POST", "/academics/courses", { code: `MAT${x}`, title: "Mathematics", departmentId: dept.id, credits: 3 }), 201);
  const banglaA = ok(await ctx.call("POST", "/academics/classes", { courseId: bangla.id, sectionId: a.id, teacherId: shirin.id }), 201);
  const mathA = ok(await ctx.call("POST", "/academics/classes", { courseId: math.id, sectionId: a.id, teacherId: karim.id }), 201);
  const mathB = ok(await ctx.call("POST", "/academics/classes", { courseId: math.id, sectionId: b.id, teacherId: karim.id }), 201);
  await ctx.call("PUT", `/academics/sections/${a.id}`, { classTeacherId: shirin.id });
  const rina = ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id, sectionId: a.id, guardian: { name: "Mina Das", email: "mina.das@example.com", relationship: "Mother" } }), 201);
  const tanim = ok(await ctx.call("POST", "/students", { fullName: "Tanim Das", programId: program.id, sectionId: a.id, guardian: { name: "Mina Das", email: "mina.das@example.com", relationship: "Mother" } }), 201);
  const other = ok(await ctx.call("POST", "/students", { fullName: "Bilkis Ara", programId: program.id, sectionId: b.id }), 201);
  // One guardian for Rina and Tanim.
  ok(await ctx.call("POST", `/students/${rina.id}/guardian-account`), 201);
  await ctx.call("POST", `/students/${tanim.id}/guardian-account`);
  const guardianId = (await postgresService.query("SELECT guardian_user_id FROM erp_guardian_links WHERE institution_id = $1 AND student_id = $2", [ctx.institution, rina.studentNo])).rows[0].guardian_user_id;
  await postgresService.query("UPDATE erp_users SET must_change_password = FALSE, password_changed_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [guardianId]);
  const token = jwt.sign({ userId: guardianId, institutionId: ctx.institution, role: "GUARDIAN", email: "guardian@example.com" }, config.jwtSecret);
  const guardian = async (method, path, body) => {
    const res = await fetch(`${baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    return { status: res.status, data: json.data, error: json.error };
  };
  const teacherUser = await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'TEACHER', linked_id = $2 WHERE id = $1", [teacherUser, shirin.employeeNo]);
  return { ctx, session, a, b, shirin, karim, banglaA, mathA, mathB, rina, tanim, other, guardian, teach: (m, p, body) => ctx.call(m, p, body, "TEACHER") };
};

test("guardian: choosing a child, the class routine with clash checks, and the academic calendar", live(async () => {
  const { ctx, a, b, banglaA, mathA, mathB, rina, tanim, other, guardian, teach } = await school();

  // Two children on one account; another student's records are refused.
  const me = ok(await guardian("GET", "/portal/me"));
  assert.deepStrictEqual(me.wards.map((w) => w.name).sort(), ["Rina Das", "Tanim Das"]);
  assert.strictEqual((await guardian("GET", `/portal/overview?student=${other.studentNo}`)).status, 404);

  // The routine: classes and a break; overlaps and a teacher in two places are refused.
  assert.strictEqual((await teach("PUT", `/schedule/routine/sections/${a.id}`, { slots: [] })).status, 403, "teachers read, admins set");
  const week = [
    { weekday: 0, startsAt: "09:00", endsAt: "09:45", classId: banglaA.id, room: "101" },
    { weekday: 0, startsAt: "09:45", endsAt: "10:30", classId: mathA.id, room: "101" },
    { weekday: 0, startsAt: "10:30", endsAt: "10:50", label: "Tiffin break" },
    { weekday: 1, startsAt: "9:00", endsAt: "09:45", classId: mathA.id },
  ];
  assert.strictEqual((await ctx.call("PUT", `/schedule/routine/sections/${a.id}`, { slots: [...week, { weekday: 0, startsAt: "09:30", endsAt: "10:00", label: "Assembly" }] })).status, 409, "overlap");
  assert.strictEqual((await ctx.call("PUT", `/schedule/routine/sections/${a.id}`, { slots: [{ weekday: 0, startsAt: "09:00", endsAt: "09:45", classId: mathB.id }] })).status, 400, "not this section's class");
  assert.strictEqual((await ctx.call("PUT", `/schedule/routine/sections/${a.id}`, { slots: [{ weekday: 0, startsAt: "11:00", endsAt: "10:00", label: "x" }] })).status, 400);
  const saved = ok(await ctx.call("PUT", `/schedule/routine/sections/${a.id}`, { slots: week }));
  assert.deepStrictEqual(saved.slots.map((s) => [s.day, s.startsAt, s.courseTitle || s.label, s.teacherName]), [
    ["Sunday", "09:00", "Bangla", "Shirin Akter"], ["Sunday", "09:45", "Mathematics", "Abdul Karim"], ["Sunday", "10:30", "Tiffin break", null], ["Monday", "09:00", "Mathematics", "Abdul Karim"]]);
  const clash = await ctx.call("PUT", `/schedule/routine/sections/${b.id}`, { slots: [{ weekday: 0, startsAt: "10:00", endsAt: "10:40", classId: mathB.id }] });
  assert.strictEqual(clash.status, 409);
  assert.match(clash.error, /Abdul Karim already teaches/);
  ok(await ctx.call("PUT", `/schedule/routine/sections/${b.id}`, { slots: [{ weekday: 0, startsAt: "10:30", endsAt: "11:10", classId: mathB.id }] }));
  assert.strictEqual(ok(await teach("GET", `/schedule/routine/sections/${a.id}`)).slots.length, 4);
  assert.deepStrictEqual(ok(await teach("GET", "/schedule/routine/mine")).slots.map((s) => s.courseTitle), ["Bangla"], "the teacher's own week");

  // The guardian sees the child's routine.
  const routine = ok(await guardian("GET", `/portal/routine?student=${tanim.studentNo}`));
  assert.deepStrictEqual([routine.slots.length, routine.slots[0].room, routine.weeklyOff], [4, "101", [5]]);

  // The calendar: holidays and the weekly off days.
  assert.strictEqual((await teach("POST", "/schedule/calendar", { startsOn: "2026-11-10", title: "x" })).status, 403);
  const holiday = ok(await ctx.call("POST", "/schedule/calendar", { kind: "HOLIDAY", startsOn: "2026-11-10", title: "Founders' Day" }), 201);
  assert.strictEqual(holiday.endsOn, "2026-11-10");
  ok(await ctx.call("POST", "/schedule/calendar", { kind: "EXAM", startsOn: "2026-11-24", endsOn: "2026-11-26", title: "Half-yearly exams" }), 201);
  assert.strictEqual((await ctx.call("POST", "/schedule/calendar", { startsOn: "2026-11-12", endsOn: "2026-11-11", title: "x" })).status, 400);
  const listed = ok(await teach("GET", "/schedule/calendar?from=2026-11-01&to=2026-11-30"));
  assert.deepStrictEqual(listed.days.map((d) => d.title), ["Founders' Day", "Half-yearly exams"]);
  assert.strictEqual((await ctx.call("PUT", "/schedule/calendar/weekly-off", { weeklyOff: [7] })).status, 400);
  assert.deepStrictEqual(ok(await ctx.call("PUT", "/schedule/calendar/weekly-off", { weeklyOff: [6, 5] })).weeklyOff, [5, 6]);
  assert.ok(rina);
}));

test("guardian: subjects with teachers, results against the class, what to work on, and attendance day by day", live(async () => {
  const { ctx, session, banglaA, mathA, rina, tanim, guardian } = await school();
  const asRina = (path) => guardian("GET", `${path}${path.includes("?") ? "&" : "?"}student=${rina.studentNo}`);

  // Attendance in November 2026 (1 Nov is a Sunday).
  const take = (klass, heldOn, rinaStatus, slot = "1") => ctx.call("POST", `/attendance/classes/${klass.id}`, {
    heldOn, slot, marks: [{ studentId: rina.id, status: rinaStatus }, { studentId: tanim.id, status: "PRESENT" }] });
  await postgresService.query(
    `INSERT INTO student_leaves (id, institution_id, student_no, student_name, applied_by_user, applied_by_role, leave_type, from_date, to_date, days, reason, status, approved_from, approved_to)
     VALUES ($1, $2, $3, 'Rina Das', 'x', 'GUARDIAN', 'SICK', '2026-11-04', '2026-11-05', 2, 'Fever', 'APPROVED', '2026-11-04', '2026-11-05')`,
    [`lv-${Date.now()}`, ctx.institution, rina.studentNo]);
  ok(await take(banglaA, "2026-11-01", "PRESENT"));
  ok(await take(banglaA, "2026-11-02", "ABSENT"));
  ok(await take(mathA, "2026-11-02", "PRESENT"));
  ok(await take(banglaA, "2026-11-03", "LATE"));
  ok(await take(banglaA, "2026-11-04", "ABSENT")); // on approved leave: excused
  ok(await take(mathA, "2026-11-08", "ABSENT"));
  ok(await take(mathA, "2026-11-09", "ABSENT"));
  ok(await ctx.call("POST", "/schedule/calendar", { kind: "HOLIDAY", startsOn: "2026-11-10", title: "Founders' Day" }), 201);

  const month = ok(await asRina("/portal/attendance/calendar?month=2026-11"));
  const day = (d) => month.days.find((x) => x.date === `2026-11-${d}`);
  assert.deepStrictEqual(["01", "02", "03", "04", "05", "06", "07", "10", "11"].map((d) => day(d).status),
    ["PRESENT", "PARTIAL", "LATE", "LEAVE", "LEAVE", "OFF", "NO_CLASS", "HOLIDAY", "NO_CLASS"]);
  assert.strictEqual(day("10").holiday, "Founders' Day");
  assert.deepStrictEqual(day("02").sessions.map((s) => [s.courseTitle, s.status]), [["Bangla", "ABSENT"], ["Mathematics", "PRESENT"]]);
  assert.strictEqual(day("04").sessions[0].status, "EXCUSED", "absent on approved leave is excused");
  assert.deepStrictEqual([month.totals.classDays, month.totals.absentDays, month.totals.partialDays, month.totals.leaveDays, month.totals.holidays], [6, 2, 1, 2, 1]);

  // Exams: class test and midterm locked; the final is not locked, so it is not shown.
  const exam = async (name, weight) => ok(await ctx.call("POST", "/exams", { sessionId: session.id, name, weight }), 201);
  await exam("Class Test 1", 10);
  await exam("Midterm", 30);
  await exam("Final", 60);
  const assessment = async (klass, name) => ok(await ctx.call("GET", `/exams/classes/${klass.id}/assessments`)).assessments.find((x) => x.examName === name);
  const marks = async (klass, name, rinaMarks, tanimMarks, max, lock = true) => {
    const item = await assessment(klass, name);
    ok(await ctx.call("PUT", `/exams/assessments/${item.id}/marks`, { maxMarks: max, marks: [{ studentId: rina.id, marks: rinaMarks }, { studentId: tanim.id, marks: tanimMarks }] }));
    if (lock) ok(await ctx.call("POST", `/exams/assessments/${item.id}/lock`));
  };
  await marks(banglaA, "Class Test 1", 18, 10, 20);
  await marks(banglaA, "Midterm", 60, 80, 100);
  await marks(mathA, "Class Test 1", 6, 14, 20);
  await marks(mathA, "Midterm", 70, 75, 100);
  await marks(mathA, "Final", 10, 90, 100, false);

  // A published assignment past its due date that Rina did not hand in.
  await postgresService.query(
    `INSERT INTO lms_assignments (id, institution_id, class_id, title, submission_type, max_marks, due_at, status) VALUES ($1, $2, $3, 'Fractions worksheet', 'TEXT', 10, NOW() - INTERVAL '2 days', 'PUBLISHED')`,
    [`as-${Date.now()}`, ctx.institution, mathA.id]);

  const view = ok(await asRina("/portal/overview"));
  assert.deepStrictEqual([view.student.name, view.student.classTeacher?.name, view.passMarks], ["Rina Das", "Shirin Akter", 40]);
  const bangla = view.subjects.find((s) => s.courseTitle === "Bangla");
  const math = view.subjects.find((s) => s.courseTitle === "Mathematics");
  assert.deepStrictEqual([bangla.teacher.name, bangla.teacher.designation, math.teacher.name], ["Shirin Akter", "Senior Teacher", "Abdul Karim"]);
  assert.deepStrictEqual(bangla.exams.map((e) => [e.name, e.percent, e.classAverage, e.classBest, e.position]), [["Class Test 1", 90, 70, 90, 1], ["Midterm", 60, 70, 80, 2]]);
  assert.deepStrictEqual(math.exams.map((e) => e.name), ["Class Test 1", "Midterm"], "unlocked marks stay hidden");
  assert.deepStrictEqual([bangla.attendance.present, bangla.attendance.late, bangla.attendance.absent, bangla.attendance.excused, bangla.attendance.percent], [1, 1, 1, 1, 66.7]);
  assert.deepStrictEqual([math.missingAssignments, math.assignments[0].title], [1, "Fractions worksheet"]);

  const said = view.improve.map((p) => p.text);
  assert.ok(said.some((t) => t === "Scored 30% in the Class Test 1 of Mathematics; the pass mark is 40%."), said.join(" | "));
  assert.ok(said.some((t) => t === "Bangla fell from 90% (Class Test 1) to 60% (Midterm)."));
  assert.ok(said.some((t) => t.startsWith("1 assignment in Mathematics not handed in: Fractions worksheet")));
  assert.ok(said.some((t) => t.startsWith("Attendance in Mathematics is 33.3%")));
  assert.ok(said.some((t) => t.startsWith("Overall attendance is 50%")));
  assert.strictEqual(view.improve[0].level, "HIGH");
  assert.ok(!said.some((t) => t.includes("Final")));

  // Tanim's view is his own; the student sees the same view of themself.
  const tanimView = ok(await guardian("GET", `/portal/overview?student=${tanim.studentNo}`));
  assert.strictEqual(tanimView.subjects.find((s) => s.courseTitle === "Bangla").exams[1].percent, 80);
  assert.ok(tanimView.strengths.some((p) => p.text.startsWith("Excellent attendance") || p.text.startsWith("Strong in")));
  const studentUser = await ensureUser("STUDENT", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2 WHERE id = $1", [studentUser, rina.studentNo]);
  assert.strictEqual(ok(await ctx.call("GET", "/portal/overview", null, "STUDENT")).student.name, "Rina Das");
}));
