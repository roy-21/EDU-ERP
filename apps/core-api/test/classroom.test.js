// Needs PostgreSQL. Module 8, the Digital Classroom: the teacher builds a class's lessons, its
// students see what is published, progress and discussion are kept, and AI help comes from ai-api
// through core-api (a stand-in ai-api answers here, and checks core-api's service token).
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { runClassroomAi } = require("../dist/modules/classroom/classroom-ai.service");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
let ai;
const clients = [];
const TOKEN = "test-ai-token";

// A stand-in for ai-api: refuses calls without core-api's token, and remembers what it was sent.
const fakeAi = () => {
  const state = { calls: [], down: false };
  state.server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const path = req.url.replace("/api/v1/ai/classroom", "");
      state.calls.push({ path, body, token: req.headers["x-service-token"] });
      const reply = (status, data) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.headers["x-service-token"] !== TOKEN) return reply(401, { detail: "Invalid or missing X-Service-Token" });
      if (state.down) return reply(503, { detail: "The AI model server at http://localhost:11434 did not answer: ConnectionError." });
      const vector = (text) => [/photosynth|chloroplast|সালোক/i.test(text) ? 1 : 0, /water|root/i.test(text) ? 1 : 0, 0.1];
      if (path === "/prepare") {
        const source = body.text || Buffer.from(body.contentBase64, "base64").toString("latin1");
        const chunks = source.split(/\n\n+/).map((content, position) => ({ position, content, embedding: vector(content) }));
        return reply(200, { characters: source.length, pages: 1, scanned: false, embeddingModel: "fake-embed", chunks });
      }
      if (path === "/embed") return reply(200, { model: "fake-embed", vectors: body.texts.map(vector) });
      if (path === "/answer") {
        const hit = body.passages.find((p) => /chloroplast/i.test(p.content));
        return reply(200, hit && /photosynth|where/i.test(body.question)
          ? { status: "ANSWERED", answer: "In the chloroplasts of the leaf.", used: [hit.id], language: "en" }
          : { status: "NOT_FOUND", answer: "", used: [], language: /[ঀ-৿]/.test(body.question) ? "bn" : "en" });
      }
      if (path === "/summary") return reply(200, { summary: "Plants make food from light.", points: ["Chloroplasts", "Light", "Water"], language: "en" });
      if (path === "/practice") {
        return reply(200, { language: "en", questions: [
          { question: "Where does photosynthesis happen?", options: ["Chloroplast", "Root", "Nucleus", "Stem"], answer: 0, explanation: "In the chloroplast." },
          { question: "What does a plant need for photosynthesis?", options: ["Light", "Salt", "Sand", "Noise"], answer: 0, explanation: "Light." },
        ].slice(0, body.count) });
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

// A school with one class (Biology for section A, taught by the TEACHER account), a second section,
// and the STUDENT account linked to a student of section A.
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
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'classroom.read', 'ALLOW')", [staff]);
  return { ctx, klass, a, b, rina, tanim, bilkis, studentIs, teach: (m, p, body) => ctx.call(m, p, body, "TEACHER"), me: (m, p, body) => ctx.call(m, p, body, "STUDENT") };
};

