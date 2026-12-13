// Needs PostgreSQL. The grievance cell beyond plain complaints: a guardian challenges a released exam
// mark, an attendance mark and a payment; the office decides them (with an outcome), corrects the
// attendance from the case, keeps due dates; the guardian appeals a decision, and someone other than
// the first decider handles the appeal. The voice assistant opens a case too. Fake SMTP only.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("../dist/app");
const { config } = require("../dist/config/environment");
const { postgresService } = require("../dist/database/postgres");
const { createClient, ensureUser, live, removeInstitutions, tokenFor } = require("./hostel-helpers");
const { startFakeSmtp, decodeMail } = require("./fake-gateways");

let server;
let baseUrl;
let smtp;
const clients = [];
const ENV_KEYS = ["EMAIL_USER", "EMAIL_PASS", "EMAIL_SMTP_HOST", "EMAIL_SMTP_PORT", "EMAIL_SMTP_SECURE", "EMAIL_ALLOW_RESERVED", "APP_PUBLIC_URL"];
const savedEnv = {};

test.before(async () => {
  ENV_KEYS.forEach((key) => { savedEnv[key] = process.env[key]; delete process.env[key]; });
  await postgresService.initialize();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  smtp = await startFakeSmtp();
  Object.assign(process.env, { EMAIL_USER: "sender@example.com", EMAIL_PASS: "smtp-pass", EMAIL_SMTP_HOST: "127.0.0.1", EMAIL_SMTP_PORT: String(smtp.port),
    EMAIL_SMTP_SECURE: "false", EMAIL_ALLOW_RESERVED: "true", APP_PUBLIC_URL: "https://school.example.com" });
});

test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await smtp?.close();
  await new Promise((resolve) => server.close(resolve));
  ENV_KEYS.forEach((key) => { if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key]; });
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};

