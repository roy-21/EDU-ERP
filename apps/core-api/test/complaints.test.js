// Needs PostgreSQL. A guardian raises a complaint about their child and follows it: the office replies,
// keeps an internal note, assigns it, resolves it; the guardian reopens it, then closes it with a rating.
// Also: who may see and do what, and the email sent when it is resolved (fake SMTP, never real mail).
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

const as = (token) => async (method, path, body) => {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  return { status: res.status, data: json.data, error: json.error };
};

const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const rina = ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id, guardian: { name: "Mina Das", email: `mina${x.toLowerCase()}@example.com`, relationship: "Mother" } }), 201);
  const bilkis = ok(await ctx.call("POST", "/students", { fullName: "Bilkis Ara", programId: program.id, guardian: { name: "Rahim Uddin", email: `rahim${x.toLowerCase()}@example.com`, relationship: "Father" } }), 201);
  for (const s of [rina, bilkis]) await ctx.call("POST", `/students/${s.id}/guardian-account`);
  const guardian = async (student) => {
    const id = (await postgresService.query("SELECT guardian_user_id FROM erp_guardian_links WHERE institution_id = $1 AND student_id = $2", [ctx.institution, student.studentNo])).rows[0].guardian_user_id;
    await postgresService.query("UPDATE erp_users SET must_change_password = FALSE, password_changed_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [id]);
    const email = (await postgresService.query("SELECT email FROM erp_users WHERE id = $1", [id])).rows[0].email;
    return { id, email, call: as(jwt.sign({ userId: id, institutionId: ctx.institution, role: "GUARDIAN", email }, config.jwtSecret)) };
  };
  const mina = await guardian(rina);
  const rahim = await guardian(bilkis);
  // A teacher: no complaint permissions at first.
  const teacherId = await ensureUser("TEACHER", ctx.institution);
  const teacher = as(await tokenFor("TEACHER", ctx.institution));
  const adminId = await ensureUser("ADMIN", ctx.institution);
  return { ctx, rina, bilkis, mina, rahim, teacherId, teacher, adminId };
};

const notices = async (call) => ok(await call("GET", "/notifications")).items.filter((n) => n.kind === "COMPLAINT");

