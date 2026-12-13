// Needs PostgreSQL. Module 7, Assignment & LMS: assignments handed in from the portal or on paper,
// late rules and more time, rubric marking, timed quizzes from a question bank, the gradebook sent to
// an exam's marks sheet, and AI help (questions, feedback drafts, similarity) from ai-api through
// core-api. A stand-in ai-api answers here and checks core-api's service token.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { runClassroomAi } = require("../dist/modules/classroom/classroom-ai.service");
const { notifyLms, runLmsAi } = require("../dist/modules/lms/lms-worker.service");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
let ai;
const clients = [];
const TOKEN = "test-ai-token";
const DAY = 86_400_000;
const at = (ms) => new Date(Date.now() + ms).toISOString();
// A 1×1 PNG, as a phone photo of a page would be.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");

const fakeAi = () => {
  const state = { calls: [] };
  state.server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const path = req.url.replace("/api/v1/ai", "");
      state.calls.push({ path, body });
      const reply = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.headers["x-service-token"] !== TOKEN) return reply(401, { detail: "Invalid or missing X-Service-Token" });
      if (path === "/classroom/prepare") {
        const source = body.text || Buffer.from(body.contentBase64, "base64").toString("latin1");
        const chunks = source.split(/\n\n+/).map((content, position) => ({ position, content, embedding: [1, 0, 0.1] }));
        return reply(200, { characters: source.length, pages: 1, scanned: false, embeddingModel: "fake-embed", chunks });
      }
      if (path === "/classroom/embed") return reply(200, { model: "fake-embed", vectors: body.texts.map((t) => (/plants/i.test(t) ? [1, 0, 0] : [0, 1, 0])) });
      if (path === "/classroom/practice") {
        return reply(200, { language: "en", questions: [
          { question: "Where does photosynthesis happen?", options: ["Chloroplast", "Root", "Nucleus", "Stem"], answer: 0, explanation: "In the chloroplast." },
          { question: "What does a plant need for photosynthesis?", options: ["Light", "Salt", "Sand", "Noise"], answer: 0, explanation: "Light." },
        ].slice(0, body.count) });
      }
      if (path === "/lms/feedback") {
        return reply(200, { criteria: (body.rubric || []).map((c) => ({ id: c.id, level: 1, reason: "Mostly right." })), marks: 7.5,
          strengths: ["Clear"], improvements: ["Give an example"], comment: "Good work.", language: "en", model: "fake" });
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

// One class (Biology, section A, taught by the TEACHER account) with Rina and Tanim; Bilkis is in
// section B. The STUDENT account is whichever student studentIs() names.
const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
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
  const bilkis = ok(await ctx.call("POST", "/students", { fullName: "Bilkis Ara", programId: program.id, sectionId: b.id }), 201);
  const teacherUser = await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'TEACHER', linked_id = $2, full_name = 'Shirin Akter' WHERE id = $1", [teacherUser, teacher.employeeNo]);
  const studentUser = await ensureUser("STUDENT", ctx.institution);
  const studentIs = (student) => postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2, full_name = $3 WHERE id = $1", [studentUser, student.studentNo, student.fullName]);
  await studentIs(rina);
  const staff = await ensureUser("STAFF", ctx.institution);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'lms.read', 'ALLOW')", [staff]);
  return {
    ctx, klass, course, session, rina, tanim, bilkis, studentIs, studentUser,
    teach: (m, p, body) => ctx.call(m, p, body, "TEACHER"), me: (m, p, body) => ctx.call(m, p, body, "STUDENT"),
  };
};

const rowOf = (view, name) => view.students.find((s) => s.name === name);

