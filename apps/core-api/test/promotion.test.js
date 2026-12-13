// Needs PostgreSQL. Module 03, phase 2: promotion by the institution's rules, a class-wise history
// that keeps each term's results, results that survive promotion, graduation and re-admission.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { suggest } = require("../dist/modules/academics/promotion.service");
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

const tenant = () => {
  const client = createClient(() => baseUrl);
  clients.push(client);
  return client;
};
const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};
const day = (offset) => new Date(Date.now() + 6 * 3600000 + offset * 86400000).toISOString().slice(0, 10);

// A two-class program: class 1 this session, class 2 and a class 1 repeat section next session.
const school = async (ctx) => {
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "School" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Primary", departmentId: dept.id, termCount: 2, termLabel: "Class" }), 201);
  const now = ok(await ctx.call("POST", "/academics/sessions", { name: `2026-${x}`, startsOn: day(-200), endsOn: day(10), isCurrent: true }), 201);
  const next = ok(await ctx.call("POST", "/academics/sessions", { name: `2027-${x}`, startsOn: day(11), endsOn: day(370) }), 201);
  const one = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: now.id, termNo: 1, name: "A", capacity: 10 }), 201);
  const two = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: next.id, termNo: 2, name: "A", capacity: 10 }), 201);
  const repeat = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: next.id, termNo: 1, name: "A", capacity: 10 }), 201);
  const math = ok(await ctx.call("POST", "/academics/courses", { code: `M${x}`, title: "Mathematics", departmentId: dept.id, credits: 3 }), 201);
  const english = ok(await ctx.call("POST", "/academics/courses", { code: `E${x}`, title: "English", departmentId: dept.id, credits: 3 }), 201);
  const classes = [
    ok(await ctx.call("POST", "/academics/classes", { courseId: math.id, sectionId: one.id }), 201),
    ok(await ctx.call("POST", "/academics/classes", { courseId: english.id, sectionId: one.id }), 201),
  ];
  const exam = ok(await ctx.call("POST", "/exams", { sessionId: now.id, name: "Annual", weight: 100 }), 201);
  return { program, now, next, one, two, repeat, classes, exam, math, english };
};

const admit = async (ctx, s, name, roll) => ok(await ctx.call("POST", "/students", { fullName: name, programId: s.program.id, sectionId: s.one.id, rollNo: roll }), 201);

// Marks per class in student order, then lock and publish.
const results = async (ctx, s, students, marks) => {
  for (const [index, klass] of s.classes.entries()) {
    const [assessment] = ok(await ctx.call("GET", `/exams/classes/${klass.id}/assessments`)).assessments;
    ok(await ctx.call("PUT", `/exams/assessments/${assessment.id}/marks`, { marks: students.map((student, at) => ({ studentId: student.id, marks: marks[at][index] })) }));
    ok(await ctx.call("POST", `/exams/assessments/${assessment.id}/lock`));
  }
};
const publish = async (ctx, s) => {
  for (const klass of s.classes) ok(await ctx.call("POST", `/exams/classes/${klass.id}/publish`));
};

test("the rules suggest promoted, on condition, detained and graduated", () => {
  const rule = { minAttendance: 75, minGpa: 2, maxFailedToPromote: 0, maxFailedConditional: 1 };
  const record = (failed, gpa, attendancePercent = 90, missing = 0) => ({ failed, gpa, attendancePercent, missing, courses: [] });
  assert.strictEqual(suggest(rule, record(0, 3.5), false).outcome, "PROMOTED");
  assert.strictEqual(suggest(rule, record(0, 3.5), true).outcome, "GRADUATED");
  assert.strictEqual(suggest(rule, record(1, 2.5), false).outcome, "CONDITIONAL");
  assert.strictEqual(suggest(rule, record(1, 2.5), true).outcome, "DETAINED", "no graduating with a failed course");
  assert.strictEqual(suggest(rule, record(2, 2.5), false).outcome, "DETAINED");
  assert.strictEqual(suggest(rule, record(0, 1.5), false).outcome, "DETAINED", "GPA floor");
  assert.match(suggest(rule, record(0, 4, 60), false).reasons[0], /attendance 60% is below 75%/);
  assert.strictEqual(suggest(rule, record(0, 4, 90, 1), false).outcome, null, "incomplete results are not judged");
});