test("the teacher builds the class; students see only what is published, for their section", live(async () => {
  const { ctx, klass, b, bilkis, studentIs, teach, me } = await school();
  const mine = ok(await teach("GET", "/classroom/classes"));
  assert.deepStrictEqual(mine.map((c) => [c.id, c.canManage, c.students]), [[klass.id, true, 2]]);
  assert.deepStrictEqual(ok(await ctx.call("GET", "/classroom/classes", undefined, "STAFF")), [], "not their class");
  assert.strictEqual((await ctx.call("POST", `/classroom/classes/${klass.id}/units`, { title: "x" }, "STAFF")).status, 403);

  let view = ok(await teach("POST", `/classroom/classes/${klass.id}/units`, { title: "Unit 1: Plants" }), 201);
  const unit = view.units[0];
  assert.strictEqual(unit.status, "DRAFT");
  view = ok(await teach("POST", `/classroom/units/${unit.id}/items`, { kind: "TEXT", title: "How plants make food", body: "Photosynthesis happens in the chloroplasts of the leaf.\n\nRoots take in water.", status: "PUBLISHED" }), 201);
  ok(await teach("POST", `/classroom/units/${unit.id}/items`, { kind: "VIDEO", title: "Photosynthesis video", url: "https://www.youtube.com/watch?v=abc123", minutes: 12, status: "PUBLISHED" }), 201);
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");
  ok(await teach("POST", `/classroom/units/${unit.id}/items`, { kind: "FILE", title: "Teacher's draft notes", file: { fileName: "notes.pdf", contentBase64: pdf } }), 201);
  view = ok(await teach("POST", `/classroom/units/${unit.id}/items`, { kind: "LINK", title: "Next week", url: "https://example.com/next", status: "PUBLISHED", publishAt: new Date(Date.now() + 7 * 86400000).toISOString() }), 201);
  assert.strictEqual((await teach("POST", `/classroom/units/${unit.id}/items`, { kind: "LINK", title: "Bad", url: "javascript:alert(1)" })).status, 400);
  assert.strictEqual((await teach("POST", `/classroom/units/${unit.id}/items`, { kind: "FILE", title: "exe", file: { fileName: "x.exe", contentBase64: Buffer.from("MZ..").toString("base64") } })).status, 400);
  const items = view.units[0].items;
  assert.deepStrictEqual(items.map((i) => [i.kind, i.status, i.aiStatus]), [["TEXT", "PUBLISHED", "PENDING"], ["VIDEO", "PUBLISHED", "NONE"], ["FILE", "DRAFT", "PENDING"], ["LINK", "PUBLISHED", "NONE"]]);

  // Nothing shows until the unit is published; then only published lessons whose time has come.
  assert.deepStrictEqual(ok(await me("GET", `/portal/classroom/classes/${klass.id}`)).units, []);
  ok(await teach("PUT", `/classroom/units/${unit.id}`, { title: "Unit 1: Plants", status: "PUBLISHED" }));
  let mineView = ok(await me("GET", `/portal/classroom/classes/${klass.id}`));
  assert.deepStrictEqual(mineView.units[0].items.map((i) => i.title), ["How plants make food", "Photosynthesis video"]);
  assert.strictEqual(mineView.units[0].items[0].aiStatus, undefined, "students do not see staff details");
  assert.strictEqual((await me("GET", `/portal/classroom/items/${items[2].id}/file`)).status, 404, "a draft file cannot be fetched");

  // Progress.
  ok(await me("POST", `/portal/classroom/items/${items[0].id}/open`));
  ok(await me("POST", `/portal/classroom/items/${items[0].id}/done`, { done: true }));
  ok(await me("POST", `/portal/classroom/items/${items[1].id}/open`));
  const classes = ok(await me("GET", "/portal/classroom"));
  assert.deepStrictEqual(classes.map((c) => [c.label.endsWith("Biology"), c.lessons, c.done, c.percent]), [[true, 2, 1, 50]]);
  const progress = ok(await teach("GET", `/classroom/classes/${klass.id}/progress`));
  const rinaRow = progress.students.find((s) => s.name === "Rina Das");
  assert.deepStrictEqual([rinaRow.completed, rinaRow.percent, rinaRow.items[items[0].id], rinaRow.items[items[1].id]], [1, 50, "DONE", "OPENED"]);
  assert.strictEqual(progress.students.find((s) => s.name === "Tanim Hasan").lastActive, null);
  const analytics = ok(await teach("GET", `/classroom/classes/${klass.id}/analytics`));
  assert.deepStrictEqual([analytics.students, analytics.lessons, analytics.averageCompletion, analytics.neverOpened], [2, 2, 25, 1]);

  // Another section sees the class only once it is shared.
  await studentIs(bilkis);
  assert.strictEqual((await me("GET", `/portal/classroom/classes/${klass.id}`)).status, 403);
  ok(await teach("PUT", `/classroom/classes/${klass.id}/shares`, { sectionIds: [b.id] }));
  assert.strictEqual(ok(await me("GET", `/portal/classroom/classes/${klass.id}`)).lessons, 2);
}));