test("assignments: hand in, late rules, more time, paper, rubric marking and return", live(async () => {
  const { ctx, klass, rina, tanim, bilkis, studentIs, studentUser, teach, me } = await school();
  assert.strictEqual((await ctx.call("POST", `/lms/classes/${klass.id}/assignments`, { title: "x", dueAt: at(DAY) }, "STAFF")).status, 403, "not their class");

  const rubric = ok(await teach("POST", "/lms/rubrics", { title: "Short essay", criteria: [
    { id: "idea", title: "Understanding", levels: [{ label: "Weak", points: 0 }, { label: "Good", points: 5 }, { label: "Excellent", points: 10 }] },
    { id: "write", title: "Writing", levels: [{ label: "Weak", points: 0 }, { label: "Good", points: 10 }] },
  ] }), 201);
  assert.strictEqual(rubric.totalPoints, 20);

  // Due 2½ days ago, late work accepted for one more day at 10% a day.
  let essay = ok(await teach("POST", `/lms/classes/${klass.id}/assignments`, {
    title: "How plants make food", instructions: "Explain photosynthesis.", submissionType: "FILE", maxMarks: 10, dueAt: at(-2.5 * DAY), lateUntil: at(DAY),
    latePenalty: 10, rubricId: rubric.id, file: { fileName: "brief.pdf", contentBase64: PDF },
  }), 201);
  assert.strictEqual(essay.status, "DRAFT");
  assert.deepStrictEqual(ok(await me("GET", "/portal/lms/assignments")), [], "drafts are not shown");
  essay = ok(await teach("PUT", `/lms/assignments/${essay.id}`, { ...essay, rubricId: rubric.id, status: "PUBLISHED" }));
  assert.strictEqual((await teach("PUT", `/lms/assignments/${essay.id}`, { title: "x", dueAt: at(DAY), lateUntil: at(-3 * DAY) })).status, 400, "late window before due");

  // The student sees it, its file, and that it would be late.
  const listed = ok(await me("GET", "/portal/lms/assignments"));
  assert.deepStrictEqual(listed.map((a) => [a.title, a.state]), [["How plants make food", "LATE_OPEN"]]);
  ok(await me("GET", `/portal/lms/assignments/${essay.id}/file`));
  let mine = ok(await me("GET", `/portal/lms/assignments/${essay.id}`));
  assert.deepStrictEqual([mine.canSubmit, mine.wouldBeLate, mine.submission], [true, true, null]);
  assert.strictEqual((await me("POST", `/portal/lms/assignments/${essay.id}/submission`, { files: [{ fileName: "x.exe", contentBase64: Buffer.from("MZ..").toString("base64") }] })).status, 400);

  // Two photos of handwritten pages become one PDF.
  mine = ok(await me("POST", `/portal/lms/assignments/${essay.id}/submission`, { files: [{ fileName: "p1.png", contentBase64: PNG }, { fileName: "p2.png", contentBase64: PNG }] }), 201);
  assert.deepStrictEqual(mine.submission.files.map((f) => [f.fileName, f.mimeType]), [["handwritten-pages.pdf", "application/pdf"]]);
  assert.strictEqual(mine.submission.lateDays, 3);
  const pdf = ok(await me("GET", `/portal/lms/files/${mine.submission.files[0].id}`));
  assert.ok(Buffer.from(pdf.contentBase64, "base64").subarray(0, 5).toString() === "%PDF-");
  // Handed in again (allowed before the last moment) replaces it.
  mine = ok(await me("POST", `/portal/lms/assignments/${essay.id}/submission`, { files: [{ fileName: "essay.pdf", contentBase64: PDF }] }), 201);
  assert.deepStrictEqual([mine.submission.versions, mine.submission.files.map((f) => f.fileName)], [2, ["essay.pdf"]]);

  // Tanim gets more time, so he is not late; Bilkis, of another section, cannot see it.
  let view = ok(await teach("POST", `/lms/assignments/${essay.id}/students/${tanim.id}/extension`, { dueAt: at(2 * DAY), reason: "Was ill" }));
  assert.ok(rowOf(view, "Tanim Hasan").extension);
  assert.strictEqual((await teach("POST", `/lms/assignments/${essay.id}/students/${bilkis.id}/extension`, { dueAt: at(2 * DAY) })).status, 404);
  await studentIs(tanim);
  mine = ok(await me("POST", `/portal/lms/assignments/${essay.id}/submission`, { files: [{ fileName: "tanim.pdf", contentBase64: PDF }] }), 201);
  assert.deepStrictEqual([mine.extended, mine.submission.lateDays], [true, 0]);
  await studentIs(bilkis);
  assert.strictEqual((await me("GET", `/portal/lms/assignments/${essay.id}`)).status, 403);
  await studentIs(rina);

  // Marking by rubric: Excellent (10) + Good (10) of 20 = full marks, less 30% for three days late.
  view = ok(await teach("GET", `/lms/assignments/${essay.id}`));
  const rinaWork = rowOf(view, "Rina Das").submission;
  assert.strictEqual((await teach("PUT", `/lms/submissions/${rinaWork.id}/grade`, { rubricScores: { idea: 2 } })).status, 400, "every criterion needs a level");
  view = ok(await teach("PUT", `/lms/submissions/${rinaWork.id}/grade`, { rubricScores: { idea: 2, write: 1 }, feedback: "Excellent." }));
  assert.deepStrictEqual(["marks", "penaltyPercent", "finalMarks", "status"].map((k) => rowOf(view, "Rina Das").submission[k]), [10, 30, 7, "GRADED"]);
  mine = ok(await me("GET", `/portal/lms/assignments/${essay.id}`));
  assert.deepStrictEqual([mine.submission.finalMarks, mine.submission.feedback, mine.canSubmit], [null, "", false], "marks are hidden until returned; marked work is closed");
  view = ok(await teach("PUT", `/lms/submissions/${rinaWork.id}/grade`, { rubricScores: { idea: 2, write: 1 }, feedback: "Excellent.", waivePenalty: true }));
  assert.strictEqual(rowOf(view, "Rina Das").submission.finalMarks, 10, "the teacher may waive the penalty");
  const tanimWork = rowOf(view, "Tanim Hasan").submission;
  ok(await teach("PUT", `/lms/submissions/${tanimWork.id}/grade`, { rubricScores: { idea: 1, write: 1 } }));
  view = ok(await teach("POST", `/lms/assignments/${essay.id}/return-all`));
  assert.deepStrictEqual(view.students.map((s) => s.submission?.status), ["RETURNED", "RETURNED"]);
  mine = ok(await me("GET", `/portal/lms/assignments/${essay.id}`));
  assert.deepStrictEqual([mine.submission.finalMarks, mine.submission.feedback, mine.submission.rubricScores], [10, "Excellent.", { idea: 2, write: 1 }]);
  assert.strictEqual((await teach("DELETE", `/lms/assignments/${essay.id}`)).status, 409, "work was handed in");

  // Paper: nothing to hand in online; the teacher records when it arrived.
  const paper = ok(await teach("POST", `/lms/classes/${klass.id}/assignments`, { title: "Draw a leaf", submissionType: "PAPER", maxMarks: 5, dueAt: at(-DAY + 60_000), status: "PUBLISHED" }), 201);
  assert.strictEqual((await me("POST", `/portal/lms/assignments/${paper.id}/submission`, { text: "x" })).status, 409);
  view = ok(await teach("POST", `/lms/assignments/${paper.id}/students/${rina.id}/paper`, {}));
  assert.ok(rowOf(view, "Rina Das").submission.paperReceivedAt);
  assert.strictEqual(rowOf(view, "Rina Das").submission.lateDays, 1);
  assert.strictEqual((await teach("POST", `/lms/submissions/${rowOf(view, "Rina Das").submission.id}/ai-feedback`)).status, 400, "paper has no text");

  // Typed answers, handed in once only.
  const once = ok(await teach("POST", `/lms/classes/${klass.id}/assignments`, { title: "One line", submissionType: "TEXT", dueAt: at(DAY), allowResubmit: false, status: "PUBLISHED" }), 201);
  ok(await me("POST", `/portal/lms/assignments/${once.id}/submission`, { text: "Leaves are green because of chlorophyll." }), 201);
  assert.strictEqual((await me("POST", `/portal/lms/assignments/${once.id}/submission`, { text: "again" })).status, 409);

  // Messages (through a stand-in mail server): new work, the reminder the day before, marks returned.
  const { startFakeSmtp } = require("./fake-gateways");
  const smtp = await startFakeSmtp();
  const keys = ["EMAIL_USER", "EMAIL_PASS", "EMAIL_SMTP_HOST", "EMAIL_SMTP_PORT", "EMAIL_SMTP_SECURE", "EMAIL_ALLOW_RESERVED"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { EMAIL_USER: "sender@example.com", EMAIL_PASS: "smtp-pass", EMAIL_SMTP_HOST: "127.0.0.1",
    EMAIL_SMTP_PORT: String(smtp.port), EMAIL_SMTP_SECURE: "false", EMAIL_ALLOW_RESERVED: "true" });
  try {
    await studentIs(tanim);
    const sent = await notifyLms(ctx.institution);
    assert.strictEqual(sent, 6, "3 new assignments, 1 reminder, 2 returned");
    const { rows: log } = await postgresService.query("SELECT user_id FROM erp_email_log WHERE institution_id = $1 AND kind = 'LMS' AND status = 'SENT'", [ctx.institution]);
    const email = (await postgresService.query("SELECT email FROM erp_users WHERE id = $1", [studentUser])).rows[0].email;
    const subjects = smtp.state.messages.filter((m) => m.to.some((line) => line.toLowerCase().includes(email.toLowerCase()))).map((m) => (m.raw.match(/^Subject: (.*)$/m) || [])[1]);
    // Tanim: three new assignments, a reminder for the one he has not handed in, and his returned essay.
    assert.strictEqual(subjects.length, 5, subjects.join(" | "));
    assert.ok(log.length >= 5);
    assert.strictEqual(await notifyLms(ctx.institution), 0, "each message goes once");
  } finally {
    Object.assign(process.env, saved);
    await smtp.close();
  }
}));

