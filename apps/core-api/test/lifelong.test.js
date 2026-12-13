// Needs PostgreSQL. Module 03, phase 4: the lifelong record across institutions (classes with rank,
// performance over time, subjects, monthly attendance, fees and payments) and the health record
// with its permission, emergency card and log.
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
  process.env.VOICE_API_URL = "http://127.0.0.1:9/api/v1";
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await new Promise((resolve) => server.close(resolve));
  setTimeout(() => process.exit(), 200).unref();
});

const tenant = async (name) => {
  const client = createClient(() => baseUrl);
  clients.push(client);
  await ensureUser("ADMIN", client.institution);
  await postgresService.query("UPDATE erp_tenants SET name = $2 WHERE id = $1", [client.institution, name]);
  return client;
};
const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};
const day = (offset) => new Date(Date.now() + 6 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
const digits = (n) => Array.from({ length: n }, (_, i) => (i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10))).join("");

// A section with Mathematics and English, an annual exam, and a second section for the next class.
const school = async (ctx, termNo = 1) => {
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "School" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Primary", departmentId: dept.id, termCount: 5, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: day(-200), endsOn: day(10), isCurrent: true }), 201);
  const section = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo, name: "A", capacity: 30 }), 201);
  const next = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: termNo + 1, name: "A", capacity: 30 }), 201);
  const classes = [];
  for (const title of ["Mathematics", "English"]) {
    const course = ok(await ctx.call("POST", "/academics/courses", { code: `${title.slice(0, 3).toUpperCase()}${x}`, title, departmentId: dept.id, credits: 3 }), 201);
    classes.push(ok(await ctx.call("POST", "/academics/classes", { courseId: course.id, sectionId: section.id }), 201));
  }
  ok(await ctx.call("POST", "/exams", { sessionId: session.id, name: "Annual", weight: 100 }), 201);
  return { program, section, next, classes };
};
const marks = async (ctx, s, students, table, publish = true) => {
  for (const [index, klass] of s.classes.entries()) {
    const [assessment] = ok(await ctx.call("GET", `/exams/classes/${klass.id}/assessments`)).assessments;
    ok(await ctx.call("PUT", `/exams/assessments/${assessment.id}/marks`, { marks: students.map((st, at) => ({ studentId: st.id, marks: table[at][index] })) }));
    ok(await ctx.call("POST", `/exams/assessments/${assessment.id}/lock`));
    if (publish) ok(await ctx.call("POST", `/exams/classes/${klass.id}/publish`));
  }
};

test("the health record needs its permission; others see the emergency card; every look is logged", live(async () => {
  const ctx = await tenant("Health School");
  await ensureUser("TEACHER", ctx.institution);
  const s = await school(ctx);
  const mim = ok(await ctx.call("POST", "/students", { fullName: "Mim Akter", bloodGroup: "O+", programId: s.program.id, sectionId: s.section.id, emergencyContact: { name: "Rina", phone: "01711000009" } }), 201);

  assert.strictEqual((await ctx.call("PUT", `/students/${mim.id}/health/profile`, { allergies: [] }, "TEACHER")).status, 403);
  assert.strictEqual((await ctx.call("PUT", `/students/${mim.id}/health/profile`, { allergies: [{ name: "" }] })).status, 400);
  ok(await ctx.call("PUT", `/students/${mim.id}/health/profile`, {
    allergies: [{ name: "Peanuts", severity: "SEVERE", reaction: "Swelling, breathing trouble" }], conditions: [{ name: "Asthma", since: "2022" }],
    medications: "Inhaler when needed", emergencyInstructions: "Give the inhaler; call the guardian; hospital if no better in 10 minutes",
  }));
  assert.strictEqual((await ctx.call("POST", `/students/${mim.id}/health/vaccinations`, { vaccine: "MR", givenOn: day(5) })).status, 400, "not in the future");
  const mr = ok(await ctx.call("POST", `/students/${mim.id}/health/vaccinations`, { vaccine: "Measles-Rubella (MR)", dose: "2nd", givenOn: "2024-03-10", givenBy: "EPI centre" }), 201);
  ok(await ctx.call("POST", `/students/${mim.id}/health/vaccinations`, { vaccine: "Typhoid", givenOn: "2025-01-15" }), 201);
  assert.strictEqual((await ctx.call("POST", `/students/${mim.id}/health/checkups`, { checkedOn: day(-1) })).status, 400, "something must be recorded");
  ok(await ctx.call("POST", `/students/${mim.id}/health/checkups`, { checkedOn: day(-1), heightCm: 120, weightKg: 24, vision: "6/6", findings: "Healthy", checkedBy: "Dr. Hasan" }), 201);
  ok(await ctx.call("DELETE", `/students/${mim.id}/health/vaccinations/${mr.id}`));

  const full = ok(await ctx.call("GET", `/students/${mim.id}/lifelong`));
  assert.strictEqual(full.health.profile.allergies[0].reaction, "Swelling, breathing trouble");
  assert.deepStrictEqual(full.health.vaccinations.map((v) => v.vaccine), ["Typhoid"]);
  assert.deepStrictEqual([full.health.checkups[0].bmi, full.health.checkups[0].institution], [16.67, "Health School"]);
  const teacher = ok(await ctx.call("GET", `/students/${mim.id}/lifelong`, undefined, "TEACHER"));
  assert.strictEqual(teacher.health, null, "no health permission");
  assert.deepStrictEqual(teacher.emergency.allergies, [{ name: "Peanuts", severity: "SEVERE" }]);
  assert.deepStrictEqual([teacher.emergency.bloodGroup, teacher.emergency.hasConditions, teacher.emergency.emergencyContact.name], ["O+", true, "Rina"]);
  assert.strictEqual(teacher.finance, null, "no finance permission");
  const events = ok(await ctx.call("GET", `/students/${mim.id}`)).history.map((e) => e.action);
  assert.strictEqual(events.filter((a) => a === "VIEWED_HEALTH").length, 1);
  assert.ok(events.filter((a) => a === "HEALTH_UPDATED").length >= 4);
}));

