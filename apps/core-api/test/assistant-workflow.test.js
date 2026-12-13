// Needs PostgreSQL. Module 32's human workflow: categories, workload-based assignment, the
// answer / review / correction loop with versions, private timelines, leave, the internal
// Yes/No check of AI answers, token usage and the platform view. The AI Backend is a small fake
// server; responsible persons answer in the panel only, so no SMS or email is ever sent.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { assistantEngine } = require("../dist/modules/assistant/assistant-engine.client");
const { applyLeaves } = require("../dist/modules/assistant/assistant-leave.service");
const { assignWaiting } = require("../dist/modules/assistant/assistant-escalation.service");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
let aiServer;
const clients = [];
const ai = { llm: false, answers: [] };

const json = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve) => {
  let data = "";
  req.on("data", (chunk) => { data += chunk; });
  req.on("end", () => resolve(data ? JSON.parse(data) : {}));
});

test.before(async () => {
  await postgresService.initialize();
  aiServer = http.createServer(async (req, res) => {
    const body = await readBody(req);
    if (req.url.endsWith("/voice/assistant/status")) return json(res, 200, { data: { llm: ai.llm, embeddings: false, model: "qwen2.5:7b", provider: "ollama", extract: [] } });
    if (req.url.endsWith("/voice/assistant/answer")) {
      ai.answers.push(body);
      const passage = body.passages.find((item) => /library/i.test(item.text));
      return json(res, 200, { data: passage
        ? { answerable: true, answer: "The library is open until 8 pm.", used_source_ids: [passage.id], model: "qwen2.5:7b",
          usage: { input_tokens: 900, output_tokens: 40, model: "qwen2.5:7b" } }
        : { answerable: false, answer: "", used_source_ids: [], model: "qwen2.5:7b", usage: { input_tokens: 700, output_tokens: 10, model: "qwen2.5:7b" } } });
    }
    if (req.url.endsWith("/voice/assistant/rewrite")) return json(res, 200, { data: { queries: [], usage: { input_tokens: 120, output_tokens: 30, model: "qwen2.5:7b" } } });
    if (req.url.endsWith("/voice/assistant/draft")) return json(res, 200, { data: { draft: "", usage: { input_tokens: 0, output_tokens: 0 } } });
    return json(res, 404, {});
  });
  await new Promise((resolve) => aiServer.listen(0, "127.0.0.1", resolve));
  process.env.VOICE_API_URL = `http://127.0.0.1:${aiServer.address().port}/api/v1`;
  delete process.env.ASSISTANT_SMS_API_URL;
  delete process.env.ASSISTANT_CALL_API_URL;
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await new Promise((resolve) => server.close(resolve));
  aiServer.close();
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
const setAi = (changes) => {
  Object.assign(ai, changes);
  assistantEngine.resetStatus();
};
const allow = (userId, ...keys) => Promise.all(keys.map((key) => postgresService.query(
  "INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, $2, 'ALLOW') ON CONFLICT DO NOTHING", [userId, key])));
const ask = (ctx, question, role = "STUDENT") => ctx.call("POST", "/assistant/ask", { question }, role);

// Two responsible persons (a teacher and a staff member) for meal questions, and an accountant
// who is not connected to any question.
const setUp = async () => {
  setAi({ llm: false });
  const ctx = tenant();
  const teacher = await ensureUser("TEACHER", ctx.institution);
  const staff = await ensureUser("STAFF", ctx.institution);
  await ensureUser("ACCOUNTANT", ctx.institution);
  await ensureUser("STUDENT", ctx.institution);
  const meals = ok(await ctx.call("POST", "/assistant/categories", { name: "Meals", keywords: "meal, breakfast, dinner, canteen", deadlineHours: 24 }), 201);
  const exams = ok(await ctx.call("POST", "/assistant/categories", { name: "Exams", keywords: "exam, result" }), 201);
  return { ctx, teacher, staff, meals, exams };
};

test("responsible persons come from existing roles and must be allowed to answer", live(async () => {
  const { ctx, teacher, staff, meals } = await setUp();
  const roles = ok(await ctx.call("GET", "/assistant/roles"));
  assert.ok(roles.some((role) => role.id === "TEACHER" && role.activeUsers >= 1), "roles come from Role & Permission Management");
  assert.ok(!roles.some((role) => role.id === "STUDENT"), "students are not responsible persons");

  const teachers = ok(await ctx.call("GET", "/assistant/staff?roles=TEACHER"));
  assert.deepStrictEqual(teachers.map((user) => user.id), [teacher]);
  assert.strictEqual(teachers[0].canAnswer, false);

  // Without the answering permission nobody can be made responsible.
  const refused = ok(await ctx.call("POST", "/assistant/contacts/users", { userIds: [teacher], categoryIds: [meals.id] }), 201);
  assert.strictEqual(refused.added, 0);
  assert.match(refused.skipped[0].reason, /Receive forwarded questions/);

  await allow(teacher, "voice-ai.answer_questions");
  await allow(staff, "voice-ai.answer_questions");
  const added = ok(await ctx.call("POST", "/assistant/contacts/users", { userIds: [teacher, staff], categoryIds: [meals.id], capacity: 5 }), 201);
  assert.strictEqual(added.added, 2);
  const contacts = ok(await ctx.call("GET", "/assistant/contacts"));
  assert.strictEqual(contacts.length, 2);
  assert.ok(contacts.every((contact) => contact.channels.join() === "PANEL" && contact.capacity === 5 && contact.problem === ""));

  // Feature permissions are enforced by the API, not only hidden in the menu.
  assert.strictEqual((await ctx.call("GET", "/assistant/workspace", undefined, "ACCOUNTANT")).status, 403);
  assert.strictEqual((await ctx.call("GET", "/assistant/leaves", undefined, "TEACHER")).status, 403, "leave approval needs its own permission");
  assert.strictEqual((await ctx.call("GET", "/assistant/usage", undefined, "TEACHER")).status, 403);
  assert.strictEqual((await ctx.call("GET", "/assistant/verifications", undefined, "TEACHER")).status, 403);
  assert.strictEqual((await ctx.call("POST", "/assistant/categories", { name: "X", keywords: "x" }, "TEACHER")).status, 403);
  const me = ok(await ctx.call("GET", "/assistant/me", undefined, "TEACHER"));
  assert.strictEqual(me.canAnswer, true);
  assert.strictEqual(me.canReview, false);

  // An inactive user stops getting questions at once.
  await postgresService.query("UPDATE erp_users SET status = 'INACTIVE' WHERE id = $1", [teacher]);
  const listed = ok(await ctx.call("GET", "/assistant/contacts")).find((contact) => contact.userId === teacher);
  assert.match(listed.problem, /inactive/);
  ok(await ask(ctx, "Does the canteen sell tea?"), 201);
  const [first] = ok(await ctx.call("GET", "/assistant/escalations"));
  assert.strictEqual(first.assigneeUserId, staff, "the inactive teacher is skipped");
  await postgresService.query("UPDATE erp_users SET status = 'ACTIVE' WHERE id = $1", [teacher]);
}));

test("questions go to the least-loaded eligible person, fairly, even when they arrive together", live(async () => {
  const { ctx, teacher, staff, meals } = await setUp();
  await allow(teacher, "voice-ai.answer_questions");
  await allow(staff, "voice-ai.answer_questions");
  ok(await ctx.call("POST", "/assistant/contacts/users", { userIds: [teacher, staff], categoryIds: [meals.id] }), 201);

  // Six meal questions at the same moment: three each, and never two open assignments for one question.
  await Promise.all([1, 2, 3, 4, 5, 6].map((n) => ask(ctx, `Question ${n} about the breakfast meal?`)));
  const all = ok(await ctx.call("GET", "/assistant/escalations"));
  assert.strictEqual(all.length, 6);
  assert.ok(all.every((item) => item.categoryName === "Meals" && item.stage === "PENDING" && item.dueAt));
  const byPerson = (list) => list.reduce((map, item) => ({ ...map, [item.assigneeUserId]: (map[item.assigneeUserId] || 0) + 1 }), {});
  assert.deepStrictEqual(byPerson(all), { [teacher]: 3, [staff]: 3 });
  const open = (await postgresService.query(
    "SELECT escalation_id, COUNT(*)::int AS n FROM ai_assignments WHERE escalation_id = ANY($1) AND ended_at IS NULL GROUP BY 1", [all.map((item) => item.id)])).rows;
  assert.ok(open.length === 6 && open.every((row) => row.n === 1));

  // The teacher answers two; the next question goes to the teacher, who now has less open work.
  for (const item of all.filter((entry) => entry.assigneeUserId === teacher).slice(0, 2)) {
    ok(await ctx.call("POST", `/assistant/assigned/${item.id}/answer`, { answer: "From 7 to 9 am in the dining hall." }, "TEACHER"));
  }
  ok(await ask(ctx, "Does the canteen have a dinner meal on Friday?"), 201);
  const [latest] = ok(await ctx.call("GET", "/assistant/escalations"));
  assert.strictEqual(latest.assigneeUserId, teacher);

  // A question of no category with no fallback person waits, and is picked up once someone can take it.
  ok(await ask(ctx, "Who painted the mural in the hall?"), 201);
  const waiting = ok(await ctx.call("GET", "/assistant/escalations?stage=UNASSIGNED"));
  assert.strictEqual(waiting.length, 1);
  assert.match(waiting[0].lastError, /No responsible person/);
  const staffContact = ok(await ctx.call("GET", "/assistant/contacts")).find((contact) => contact.userId === staff);
  ok(await ctx.call("PUT", `/assistant/contacts/${staffContact.id}`, { ...staffContact, isDefault: true }));
  assert.strictEqual(await assignWaiting(), 1);
  const picked = ok(await ctx.call("GET", `/assistant/escalations/${waiting[0].id}`));
  assert.strictEqual(picked.assigneeUserId, staff);
}));

test("answer, correction to another person, resubmission and approval keep every version and a private timeline", live(async () => {
  const { ctx, teacher, staff, meals } = await setUp();
  await allow(teacher, "voice-ai.answer_questions");
  await allow(staff, "voice-ai.answer_questions");
  ok(await ctx.call("POST", "/assistant/contacts/users", { userIds: [teacher], categoryIds: [meals.id] }), 201);
  ok(await ctx.call("POST", "/assistant/contacts/users", { userIds: [staff], categoryIds: [] }), 201);
  const asked = ok(await ask(ctx, "Does the canteen sell snacks on holidays?"), 201);
  assert.strictEqual(asked.status, "ESCALATED");

  // The teacher's workspace shows it; they open it, start and answer.
  let space = ok(await ctx.call("GET", "/assistant/workspace", undefined, "TEACHER"));
  assert.strictEqual(space.counts.pending, 1);
  const [task] = space.current;
  assert.strictEqual(task.question, "Does the canteen sell snacks on holidays?");
  assert.strictEqual(task.categoryName, "Meals");
  assert.strictEqual((await ctx.call("POST", `/assistant/assigned/${task.id}/start`, {}, "STAFF")).status, 404, "only the assignee starts it");
  ok(await ctx.call("POST", `/assistant/assigned/${task.id}/start`, {}, "TEACHER"));
  space = ok(await ctx.call("GET", "/assistant/workspace", undefined, "TEACHER"));
  assert.strictEqual(space.counts.inProgress, 1);
  ok(await ctx.call("POST", `/assistant/assigned/${task.id}/answer`, { answer: "8 am" }, "TEACHER"));
  // Edited before review: a new version, the first kept.
  ok(await ctx.call("PUT", `/assistant/assigned/${task.id}/answer`, { answer: "8 to 10 am" }, "TEACHER"));
  assert.strictEqual((await ctx.call("PUT", `/assistant/assigned/${task.id}/answer`, { answer: "Some other answer" }, "STAFF")).status, 403);
  space = ok(await ctx.call("GET", "/assistant/workspace", undefined, "TEACHER"));
  assert.strictEqual(space.counts.submitted, 1);

  // The reviewer asks for a correction (a comment is required) and sends it to the staff member.
  let [review] = ok(await ctx.call("GET", "/assistant/reviews"));
  assert.strictEqual(review.receivedAnswer, "8 to 10 am");
  assert.strictEqual((await ctx.call("POST", `/assistant/reviews/${review.id}/correction`, { comment: "" })).status, 400);
  const staffContact = ok(await ctx.call("GET", "/assistant/contacts")).find((contact) => contact.userId === staff);
  ok(await ctx.call("POST", `/assistant/reviews/${review.id}/correction`, { comment: "Holidays have a different time; check the notice.", contactId: staffContact.id }));
  assert.strictEqual(ok(await ctx.call("GET", "/assistant/reviews")).length, 0, "a returned answer is not waiting for review");
  const staffSpace = ok(await ctx.call("GET", "/assistant/workspace", undefined, "STAFF"));
  assert.strictEqual(staffSpace.counts.waitingCorrection, 1);
  assert.strictEqual(staffSpace.current[0].correctionComment, "Holidays have a different time; check the notice.");
  const detail = ok(await ctx.call("GET", `/assistant/assigned/${task.id}`, undefined, "STAFF"));
  assert.deepStrictEqual(detail.versions.map((item) => [item.version, item.decision]), [[1, "SUPERSEDED"], [2, "CORRECTION"]]);
  assert.strictEqual((await ctx.call("POST", `/assistant/assigned/${task.id}/answer`, { answer: "too late" }, "TEACHER")).status, 403, "it moved to the staff member");

  // The staff member corrects it; the reviewer approves; the assistant knows it.
  ok(await ctx.call("POST", `/assistant/assigned/${task.id}/answer`, { answer: "On holidays breakfast is from 9 to 11 am." }, "STAFF"));
  [review] = ok(await ctx.call("GET", "/assistant/reviews"));
  assert.strictEqual(review.correctionRound, 1);
  const full = ok(await ctx.call("GET", `/assistant/reviews/${review.id}`));
  assert.deepStrictEqual(full.versions.map((item) => item.answer), ["8 am", "8 to 10 am", "On holidays breakfast is from 9 to 11 am."]);
  ok(await ctx.call("POST", `/assistant/reviews/${review.id}/approve`, { finalAnswer: "On holidays breakfast is served from 9 to 11 am." }));
  const versions = ok(await ctx.call("GET", `/assistant/reviews/${review.id}`)).versions;
  assert.deepStrictEqual(versions.map((item) => item.decision), ["SUPERSEDED", "CORRECTION", "APPROVED"]);
  assert.strictEqual(ok(await ctx.call("GET", "/assistant/knowledge")).length, 1);

  // The timeline, in order, with who did what.
  const timeline = ok(await ctx.call("GET", `/assistant/escalations/${task.id}/timeline`));
  assert.deepStrictEqual(timeline.events.map((event) => event.action), [
    "QUESTION_RECEIVED", "ASSIGNED", "WORK_STARTED", "ANSWER_SUBMITTED", "ANSWER_EDITED", "CORRECTION_REQUESTED", "RETURNED_FOR_CORRECTION",
    "ANSWER_SUBMITTED", "APPROVED", "KNOWLEDGE_UPDATED",
  ]);
  const returned = timeline.events.find((event) => event.action === "RETURNED_FOR_CORRECTION");
  assert.strictEqual(returned.fromName, "Test TEACHER");
  assert.strictEqual(returned.toName, "Test STAFF");
  assert.strictEqual(timeline.assignments.length, 2);
  assert.ok(timeline.stageMinutes.PENDING !== undefined && timeline.stageMinutes.SUBMITTED !== undefined);
  assert.strictEqual(timeline.escalation.stage, "APPROVED");

  // Private: both people who held it can read it; someone unconnected cannot.
  ok(await ctx.call("GET", `/assistant/escalations/${task.id}/timeline`, undefined, "TEACHER"));
  ok(await ctx.call("GET", `/assistant/escalations/${task.id}/timeline`, undefined, "STAFF"));
  assert.strictEqual((await ctx.call("GET", `/assistant/escalations/${task.id}/timeline`, undefined, "ACCOUNTANT")).status, 404);
  assert.strictEqual((await ctx.call("GET", `/assistant/escalations/${task.id}/timeline`, undefined, "STUDENT")).status, 404);

  // The person's own record.
  space = ok(await ctx.call("GET", "/assistant/workspace", undefined, "TEACHER"));
  assert.strictEqual(space.counts.correctionsReceived, 1);
  assert.strictEqual(space.counts.answersSubmitted, 2);
  assert.ok(space.recent.some((event) => event.action === "CORRECTION_REQUESTED"));
  const perf = ok(await ctx.call("GET", "/assistant/performance"));
  assert.strictEqual(perf.totals.approved, 1);
  assert.strictEqual(perf.people.find((item) => item.userId === staff).approved, 1);
  assert.strictEqual(perf.people.find((item) => item.userId === teacher).corrections, 1);
}));

test("approved leave stops new questions, moves open ones, and ends by itself", live(async () => {
  const { ctx, teacher, staff, meals, exams } = await setUp();
  await allow(teacher, "voice-ai.answer_questions");
  await allow(staff, "voice-ai.answer_questions");
  ok(await ctx.call("POST", "/assistant/contacts/users", { userIds: [teacher, staff], categoryIds: [meals.id, exams.id] }), 201);
  ok(await ask(ctx, "Does the canteen sell snacks?"), 201);
  const [open] = ok(await ctx.call("GET", "/assistant/escalations"));
  const holder = open.assigneeUserId === teacher ? "TEACHER" : "STAFF";
  const holderId = open.assigneeUserId;
  const other = holder === "TEACHER" ? staff : teacher;
  const today = (await postgresService.query("SELECT to_char((NOW() AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD') AS d")).rows[0].d;

  // Leave from meals only.
  assert.strictEqual((await ctx.call("POST", "/assistant/leaves", { title: "Off", reason: "Family", leaveType: "CASUAL", scope: "CATEGORY", startDate: today, endDate: today }, holder)).status, 400,
    "category leave needs categories");
  const leave = ok(await ctx.call("POST", "/assistant/leaves", {
    title: "Family event", reason: "Wedding", leaveType: "CASUAL", scope: "CATEGORY", categoryIds: [meals.id], startDate: today, endDate: today,
    documentName: "letter.pdf", documentBase64: Buffer.from("%PDF-1.4 test").toString("base64"),
  }, holder), 201);
  assert.strictEqual(leave.status, "PENDING");
  assert.strictEqual((await ctx.call("POST", `/assistant/leaves/${leave.id}/approve`, {}, holder)).status, 403, "approval needs the leave permission");
  ok(await ctx.call("GET", `/assistant/leaves/${leave.id}/document`, undefined, holder));
  assert.strictEqual((await ctx.call("GET", `/assistant/leaves/${leave.id}`, undefined, "ACCOUNTANT")).status, 404);

  const approved = ok(await ctx.call("POST", `/assistant/leaves/${leave.id}/approve`, { note: "Enjoy" }));
  assert.strictEqual(approved.status, "APPROVED");
  assert.strictEqual(approved.isActiveToday, true);
  assert.ok(approved.activatedAt, "starting today, it took effect at once");
  const moved = ok(await ctx.call("GET", `/assistant/escalations/${open.id}`));
  assert.strictEqual(moved.assigneeUserId, other, "the open meal question moved to the other person");
  assert.strictEqual(moved.assignmentMethod, "LEAVE");

  // New meal questions skip the person on leave; exam questions still reach them when they are least loaded.
  ok(await ask(ctx, "Is the canteen closed on Friday?"), 201);
  ok(await ask(ctx, "When is the exam result published?"), 201);
  const list = ok(await ctx.call("GET", "/assistant/escalations"));
  assert.strictEqual(list.find((item) => item.question.includes("Friday")).assigneeUserId, other);
  assert.strictEqual(list.find((item) => item.question.includes("exam")).assigneeUserId, holderId);

  // After the last day it ends by itself.
  await postgresService.query("UPDATE ai_leaves SET approved_start = approved_start - 3, approved_end = approved_end - 1 WHERE id = $1", [leave.id]);
  await applyLeaves();
  const ended = ok(await ctx.call("GET", `/assistant/leaves/${leave.id}`));
  assert.ok(ended.expiredAt);
  assert.deepStrictEqual(ended.history.map((item) => item.action), ["SUBMITTED", "APPLICATION", "APPROVED", "ACTIVATED", "EXPIRED"]);
  const contacts = ok(await ctx.call("GET", "/assistant/contacts"));
  assert.strictEqual(contacts.find((contact) => contact.userId === holderId).onLeave, false);

  // Full leave can be rejected with a reason.
  const second = ok(await ctx.call("POST", "/assistant/leaves", { title: "Trip", reason: "Travel", leaveType: "ANNUAL", scope: "FULL", startDate: today, endDate: today }, holder), 201);
  assert.strictEqual((await ctx.call("POST", `/assistant/leaves/${second.id}/reject`, {})).status, 400);
  assert.strictEqual(ok(await ctx.call("POST", `/assistant/leaves/${second.id}/reject`, { note: "Exam week" })).status, "REJECTED");
}));

test("AI answers are checked Yes/No by authorised staff only, and tokens are counted", live(async () => {
  setAi({ llm: true, answers: [] });
  const ctx = tenant();
  const teacher = await ensureUser("TEACHER", ctx.institution);
  await ensureUser("STUDENT", ctx.institution);
  await allow(teacher, "voice-ai.answer_questions");
  ok(await ctx.call("POST", "/assistant/contacts/users", { userIds: [teacher] }), 201);
  const contact = ok(await ctx.call("GET", "/assistant/contacts"))[0];
  ok(await ctx.call("PUT", `/assistant/contacts/${contact.id}`, { ...contact, isDefault: true }));
  const doc = ok(await ctx.call("POST", "/assistant/documents", { title: "Library guide", fileName: "library.txt",
    contentBase64: Buffer.from("Library hours. The library is open from 9 am until 8 pm on weekdays.").toString("base64") }), 201);
  for (let i = 0; i < 100 && ok(await ctx.call("GET", `/assistant/documents/${doc.id}`)).status !== "READY"; i += 1) await new Promise((r) => setTimeout(r, 100));

  const answered = ok(await ask(ctx, "Until when is the library open?"), 201);
  assert.strictEqual(answered.status, "ANSWERED");
  assert.ok(!("verdict" in answered), "the asker never sees the internal check");

  const list = ok(await ctx.call("GET", "/assistant/verifications?verdict=UNVERIFIED"));
  assert.strictEqual(list.length, 1);
  assert.strictEqual((await ctx.call("POST", `/assistant/questions/${answered.id}/verify`, { verdict: "NO" })).status, 400, "No needs a comment");
  ok(await ctx.call("POST", `/assistant/questions/${answered.id}/verify`, { verdict: "YES" }));
  const no = ok(await ctx.call("POST", `/assistant/questions/${answered.id}/verify`, { verdict: "NO", comment: "It closes at 6 pm now." }));
  assert.strictEqual(no.verdict, "NO");
  assert.ok(no.escalationId, "a wrong answer goes to a responsible person");
  const escalation = ok(await ctx.call("GET", `/assistant/escalations/${no.escalationId}`));
  assert.strictEqual(escalation.source, "VERIFICATION");
  assert.strictEqual(escalation.assigneeUserId, teacher);
  assert.match(escalation.contextNote, /6 pm/);
  assert.strictEqual(ok(await ctx.call("GET", "/assistant/knowledge")).length, 0, "nothing is learnt before review");
  const mine = ok(await ctx.call("GET", "/assistant/questions/mine", undefined, "STUDENT"));
  assert.ok(mine.every((item) => !("verdict" in item)));

  // Tokens: the answer call was counted against the student, the question and the model.
  const usage = ok(await ctx.call("GET", "/assistant/usage"));
  assert.ok(usage.totals.input >= 900 && usage.totals.output >= 40);
  assert.ok(usage.byOperation.some((row) => row.key === "ANSWER"));
  assert.ok(usage.byRole.some((row) => row.key === "STUDENT"));
  assert.ok(usage.byModel.some((row) => row.key === "qwen2.5:7b"));
  const row = (await postgresService.query("SELECT * FROM ai_token_usage WHERE institution_id = $1 AND operation = 'ANSWER' LIMIT 1", [ctx.institution])).rows[0];
  assert.strictEqual(row.question_id, answered.id);
  const filtered = ok(await ctx.call("GET", "/assistant/usage?operation=RESPELL"));
  assert.ok(filtered.byOperation.every((item) => item.key === "RESPELL"));

  // The platform owner sees the numbers, never the questions.
  assert.strictEqual((await ctx.call("GET", "/platform/assistant")).status, 403, "an institution admin cannot");
  const platform = ok(await ctx.call("GET", "/platform/assistant", undefined, "SUPER_ADMIN"));
  const mineAtPlatform = platform.institutions.find((item) => item.id === ctx.institution);
  assert.ok(mineAtPlatform.questions >= 1 && mineAtPlatform.tokens.total >= 940);
  assert.ok(!JSON.stringify(platform).includes("library is open"), "no institutional content");
  setAi({ llm: false });
}));