test("quizzes: a bank with AI questions, a timed attempt kept by the server, marking and analysis", live(async () => {
  const { ctx, klass, course, tanim, studentIs, teach, me } = await school();

  // The AI writes questions from a Module 8 lesson it has read; they wait for review.
  let lesson = ok(await teach("POST", `/classroom/classes/${klass.id}/units`, { title: "Plants", status: "PUBLISHED" }), 201);
  lesson = ok(await teach("POST", `/classroom/units/${lesson.units[0].id}/items`, { kind: "TEXT", title: "Photosynthesis", body: "Photosynthesis happens in chloroplasts.\n\nPlants need light.", status: "PUBLISHED" }), 201);
  await runClassroomAi(ctx.institution);
  let bank = ok(await teach("GET", `/lms/bank/${course.id}`));
  assert.strictEqual(bank.lessons.length, 1);
  assert.strictEqual((await ctx.call("GET", `/lms/bank/${course.id}`, undefined, "STAFF")).status, 403, "only teachers of the course");
  ok(await teach("POST", `/lms/bank/${course.id}/generate`, { itemId: bank.lessons[0].id, count: 2 }), 201);
  assert.strictEqual(await runLmsAi(ctx.institution), 1);
  bank = ok(await teach("GET", `/lms/bank/${course.id}?status=REVIEW`));
  assert.deepStrictEqual(bank.questions.map((q) => [q.source, q.status]), [["AI", "REVIEW"], ["AI", "REVIEW"]]);
  ok(await teach("POST", `/lms/questions/${bank.questions[0].id}/status`, { status: "ACTIVE" }));

  const tf = ok(await teach("POST", `/lms/bank/${course.id}/questions`, { type: "TRUE_FALSE", text: "Roots make food.", answer: false, points: 1 }), 201);
  const short = ok(await teach("POST", `/lms/bank/${course.id}/questions`, { type: "SHORT", text: "Name the green pigment.", answer: "Chlorophyll", points: 2 }), 201);
  assert.strictEqual((await teach("POST", `/lms/bank/${course.id}/questions`, { type: "MCQ", text: "x", options: ["a", "a"], answer: 0 })).status, 400, "options differ");
  const mcq = bank.questions[0];
  const review = bank.questions[1];
  assert.strictEqual((await teach("POST", `/lms/classes/${klass.id}/quizzes`, { title: "x", opensAt: at(-60000), closesAt: at(DAY), questions: [{ questionId: review.id }] })).status, 400, "unreviewed questions cannot be used");

  let quiz = ok(await teach("POST", `/lms/classes/${klass.id}/quizzes`, {
    title: "Plants quiz", opensAt: at(-60_000), closesAt: at(DAY), minutes: 10, attemptsAllowed: 2, showAnswers: "AFTER_CLOSE", status: "PUBLISHED",
    questions: [{ questionId: mcq.id }, { questionId: tf.id }, { questionId: short.id }],
  }), 201);
  assert.strictEqual(quiz.outOf, 4);

  // Starting: the server sets the clock; the answers are not sent.
  let mine = ok(await me("POST", `/portal/lms/quizzes/${quiz.id}/start`), 201);
  assert.ok(mine.current.secondsLeft > 590 && mine.current.secondsLeft <= 600);
  assert.strictEqual(mine.current.questions.length, 3);
  assert.ok(mine.current.questions.every((q) => q.answer === undefined));
  const again = ok(await me("POST", `/portal/lms/quizzes/${quiz.id}/start`), 201);
  assert.strictEqual(again.current.attemptId, mine.current.attemptId, "starting twice continues the same attempt");
  const attemptId = mine.current.attemptId;
  ok(await me("PUT", `/portal/lms/attempts/${attemptId}`, { answers: { 0: 0 } }));
  assert.strictEqual((await me("PUT", `/portal/lms/attempts/${attemptId}`, { answers: { 1: "yes" } })).status, 400);
  mine = ok(await me("POST", `/portal/lms/attempts/${attemptId}/submit`, { answers: { 1: false, 2: "chlorophyll" } }));
  assert.deepStrictEqual([mine.attempts[0].status, mine.attempts[0].score, mine.attempts[0].review], ["NEEDS_MARKING", null, null], "the short answer waits; answers after close");

  // The teacher marks the short answer.
  let view = ok(await teach("GET", `/lms/quizzes/${quiz.id}`));
  const toMark = rowOf(view, "Rina Das").toMark[0];
  assert.deepStrictEqual(toMark.answers.map((a) => [a.given, a.modelAnswer]), [["chlorophyll", "Chlorophyll"]]);
  assert.strictEqual((await teach("PUT", `/lms/attempts/${toMark.attemptId}/marks`, { marks: { 2: 3 } })).status, 400, "no more than the points");
  view = ok(await teach("PUT", `/lms/attempts/${toMark.attemptId}/marks`, { marks: { 2: 2 } }));
  assert.strictEqual(rowOf(view, "Rina Das").best, 4);

  // A second try that runs out of time is handed in with what was saved; the best one counts.
  mine = ok(await me("POST", `/portal/lms/quizzes/${quiz.id}/start`), 201);
  ok(await me("PUT", `/portal/lms/attempts/${mine.current.attemptId}`, { answers: { 0: 1 } }));
  await postgresService.query("UPDATE lms_quiz_attempts SET deadline_at = NOW() - INTERVAL '2 minutes' WHERE id = $1", [mine.current.attemptId]);
  assert.strictEqual((await me("PUT", `/portal/lms/attempts/${mine.current.attemptId}`, { answers: { 1: true } })).status, 409, "time is up");
  mine = ok(await me("GET", `/portal/lms/quizzes/${quiz.id}`));
  assert.deepStrictEqual(mine.attempts.map((a) => [a.status, a.score]), [["GRADED", 4], ["GRADED", 0]]);
  assert.strictEqual(mine.canStart, false, "both attempts used");
  assert.strictEqual((await me("POST", `/portal/lms/quizzes/${quiz.id}/start`)).status, 409);
  assert.strictEqual(ok(await teach("GET", `/lms/quizzes/${quiz.id}`)).students.find((s) => s.name === "Rina Das").best, 4);

  // Questions cannot change once someone has started; Tanim takes it too, for the analysis.
  assert.strictEqual((await teach("PUT", `/lms/quizzes/${quiz.id}`, { ...quiz, questions: [{ questionId: mcq.id }] })).status, 409);
  await studentIs(tanim);
  mine = ok(await me("POST", `/portal/lms/quizzes/${quiz.id}/start`), 201);
  ok(await me("POST", `/portal/lms/attempts/${mine.current.attemptId}/submit`, { answers: { 0: 2, 1: true } }));
  const analysis = ok(await teach("GET", `/lms/quizzes/${quiz.id}/analysis`));
  assert.deepStrictEqual([analysis.students, analysis.average, analysis.questions[0].correctPercent, analysis.questions[0].chosen], [2, 2, 50, [1, 0, 1, 0]]);

  // Once it closes, answers are shown.
  await postgresService.query("UPDATE lms_quizzes SET closes_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [quiz.id]);
  mine = ok(await me("GET", `/portal/lms/quizzes/${quiz.id}`));
  assert.strictEqual(mine.attempts[0].review[0].answer, 0);
}));

test("gradebook to the marks sheet, and AI feedback drafts and similarity through ai-api", live(async () => {
  const { ctx, klass, session, tanim, studentIs, teach, me } = await school();
  const work = ok(await teach("POST", `/lms/classes/${klass.id}/assignments`, { title: "Essay on plants", submissionType: "TEXT", maxMarks: 10, dueAt: at(DAY), status: "PUBLISHED" }), 201);
  const essay = "Plants make their own food by photosynthesis. Light is taken in by chlorophyll in the leaves, water comes up from the roots and carbon dioxide enters through small pores.";
  ok(await me("POST", `/portal/lms/assignments/${work.id}/submission`, { text: essay }), 201);
  await studentIs(tanim);
  ok(await me("POST", `/portal/lms/assignments/${work.id}/submission`, { text: `My answer. ${essay}` }), 201);

  // Similarity and a feedback draft are queued, then done by ai-api via core-api's worker.
  let view = ok(await teach("POST", `/lms/assignments/${work.id}/similarity`));
  assert.strictEqual(view.similarityPending, true);
  const rinaWork = rowOf(view, "Rina Das").submission;
  view = ok(await teach("POST", `/lms/submissions/${rinaWork.id}/ai-feedback`));
  assert.strictEqual(rowOf(view, "Rina Das").submission.aiPending, true);
  const before = ai.calls.length;
  assert.strictEqual(await runLmsAi(ctx.institution), 2);
  assert.deepStrictEqual(ai.calls.slice(before).map((c) => c.path).sort(), ["/classroom/embed", "/lms/feedback"]);
  view = ok(await teach("GET", `/lms/assignments/${work.id}`));
  assert.strictEqual(view.similarityStatus, "DONE");
  const rinaRow = rowOf(view, "Rina Das").submission;
  assert.ok(rinaRow.similarity.overlap >= 90, `copied phrases found: ${JSON.stringify(rinaRow.similarity)}`);
  assert.strictEqual(rinaRow.similarity.withName, "Tanim Hasan");
  assert.deepStrictEqual([rinaRow.aiStatus, rinaRow.aiDraft.marks, rinaRow.aiDraft.comment], ["READY", 7.5, "Good work."]);
  assert.strictEqual((await me("GET", `/portal/lms/assignments/${work.id}`)).data.submission.aiDraft, undefined, "students never see the AI draft");

  // Marks go to the class's "Class Test" marks sheet, scaled to its full marks.
  ok(await teach("PUT", `/lms/submissions/${rinaRow.id}/grade`, { marks: 8, return: true }));
  ok(await ctx.call("POST", "/exams", { sessionId: session.id, name: "Class Test", weight: 20, defaultMaxMarks: 20 }), 201);
  let book = ok(await teach("GET", `/lms/classes/${klass.id}/gradebook`));
  assert.deepStrictEqual(book.columns.map((c) => c.title), ["Essay on plants"]);
  assert.deepStrictEqual([rowOf(book, "Rina Das").cells[work.id], rowOf(book, "Tanim Hasan").cells[work.id].state], [{ score: 8, state: "RETURNED" }, "TO_MARK"]);
  const sheet = book.markSheets.find((s) => s.exam === "Class Test");
  const preview = ok(await teach("POST", `/lms/classes/${klass.id}/gradebook/send`, { assessmentId: sheet.id, items: [{ id: work.id }] }));
  assert.deepStrictEqual(preview.lines.map((l) => [l.name, l.marks]), [["Rina Das", 16], ["Tanim Hasan", null]]);
  assert.strictEqual((await postgresService.query("SELECT COUNT(*) AS n FROM acad_marks WHERE assessment_id = $1", [sheet.id])).rows[0].n, "0", "a preview writes nothing");
  const sent = ok(await teach("POST", `/lms/classes/${klass.id}/gradebook/send`, { assessmentId: sheet.id, items: [{ id: work.id }], dryRun: false }));
  assert.strictEqual(sent.written, 1);
  const { rows: marks } = await postgresService.query("SELECT marks, entered_by FROM acad_marks WHERE assessment_id = $1", [sheet.id]);
  assert.deepStrictEqual([Number(marks[0].marks), marks[0].entered_by.endsWith("(from the gradebook)")], [16, true]);
  book = ok(await teach("GET", `/lms/classes/${klass.id}/gradebook`));
  assert.strictEqual(book.transfers.length, 1);
  await postgresService.query("UPDATE acad_assessments SET locked_at = NOW() WHERE id = $1", [sheet.id]);
  assert.strictEqual((await teach("POST", `/lms/classes/${klass.id}/gradebook/send`, { assessmentId: sheet.id, items: [{ id: work.id }], dryRun: false })).status, 409, "locked marks stay");
  assert.strictEqual((await ctx.call("POST", `/lms/classes/${klass.id}/gradebook/send`, { assessmentId: sheet.id, items: [{ id: work.id }] }, "STAFF")).status, 403);
}));