test("complaints: raised in the portal, answered, assigned, resolved, reopened and closed with a rating", live(async () => {
  const { ctx, rina, bilkis, mina, rahim, teacherId, teacher, adminId } = await school();
  const setupMails = smtp.state.messages.length;
  const mailsTo = (email) => smtp.state.messages.slice(setupMails).filter((m) => m.to.some((line) => line.toLowerCase().includes(email.toLowerCase()))).map((m) => decodeMail(m.raw));
  const forRina = (path) => `${path}${path.includes("?") ? "&" : "?"}student=${rina.studentNo}`;

  // Checks on what is raised.
  const { categories, complaints: none } = ok(await mina.call("GET", forRina("/portal/complaints")));
  assert.ok(categories.some((c) => c.id === "BULLYING" && c.serious));
  assert.deepStrictEqual(none, []);
  assert.strictEqual((await mina.call("POST", forRina("/portal/complaints"), { category: "NOPE", subject: "Broken fan", description: "The fan in class 7 has been broken for two weeks." })).status, 400);
  assert.strictEqual((await mina.call("POST", forRina("/portal/complaints"), { category: "FACILITIES", subject: "Fan", description: "Too short" })).status, 400);
  assert.strictEqual((await mina.call("POST", `/portal/complaints?student=${bilkis.studentNo}`, { category: "FACILITIES", subject: "Broken fan", description: "The fan in class 7 has been broken for two weeks." })).status, 404, "not her child");

  // Raised: bullying starts at high priority; everyone who handles complaints is told.
  const raised = ok(await mina.call("POST", forRina("/portal/complaints"), {
    category: "BULLYING", subject: "Rina is being teased", description: "Two older students keep teasing Rina during the tiffin break, near the canteen.",
  }), 201);
  const id = raised.complaint.id;
  assert.match(raised.complaint.referenceNo, /^CMP-\d{6}-\d{6}$/);
  assert.deepStrictEqual([raised.complaint.status, raised.complaint.priority, raised.complaint.studentName, raised.complaint.raisedBy.role], ["OPEN", "HIGH", "Rina Das", "GUARDIAN"]);
  assert.strictEqual(raised.complaint.assignedTo, undefined, "the raiser does not see who it is assigned to");
  let adminNotice = (await notices(ctx.call)).find((n) => n.data.complaintId === id);
  assert.ok(adminNotice, "the admin is told");
  assert.match(adminNotice.title, /^New complaint CMP-/);
  assert.match(adminNotice.body, /from Mina Das, guardian of Rina Das/);
  assert.strictEqual(adminNotice.link, `/admin/objection/complaint?open=${id}`);

  // Only the raiser sees it; another guardian cannot; a teacher without the permission cannot.
  assert.strictEqual((await rahim.call("GET", `/portal/complaints/${id}?student=${bilkis.studentNo}`)).status, 404);
  assert.strictEqual((await teacher("GET", "/complaints")).status, 403);
  assert.strictEqual((await teacher("POST", `/complaints/${id}/replies`, { body: "Hello" })).status, 403);

  // The office list: active first, with counts.
  let list = ok(await ctx.call("GET", "/complaints?status=ACTIVE"));
  assert.deepStrictEqual(list.complaints.map((c) => [c.id, c.waitingForOffice]), [[id, true]]);
  assert.deepStrictEqual([list.counts.OPEN, list.counts.seriousActive, list.canHandle], [1, 1, true]);
  assert.strictEqual(ok(await ctx.call("GET", `/complaints?search=${encodeURIComponent("teased")}`)).complaints.length, 1);
  assert.strictEqual(ok(await ctx.call("GET", "/complaints?search=nothing-like-this")).complaints.length, 0);

  // An internal note is not shown to the guardian. The first reply starts it.
  ok(await ctx.call("POST", `/complaints/${id}/replies`, { body: "Check with the class teacher first.", internal: true }), 201);
  let view = ok(await mina.call("GET", forRina(`/portal/complaints/${id}`)));
  assert.strictEqual(view.complaint.status, "OPEN");
  assert.ok(!view.events.some((e) => e.kind === "NOTE"));
  let office = ok(await ctx.call("POST", `/complaints/${id}/replies`, { body: "Thank you. We are speaking to the class teacher today." }), 201);
  assert.strictEqual(office.complaint.status, "IN_PROGRESS");
  assert.ok(office.complaint.firstResponseAt);
  assert.deepStrictEqual(office.events.map((e) => e.kind), ["CREATED", "NOTE", "REPLY", "STATUS"]);
  let minaNotice = (await notices(mina.call)).find((n) => n.data.complaintId === id);
  assert.strictEqual(minaNotice.title, `Reply on your complaint ${raised.complaint.referenceNo}`);
  assert.strictEqual(minaNotice.link, `/portal?student=${encodeURIComponent(rina.studentNo)}&tab=complaints&complaint=${id}`);
  assert.strictEqual(minaNotice.read, false);
  // Opening it marks the notice read.
  view = ok(await mina.call("GET", forRina(`/portal/complaints/${id}`)));
  assert.deepStrictEqual(view.events.map((e) => [e.kind, e.side]), [["CREATED", "RAISER"], ["REPLY", "STAFF"], ["STATUS", "STAFF"]]);
  assert.strictEqual((await notices(mina.call)).find((n) => n.data.complaintId === id).read, true);
  assert.deepStrictEqual([view.complaint.canReply, view.complaint.canReopen], [true, false]);

  // Assigning: only to someone who may handle complaints. Then the teacher is given the permission.
  assert.strictEqual((await ctx.call("PUT", `/complaints/${id}/assignee`, { userId: teacherId })).status, 400);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'objection.update', 'ALLOW')", [teacherId]);
  assert.ok(ok(await ctx.call("GET", "/complaints/handlers")).handlers.some((h) => h.userId === teacherId));
  office = ok(await ctx.call("PUT", `/complaints/${id}/assignee`, { userId: teacherId }));
  assert.deepStrictEqual(office.complaint.assignedTo, { userId: teacherId, name: "Test TEACHER" });
  assert.strictEqual((await notices(teacher)).find((n) => n.data.complaintId === id).title, `${raised.complaint.referenceNo} is assigned to you`);
  assert.strictEqual(ok(await teacher("GET", "/complaints?assigned=me")).complaints.length, 1);
  ok(await ctx.call("PUT", `/complaints/${id}/priority`, { priority: "URGENT" }));
  assert.strictEqual((await ctx.call("PUT", `/complaints/${id}/priority`, { priority: "SOON" })).status, 400);

  // The guardian adds to it: now only the assigned teacher is told, not every handler.
  const adminBefore = (await notices(ctx.call)).find((n) => n.data.complaintId === id);
  ok(await mina.call("POST", forRina(`/portal/complaints/${id}/replies`), { body: "It happened again today." }), 201);
  const teacherNotice = (await notices(teacher)).find((n) => n.data.complaintId === id);
  assert.match(teacherNotice.title, /new message from Mina Das/);
  assert.strictEqual(teacherNotice.read, false);
  adminNotice = (await notices(ctx.call)).find((n) => n.data.complaintId === id);
  assert.strictEqual(adminNotice.updatedAt, adminBefore.updatedAt, "the admin is not told again");
  assert.strictEqual(ok(await teacher("GET", "/complaints")).complaints[0].waitingForOffice, true);

  // Resolving needs a note; it emails the guardian.
  assert.strictEqual((await teacher("PUT", `/complaints/${id}/status`, { status: "RESOLVED" })).status, 400);
  office = ok(await teacher("PUT", `/complaints/${id}/status`, { status: "RESOLVED", note: "Spoke to both students and their guardians; a teacher now watches the canteen at tiffin." }));
  assert.strictEqual(office.complaint.status, "RESOLVED");
  assert.match(office.complaint.resolution, /teacher now watches/);
  assert.strictEqual((await teacher("PUT", `/complaints/${id}/status`, { status: "RESOLVED", note: "again" })).status, 409);
  const mail = mailsTo(mina.email);
  assert.strictEqual(mail.length, 1);
  assert.match(mail[0], /your complaint is resolved/);
  assert.match(mail[0], /teacher now watches the canteen/);
  assert.match(mail[0], new RegExp(`https://school.example.com/portal\\?student=`));
  assert.strictEqual((await notices(mina.call)).find((n) => n.data.complaintId === id).title, `Your complaint ${raised.complaint.referenceNo} is resolved`);

  // Resolved: no more messages, but it can be reopened (with a reason).
  assert.strictEqual((await mina.call("POST", forRina(`/portal/complaints/${id}/replies`), { body: "Hm" })).status, 409);
  assert.strictEqual((await mina.call("POST", forRina(`/portal/complaints/${id}/reopen`), {})).status, 400);
  view = ok(await mina.call("POST", forRina(`/portal/complaints/${id}/reopen`), { reason: "It happened again on Sunday." }));
  assert.deepStrictEqual([view.complaint.status, view.complaint.resolvedAt], ["IN_PROGRESS", null]);
  assert.match((await notices(teacher)).find((n) => n.data.complaintId === id).title, /reopened by Mina Das/);

  // Resolved again, then closed with a rating. Closed is final for both sides.
  ok(await teacher("PUT", `/complaints/${id}/status`, { status: "RESOLVED", note: "The two students were moved to another tiffin time." }));
  assert.strictEqual((await mina.call("POST", forRina(`/portal/complaints/${id}/close`), { rating: 9 })).status, 400);
  view = ok(await mina.call("POST", forRina(`/portal/complaints/${id}/close`), { rating: 4, note: "Thank you." }));
  assert.deepStrictEqual([view.complaint.status, view.complaint.rating, view.complaint.canClose, view.complaint.canReply], ["CLOSED", 4, false, false]);
  assert.strictEqual((await mina.call("POST", forRina(`/portal/complaints/${id}/close`), {})).status, 409);
  assert.strictEqual((await ctx.call("POST", `/complaints/${id}/replies`, { body: "One more thing" })).status, 409);
  ok(await ctx.call("POST", `/complaints/${id}/replies`, { body: "Filed.", internal: true }), 201);
  const full = ok(await ctx.call("GET", `/complaints/${id}`));
  assert.deepStrictEqual(full.events.map((e) => e.kind), ["CREATED", "NOTE", "REPLY", "STATUS", "ASSIGN", "PRIORITY", "DUE", "REPLY", "STATUS", "STATUS", "STATUS", "STATUS", "RATING", "NOTE"]);
  assert.strictEqual(mailsTo(mina.email).length, 2, "one email per resolution");

  // Withdrawing an open one; it cannot be rated.
  const second = ok(await mina.call("POST", forRina("/portal/complaints"), { category: "FACILITIES", subject: "Broken fan in class 7", description: "The ceiling fan in class 7 has been broken for two weeks." }), 201);
  assert.strictEqual(second.complaint.priority, "NORMAL");
  assert.strictEqual((await mina.call("POST", forRina(`/portal/complaints/${second.complaint.id}/close`), { rating: 5 })).status, 400);
  view = ok(await mina.call("POST", forRina(`/portal/complaints/${second.complaint.id}/close`), {}));
  assert.strictEqual(view.complaint.status, "CLOSED");
  assert.strictEqual(view.events.at(-1).body, "Withdrawn.");
  const detail = ok(await ctx.call("GET", `/complaints/${second.complaint.id}`));
  assert.deepStrictEqual(detail.sameStudent.map((c) => c.id), [id]);

  // The portal list, and the audit trail.
  const mine = ok(await mina.call("GET", forRina("/portal/complaints"))).complaints;
  assert.deepStrictEqual(mine.map((c) => c.status).sort(), ["CLOSED", "CLOSED"]);
  assert.strictEqual(mine.find((c) => c.id === id).replies, 1);
  assert.deepStrictEqual(ok(await rahim.call("GET", `/portal/complaints?student=${bilkis.studentNo}`)).complaints, []);
  const audits = (await postgresService.query("SELECT action FROM erp_audit_log WHERE institution_id = $1 AND entity_type = 'complaint' ORDER BY created_at", [ctx.institution])).rows.map((r) => r.action);
  assert.deepStrictEqual(audits, ["objection.complaint.reply", "objection.complaint.status", "objection.complaint.status"]);

  // At most five a day per person.
  for (let i = 0; i < 3; i += 1) ok(await mina.call("POST", forRina("/portal/complaints"), { category: "OTHER", subject: `Question ${i + 1}`, description: "A question for the office about the new school timings." }), 201);
  assert.strictEqual((await mina.call("POST", forRina("/portal/complaints"), { category: "OTHER", subject: "Question 4", description: "A question for the office about the new school timings." })).status, 429);
  assert.ok(adminId);
}));