test("promotion follows the rules, keeps each term's results and never loses them", live(async () => {
  const ctx = tenant();
  await ensureUser("TEACHER", ctx.institution);
  const s = await school(ctx);
  const asha = await admit(ctx, s, "Asha Rahman", "1");
  const babu = await admit(ctx, s, "Babu Mia", "2");
  const chayan = await admit(ctx, s, "Chayan Das", "3");
  const dina = await admit(ctx, s, "Dina Akter", "4");
  const all = [asha, babu, chayan, dina];

  // Dina missed most classes.
  for (const [offset, present] of [[-3, false], [-2, false], [-1, true]]) {
    ok(await ctx.call("POST", `/attendance/classes/${s.classes[0].id}`, { heldOn: day(offset), marks: all.map((st) => ({ studentId: st.id, status: st.id === dina.id && !present ? "ABSENT" : "PRESENT" })) }));
  }
  ok(await ctx.call("PUT", "/promotions/rules", { minAttendance: 75, maxFailedToPromote: 0, maxFailedConditional: 1 }));
  assert.strictEqual((await ctx.call("PUT", "/promotions/rules", { maxFailedToPromote: 2, maxFailedConditional: 1 })).status, 400);
  assert.strictEqual((await ctx.call("PUT", "/promotions/rules", { minAttendance: 50 }, "TEACHER")).status, 403);

  await results(ctx, s, all, [[85, 78], [70, 30], [20, 25], [90, 88]]);
  let preview = ok(await ctx.call("GET", `/promotions/sections/${s.one.id}`));
  assert.match(preview.blocked, /Publish the results/);
  assert.strictEqual((await ctx.call("POST", `/promotions/sections/${s.one.id}/apply`, { decisions: [{ studentId: asha.id, outcome: "PROMOTED" }], promoteToSectionId: s.two.id })).status, 409);
  await publish(ctx, s);

  preview = ok(await ctx.call("GET", `/promotions/sections/${s.one.id}`));
  assert.strictEqual(preview.blocked, null);
  assert.deepStrictEqual(preview.students.map((st) => [st.fullName, st.suggested]), [
    ["Asha Rahman", "PROMOTED"], ["Babu Mia", "CONDITIONAL"], ["Chayan Das", "DETAINED"], ["Dina Akter", "DETAINED"],
  ]);
  assert.deepStrictEqual(preview.promoteTo.map((o) => o.id), [s.two.id]);
  assert.deepStrictEqual(preview.repeatIn.map((o) => o.id), [s.repeat.id]);
  assert.strictEqual(preview.students[0].gpa, 3.88);
  assert.strictEqual(preview.students[3].attendancePercent, 33.33);

  // Overriding a suggestion needs a reason; a condition must be written down.
  const decisions = [
    { studentId: asha.id, outcome: "PROMOTED" },
    { studentId: babu.id, outcome: "CONDITIONAL", note: "Clear English in the supplementary exam" },
    { studentId: chayan.id, outcome: "DETAINED" },
    { studentId: dina.id, outcome: "PROMOTED" },
  ];
  const noReason = await ctx.call("POST", `/promotions/sections/${s.one.id}/apply`, { decisions, promoteToSectionId: s.two.id, repeatSectionId: s.repeat.id });
  assert.strictEqual(noReason.status, 400);
  assert.match(noReason.error, /Give a reason for Dina Akter/);
  assert.strictEqual((await ctx.call("POST", `/promotions/sections/${s.one.id}/apply`, { decisions: [{ studentId: asha.id, outcome: "GRADUATED" }] })).status, 400, "class 1 of 2 cannot graduate");
  decisions[3].note = "Was in hospital; medical certificate seen";
  const done = ok(await ctx.call("POST", `/promotions/sections/${s.one.id}/apply`, { decisions, promoteToSectionId: s.two.id, repeatSectionId: s.repeat.id }));
  assert.deepStrictEqual([done.promoted, done.conditional, done.detained, done.graduated], [2, 1, 1, 0]);

  // New sections, rolls by result: Dina (GPA 4.00), Asha (3.88), Babu; Chayan is alone in the repeat section.
  const now = async (st) => ok(await ctx.call("GET", `/students/${st.id}`));
  const [a, b, c, d] = [await now(asha), await now(babu), await now(chayan), await now(dina)];
  assert.deepStrictEqual([a.student.sectionId, b.student.sectionId, c.student.sectionId, d.student.sectionId], [s.two.id, s.two.id, s.repeat.id, s.two.id]);
  assert.deepStrictEqual([a.student.rollNo, d.student.rollNo, b.student.rollNo, c.student.rollNo], ["2", "1", "3", "1"]);

  // The closed term keeps its results; the new one is open.
  const history = a.enrollmentHistory;
  assert.deepStrictEqual(history.map((t) => [t.term, t.outcome, t.howStarted]), [["Class 1", "PROMOTED", "ADMITTED"], ["Class 2", "IN_PROGRESS", "PROMOTED"]]);
  assert.strictEqual(history[0].gpa, 3.88);
  assert.strictEqual(history[0].rollNo, "1");
  assert.deepStrictEqual(history[0].results.map((r) => [r.courseTitle, r.letter]), [["English", "A"], ["Mathematics", "A+"]]);
  assert.match(b.enrollmentHistory[1].note, /Condition: Clear English/);
  assert.strictEqual(c.enrollmentHistory[1].howStarted, "REPEATING");
  assert.ok(a.history.some((e) => e.action === "PROMOTED"));

  // Results are not lost when the student leaves the section.
  assert.strictEqual(a.transcript.terms.length, 1);
  assert.strictEqual(a.transcript.cgpa, 3.88);
  const classResults = ok(await ctx.call("GET", `/exams/classes/${s.classes[0].id}/results`));
  assert.deepStrictEqual(classResults.results.map((r) => r.fullName).sort(), ["Asha Rahman", "Babu Mia", "Chayan Das", "Dina Akter"]);
  assert.strictEqual(ok(await ctx.call("GET", `/promotions/sections/${s.one.id}`)).students.length, 0, "nobody left to decide");
}));