test("the lifelong record follows the student to a new school: classes, rank, trend, subjects, attendance, fees", live(async () => {
  const first = await tenant("Sunrise High School");
  const second = await tenant("Riverside School");
  const head = await ensureUser("STAFF", first.institution);
  for (const key of ["student.transfer", "student.read"]) await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, $2, 'ALLOW')", [head, key]);
  const a = await school(first);
  const rafi = ok(await first.call("POST", "/students", { fullName: "Rafiul Karim", dateOfBirth: "2016-05-10", gender: "MALE", birthRegNo: digits(17), programId: a.program.id, sectionId: a.section.id }), 201);
  const tina = ok(await first.call("POST", "/students", { fullName: "Tina Roy", programId: a.program.id, sectionId: a.section.id }), 201);
  // Attendance: Rafi late once and absent once.
  for (const [offset, status] of [[-3, "PRESENT"], [-2, "LATE"], [-1, "ABSENT"]]) {
    ok(await first.call("POST", `/attendance/classes/${a.classes[0].id}`, { heldOn: day(offset), marks: [{ studentId: rafi.id, status }, { studentId: tina.id, status: "PRESENT" }] }));
  }
  await marks(first, a, [rafi, tina], [[72, 55], [90, 85]]);
  ok(await first.call("POST", `/promotions/sections/${a.section.id}/apply`, { decisions: [{ studentId: rafi.id, outcome: "PROMOTED" }, { studentId: tina.id, outcome: "PROMOTED" }], promoteToSectionId: a.next.id }));
  // Fees at the first school: billed, part waived, part paid, the rest still owed.
  const invoice = ok(await first.call("POST", "/finance/invoices", { studentId: rafi.id, title: "Class 1 Fees", dueDate: day(10), items: [{ description: "Tuition", amount: 10000 }] }), 201);
  ok(await first.call("POST", `/finance/invoices/${invoice.id}/adjustments`, { kind: "WAIVER", amount: 2000, reason: "Merit scholarship" }), 201);
  ok(await first.call("POST", "/finance/payments", { invoiceId: invoice.id, amount: 5000, method: "BKASH", reference: "TX123" }), 201);

  // Verify, release, code, and join the second school.
  ok(await first.call("POST", `/students/${rafi.id}/verify`, {}));
  const permanentId = ok(await first.call("GET", `/students/${rafi.id}`)).identity.permanentId;
  const app = ok(await first.call("POST", `/students/${rafi.id}/transfer-out`, { reason: "Family moved" }), 201);
  ok(await first.call("POST", `/applications/${app.id}/decide`, { decision: "APPROVE" }, "STAFF"));
  const { code } = ok(await first.call("POST", `/students/${rafi.id}/transfer-code`), 201);
  ok(await second.call("POST", "/registry/access", { permanentId, transferCode: code }));
  const b = await school(second, 2);
  const joined = ok(await second.call("POST", "/students", { permanentId, programId: b.program.id, sectionId: b.section.id }), 201);
  await marks(second, b, [joined], [[80, 70]], false);

  const record = ok(await second.call("GET", `/students/${joined.id}/lifelong`));
  assert.deepStrictEqual(record.enrollments.map((e) => [e.institution, e.status, e.visible]), [["Sunrise High School", "TRANSFERRED", true], ["Riverside School", "ACTIVE", true]]);
  assert.deepStrictEqual(record.terms.map((t) => [t.institution, t.term, t.outcome]), [
    ["Sunrise High School", "Class 1", "PROMOTED"], ["Sunrise High School", "Class 2", "TRANSFERRED"], ["Riverside School", "Class 2", "IN_PROGRESS"],
  ]);
  assert.deepStrictEqual([record.terms[0].gpa, record.terms[0].position, record.terms[0].ranked], [3.13, 2, 2], "second of two in the section");
  assert.strictEqual(record.terms[2].live, true);
  assert.deepStrictEqual(record.performance.trend.map((t) => [t.gpa, t.change]), [[3.13, null], [3.75, 0.62]]);
  assert.deepStrictEqual(record.performance.strengths.map((s) => [s.subject, s.average, s.times]), [["Mathematics", 76, 2], ["English", 62.5, 2]]);
  assert.strictEqual(record.performance.subjects.find((s) => s.subject === "English").trend, 15);
  assert.deepStrictEqual(record.attendance.totals, { present: 1, late: 1, absent: 1, excused: 0, percent: 66.67 });
  assert.deepStrictEqual(record.attendance.recentMissed.map((m) => [m.status, m.institution]), [["ABSENT", "Sunrise High School"], ["LATE", "Sunrise High School"]]);
  // The new school sees its own fees in full; of the first school only what is still owed.
  assert.deepStrictEqual(record.finance.transactions, []);
  assert.deepStrictEqual(record.finance.elsewhereOwed, [{ institution: "Sunrise High School", owed: 3000 }]);
  await ensureUser("TEACHER", second.institution);
  assert.strictEqual(ok(await second.call("GET", `/students/${joined.id}/lifelong`, undefined, "TEACHER")).finance, null, "no finance permission, not even what is owed elsewhere");

  // The student sees every institution's fees and payments in the portal.
  const login = await ensureUser("STUDENT", second.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2 WHERE id = $1", [login, joined.studentNo]);
  const mine = ok(await second.call("GET", "/portal/record", undefined, "STUDENT"));
  assert.deepStrictEqual(mine.finance.transactions.map((t) => [t.kind, t.amount, t.institution]), [
    ["CHARGE", 10000, "Sunrise High School"], ["WAIVER", -2000, "Sunrise High School"], ["PAYMENT", 5000, "Sunrise High School"],
  ]);
  const payment = mine.finance.transactions.find((t) => t.kind === "PAYMENT");
  assert.deepStrictEqual([payment.method, payment.reference, payment.status, Boolean(payment.receipt)], ["BKASH", "TX123", "Paid", true]);
  assert.deepStrictEqual(mine.finance.summary, [{ institution: "Sunrise High School", billed: 10000, waived: 2000, paid: 5000, outstanding: 3000 }]);
  assert.strictEqual(mine.health.profile.allergies.length, 0, "the student sees their own health record");

  // One school at a time: the same views, only that school's part. The school list does not change.
  assert.deepStrictEqual(mine.schools.map((s) => [s.key, s.name, s.current, s.programs.length]), [
    [first.institution, "Sunrise High School", false, 1], [second.institution, "Riverside School", true, 1]]);
  assert.strictEqual(mine.school, null);
  const old = ok(await second.call("GET", `/portal/record?school=${first.institution}`, undefined, "STUDENT"));
  assert.strictEqual(old.school, first.institution);
  assert.deepStrictEqual(old.schools, mine.schools);
  assert.strictEqual(old.enrollments.length, 2, "both schools stay listed to choose from");
  assert.deepStrictEqual(old.terms.map((t) => [t.institution, t.term]), [["Sunrise High School", "Class 1"], ["Sunrise High School", "Class 2"]]);
  assert.deepStrictEqual(old.performance.trend.map((t) => t.gpa), [3.13]);
  assert.deepStrictEqual(old.attendance.totals, { present: 1, late: 1, absent: 1, excused: 0, percent: 66.67 });
  assert.strictEqual(old.finance.summary[0].outstanding, 3000);
  const now = ok(await second.call("GET", `/portal/record?school=${second.institution}`, undefined, "STUDENT"));
  assert.deepStrictEqual(now.terms.map((t) => [t.institution, t.term, t.live]), [["Riverside School", "Class 2", true]]);
  assert.deepStrictEqual(now.attendance.totals.present + now.attendance.totals.absent, 0);
  assert.deepStrictEqual([now.finance.transactions, now.finance.totalOutstanding], [[], 0], "no fees at the new school yet");
  assert.strictEqual((await second.call("GET", "/portal/record?school=test-not-a-school", undefined, "STUDENT")).status, 404);
  // The office of the new school can look at the old school's part too (it has access through the transfer).
  assert.deepStrictEqual(ok(await second.call("GET", `/students/${joined.id}/lifelong?school=${first.institution}`)).terms.length, 2);

  // The health record follows the student; only the current school records in it.
  ok(await second.call("PUT", `/students/${joined.id}/health/profile`, { allergies: [{ name: "Dust", severity: "MILD" }] }));
  assert.match((await first.call("PUT", `/students/${rafi.id}/health/profile`, { allergies: [] })).error, /studies now/);
  assert.deepStrictEqual(ok(await first.call("GET", `/students/${rafi.id}/lifelong`)).health.profile.allergies.map((x) => x.name), ["Dust"]);
}));