const as = (headers) => async (method, path, body) => {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: { ...headers, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  return { status: res.status, data: json.data, error: json.error };
};

const todayBd = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const shift = (day, days) => {
  const value = new Date(`${day}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  const adminId = await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const year = todayBd().slice(0, 4);
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: `${Number(year) - 1}-01-01`, endsOn: `${year}-12-31`, isCurrent: true }), 201);
  const a = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 7, name: "A", capacity: 40 }), 201);
  const bangla = ok(await ctx.call("POST", "/academics/courses", { code: `BAN${x}`, title: "Bangla", departmentId: dept.id, credits: 3 }), 201);
  const banglaA = ok(await ctx.call("POST", "/academics/classes", { courseId: bangla.id, sectionId: a.id }), 201);
  const rina = ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id, sectionId: a.id, guardian: { name: "Mina Das", email: `mina${x.toLowerCase()}@example.com`, relationship: "Mother" } }), 201);
  ok(await ctx.call("POST", `/students/${rina.id}/guardian-account`), 201);
  const minaId = (await postgresService.query("SELECT guardian_user_id FROM erp_guardian_links WHERE institution_id = $1 AND student_id = $2", [ctx.institution, rina.studentNo])).rows[0].guardian_user_id;
  await postgresService.query("UPDATE erp_users SET must_change_password = FALSE, password_changed_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [minaId]);
  const minaEmail = (await postgresService.query("SELECT email FROM erp_users WHERE id = $1", [minaId])).rows[0].email;
  const mina = as({ Authorization: `Bearer ${jwt.sign({ userId: minaId, institutionId: ctx.institution, role: "GUARDIAN", email: minaEmail }, config.jwtSecret)}` });
  const teacherId = await ensureUser("TEACHER", ctx.institution);
  const teacher = as({ Authorization: `Bearer ${await tokenFor("TEACHER", ctx.institution)}` });
  return { ctx, adminId, session, banglaA, rina, mina, minaEmail, teacherId, teacher };
};

test("grievances: result, attendance and payment challenges, decisions with outcomes, appeals, due dates and voice cases", live(async () => {
  const { ctx, adminId, session, banglaA, rina, mina, minaEmail, teacherId, teacher } = await school();
  const forRina = (path) => `${path}${path.includes("?") ? "&" : "?"}student=${rina.studentNo}`;
  const today = todayBd();

  // A released mark, an absence three days ago, one 40 days ago, and an invoice.
  ok(await ctx.call("POST", "/exams", { sessionId: session.id, name: "Midterm", weight: 30 }), 201);
  const midterm = ok(await ctx.call("GET", `/exams/classes/${banglaA.id}/assessments`)).assessments.find((item) => item.examName === "Midterm");
  ok(await ctx.call("PUT", `/exams/assessments/${midterm.id}/marks`, { maxMarks: 100, marks: [{ studentId: rina.id, marks: 45 }] }));
  ok(await ctx.call("POST", `/exams/assessments/${midterm.id}/lock`));
  ok(await ctx.call("POST", `/attendance/classes/${banglaA.id}`, { heldOn: shift(today, -3), slot: "1", marks: [{ studentId: rina.id, status: "ABSENT" }] }));
  const recentSession = (await postgresService.query("SELECT id FROM acad_attendance_sessions WHERE class_id = $1 AND held_on = $2", [banglaA.id, shift(today, -3)])).rows[0].id;
  const oldSession = `old-${Date.now()}`;
  await postgresService.query("INSERT INTO acad_attendance_sessions (id, institution_id, class_id, held_on, slot) VALUES ($1, $2, $3, $4, '1')", [oldSession, ctx.institution, banglaA.id, shift(today, -40)]);
  await postgresService.query("INSERT INTO acad_attendance_marks (session_id, student_id, status) VALUES ($1, $2, 'ABSENT')", [oldSession, rina.id]);
  const invoice = ok(await ctx.call("POST", "/finance/invoices", { studentId: rina.id, title: "Term 1 Tuition", dueDate: shift(today, 20), items: [{ description: "Tuition", amount: 5000 }] }), 201);
  const setupMails = smtp.state.messages.length;
  const mailsTo = (email) => smtp.state.messages.slice(setupMails).filter((m) => m.to.some((line) => line.toLowerCase().includes(email.toLowerCase()))).map((m) => decodeMail(m.raw));

  // What can be challenged: only the released mark, only the recent absence.
  const results = ok(await mina("GET", forRina("/portal/complaints/options?kind=RESULT")));
  assert.deepStrictEqual(results.items.map((i) => [i.assessmentId, i.marks, i.maxMarks, i.challenged]), [[midterm.id, 45, 100, false]]);
  const days = ok(await mina("GET", forRina("/portal/complaints/options?kind=ATTENDANCE")));
  assert.deepStrictEqual(days.items.map((i) => [i.sessionId, i.markedStatus]), [[recentSession, "ABSENT"]]);
  assert.deepStrictEqual(ok(await mina("GET", forRina("/portal/complaints/options?kind=PAYMENT"))).items.map((i) => [i.invoiceId, i.outstanding]), [[invoice.id, 5000]]);
  assert.strictEqual((await mina("GET", forRina("/portal/complaints/options?kind=NOPE"))).status, 400);

  // A result challenge, checked against the record; one at a time per mark.
  assert.strictEqual((await mina("POST", forRina("/portal/complaints"), { kind: "RESULT", assessmentId: "nope", description: "Question 4 was not counted in the total." })).status, 404);
  assert.strictEqual((await mina("POST", forRina("/portal/complaints"), { kind: "RESULT", assessmentId: midterm.id, claimedMarks: 150, description: "Question 4 was not counted in the total." })).status, 400);
  const result = ok(await mina("POST", forRina("/portal/complaints"), { kind: "RESULT", assessmentId: midterm.id, claimedMarks: 55, description: "Question 4 was not counted in the total; the script shows 10 more marks." }), 201).complaint;
  assert.match(result.referenceNo, /^RCH-\d{6}-\d{6}$/);
  assert.deepStrictEqual([result.kind, result.category, result.details.marks, result.details.claimedMarks], ["RESULT", "EXAM", 45, 55]);
  assert.match(result.subject, /^Result: BAN\w+ Midterm, marks 45\/100$/);
  assert.strictEqual((await mina("POST", forRina("/portal/complaints"), { kind: "RESULT", assessmentId: midterm.id, description: "Again: question 4 was not counted at all." })).status, 409);
  assert.strictEqual(ok(await mina("GET", forRina("/portal/complaints/options?kind=RESULT"))).items[0].challenged, true);

  // Attendance: the old day is past the window; the recent one is raised.
  assert.strictEqual((await mina("POST", forRina("/portal/complaints"), { kind: "ATTENDANCE", sessionId: oldSession, description: "Rina was in class that day, she sat in the back." })).status, 409);
  assert.strictEqual((await mina("POST", forRina("/portal/complaints"), { kind: "ATTENDANCE", sessionId: recentSession, claimedStatus: "ABSENT", description: "Rina was in class that day, she sat in the back." })).status, 400);
  const absence = ok(await mina("POST", forRina("/portal/complaints"), { kind: "ATTENDANCE", sessionId: recentSession, description: "Rina was in class that day, she sat in the back row." }), 201).complaint;
  assert.match(absence.referenceNo, /^ACH-/);
  assert.deepStrictEqual([absence.details.markedStatus, absence.details.claimedStatus], ["ABSENT", "PRESENT"]);

  // Payment: needs an invoice or a transaction ID.
  assert.strictEqual((await mina("POST", forRina("/portal/complaints"), { kind: "PAYMENT", amount: 500, description: "We paid by bKash but it does not show yet." })).status, 400);
  const payment = ok(await mina("POST", forRina("/portal/complaints"), { kind: "PAYMENT", invoiceId: invoice.id, trxId: "TRX 9A8B7C", amount: 2000, paidOn: shift(today, -1), method: "BKASH", description: "We paid 2000 by bKash yesterday but it does not show yet." }), 201).complaint;
  assert.match(payment.referenceNo, /^PAY-/);
  assert.strictEqual(payment.details.trxId, "TRX9A8B7C");
  assert.match(payment.subject, /Tk 2000 trx TRX9A8B7C for /);

  // The office: per-type lists with due dates; the admin is told with a link to the right page.
  const notice = ok(await ctx.call("GET", "/notifications")).items.find((n) => n.data?.complaintId === result.id);
  assert.strictEqual(notice.link, `/admin/objection/result-challenge?open=${result.id}`);
  const list = ok(await ctx.call("GET", "/complaints?kind=RESULT"));
  assert.deepStrictEqual(list.complaints.map((c) => [c.id, c.dueOn, c.overdue]), [[result.id, shift(today, 10), false]]);
  assert.strictEqual(list.counts.OPEN, 1, "counts follow the type");

  // The record now, next to the snapshot.
  let detail = ok(await ctx.call("GET", `/complaints/${result.id}`));
  assert.deepStrictEqual([detail.context.marks, detail.context.locked, detail.context.changed], [45, true, false]);
  ok(await ctx.call("POST", "/finance/payments", { invoiceId: invoice.id, amount: 2000, method: "BKASH", reference: "trx9a8b7c", paidOn: shift(today, -1) }), 201);
  detail = ok(await ctx.call("GET", `/complaints/${payment.id}`));
  assert.deepStrictEqual([detail.context.invoice.paid, detail.context.invoice.outstanding], [2000, 3000]);
  assert.deepStrictEqual(detail.context.trxMatches.map((m) => [m.source, m.amount]), [["RECORDED", 2000]]);

  // Deciding a challenge needs an outcome. Rejected; the guardian is emailed and may appeal.
  assert.strictEqual((await ctx.call("PUT", `/complaints/${result.id}/status`, { status: "RESOLVED", note: "Rechecked the script." })).status, 400);
  ok(await ctx.call("PUT", `/complaints/${result.id}/status`, { status: "RESOLVED", outcome: "REJECTED", note: "Rechecked the script: question 4 was answered on the wrong page and cannot be counted." }));
  const mail = mailsTo(minaEmail);
  assert.strictEqual(mail.length, 1);
  assert.match(mail[0], /your result challenge is resolved/);
  assert.match(mail[0], /Not accepted/);
  assert.match(mail[0], /appeal it from the portal/);
  let view = ok(await mina("GET", forRina(`/portal/complaints/${result.id}`)));
  assert.deepStrictEqual([view.complaint.outcome, view.complaint.outcomeLabel, view.complaint.canAppeal], ["REJECTED", "Not accepted", true]);

  // The appeal: once, with a real reason; the parent shows it.
  assert.strictEqual((await mina("POST", forRina(`/portal/complaints/${result.id}/appeal`), { reason: "Too short" })).status, 400);
  const appeal = ok(await mina("POST", forRina(`/portal/complaints/${result.id}/appeal`), { reason: "The exam rules allow answers on any page if they are labelled; question 4 was labelled." }), 201).complaint;
  assert.match(appeal.referenceNo, /^APL-/);
  assert.deepStrictEqual([appeal.kind, appeal.priority, appeal.appealOf.id, appeal.appealOf.outcome], ["APPEAL", "HIGH", result.id, "REJECTED"]);
  assert.strictEqual((await mina("POST", forRina(`/portal/complaints/${result.id}/appeal`), { reason: "The exam rules allow answers on any page if they are labelled." })).status, 409);
  assert.strictEqual((await mina("POST", forRina(`/portal/complaints/${appeal.id}/appeal`), { reason: "Appealing the appeal is not possible at all, surely." })).status, 409);
  view = ok(await mina("GET", forRina(`/portal/complaints/${result.id}`)));
  assert.deepStrictEqual([view.complaint.canAppeal, view.complaint.appeal.id], [false, appeal.id]);
  assert.strictEqual(view.events.at(-1).kind, "APPEALED");

  // The first decider cannot decide or be given the appeal; another handler can.
  detail = ok(await ctx.call("GET", `/complaints/${appeal.id}`));
  assert.deepStrictEqual([detail.canDecide, detail.appealOf.decidedBy], [false, "you"]);
  assert.strictEqual((await ctx.call("PUT", `/complaints/${appeal.id}/status`, { status: "RESOLVED", outcome: "ACCEPTED", note: "Agreed." })).status, 403);
  assert.strictEqual((await ctx.call("PUT", `/complaints/${appeal.id}/assignee`, { userId: adminId })).status, 400);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'objection.update', 'ALLOW')", [teacherId]);
  ok(await ctx.call("PUT", `/complaints/${appeal.id}/assignee`, { userId: teacherId }));
  const decided = ok(await teacher("PUT", `/complaints/${appeal.id}/status`, { status: "RESOLVED", outcome: "ACCEPTED", note: "The rules do allow labelled answers. Marks will be updated to 55." }));
  assert.deepStrictEqual([decided.complaint.status, decided.complaint.outcome], ["RESOLVED", "ACCEPTED"]);
  assert.strictEqual(ok(await mina("GET", forRina(`/portal/complaints/${appeal.id}`))).complaint.canAppeal, false);

  // Accepting the attendance challenge by correcting the mark from the case.
  detail = ok(await ctx.call("GET", `/complaints/${absence.id}`));
  assert.deepStrictEqual([detail.canCorrectAttendance, detail.context.status], [true, "ABSENT"]);
  assert.strictEqual((await ctx.call("POST", `/complaints/${result.id}/correct-attendance`, {})).status, 409, "not an attendance case");
  detail = ok(await ctx.call("POST", `/complaints/${absence.id}/correct-attendance`, {}));
  assert.deepStrictEqual([detail.complaint.status, detail.complaint.outcome, detail.context.status], ["RESOLVED", "ACCEPTED", "PRESENT"]);
  assert.match(detail.complaint.resolution, /changed from absent to present/);
  assert.strictEqual((await postgresService.query("SELECT status FROM acad_attendance_marks WHERE session_id = $1 AND student_id = $2", [recentSession, rina.id])).rows[0].status, "PRESENT");
  assert.strictEqual((await ctx.call("POST", `/complaints/${absence.id}/correct-attendance`, {})).status, 409, "already decided");
  view = ok(await mina("GET", forRina(`/portal/complaints/${absence.id}`)));
  assert.deepStrictEqual(view.events.map((e) => e.kind), ["CREATED", "CORRECTED", "STATUS"]);

  // Due dates: never in the past; an overdue case is listed as overdue.
  assert.strictEqual((await ctx.call("PUT", `/complaints/${payment.id}/due`, { dueOn: shift(today, -1) })).status, 400);
  detail = ok(await ctx.call("PUT", `/complaints/${payment.id}/due`, { dueOn: shift(today, 2) }));
  assert.strictEqual(detail.complaint.dueOn, shift(today, 2));
  assert.strictEqual(detail.events.at(-1).kind, "DUE");
  await postgresService.query("UPDATE cmp_complaints SET due_on = $2 WHERE id = $1", [payment.id, shift(today, -2)]);
  const overdue = ok(await ctx.call("GET", "/complaints?overdue=1"));
  assert.deepStrictEqual(overdue.complaints.map((c) => [c.id, c.overdue]), [[payment.id, true]]);
  assert.strictEqual(overdue.counts.overdue, 1);

  // The voice assistant opens a case with its service token; it cannot be answered in the portal.
  const voiceToken = config.serviceSecretVoice;
  const voice = as({ "X-Service-Token": voiceToken, "X-Institution-Id": ctx.institution });
  assert.strictEqual((await mina("POST", "/objections", { title: "x", description: "y" })).status, 403);
  assert.strictEqual((await voice("POST", "/objections", { description: "No title" })).status, 400);
  const call = ok(await voice("POST", "/objections", {
    source: "AI_VOICE_CALL", category: "GRADE_DISPUTE", severity: "HIGH", studentId: rina.studentNo,
    title: "Voice Call: Midterm marks dispute", description: "Caller says the midterm marks were entered wrongly.", callSessionId: "call_session_9921",
  }), 201);
  assert.deepStrictEqual([call.source, call.status, call.kind, call.priority], ["AI_VOICE_CALL", "OPEN", "RESULT", "HIGH"]);
  const voiceList = ok(await ctx.call("GET", "/complaints?source=VOICE_AI")).complaints;
  assert.deepStrictEqual(voiceList.map((c) => [c.id, c.studentName, c.callSessionId, c.raisedBy.name]), [[call.id, "Rina Das", "call_session_9921", "Voice assistant"]]);
  assert.strictEqual((await ctx.call("POST", `/complaints/${call.id}/replies`, { body: "We will call back." })).status, 409);
  ok(await ctx.call("POST", `/complaints/${call.id}/replies`, { body: "Called the guardian back.", internal: true }), 201);
  assert.strictEqual(ok(await ctx.call("GET", "/objections")).length, 1);
  assert.strictEqual(ok(await ctx.call("GET", "/notifications")).items.find((n) => n.data?.complaintId === call.id).link, `/admin/objection/ai-notices?open=${call.id}`);

  // The dashboard summary.
  const summary = ok(await ctx.call("GET", "/complaints/summary"));
  const byKind = Object.fromEntries(summary.kinds.map((k) => [k.kind, k]));
  assert.deepStrictEqual([byKind.RESULT.resolved, byKind.RESULT.open, byKind.APPEAL.resolved, byKind.ATTENDANCE.resolved, byKind.PAYMENT.open], [1, 1, 1, 1, 1]);
  assert.deepStrictEqual([summary.totals.active, summary.totals.overdue, summary.totals.voiceActive], [2, 1, 1]);
  assert.strictEqual(summary.last90Days.raised, 5);
  assert.ok(summary.last90Days.outcomes.some((o) => o.kind === "RESULT" && o.outcome === "REJECTED"));
  assert.strictEqual(summary.dueSoon[0].id, payment.id, "overdue first");
  assert.ok(summary.recent.some((r) => r.kind === "CORRECTED"));
  assert.strictEqual((await teacher("GET", "/complaints/summary")).status, 200, "a handler may see it");
}));

// ---- The rules that must hold in the less common cases -----------------------------------------

const grant = (userId, ...keys) => postgresService.query(
  "INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) SELECT $1, key, 'ALLOW' FROM UNNEST($2::text[]) AS key ON CONFLICT DO NOTHING", [userId, keys]);
const WHY = "This is a long enough explanation of what is wrong here.";
const raiserOf = (call, student) => {
  const url = (path) => `/portal/complaints${path}${path.includes("?") ? "&" : "?"}student=${student.studentNo}`;
  return { raise: (body) => call("POST", url(""), { description: WHY, ...body }), get: (id) => call("GET", url(`/${id}`)), post: (id, action, body) => call("POST", url(`/${id}/${action}`), body || {}), options: (kind) => call("GET", url(`/options?kind=${kind}`)) };
};
const complaint = { kind: "COMPLAINT", category: "FACILITIES", subject: "Broken fan in class 7" };

test("appeals: the first decider stays out, however the original was decided; the decision on an appeal is final", live(async () => {
  const { ctx, adminId, rina, mina, teacherId, teacher } = await school();
  const my = raiserOf(mina, rina);

  // Closed without a resolution is a decision too: whoever closed it cannot decide the appeal.
  const closed = ok(await my.raise(complaint), 201).complaint;
  ok(await ctx.call("PUT", `/complaints/${closed.id}/status`, { status: "CLOSED", note: "Not something the school handles." }));
  const first = ok(await my.post(closed.id, "appeal", { reason: WHY }), 201).complaint;
  assert.strictEqual((await ctx.call("PUT", `/complaints/${first.id}/status`, { status: "RESOLVED", outcome: "REJECTED", note: "Same as before." })).status, 403);
  assert.strictEqual((await ctx.call("PUT", `/complaints/${first.id}/assignee`, { userId: adminId })).status, 400);

  // With nobody else to decide it, the first decider still hears about the appeal, to hand it over.
  const alone = ok(await ctx.call("GET", "/notifications")).items.find((n) => n.data?.complaintId === first.id);
  assert.ok(alone, "the appeal does not wait unseen");
  assert.match(alone.body, /someone else/i);

  // Once under appeal the original cannot be reopened, which would also forget who decided it.
  const second = ok(await my.raise({ ...complaint, subject: "Broken window in class 7" }), 201).complaint;
  ok(await ctx.call("PUT", `/complaints/${second.id}/status`, { status: "RESOLVED", note: "The window was checked and is fine." }));
  const appeal = ok(await my.post(second.id, "appeal", { reason: WHY }), 201).complaint;
  assert.strictEqual((await my.post(second.id, "reopen", { reason: "It is still broken." })).status, 409);
  assert.strictEqual((await ctx.call("PUT", `/complaints/${second.id}/status`, { status: "IN_PROGRESS" })).status, 409);
  assert.strictEqual((await ctx.call("PUT", `/complaints/${appeal.id}/status`, { status: "RESOLVED", outcome: "REJECTED", note: "Same as before." })).status, 403);

  // Decided by someone else: final for the family, and the first decider cannot undo it.
  await grant(teacherId, "objection.read", "objection.update");
  ok(await teacher("PUT", `/complaints/${appeal.id}/status`, { status: "RESOLVED", outcome: "ACCEPTED", note: "The window is broken and will be replaced." }));
  assert.strictEqual(ok(await my.get(appeal.id)).complaint.canReopen, false);
  assert.strictEqual((await my.post(appeal.id, "reopen", { reason: "One more thing." })).status, 409);
  assert.strictEqual((await ctx.call("PUT", `/complaints/${appeal.id}/status`, { status: "IN_PROGRESS" })).status, 403);
}));

test("one open case per payment: by invoice or by transaction ID, and not through reopening", live(async () => {
  const { ctx, rina, mina } = await school();
  const my = raiserOf(mina, rina);
  const invoice = ok(await ctx.call("POST", "/finance/invoices", { studentId: rina.id, title: "Tuition", dueDate: shift(todayBd(), 20), items: [{ description: "Tuition", amount: 5000 }] }), 201);
  const withTrx = ok(await my.raise({ kind: "PAYMENT", invoiceId: invoice.id, trxId: "AAA111" }), 201).complaint;
  assert.strictEqual((await my.raise({ kind: "PAYMENT", invoiceId: invoice.id })).status, 409, "the same invoice without the transaction ID");
  assert.strictEqual((await my.raise({ kind: "PAYMENT", trxId: "aaa111" })).status, 409, "the same transaction without the invoice");
  // A different payment towards the same invoice is its own case.
  ok(await my.raise({ kind: "PAYMENT", invoiceId: invoice.id, trxId: "BBB222" }), 201);
  // A decided case cannot be reopened next to a newer one about the same payment.
  ok(await ctx.call("PUT", `/complaints/${withTrx.id}/status`, { status: "RESOLVED", outcome: "ACCEPTED", note: "The payment is recorded now." }));
  ok(await my.raise({ kind: "PAYMENT", trxId: "AAA111" }), 201);
  assert.strictEqual((await my.post(withTrx.id, "reopen", { reason: "It is gone again." })).status, 409);
  assert.strictEqual((await ctx.call("PUT", `/complaints/${withTrx.id}/status`, { status: "IN_PROGRESS" })).status, 409);
}));

test("correcting attendance from a case: an old absence notice is corrected too, under the register's own rules", live(async () => {
  const { ctx, banglaA, rina, mina, teacherId, teacher } = await school();
  const my = raiserOf(mina, rina);
  const minaId = (await postgresService.query("SELECT guardian_user_id FROM erp_guardian_links WHERE institution_id = $1 AND student_id = $2", [ctx.institution, rina.studentNo])).rows[0].guardian_user_id;
  // An absence 12 days ago, with the notice and the email the guardian got then.
  const absentOn = async (day, slot) => {
    const id = `s-${ctx.institution.slice(5, 20)}-${day}-${slot}`;
    await postgresService.query("INSERT INTO acad_attendance_sessions (id, institution_id, class_id, held_on, slot) VALUES ($1, $2, $3, $4, $5)", [id, ctx.institution, banglaA.id, day, slot]);
    await postgresService.query("INSERT INTO acad_attendance_marks (session_id, student_id, status, note) VALUES ($1, $2, 'ABSENT', 'Not seen')", [id, rina.id]);
    return id;
  };
  const old = await absentOn(shift(todayBd(), -12), "1");
  await postgresService.query(
    `INSERT INTO erp_user_notifications (id, institution_id, user_id, kind, ref_key, title, body, student_no, data, email_status, emailed_at)
     VALUES ($1, $2, $3, 'ABSENT', $4, 'Rina Das is absent from Bangla', 'Absent', $5, '{}', 'SENT', NOW() - INTERVAL '12 days')`,
    [`n-${old}`, ctx.institution, minaId, `absent:${old}:${rina.id}`, rina.studentNo]);
  const raised = ok(await my.raise({ kind: "ATTENDANCE", sessionId: old }), 201).complaint;

  // A teacher who may handle cases, but does not teach this class, cannot change its register.
  await grant(teacherId, "objection.read", "objection.update");
  let view = ok(await teacher("GET", `/complaints/${raised.id}`));
  assert.strictEqual(view.canCorrectAttendance, false);
  assert.ok(view.correctBlocked, "and is told why");
  assert.strictEqual((await teacher("POST", `/complaints/${raised.id}/correct-attendance`, {})).status, 403);

  // The class's own teacher can, but only for a week; older days need approve rights.
  const own = ok(await ctx.call("POST", "/teachers", { employeeNo: `T${Date.now()}`, fullName: "Shirin Akter", departmentId: (await postgresService.query("SELECT id FROM acad_departments WHERE institution_id = $1", [ctx.institution])).rows[0].id }), 201);
  await postgresService.query("UPDATE acad_classes SET teacher_id = $2 WHERE id = $1", [banglaA.id, own.id]);
  await postgresService.query("UPDATE erp_users SET linked_type = 'TEACHER', linked_id = $2 WHERE id = $1", [teacherId, own.employeeNo]);
  assert.strictEqual((await teacher("POST", `/complaints/${raised.id}/correct-attendance`, {})).status, 403, "older than a week");
  const recent = ok(await my.raise({ kind: "ATTENDANCE", sessionId: await absentOn(shift(todayBd(), -2), "2") }), 201).complaint;
  ok(await teacher("POST", `/complaints/${recent.id}/correct-attendance`, {}));

  // The admin corrects the old day: the notice becomes a correction and the correction is emailed.
  view = ok(await ctx.call("POST", `/complaints/${raised.id}/correct-attendance`, {}));
  assert.strictEqual(view.complaint.status, "RESOLVED");
  const notice = (await postgresService.query("SELECT kind, body, email_status FROM erp_user_notifications WHERE ref_key = $1", [`absent:${old}:${rina.id}`])).rows[0];
  assert.deepStrictEqual([notice.kind, notice.email_status], ["ABSENT_CORRECTED", "PENDING"]);
  assert.match(notice.body, /now marked present/);
  const audits = (await postgresService.query("SELECT summary FROM erp_audit_log WHERE institution_id = $1 AND entity_type = 'Attendance' AND entity_id = $2", [ctx.institution, old])).rows;
  assert.match(audits[0]?.summary || "", /absent to present/, "the register's own history shows it");
}));

test("due dates follow the priority until someone sets one, and start again when a case is reopened", live(async () => {
  const { ctx, rina, mina } = await school();
  const my = raiserOf(mina, rina);
  const today = todayBd();
  const item = ok(await my.raise(complaint), 201).complaint;
  const due = async (method, path, body) => ok(await ctx.call(method, `/complaints/${item.id}${path}`, body)).complaint.dueOn;
  assert.strictEqual(await due("GET", ""), shift(today, 10));
  assert.strictEqual(await due("PUT", "/priority", { priority: "URGENT" }), shift(today, 2));
  assert.strictEqual(await due("PUT", "/priority", { priority: "LOW" }), shift(today, 15));
  assert.strictEqual(await due("PUT", "/due", { dueOn: shift(today, 4) }), shift(today, 4));
  assert.strictEqual(await due("PUT", "/priority", { priority: "HIGH" }), shift(today, 4), "a date set by hand stays");
  // Reopened by the office long after it was due: not overdue at once.
  ok(await ctx.call("PUT", `/complaints/${item.id}/status`, { status: "RESOLVED", note: "The fan was repaired." }));
  await postgresService.query("UPDATE cmp_complaints SET due_on = $2 WHERE id = $1", [item.id, shift(today, -5)]);
  const again = ok(await ctx.call("PUT", `/complaints/${item.id}/status`, { status: "IN_PROGRESS" })).complaint;
  assert.deepStrictEqual([again.overdue, again.dueOn], [false, shift(today, 5)]);
}));

test("a decision to close without a resolution is emailed too, since it can be appealed", live(async () => {
  const { ctx, rina, mina, minaEmail } = await school();
  const my = raiserOf(mina, rina);
  const item = ok(await my.raise(complaint), 201).complaint;
  const before = smtp.state.messages.length;
  ok(await ctx.call("PUT", `/complaints/${item.id}/status`, { status: "CLOSED", note: "The building belongs to the city, please write to them." }));
  const mails = smtp.state.messages.slice(before).filter((m) => m.to.some((line) => line.toLowerCase().includes(minaEmail.toLowerCase()))).map((m) => decodeMail(m.raw));
  assert.strictEqual(mails.length, 1);
  assert.match(mails[0], /belongs to the city/);
  assert.match(mails[0], /appeal/);
  assert.doesNotMatch(mails[0], /reopen it/);
}));

test("voice cases: harassment is filed as such, and only where grievances are handled", live(async () => {
  const { ctx } = await school();
  const voice = as({ "X-Service-Token": config.serviceSecretVoice, "X-Institution-Id": ctx.institution });
  // What voice-api really sends.
  const call = { source: "AI_VOICE_CALL", category: "HARASSMENT_DISCIPLINE", severity: "URGENT", title: "Voice Call Objection: Harassment Discipline", description: "Caller statement: my son is being bullied", callSessionId: "c-1" };
  const filed = ok(await voice("POST", "/objections", call), 201);
  const seen = ok(await ctx.call("GET", `/complaints/${filed.id}`)).complaint;
  assert.deepStrictEqual([seen.category, seen.priority, seen.dueOn], ["BULLYING", "URGENT", shift(todayBd(), 2)]);
  const unknown = as({ "X-Service-Token": config.serviceSecretVoice, "X-Institution-Id": `test-missing-${Date.now()}` });
  assert.strictEqual((await unknown("POST", "/objections", call)).status, 404);
  await postgresService.query("DELETE FROM erp_tenant_modules WHERE tenant_id = $1 AND module_id = 'objection'", [ctx.institution]);
  assert.strictEqual((await voice("POST", "/objections", call)).status, 409);
}));

test("a student raises a challenge for themselves and cannot reach a guardian's case", live(async () => {
  const { ctx, rina, mina } = await school();
  const studentId = await ensureUser("STUDENT", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2 WHERE id = $1", [studentId, rina.studentNo]);
  const student = raiserOf((method, path, body) => ctx.call(method, path, body, "STUDENT"), rina);
  const invoice = ok(await ctx.call("POST", "/finance/invoices", { studentId: rina.id, title: "Tuition", dueDate: shift(todayBd(), 20), items: [{ description: "Tuition", amount: 100 }] }), 201);
  const own = ok(await student.raise({ kind: "PAYMENT", invoiceId: invoice.id }), 201).complaint;
  assert.strictEqual(own.raisedBy.role, "STUDENT");
  assert.strictEqual(ok(await student.options("PAYMENT")).items[0].challenged, true);
  const guardians = ok(await raiserOf(mina, rina).raise(complaint), 201).complaint;
  assert.strictEqual((await student.get(guardians.id)).status, 404);
}));
