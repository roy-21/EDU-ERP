// Needs PostgreSQL. Guardian management for the office: the directory (with and without portal
// accounts), links with primary / emergency / pickup, messages to a class (in the portal and by
// email, fake SMTP only), and a parent-teacher meeting the guardians answer in the portal.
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
const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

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
const until = async (check, what) => {
  for (let i = 0; i < 100; i += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
};

const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const lx = x.toLowerCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: shift(today(), -60), endsOn: shift(today(), 120), isCurrent: true }), 201);
  const a = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 7, name: "A", capacity: 40 }), 201);
  const b = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 8, name: "B", capacity: 40 }), 201);
  const mina = { name: "Mina Das", email: `mina${lx}@example.com`, relationship: "Mother", phone: "01711000001" };
  const rina = ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id, sectionId: a.id, guardian: mina }), 201);
  const tanim = ok(await ctx.call("POST", "/students", { fullName: "Tanim Das", programId: program.id, sectionId: b.id, guardian: mina }), 201);
  const bilkis = ok(await ctx.call("POST", "/students", { fullName: "Bilkis Ara", programId: program.id, sectionId: a.id, guardian: { name: "Rahim Uddin", email: `rahim${lx}@example.com`, relationship: "Father" } }), 201);
  // Guardian on record, no portal account yet.
  const sumi = ok(await ctx.call("POST", "/students", { fullName: "Sumi Akter", programId: program.id, sectionId: a.id, guardian: { name: "Nasima Akter", email: `nasima${lx}@example.com`, relationship: "Mother" } }), 201);
  // No guardian at all.
  ok(await ctx.call("POST", "/students", { fullName: "Orphan Test", programId: program.id, sectionId: b.id }), 201);
  for (const s of [rina, tanim, bilkis]) ok(await ctx.call("POST", `/students/${s.id}/guardian-account`), 201);
  const accountOf = async (student) => {
    const id = (await postgresService.query("SELECT guardian_user_id FROM erp_guardian_links WHERE institution_id = $1 AND student_id = $2", [ctx.institution, student.studentNo])).rows[0].guardian_user_id;
    await postgresService.query("UPDATE erp_users SET must_change_password = FALSE, password_changed_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [id]);
    const email = (await postgresService.query("SELECT email FROM erp_users WHERE id = $1", [id])).rows[0].email;
    return { id, email, call: as(jwt.sign({ userId: id, institutionId: ctx.institution, role: "GUARDIAN", email }, config.jwtSecret)) };
  };
  return { ctx, program, a, b, rina, tanim, bilkis, sumi, minaUser: await accountOf(rina), rahimUser: await accountOf(bilkis), lx };
};