test("AI help goes through core-api to ai-api, answers only from published lessons, and passes the rest to the teacher", live(async () => {
  const { ctx, klass, teach, me } = await school();
  const run = () => runClassroomAi(ctx.institution);
  const unit = ok(await teach("POST", `/classroom/classes/${klass.id}/units`, { title: "Plants", status: "PUBLISHED" }), 201).units[0];
  const lesson = ok(await teach("POST", `/classroom/units/${unit.id}/items`, { kind: "TEXT", title: "Food in plants", body: "Photosynthesis happens in the chloroplasts of the leaf.\n\nRoots take in water from the soil.", status: "PUBLISHED" }), 201).units[0].items[0];
  ok(await teach("POST", `/classroom/units/${unit.id}/items`, { kind: "TEXT", title: "Secret draft", body: "The exam answer key is in the staff room.", status: "DRAFT" }), 201);
  ai.calls.length = 0;
  await run();
  assert.ok(ai.calls.length >= 2 && ai.calls.every((c) => c.token === TOKEN), "every call carries core-api's token");
  let view = ok(await teach("GET", `/classroom/classes/${klass.id}`));
  assert.deepStrictEqual(view.units[0].items.map((i) => i.aiStatus), ["READY", "READY"]);

  // A question the lessons answer, then one they do not.
  const asked = ok(await me("POST", `/portal/classroom/classes/${klass.id}/questions`, { question: "Where does photosynthesis happen?" }), 201);
  assert.strictEqual(asked.status, "PENDING");
  ai.calls.length = 0;
  await run();
  const sent = ai.calls.find((c) => c.path === "/answer");
  assert.ok(sent.body.passages.length > 0 && sent.body.passages.every((p) => !/answer key/.test(p.content)), "draft lessons are never used");
  let answer = ok(await me("GET", `/portal/classroom/questions/${asked.id}`));
  assert.deepStrictEqual([answer.status, answer.answer, answer.sources.map((s) => s.title)], ["ANSWERED", "In the chloroplasts of the leaf.", ["Food in plants"]]);
  ok(await me("POST", `/portal/classroom/questions/${asked.id}/rating`, { helpful: true }));

  const hard = ok(await me("POST", `/portal/classroom/classes/${klass.id}/questions`, { question: "পৃথিবী থেকে চাঁদ কত দূরে?" }), 201);
  await run();
  answer = ok(await me("GET", `/portal/classroom/questions/${hard.id}`));
  assert.strictEqual(answer.status, "NOT_FOUND");
  assert.ok(answer.threadId, "passed to the teacher as a discussion");
  const threads = ok(await teach("GET", `/classroom/classes/${klass.id}/threads`));
  assert.deepStrictEqual(threads.map((t) => [t.fromAi, t.author, t.replies]), [[true, "Rina Das", 0]]);
  ok(await teach("POST", `/classroom/threads/${answer.threadId}/replies`, { body: "About 3,84,000 km. We will study it next term." }), 201);
  const seen = ok(await me("GET", `/portal/classroom/threads/${answer.threadId}`));
  assert.deepStrictEqual(seen.posts.map((p) => [p.author, p.authorRole]), [["Shirin Akter", "TEACHER"]]);

  // Summary and practice: made by the AI, checked and published by the teacher, then seen by students.
  ok(await teach("POST", `/classroom/items/${lesson.id}/summary`));
  ok(await teach("POST", `/classroom/classes/${klass.id}/practice`, { itemId: lesson.id, count: 2 }), 201);
  await run();
  view = ok(await teach("GET", `/classroom/classes/${klass.id}`));
  assert.deepStrictEqual(view.units[0].items[0].summary.status, "DRAFT");
  let student = ok(await me("GET", `/portal/classroom/classes/${klass.id}`));
  assert.strictEqual(student.units[0].items[0].summary, null, "not before the teacher publishes");
  assert.deepStrictEqual(student.practice, []);
  ok(await teach("PUT", `/classroom/items/${lesson.id}/summary`, { summary: "Plants make food from light in chloroplasts.", points: ["Chloroplasts", "Light"], status: "PUBLISHED" }));
  const [set] = ok(await teach("GET", `/classroom/classes/${klass.id}/practice`));
  assert.deepStrictEqual([set.status, set.questions.length], ["DRAFT", 2]);
  assert.strictEqual((await teach("PUT", `/classroom/practice/${set.id}`, { questions: [{ question: "Q", options: ["a", "b"], answer: 0 }] })).status, 400);
  ok(await teach("PUT", `/classroom/practice/${set.id}`, { status: "PUBLISHED" }));
  student = ok(await me("GET", `/portal/classroom/classes/${klass.id}`));
  assert.strictEqual(student.units[0].items[0].summary.summary, "Plants make food from light in chloroplasts.");
  assert.strictEqual(student.practice[0].questions[0].answer, undefined, "answers are hidden until the attempt");
  const result = ok(await me("POST", `/portal/classroom/practice/${set.id}/attempts`, { answers: [0, 2] }), 201);
  assert.deepStrictEqual([result.score, result.outOf, result.questions[1].correct, result.questions[1].answer], [1, 2, false, 0]);

  // When ai-api is down, the question waits and is retried; after the last try it goes to the teacher.
  ai.down = true;
  const waiting = ok(await me("POST", `/portal/classroom/classes/${klass.id}/questions`, { question: "Where does photosynthesis happen again?" }), 201);
  await run();
  let row = (await postgresService.query("SELECT status, attempts, error, next_try_at > NOW() AS later FROM cls_ai_questions WHERE id = $1", [waiting.id])).rows[0];
  assert.deepStrictEqual([row.status, row.attempts, row.later], ["PENDING", 1, true]);
  assert.match(row.error, /did not answer/);
  await postgresService.query("UPDATE cls_ai_questions SET attempts = 2, next_try_at = NOW() WHERE id = $1", [waiting.id]);
  await run();
  row = (await postgresService.query("SELECT status, thread_id FROM cls_ai_questions WHERE id = $1", [waiting.id])).rows[0];
  assert.strictEqual(row.status, "FAILED");
  assert.ok(row.thread_id);
  ai.down = false;

  const stats = ok(await teach("GET", `/classroom/classes/${klass.id}/analytics`));
  assert.deepStrictEqual([stats.ai.asked, stats.ai.answered, stats.ai.passedToTeacher, stats.ai.helpfulPercent], [3, 1, 2, 100]);
  assert.deepStrictEqual(stats.practice.map((p) => [p.attempts, p.averagePercent]), [[1, 50]]);
}));

