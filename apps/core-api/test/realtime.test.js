// Needs PostgreSQL. Live updates over the WebSocket: signing in a socket, guardians told at once when
// their child is marked absent (not when on approved leave), corrections, stored notifications, and
// guardian ↔ teacher messages with who may talk to whom.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { WebSocket } = require("ws");
const { createApp } = require("../dist/app");
const { attachRealtime } = require("../dist/realtime/realtime");
const { config } = require("../dist/config/environment");
const { postgresService } = require("../dist/database/postgres");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
let wsUrl;
const clients = [];
const sockets = [];

test.before(async () => {
  await postgresService.initialize();
  server = http.createServer(createApp());
  attachRealtime(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  wsUrl = `ws://127.0.0.1:${server.address().port}/api/v1/ws`;
});
test.after(async () => {
  for (const ws of sockets) ws.terminate();
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const today = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// A signed-in socket that records every event it receives.
const connect = (token, path = "/api/v1/ws") => new Promise((resolve, reject) => {
  const ws = new WebSocket(wsUrl.replace("/api/v1/ws", path));
  sockets.push(ws);
  const events = [];
  const socket = { ws, events, closed: null };
  ws.on("message", (raw) => events.push(JSON.parse(String(raw))));
  ws.on("open", () => token !== undefined && ws.send(JSON.stringify({ type: "auth", token })));
  ws.on("close", (code, reason) => {
    socket.closed = { code, reason: String(reason) };
    resolve(socket);
  });
  ws.on("error", (err) => {
    socket.error = err;
    resolve(socket);
  });
  const started = Date.now();
  const timer = setInterval(() => {
    if (events.some((e) => e.type === "ready")) {
      clearInterval(timer);
      resolve(socket);
    } else if (Date.now() - started > 5000) {
      clearInterval(timer);
      reject(new Error("The socket never became ready."));
    }
  }, 20);
});
const waitFor = async (socket, predicate, label, ms = 4000) => {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const found = socket.events.find(predicate);
    if (found) return found;
    await pause(20);
  }
  assert.fail(`No ${label} event arrived.`);
};
const count = (socket, type) => socket.events.filter((e) => e.type === type).length;

const userToken = (userId, institutionId, role) => jwt.sign({ userId, institutionId, role, email: "x@example.com" }, config.jwtSecret);

const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: shift(today(), -60), endsOn: shift(today(), 120), isCurrent: true }), 201);
  const a = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 7, name: "A", capacity: 40 }), 201);
  const b = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 7, name: "B", capacity: 40 }), 201);
  const shirin = ok(await ctx.call("POST", "/teachers", { employeeNo: `T1${x}`, fullName: "Shirin Akter", departmentId: dept.id }), 201);
  const karim = ok(await ctx.call("POST", "/teachers", { employeeNo: `T2${x}`, fullName: "Abdul Karim", departmentId: dept.id }), 201);
  const nasima = ok(await ctx.call("POST", "/teachers", { employeeNo: `T3${x}`, fullName: "Nasima Begum", departmentId: dept.id }), 201);
  const bangla = ok(await ctx.call("POST", "/academics/courses", { code: `BAN${x}`, title: "Bangla", departmentId: dept.id, credits: 3 }), 201);
  const math = ok(await ctx.call("POST", "/academics/courses", { code: `MAT${x}`, title: "Mathematics", departmentId: dept.id, credits: 3 }), 201);
  const banglaA = ok(await ctx.call("POST", "/academics/classes", { courseId: bangla.id, sectionId: a.id, teacherId: shirin.id }), 201);
  const mathA = ok(await ctx.call("POST", "/academics/classes", { courseId: math.id, sectionId: a.id, teacherId: karim.id }), 201);
  const mathB = ok(await ctx.call("POST", "/academics/classes", { courseId: math.id, sectionId: b.id, teacherId: karim.id }), 201);
  await ctx.call("PUT", `/academics/sections/${a.id}`, { classTeacherId: shirin.id });
  const mina = { name: "Mina Das", email: `mina${x.toLowerCase()}@example.com`, relationship: "Mother" };
  const rina = ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id, sectionId: a.id, guardian: mina }), 201);
  const tanim = ok(await ctx.call("POST", "/students", { fullName: "Tanim Das", programId: program.id, sectionId: a.id, guardian: mina }), 201);
  const bilkis = ok(await ctx.call("POST", "/students", { fullName: "Bilkis Ara", programId: program.id, sectionId: b.id, guardian: { name: "Rahim Uddin", email: `rahim${x.toLowerCase()}@example.com`, relationship: "Father" } }), 201);
  for (const s of [rina, tanim, bilkis]) await ctx.call("POST", `/students/${s.id}/guardian-account`);
  const guardianOf = async (student) => {
    const id = (await postgresService.query("SELECT guardian_user_id FROM erp_guardian_links WHERE institution_id = $1 AND student_id = $2", [ctx.institution, student.studentNo])).rows[0].guardian_user_id;
    await postgresService.query("UPDATE erp_users SET must_change_password = FALSE, password_changed_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [id]);
    return { id, token: userToken(id, ctx.institution, "GUARDIAN") };
  };
  const minaUser = await guardianOf(rina);
  const rahimUser = await guardianOf(bilkis);
  // Shirin signs in as the TEACHER test user; Karim gets an account of his own.
  const shirinUser = await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'TEACHER', linked_id = $2, full_name = 'Shirin Akter' WHERE id = $1", [shirinUser, shirin.employeeNo]);
  const karimUser = `t-karim-${x}-${Date.now()}`;
  await postgresService.query(
    `INSERT INTO erp_users (id, institution_id, username, email, full_name, password_hash, role, must_change_password, password_changed_at, linked_type, linked_id)
     VALUES ($1, $2, $1, $3, 'Abdul Karim', '!test', 'TEACHER', FALSE, NOW() - INTERVAL '1 hour', 'TEACHER', $4)`,
    [karimUser, ctx.institution, `${karimUser}@example.com`, karim.employeeNo]);
  const as = (token) => async (method, path, body) => {
    const res = await fetch(`${baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    return { status: res.status, data: json.data, error: json.error };
  };
  return {
    ctx, a, b, shirin, karim, nasima, banglaA, mathA, mathB, rina, tanim, bilkis, minaUser, rahimUser,
    mina: as(minaUser.token), rahim: as(rahimUser.token), shirinApi: (m, p, body) => ctx.call(m, p, body, "TEACHER"),
    shirinToken: userToken(shirinUser, ctx.institution, "TEACHER"), karimToken: userToken(karimUser, ctx.institution, "TEACHER"), karimApi: as(userToken(karimUser, ctx.institution, "TEACHER")),
  };
};

test("realtime: a socket signs in with its first message; bad tokens and other paths are refused", live(async () => {
  const { minaUser } = await school();
  const bad = await connect("not-a-token");
  assert.strictEqual(bad.closed?.code, 4001);
  const forged = await connect(jwt.sign({ userId: minaUser.id, institutionId: "x", role: "GUARDIAN" }, "wrong-secret"));
  assert.strictEqual(forged.closed?.code, 4001);
  const wrongPath = await connect(minaUser.token, "/elsewhere");
  assert.ok(wrongPath.error || wrongPath.closed, "only /api/v1/ws upgrades");
  const good = await connect(minaUser.token);
  assert.strictEqual(good.events[0].type, "ready");
  good.ws.send(JSON.stringify({ type: "ping" }));
  await waitFor(good, (e) => e.type === "pong", "pong");
  // A stopped account cannot sign a socket in.
  await postgresService.query("UPDATE erp_users SET status = 'INACTIVE' WHERE id = $1", [minaUser.id]);
  assert.strictEqual((await connect(minaUser.token)).closed?.code, 4001);
  await postgresService.query("UPDATE erp_users SET status = 'ACTIVE' WHERE id = $1", [minaUser.id]);
}));

test("realtime: guardians hear at once when the child is absent, never for approved leave, and corrections follow", live(async () => {
  const { ctx, mathA, mathB, rina, tanim, bilkis, minaUser, rahimUser, mina, rahim } = await school();
  const day = today();
  await postgresService.query(
    `INSERT INTO student_leaves (id, institution_id, student_no, student_name, applied_by_user, applied_by_role, leave_type, from_date, to_date, days, reason, status, approved_from, approved_to)
     VALUES ($1, $2, $3, 'Tanim Das', 'x', 'GUARDIAN', 'SICK', $4, $4, 1, 'Fever', 'APPROVED', $4, $4)`,
    [`lv-${Date.now()}`, ctx.institution, tanim.studentNo, day]);
  const minaLive = await connect(minaUser.token);
  const minaSecondTab = await connect(minaUser.token);
  const rahimLive = await connect(rahimUser.token);
  const take = (rinaStatus, heldOn = day) => ctx.call("POST", `/attendance/classes/${mathA.id}`, {
    heldOn, slot: "2", marks: [{ studentId: rina.id, status: rinaStatus }, { studentId: tanim.id, status: "ABSENT" }] });

  const saved = ok(await take("ABSENT"));
  assert.deepStrictEqual([saved.absent, saved.excusedForLeave, saved.guardiansAlerted], [1, 1, 1], "Tanim is on leave: excused, no alert");
  const alert = await waitFor(minaLive, (e) => e.type === "notification", "absence");
  assert.strictEqual(alert.notification.kind, "ABSENT");
  assert.strictEqual(alert.notification.title, "Rina Das is absent from Mathematics");
  assert.match(alert.notification.body, new RegExp(`on ${day}, period 2 \\(teacher: Abdul Karim\\)`));
  assert.strictEqual(alert.notification.studentNo, rina.studentNo);
  assert.strictEqual(alert.unread, 1);
  await waitFor(minaSecondTab, (e) => e.type === "notification", "absence in the second tab");
  await pause(200);
  assert.strictEqual(count(minaLive, "notification"), 1, "one alert, none for Tanim");
  assert.strictEqual(count(rahimLive, "notification"), 0, "another family hears nothing");

  // Saving the same register again does not alert again.
  assert.strictEqual(ok(await take("ABSENT")).guardiansAlerted, 0);
  await pause(200);
  assert.strictEqual(count(minaLive, "notification"), 1);

  // Corrected to late: the same notice becomes a correction.
  ok(await take("LATE"));
  const fix = await waitFor(minaLive, (e) => e.type === "notification" && e.notification.kind === "ABSENT_CORRECTED", "correction");
  assert.strictEqual(fix.notification.title, "Correction: Rina Das was not absent");
  assert.match(fix.notification.body, /now marked late/);
  const stored = ok(await mina("GET", "/notifications"));
  assert.deepStrictEqual([stored.items.length, stored.unread, stored.items[0].kind], [1, 1, "ABSENT_CORRECTED"]);
  assert.deepStrictEqual(ok(await mina("POST", "/notifications/read", {})), { unread: 0 });
  await waitFor(minaSecondTab, (e) => e.type === "notification.read" && e.unread === 0, "read in the other tab");

  // A guardian who is offline finds it later; an old register filled in late alerts nobody.
  rahimLive.ws.close();
  ok(await ctx.call("POST", `/attendance/classes/${mathB.id}`, { heldOn: day, slot: "1", marks: [{ studentId: bilkis.id, status: "ABSENT" }] }));
  const later = ok(await rahim("GET", "/notifications"));
  assert.deepStrictEqual([later.unread, later.items[0].title], [1, "Bilkis Ara is absent from Mathematics"]);
  assert.strictEqual(ok(await ctx.call("POST", `/attendance/classes/${mathB.id}`, { heldOn: shift(day, -10), slot: "1", marks: [{ studentId: bilkis.id, status: "ABSENT" }] })).guardiansAlerted, 0);
  assert.strictEqual(ok(await rahim("GET", "/notifications")).items.length, 1);
}));

test("realtime: guardians and teachers message each other live, only about children the teacher teaches", live(async () => {
  const s = await school();
  const { a, shirin, karim, nasima, banglaA, rina, bilkis, minaUser, rahimUser, mina, rahim, shirinApi, karimApi, ctx } = s;
  const forRina = (path) => `${path}?student=${rina.studentNo}`;

  // The guardian's list: Rina's class teacher and subject teachers, not others.
  const list = ok(await mina("GET", forRina("/portal/chat/teachers")));
  assert.deepStrictEqual(list.teachers.map((t) => [t.name, t.isClassTeacher, t.subjects.join()]).sort(), [["Abdul Karim", false, "Mathematics"], ["Shirin Akter", true, "Bangla"]]);
  assert.strictEqual((await mina("GET", forRina(`/portal/chat/teachers/${nasima.id}`))).status, 404);
  assert.strictEqual((await mina("POST", forRina(`/portal/chat/teachers/${nasima.id}/messages`), { body: "Hello" })).status, 403);
  assert.strictEqual((await rahim("GET", forRina("/portal/chat/teachers"))).status, 404, "not their child");
  assert.strictEqual((await shirinApi("GET", "/portal/chat/teachers")).status, 403, "guardians only");
  assert.strictEqual((await ctx.call("GET", "/chat/threads")).status, 403, "an admin without a teacher record has no inbox");
  assert.strictEqual((await mina("POST", forRina(`/portal/chat/teachers/${shirin.id}/messages`), { body: "   " })).status, 400);
  assert.strictEqual((await mina("POST", forRina(`/portal/chat/teachers/${shirin.id}/messages`), { body: "x".repeat(2001) })).status, 400);

  // Guardian writes; the teacher sees it live with a notice.
  const minaLive = await connect(minaUser.token);
  const shirinLive = await connect(s.shirinToken);
  const sent = ok(await mina("POST", forRina(`/portal/chat/teachers/${shirin.id}/messages`), { body: "Rina was ill yesterday. What did she miss?" }), 201);
  const arrived = await waitFor(shirinLive, (e) => e.type === "chat.message", "message to the teacher");
  assert.deepStrictEqual([arrived.threadId, arrived.message.senderRole, arrived.message.senderName, arrived.studentNo], [sent.threadId, "GUARDIAN", "Mina Das", rina.studentNo]);
  const notice = await waitFor(shirinLive, (e) => e.type === "notification", "teacher notice");
  assert.deepStrictEqual([notice.notification.kind, notice.notification.title], ["CHAT", "Message from Mina Das (guardian of Rina Das)"]);
  const inbox = ok(await shirinApi("GET", "/chat/threads"));
  assert.deepStrictEqual(inbox.threads.map((t) => [t.studentName, t.guardianName, t.relationship, t.unread, t.canSend]), [["Rina Das", "Mina Das", "Mother", 1, true]]);

  // Opening it marks it read and tells the guardian ("seen").
  const thread = ok(await shirinApi("GET", `/chat/threads/${sent.threadId}`));
  assert.deepStrictEqual(thread.messages.map((m) => m.body), ["Rina was ill yesterday. What did she miss?"]);
  await waitFor(minaLive, (e) => e.type === "chat.read" && e.by === "TEACHER", "seen");
  assert.strictEqual(ok(await shirinApi("GET", "/chat/threads")).unread, 0);
  assert.strictEqual(ok(await shirinApi("GET", "/notifications")).unread, 0, "reading the conversation clears its notice");

  // Typing passes only between the two sides of the conversation.
  minaLive.ws.send(JSON.stringify({ type: "typing", threadId: sent.threadId }));
  await waitFor(shirinLive, (e) => e.type === "chat.typing" && e.by === "GUARDIAN", "typing");
  const rahimLive = await connect(rahimUser.token);
  rahimLive.ws.send(JSON.stringify({ type: "typing", threadId: sent.threadId }));
  await pause(300);
  assert.strictEqual(count(shirinLive, "chat.typing"), 1, "a stranger's typing is dropped");

  // The teacher answers.
  ok(await shirinApi("POST", `/chat/threads/${sent.threadId}/messages`, { body: "Chapter 4 poems. I will send notes." }), 201);
  const reply = await waitFor(minaLive, (e) => e.type === "chat.message" && e.message.senderRole === "TEACHER", "reply");
  assert.strictEqual(reply.teacherId, shirin.id);
  const guardianNotice = await waitFor(minaLive, (e) => e.type === "notification" && e.notification.kind === "CHAT", "guardian notice");
  assert.strictEqual(guardianNotice.notification.title, "Message from Shirin Akter about Rina Das");
  assert.strictEqual(ok(await mina("GET", forRina("/portal/chat/teachers"))).teachers.find((t) => t.name === "Shirin Akter").unread, 1);
  const conversation = ok(await mina("GET", forRina(`/portal/chat/teachers/${shirin.id}`)));
  assert.deepStrictEqual([conversation.messages.length, conversation.canSend, Boolean(conversation.teacherReadAt)], [2, true, true]);

  // Other teachers cannot read it; a teacher starts conversations only with their own students' guardians.
  assert.strictEqual((await karimApi("GET", `/chat/threads/${sent.threadId}`)).status, 404);
  const karimContacts = ok(await karimApi("GET", "/chat/contacts")).students.map((c) => c.studentName).sort();
  assert.deepStrictEqual(karimContacts, ["Bilkis Ara", "Rina Das", "Tanim Das"]);
  const opened = ok(await karimApi("POST", "/chat/threads", { studentNo: bilkis.studentNo, guardianUserId: rahimUser.id }));
  assert.ok(opened.threadId);
  assert.strictEqual((await shirinApi("POST", "/chat/threads", { studentNo: bilkis.studentNo, guardianUserId: rahimUser.id })).status, 404, "Shirin does not teach Bilkis");
  assert.strictEqual((await shirinApi("POST", "/chat/threads", { studentNo: rina.studentNo, guardianUserId: rahimUser.id })).status, 404, "not Rina's guardian");

  // When the teacher stops teaching the child, the conversation stays readable but closed.
  await postgresService.query("UPDATE acad_sections SET class_teacher_id = NULL WHERE id = $1", [a.id]);
  await postgresService.query("UPDATE acad_classes SET teacher_id = $2 WHERE id = $1", [banglaA.id, karim.id]);
  const after = ok(await mina("GET", forRina("/portal/chat/teachers"))).teachers.find((t) => t.name === "Shirin Akter");
  assert.deepStrictEqual([after.current, Boolean(after.threadId)], [false, true]);
  assert.strictEqual(ok(await mina("GET", forRina(`/portal/chat/teachers/${shirin.id}`))).canSend, false);
  assert.strictEqual((await mina("POST", forRina(`/portal/chat/teachers/${shirin.id}/messages`), { body: "Thanks" })).status, 403);
  assert.strictEqual((await shirinApi("POST", `/chat/threads/${sent.threadId}/messages`, { body: "Hi" })).status, 403);
  assert.strictEqual(ok(await shirinApi("GET", "/chat/threads")).threads[0].canSend, false);

  // Flooding is stopped.
  let last;
  for (let i = 0; i < 21; i += 1) last = await mina("POST", forRina(`/portal/chat/teachers/${karim.id}/messages`), { body: `Message ${i}` });
  assert.strictEqual(last.status, 429);
}));

test("realtime: absence emails go out after the grace period, one per child per day, with corrections and an off switch", live(async () => {
  const { startFakeSmtp, decodeMail } = require("./fake-gateways");
  const { sendAbsenceEmails } = require("../dist/modules/notifications/absence-email.service");
  const smtp = await startFakeSmtp();
  const keys = ["EMAIL_USER", "EMAIL_PASS", "EMAIL_SMTP_HOST", "EMAIL_SMTP_PORT", "EMAIL_SMTP_SECURE", "EMAIL_ALLOW_RESERVED", "ABSENCE_EMAIL_DELAY_SECONDS", "APP_PUBLIC_URL"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { EMAIL_USER: "sender@example.com", EMAIL_PASS: "smtp-pass", EMAIL_SMTP_HOST: "127.0.0.1", EMAIL_SMTP_PORT: String(smtp.port),
    EMAIL_SMTP_SECURE: "false", EMAIL_ALLOW_RESERVED: "true", ABSENCE_EMAIL_DELAY_SECONDS: "0", APP_PUBLIC_URL: "https://school.example.com" });
  try {
    const { ctx, banglaA, mathA, mathB, rina, tanim, bilkis, minaUser, rahimUser, rahim } = await school();
    const inst = ctx.institution;
    const day = today();
    const emailOf = async (id) => (await postgresService.query("SELECT email FROM erp_users WHERE id = $1", [id])).rows[0].email;
    const minaEmail = await emailOf(minaUser.id);
    const rahimEmail = await emailOf(rahimUser.id);
    // Creating the guardian accounts emailed their sign-in details; only later mail counts here.
    const setupMails = smtp.state.messages.length;
    const mails = (email) => smtp.state.messages.slice(setupMails).filter((m) => m.to.some((line) => line.toLowerCase().includes(email.toLowerCase()))).map((m) => decodeMail(m.raw));
    const states = async (userId) => (await postgresService.query("SELECT email_status, email_error FROM erp_user_notifications WHERE user_id = $1 ORDER BY created_at", [userId])).rows;
    const take = (klass, slot, marks) => ctx.call("POST", `/attendance/classes/${klass.id}`, { heldOn: day, slot, marks });
    await postgresService.query(
      `INSERT INTO student_leaves (id, institution_id, student_no, student_name, applied_by_user, applied_by_role, leave_type, from_date, to_date, days, reason, status, approved_from, approved_to)
       VALUES ($1, $2, $3, 'Tanim Das', 'x', 'GUARDIAN', 'SICK', $4, $4, 1, 'Fever', 'APPROVED', $4, $4)`, [`lv-${Date.now()}`, inst, tanim.studentNo, day]);

    // Absent in two periods: one email naming both; Tanim is on leave, so nothing about him.
    ok(await take(mathA, "1", [{ studentId: rina.id, status: "ABSENT" }, { studentId: tanim.id, status: "ABSENT" }]));
    ok(await take(banglaA, "2", [{ studentId: rina.id, status: "ABSENT" }, { studentId: tanim.id, status: "PRESENT" }]));
    // The background job leaves test institutions alone; a run for this institution sends.
    await sendAbsenceEmails(null);
    assert.strictEqual(mails(minaEmail).length, 0);
    assert.deepStrictEqual(await sendAbsenceEmails(inst), { sent: 1, failed: 0, skipped: 0 });
    let mail = mails(minaEmail);
    assert.strictEqual(mail.length, 1);
    assert.match(mail[0], new RegExp(`Rina Das was absent from 2 classes on ${day}`));
    assert.match(mail[0], /Mathematics \(period 1\)/);
    assert.match(mail[0], /Bangla \(period 2\)/);
    assert.match(mail[0], /https:\/\/school\.example\.com\/portal\?student=/);
    assert.doesNotMatch(mail[0], /Tanim/);
    assert.deepStrictEqual((await sendAbsenceEmails(inst)).sent, 0, "sent once");
    assert.ok((await postgresService.query("SELECT 1 FROM erp_email_log WHERE institution_id = $1 AND kind = 'ABSENCE' AND status = 'SENT'", [inst])).rows[0]);

    // Corrected after the email went out: a correction follows.
    ok(await take(mathA, "1", [{ studentId: rina.id, status: "PRESENT" }, { studentId: tanim.id, status: "ABSENT" }]));
    assert.strictEqual((await sendAbsenceEmails(inst)).sent, 1);
    mail = mails(minaEmail);
    assert.strictEqual(mail.length, 2);
    assert.match(mail[1], new RegExp(`Correction: Rina Das was not absent on ${day}`));
    assert.match(mail[1], /Mathematics \(period 1\): now present/);

    // Corrected within the grace period: nothing is emailed at all.
    process.env.ABSENCE_EMAIL_DELAY_SECONDS = "600";
    ok(await take(mathB, "1", [{ studentId: bilkis.id, status: "ABSENT" }]));
    assert.strictEqual((await sendAbsenceEmails(inst)).sent, 0, "not due yet");
    ok(await take(mathB, "1", [{ studentId: bilkis.id, status: "LATE" }]));
    assert.deepStrictEqual((await states(rahimUser.id)).map((r) => r.email_status), ["SKIPPED"]);
    assert.strictEqual(mails(rahimEmail).length, 0);

    // A guardian can turn the emails off; the app notice still arrives.
    process.env.ABSENCE_EMAIL_DELAY_SECONDS = "0";
    const prefs = ok(await rahim("GET", "/notifications/preferences"));
    assert.deepStrictEqual([prefs.absenceEmail, prefs.email, prefs.emailSetUp], [true, rahimEmail, true]);
    assert.strictEqual((await rahim("PUT", "/notifications/preferences", { absenceEmail: "no" })).status, 400);
    assert.strictEqual(ok(await rahim("PUT", "/notifications/preferences", { absenceEmail: false })).absenceEmail, false);
    ok(await take(mathB, "2", [{ studentId: bilkis.id, status: "ABSENT" }]));
    assert.deepStrictEqual(await sendAbsenceEmails(inst), { sent: 0, failed: 0, skipped: 1 });
    assert.strictEqual((await states(rahimUser.id)).at(-1).email_error, "The guardian turned absence emails off.");
    const newest = ok(await rahim("GET", "/notifications")).items[0];
    assert.deepStrictEqual([newest.kind, newest.read], ["ABSENT", false], "the app notice still arrives");

    // The mail server is down: the email waits and is tried again.
    ok(await rahim("PUT", "/notifications/preferences", { absenceEmail: true }));
    smtp.state.down = true;
    ok(await take(mathB, "3", [{ studentId: bilkis.id, status: "ABSENT" }]));
    assert.strictEqual((await sendAbsenceEmails(inst)).failed, 1);
    const waiting = (await postgresService.query("SELECT email_status, email_attempts, email_due_at > NOW() AS later FROM erp_user_notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1", [rahimUser.id])).rows[0];
    assert.deepStrictEqual([waiting.email_status, waiting.email_attempts, waiting.later], ["PENDING", 1, true]);
    smtp.state.down = false;
    await postgresService.query("UPDATE erp_user_notifications SET email_due_at = NOW() WHERE user_id = $1 AND email_status = 'PENDING'", [rahimUser.id]);
    assert.strictEqual((await sendAbsenceEmails(inst)).sent, 1);
    assert.match(mails(rahimEmail)[0], /Bilkis Ara was absent from Mathematics/);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await smtp.close();
  }
}));