test("guardian management: directory, links, messages and meetings", live(async () => {
  const { ctx, program, a, rina, tanim, bilkis, sumi, minaUser, rahimUser, lx } = await school();
  const setupMails = smtp.state.messages.length;
  const mailsTo = (email) => smtp.state.messages.slice(setupMails).filter((m) => m.to.some((line) => line.toLowerCase().includes(email.toLowerCase()))).map((m) => decodeMail(m.raw));

  // Permissions: a teacher has no guardian permissions.
  await ensureUser("TEACHER", ctx.institution);
  const teacher = as(await tokenFor("TEACHER", ctx.institution));
  assert.strictEqual((await teacher("GET", "/guardians")).status, 403);
  assert.strictEqual((await teacher("POST", "/guardians/messages", {})).status, 403);

  // Directory: two accounts (Mina with two children), one guardian without an account, one student without a guardian.
  let dir = ok(await ctx.call("GET", "/guardians"));
  assert.deepStrictEqual(dir.counts, { accounts: 2, active: 2, neverSignedIn: 2, withoutAccount: 1, studentsWithoutGuardian: 1 });
  const minaEntry = dir.guardians.find((g) => g.id === minaUser.id);
  assert.deepStrictEqual([minaEntry.fullName, minaEntry.phone, minaEntry.status, minaEntry.hasAccount], ["Mina Das", "01711000001", "ACTIVE", true]);
  assert.deepStrictEqual(minaEntry.children.map((c) => [c.name, c.className, c.relationship]), [["Rina Das", "Class 7 A", "Mother"], ["Tanim Das", "Class 8 B", "Mother"]]);
  const nasima = dir.guardians.find((g) => !g.hasAccount);
  assert.deepStrictEqual([nasima.fullName, nasima.status, nasima.children.map((c) => c.name)], ["Nasima Akter", "NO_ACCOUNT", ["Sumi Akter"]]);
  assert.deepStrictEqual(ok(await ctx.call("GET", "/guardians?search=tanim")).guardians.map((g) => g.id), [minaUser.id]);
  assert.deepStrictEqual(ok(await ctx.call("GET", "/guardians?account=no")).guardians.map((g) => g.fullName), ["Nasima Akter"]);

  // Profile and edits.
  let profile = ok(await ctx.call("GET", `/guardians/${minaUser.id}`));
  assert.deepStrictEqual([profile.guardian.username.length > 0, profile.children.length, profile.activity.chat.threads, profile.activity.onlinePayments.count], [true, 2, 0, 0]);
  assert.strictEqual((await ctx.call("GET", `/guardians/${(await ensureUser("TEACHER", ctx.institution))}`)).status, 404, "not a guardian");
  profile = ok(await ctx.call("PUT", `/guardians/${minaUser.id}`, { phone: "01711000009", role: "ADMIN" }));
  assert.strictEqual(profile.guardian.phone, "01711000009");
  assert.strictEqual((await postgresService.query("SELECT role FROM erp_users WHERE id = $1", [minaUser.id])).rows[0].role, "GUARDIAN", "role cannot be changed here");

  // Links: flags, one primary per student, kept when the system page rewrites the links.
  let links = ok(await ctx.call("PUT", `/guardians/${minaUser.id}/links/${rina.studentNo}`, { isPrimary: true, emergencyContact: true, canPickup: false }));
  assert.deepStrictEqual(links.children.find((c) => c.studentNo === rina.studentNo), { studentId: rina.id, studentNo: rina.studentNo, name: "Rina Das", className: "Class 7 A", relationship: "Mother", isPrimary: true, emergencyContact: true, canPickup: false });
  assert.strictEqual((await ctx.call("PUT", `/guardians/${minaUser.id}/links/${rina.studentNo}`, { canPickup: "yes" })).status, 400);
  // Rahim is linked to Rina too and becomes her primary: Mina stops being primary.
  assert.strictEqual((await ctx.call("POST", `/guardians/${rahimUser.id}/links`, { studentNo: "NOPE-1" })).status, 404);
  ok(await ctx.call("POST", `/guardians/${rahimUser.id}/links`, { studentNo: rina.studentNo, relationship: "Uncle" }), 201);
  assert.strictEqual((await ctx.call("POST", `/guardians/${rahimUser.id}/links`, { studentNo: rina.studentNo })).status, 409);
  ok(await ctx.call("PUT", `/guardians/${rahimUser.id}/links/${rina.studentNo}`, { isPrimary: true }));
  const rinaGuardians = ok(await ctx.call("GET", `/guardians/of-student/${rina.studentNo}`)).guardians;
  assert.deepStrictEqual(rinaGuardians.map((g) => [g.fullName, g.isPrimary, g.emergencyContact, g.canPickup]), [["Rahim Uddin", true, false, true], ["Mina Das", false, true, false]]);
  ok(await ctx.call("PUT", `/system/users/${minaUser.id}/wards`, { wards: [{ studentId: rina.studentNo, relationship: "Mother" }, { studentId: tanim.studentNo, relationship: "Mother" }] }));
  links = ok(await ctx.call("GET", `/guardians/${minaUser.id}`)).children;
  assert.deepStrictEqual(links.find((c) => c.studentNo === rina.studentNo).emergencyContact, true, "flags survive the system page");
  ok(await ctx.call("DELETE", `/guardians/${rahimUser.id}/links/${rina.studentNo}`));
  assert.strictEqual((await ctx.call("DELETE", `/guardians/${rahimUser.id}/links/${rina.studentNo}`)).status, 404);
  assert.ok(ok(await ctx.call("GET", "/guardians/students?search=sumi")).students.some((s) => s.studentNo === sumi.studentNo));

  // An account for the guardian on Sumi's record.
  const made = ok(await ctx.call("POST", "/guardians/accounts", { studentId: sumi.id }), 201);
  assert.ok(made.username);
  dir = ok(await ctx.call("GET", "/guardians"));
  assert.deepStrictEqual([dir.counts.accounts, dir.counts.withoutAccount], [3, 0]);
  const nasimaId = dir.guardians.find((g) => g.fullName === "Nasima Akter").id;
  // Turn Nasima's account off: she no longer gets portal messages, but her student keeps a record guardian.
  ok(await ctx.call("PUT", `/guardians/${nasimaId}`, { status: "INACTIVE" }));

  // A message to class 7 A: Mina (Rina) and Rahim (Bilkis) in the portal; Nasima is inactive.
  const options = ok(await ctx.call("GET", "/guardians/audience"));
  assert.ok(options.sections.some((s) => s.id === a.id && s.label === "Class 7 A" && s.students === 3));
  assert.strictEqual(options.emailConfigured, true);
  const preview = ok(await ctx.call("POST", "/guardians/audience/preview", { audience: { type: "SECTION", sectionId: a.id } }));
  assert.deepStrictEqual(preview, { label: "Guardians of Class 7 A", students: 3, withAccount: 2, emailOnly: 0, withEmail: 2 });
  assert.strictEqual((await ctx.call("POST", "/guardians/messages", { subject: "Hi", body: "Hello there", audience: { type: "NOPE" } })).status, 400);
  const nasimaMails = mailsTo(`nasima${lx}@example.com`).length;
  const minaMails = mailsTo(minaUser.email).length;
  const sent = ok(await ctx.call("POST", "/guardians/messages", {
    subject: "Picnic on Thursday", body: "Class 7 A goes to the botanical garden on Thursday. Bring lunch and water.", audience: { type: "SECTION", sectionId: a.id }, byEmail: true,
  }), 201);
  assert.deepStrictEqual([sent.audienceLabel, sent.inApp, sent.emailCount, sent.read], ["Guardians of Class 7 A", 2, 2, 0]);
  const done = await until(async () => ok(await ctx.call("GET", "/guardians/messages")).messages.find((m) => m.id === sent.id && m.emailDone), "the emails");
  assert.deepStrictEqual([done.emailed, done.emailFailed], [2, 0]);
  assert.strictEqual(mailsTo(minaUser.email).length, minaMails + 1);
  assert.match(mailsTo(minaUser.email).at(-1), /botanical garden/);
  assert.strictEqual(mailsTo(`nasima${lx}@example.com`).length, nasimaMails, "inactive account, not emailed");
  let inbox = ok(await minaUser.call("GET", "/portal/school"));
  assert.deepStrictEqual(inbox.messages.map((m) => [m.subject, m.read]), [["Picnic on Thursday", false]]);
  const notice = ok(await minaUser.call("GET", "/notifications")).items.find((n) => n.kind === "SCHOOL_MESSAGE");
  assert.strictEqual(notice.link, `/portal?tab=school&message=${sent.id}`);
  inbox = ok(await minaUser.call("POST", `/portal/school/messages/${sent.id}/read`));
  assert.strictEqual(inbox.messages[0].read, true);
  assert.strictEqual(ok(await ctx.call("GET", "/guardians/messages")).messages[0].read, 1);

  // A message to one student whose guardian has no account goes by email only.
  ok(await ctx.call("PUT", `/guardians/${nasimaId}`, { status: "ACTIVE" }));
  await postgresService.query("DELETE FROM erp_guardian_links WHERE guardian_user_id = $1", [nasimaId]);
  const emailOnly = ok(await ctx.call("POST", "/guardians/messages", { subject: "Fees reminder", body: "Please pay the term fees by the 15th.", audience: { type: "STUDENTS", studentNos: [sumi.studentNo] }, byEmail: true }), 201);
  assert.deepStrictEqual([emailOnly.inApp, emailOnly.emailCount, emailOnly.audienceLabel], [0, 1, "Guardians of 1 student"]);
  await until(async () => ok(await ctx.call("GET", "/guardians/messages")).messages.find((m) => m.id === emailOnly.id && m.emailDone), "the email-only message");
  assert.strictEqual(mailsTo(`nasima${lx}@example.com`).length, nasimaMails + 1);
  assert.match(mailsTo(`nasima${lx}@example.com`).at(-1), /term fees by the 15th/);
  assert.strictEqual((await ctx.call("POST", "/guardians/messages", { subject: "Nobody", body: "Nobody gets this", audience: { type: "STUDENTS", studentNos: ["NOPE-1"] } })).status, 400);

  // A meeting for the whole program.
  assert.strictEqual((await ctx.call("POST", "/guardians/meetings", { title: "PTM", venue: "Hall", date: shift(today(), -1), time: "10:00", audience: { type: "ALL" } })).status, 400, "in the past");
  const day = shift(today(), 7);
  const created = ok(await ctx.call("POST", "/guardians/meetings", {
    title: "Parent-teacher meeting", agenda: "Half-yearly results and the study plan.", venue: "School hall", date: day, time: "10:30", durationMinutes: 90, audience: { type: "PROGRAM", programId: program.id },
  }), 201);
  const meetingId = created.meeting.id;
  assert.deepStrictEqual([created.meeting.invited, created.meeting.answers.PENDING, created.meeting.audienceLabel], [2, 2, "Guardians in Secondary"]);
  assert.strictEqual(created.meeting.startsAt, new Date(`${day}T10:30:00+06:00`).toISOString());
  assert.match(created.meeting.when, /, 10:30$/);
  assert.deepStrictEqual(created.invites.map((i) => i.name).sort(), ["Mina Das", "Rahim Uddin"]);
  assert.strictEqual(created.invites.find((i) => i.name === "Mina Das").students, "Rina Das, Tanim Das");
  const invite = ok(await minaUser.call("GET", "/notifications")).items.find((n) => n.kind === "MEETING");
  assert.strictEqual(invite.title, "Meeting: Parent-teacher meeting");
  inbox = ok(await minaUser.call("GET", "/portal/school"));
  assert.deepStrictEqual(inbox.meetings.map((m) => [m.title, m.response, m.venue]), [["Parent-teacher meeting", "PENDING", "School hall"]]);
  assert.strictEqual((await minaUser.call("POST", `/portal/school/meetings/${meetingId}/answer`, { response: "SURE" })).status, 400);
  inbox = ok(await minaUser.call("POST", `/portal/school/meetings/${meetingId}/answer`, { response: "YES", note: "Both of us will come." }));
  assert.strictEqual(inbox.meetings[0].response, "YES");
  ok(await rahimUser.call("POST", `/portal/school/meetings/${meetingId}/answer`, { response: "NO" }));
  const view = ok(await ctx.call("GET", `/guardians/meetings/${meetingId}`));
  assert.deepStrictEqual(view.meeting.answers, { YES: 1, NO: 1, MAYBE: 0, PENDING: 0 });
  assert.deepStrictEqual(view.invites.map((i) => [i.name, i.response, i.note]), [["Mina Das", "YES", "Both of us will come."], ["Rahim Uddin", "NO", ""]]);
  assert.strictEqual(ok(await ctx.call("GET", "/guardians/meetings")).meetings[0].answers.YES, 1);
  // Someone not invited cannot answer.
  const nasimaCall = as(jwt.sign({ userId: nasimaId, institutionId: ctx.institution, role: "GUARDIAN", email: "n@example.com" }, config.jwtSecret));
  await postgresService.query("UPDATE erp_users SET must_change_password = FALSE, password_changed_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [nasimaId]);
  assert.strictEqual((await nasimaCall("POST", `/portal/school/meetings/${meetingId}/answer`, { response: "YES" })).status, 404);

  // Cancelled: the guardians are told; answers are closed.
  assert.strictEqual((await ctx.call("POST", `/guardians/meetings/${meetingId}/cancel`, {})).status, 400);
  ok(await ctx.call("POST", `/guardians/meetings/${meetingId}/cancel`, { reason: "The hall is being repaired." }));
  assert.strictEqual((await ctx.call("POST", `/guardians/meetings/${meetingId}/cancel`, { reason: "Again" })).status, 409);
  const cancelled = ok(await minaUser.call("GET", "/notifications")).items.find((n) => n.kind === "MEETING");
  assert.deepStrictEqual([cancelled.title, cancelled.read], ["Cancelled: Parent-teacher meeting", false]);
  assert.strictEqual((await minaUser.call("POST", `/portal/school/meetings/${meetingId}/answer`, { response: "MAYBE" })).status, 409);
  assert.strictEqual(ok(await minaUser.call("GET", "/portal/school")).meetings[0].cancelled, true);

  // Sign-in details again (fake SMTP): a new temporary password is emailed.
  const before = mailsTo(rahimUser.email).length;
  ok(await ctx.call("POST", `/guardians/${rahimUser.id}/send-sign-in`));
  assert.strictEqual(mailsTo(rahimUser.email).length, before + 1);
  assert.ok(bilkis.id);
}));