test("discussion: students ask and reply; only the teacher pins and hides", live(async () => {
  const { klass, teach, me } = await school();
  const thread = ok(await me("POST", `/portal/classroom/classes/${klass.id}/threads`, { title: "Homework doubt", body: "Is chapter 2 included?" }), 201);
  ok(await teach("POST", `/classroom/threads/${thread.id}/replies`, { body: "Yes, chapter 2 is included." }), 201);
  assert.strictEqual((await me("PUT", `/portal/classroom/threads/${thread.id}`, { pinned: true })).status, 403);
  const withReply = ok(await me("GET", `/portal/classroom/threads/${thread.id}`));
  const resolved = ok(await me("PUT", `/portal/classroom/threads/${thread.id}`, { answerPostId: withReply.posts[0].id }));
  assert.deepStrictEqual([resolved.status, resolved.posts[0].isAnswer], ["RESOLVED", true]);
  ok(await teach("PUT", `/classroom/threads/${thread.id}`, { pinned: true }));
  const rude = ok(await me("POST", `/portal/classroom/classes/${klass.id}/threads`, { title: "Rude", body: "Something unkind" }), 201);
  ok(await teach("PUT", `/classroom/threads/${rude.id}`, { status: "HIDDEN" }));
  const list = ok(await me("GET", `/portal/classroom/classes/${klass.id}/threads`));
  assert.deepStrictEqual(list.map((t) => [t.title, t.pinned]), [["Homework doubt", true]]);
  assert.strictEqual((await me("GET", `/portal/classroom/threads/${rude.id}`)).status, 404);
  assert.strictEqual(ok(await teach("GET", `/classroom/classes/${klass.id}/threads`)).length, 2, "the teacher still sees the hidden one");
}));