test("the last class graduates; graduates become alumni; leaving and re-admission keep the history", live(async () => {
  const ctx = tenant();
  const s = await school(ctx);
  // Start them in class 2 (the last), with results there.
  const english = s.english;
  const last = ok(await ctx.call("POST", "/academics/sections", { programId: s.program.id, sessionId: s.now.id, termNo: 2, name: "B", capacity: 10 }), 201);
  const klass = ok(await ctx.call("POST", "/academics/classes", { courseId: english.id, sectionId: last.id }), 201);
  const rima = ok(await ctx.call("POST", "/students", { fullName: "Rima Sultana", programId: s.program.id, sectionId: last.id }), 201);
  const sumon = ok(await ctx.call("POST", "/students", { fullName: "Sumon Ali", programId: s.program.id, sectionId: last.id }), 201);
  const [assessment] = ok(await ctx.call("GET", `/exams/classes/${klass.id}/assessments`)).assessments;
  ok(await ctx.call("PUT", `/exams/assessments/${assessment.id}/marks`, { marks: [{ studentId: rima.id, marks: 72 }, { studentId: sumon.id, marks: 64 }] }));
  ok(await ctx.call("POST", `/exams/assessments/${assessment.id}/lock`));
  ok(await ctx.call("POST", `/exams/classes/${klass.id}/publish`));

  const preview = ok(await ctx.call("GET", `/promotions/sections/${last.id}`));
  assert.strictEqual(preview.section.isFinalTerm, true);
  assert.deepStrictEqual(preview.students.map((st) => st.suggested), ["GRADUATED", "GRADUATED"]);
  assert.strictEqual((await ctx.call("POST", `/promotions/sections/${last.id}/apply`, { decisions: [{ studentId: rima.id, outcome: "PROMOTED", note: "x" }] })).status, 400, "nothing after the last class");
  ok(await ctx.call("POST", `/promotions/sections/${last.id}/apply`, { decisions: [{ studentId: rima.id, outcome: "GRADUATED" }] }));
  let r = ok(await ctx.call("GET", `/students/${rima.id}`));
  assert.strictEqual(r.student.status, "GRADUATED");
  assert.deepStrictEqual(r.enrollmentHistory.map((t) => t.outcome), ["GRADUATED"]);
  assert.strictEqual(r.transcript.cgpa, 3.5, "a graduate keeps the transcript");

  assert.strictEqual((await ctx.call("POST", `/students/${sumon.id}/status`, { status: "ALUMNI", reason: "x" })).status, 409, "only graduates become alumni");
  ok(await ctx.call("POST", `/students/${rima.id}/status`, { status: "ALUMNI", reason: "Class of 2026" }));
  assert.strictEqual(ok(await ctx.call("GET", `/students/${rima.id}`)).student.status, "ALUMNI");

  // Sumon leaves, then is re-admitted into another section: two placements, nothing overwritten.
  ok(await ctx.call("POST", `/students/${sumon.id}/status`, { status: "DROPPED", reason: "Family moved" }));
  let h = ok(await ctx.call("GET", `/students/${sumon.id}`)).enrollmentHistory;
  assert.deepStrictEqual(h.map((t) => [t.outcome, t.gpa]), [["LEFT", 3]]);
  ok(await ctx.call("POST", `/students/${sumon.id}/status`, { status: "ACTIVE", reason: "Family came back", sectionId: s.one.id }));
  r = ok(await ctx.call("GET", `/students/${sumon.id}`));
  assert.strictEqual(r.student.sectionId, s.one.id);
  assert.deepStrictEqual(r.enrollmentHistory.map((t) => [t.term, t.outcome, t.howStarted]), [["Class 2", "LEFT", "ADMITTED"], ["Class 1", "IN_PROGRESS", "READMITTED"]]);
  assert.ok(r.history.some((e) => e.action === "READMITTED"));

  // Moving section while enrolled is recorded too.
  ok(await ctx.call("PUT", `/students/${sumon.id}`, { sectionId: s.repeat.id }));
  h = ok(await ctx.call("GET", `/students/${sumon.id}`)).enrollmentHistory;
  assert.deepStrictEqual(h.map((t) => t.outcome), ["LEFT", "MOVED", "IN_PROGRESS"]);
}));
