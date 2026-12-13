// Needs PostgreSQL. Module 03, phase 3: transfer between institutions. Release by the old school's
// flow, the transfer certificate, the family's one-time code, access requests, admission by transfer
// into the same identity, and who may change the record afterwards.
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
const digits = (n) => Array.from({ length: n }, (_, i) => (i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10))).join("");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const classOne = async (ctx) => {
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "School" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Primary", departmentId: dept.id, termCount: 5, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: "2026-01-01", endsOn: "2026-12-31", isCurrent: true }), 201);
  const section = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 3, name: "A", capacity: 30 }), 201);
  return { program, section };
};

test("a student moves to another institution with one record, by the old school's release and the family's code", live(async () => {
  const oldSchool = await tenant("Sunrise High School");
  const newSchool = await tenant("Riverside School");
  // Releasing needs someone other than the person who asked: a head teacher with the transfer permission.
  const head = await ensureUser("STAFF", oldSchool.institution);
  for (const key of ["student.transfer", "student.read"]) {
    await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, $2, 'ALLOW')", [head, key]);
  }
  const a = await classOne(oldSchool);
  const b = await classOne(newSchool);
  const birthRegNo = digits(17);
  const rafi = ok(await oldSchool.call("POST", "/students", {
    fullName: "Rafiul Karim", dateOfBirth: "2016-05-10", gender: "MALE", birthRegNo, programId: a.program.id, sectionId: a.section.id, rollNo: "4",
    father: { name: "Abdul Karim" }, guardian: { name: "Abdul Karim", phone: "01711000001", relationship: "Father" },
  }), 201);
  const plain = ok(await oldSchool.call("POST", "/students", { fullName: "Unverified Child", programId: a.program.id }), 201);
  assert.match((await oldSchool.call("POST", `/students/${plain.id}/transfer-out`, { reason: "Moving" })).error, /Verify the student's identity first/);
  ok(await oldSchool.call("POST", `/students/${rafi.id}/documents`, { documentType: "STUDENT_PHOTO", fileName: "rafi.png", contentBase64: PNG }), 201);
  const { permanentId } = ok(await oldSchool.call("POST", `/students/${rafi.id}/verify`, {}));

  // The new school cannot admit the child afresh, and sees almost nothing before it has access.
  const fresh = await newSchool.call("POST", "/students", { fullName: "Rafiul Karim", birthRegNo, programId: b.program.id });
  assert.strictEqual(fresh.status, 409);
  assert.match(fresh.error, /admit them by transfer with their permanent Student ID/);
  let look = ok(await newSchool.call("GET", `/registry/lookup?permanentId=${permanentId.toLowerCase()}`));
  assert.deepStrictEqual([look.name, look.birthYear, look.standing, look.access], ["R***** K****", 2016, "ENROLLED_ELSEWHERE", "NONE"]);
  assert.strictEqual((await newSchool.call("GET", "/registry/lookup?permanentId=BD-2026-AAAA-AAAA")).status, 400, "a mistyped ID fails its check character");
  assert.strictEqual((await newSchool.call("GET", `/registry/students/${permanentId}`)).status, 403);

  // Leaving: asked by the admin, released by the head teacher.
  const application = ok(await oldSchool.call("POST", `/students/${rafi.id}/transfer-out`, { reason: "Family moved to Sylhet", destination: "Riverside School" }), 201);
  assert.strictEqual((await oldSchool.call("POST", `/students/${rafi.id}/transfer-out`, { reason: "Again" })).status, 409, "one open transfer");
  assert.match((await oldSchool.call("POST", `/applications/${application.id}/decide`, { decision: "APPROVE" })).error, /Someone else must decide/);
  assert.strictEqual((await oldSchool.call("POST", `/students/${rafi.id}/transfer-code`)).status, 409, "no code before release");
  ok(await oldSchool.call("POST", `/applications/${application.id}/decide`, { decision: "APPROVE", note: "Dues cleared" }, "STAFF"));
  let detail = ok(await oldSchool.call("GET", `/students/${rafi.id}`));
  assert.strictEqual(detail.student.status, "TRANSFERRED");
  assert.deepStrictEqual(detail.enrollmentHistory.map((t) => t.outcome), ["TRANSFERRED"]);
  assert.strictEqual(detail.transfer.status, "RELEASED");
  assert.match(detail.transfer.tcNumber, /^TC-\d{4}-00001$/);
  const tc = detail.documents.find((d) => d.type === "TRANSFER_CERTIFICATE");
  const pdf = ok(await oldSchool.call("GET", `/students/${rafi.id}/documents/${tc.id}`));
  assert.strictEqual(Buffer.from(pdf.contentBase64, "base64").toString("latin1").slice(0, 5), "%PDF-");

  // The family's code: the first one is replaced by a second; only the second works, once.
  const first = ok(await oldSchool.call("POST", `/students/${rafi.id}/transfer-code`), 201);
  const second = ok(await oldSchool.call("POST", `/students/${rafi.id}/transfer-code`), 201);
  assert.match(second.code, /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
  assert.strictEqual((await newSchool.call("POST", "/registry/access", { permanentId, transferCode: first.code })).status, 400);
  ok(await newSchool.call("POST", "/registry/access", { permanentId, transferCode: second.code.toLowerCase().replace("-", " ") }));
  look = ok(await newSchool.call("GET", `/registry/lookup?permanentId=${permanentId}`));
  assert.deepStrictEqual([look.name, look.standing, look.access], ["Rafiul Karim", "RELEASED", "GRANTED"]);

  // The whole record, then admission by transfer into the same identity.
  const record = ok(await newSchool.call("GET", `/registry/students/${permanentId}`));
  assert.strictEqual(record.canAdmit, true);
  assert.deepStrictEqual(record.enrollments.map((e) => [e.institution, e.status]), [["Sunrise High School", "TRANSFERRED"]]);
  assert.deepStrictEqual(record.terms.map((t) => [t.institution, t.term, t.outcome]), [["Sunrise High School", "Class 3", "TRANSFERRED"]]);
  assert.ok(record.documents.some((d) => d.type === "TRANSFER_CERTIFICATE" && d.institution === "Sunrise High School"));
  const joined = ok(await newSchool.call("POST", "/students", { permanentId, programId: b.program.id, sectionId: b.section.id, rollNo: "12" }), 201);
  assert.deepStrictEqual([joined.fullName, joined.permanentId, joined.identityId, joined.identityStatus], ["Rafiul Karim", permanentId, rafi.identityId, "VERIFIED"]);
  assert.strictEqual((await postgresService.query("SELECT COUNT(*)::int AS n FROM student_identities WHERE birth_reg_no = $1", [birthRegNo])).rows[0].n, 1, "never a second identity");
  detail = ok(await newSchool.call("GET", `/students/${joined.id}`));
  assert.strictEqual(detail.student.guardian.name, "Abdul Karim", "the guardian comes along");
  assert.deepStrictEqual(detail.enrollmentHistory.map((t) => [t.howStarted, t.note]), [["TRANSFERRED_IN", "From Sunrise High School"]]);
  assert.deepStrictEqual(detail.otherInstitutions.enrollments.map((e) => e.institution), ["Sunrise High School"]);
  assert.ok(detail.documents.some((d) => d.type === "STUDENT_PHOTO" && d.fromElsewhere), "the photo from the old school is seen");
  assert.ok(detail.history.some((e) => e.action === "TRANSFERRED_IN"));
  assert.strictEqual((await newSchool.call("POST", "/students", { permanentId, programId: b.program.id })).status, 409, "already here");

  // The old school keeps its history but can no longer change the record or take the student back.
  assert.strictEqual((await oldSchool.call("PUT", `/students/${rafi.id}`, { phone: "01700000000" })).status, 403);
  assert.strictEqual((await oldSchool.call("POST", `/students/${rafi.id}/status`, { status: "ACTIVE", reason: "Back" })).status, 409);
  ok(await newSchool.call("PUT", `/students/${joined.id}`, { phone: "01700000000" }));
  const transfers = ok(await oldSchool.call("GET", "/transfers")).transfers;
  assert.deepStrictEqual(transfers.map((t) => [t.status, t.joinedInstitution]), [["COMPLETED", "Riverside School"]]);
}));

test("without the code, an institution asks the one holding the student; refusals and wrong codes are limited", live(async () => {
  const holder = await tenant("Green Valley School");
  const asker = await tenant("Hilltop Academy");
  const nosy = await tenant("Unknown School");
  const a = await classOne(holder);
  const nusrat = ok(await holder.call("POST", "/students", { fullName: "Nusrat Jahan", dateOfBirth: "2015-02-01", gender: "FEMALE", birthRegNo: digits(17), programId: a.program.id, sectionId: a.section.id }), 201);
  const { permanentId } = ok(await holder.call("POST", `/students/${nusrat.id}/verify`, {}));

  ok(await asker.call("POST", "/registry/access", { permanentId, note: "Applying for admission" }));
  assert.strictEqual(ok(await asker.call("GET", `/registry/lookup?permanentId=${permanentId}`)).access, "REQUESTED");
  ok(await nosy.call("POST", "/registry/access", { permanentId }));
  let inbox = ok(await holder.call("GET", "/transfers")).incomingRequests;
  assert.deepStrictEqual(inbox.map((r) => [r.institution, r.studentName, r.status]).sort(), [["Hilltop Academy", "Nusrat Jahan", "PENDING"], ["Unknown School", "Nusrat Jahan", "PENDING"]]);
  const fromAsker = inbox.find((r) => r.institution === "Hilltop Academy");
  const fromNosy = inbox.find((r) => r.institution === "Unknown School");
  ok(await holder.call("POST", `/registry/access-requests/${fromAsker.id}/decide`, { decision: "APPROVE" }));
  assert.strictEqual((await holder.call("POST", `/registry/access-requests/${fromNosy.id}/decide`, { decision: "REJECT" })).status, 400, "a refusal needs a reason");
  ok(await holder.call("POST", `/registry/access-requests/${fromNosy.id}/decide`, { decision: "REJECT", note: "No admission application from the family" }));

  const record = ok(await asker.call("GET", `/registry/students/${permanentId}`));
  assert.strictEqual(record.identity.nameEn, "Nusrat Jahan");
  assert.strictEqual(record.canAdmit, false);
  assert.match(record.admitBlockedBy, /still enrolled at another institution/);
  const b = await classOne(asker);
  assert.match((await asker.call("POST", "/students", { permanentId, programId: b.program.id })).error, /must release the student/);
  assert.strictEqual((await nosy.call("GET", `/registry/students/${permanentId}`)).status, 403);
  assert.strictEqual(ok(await nosy.call("GET", "/transfers")).myRequests[0].status, "REJECTED");

  // Guessing codes stops after five tries a day.
  for (let i = 0; i < 5; i += 1) assert.strictEqual((await nosy.call("POST", "/registry/access", { permanentId, transferCode: "AAAAA-AAAAA" })).status, 400);
  assert.strictEqual((await nosy.call("POST", "/registry/access", { permanentId, transferCode: "AAAAA-AAAAA" })).status, 429);
  const events = ok(await holder.call("GET", `/students/${nusrat.id}`)).history.map((e) => e.action);
  for (const action of ["LOOKED_UP", "ACCESS_REQUESTED", "ACCESS_GRANTED", "ACCESS_REFUSED", "VIEWED_RECORD", "CODE_FAILED"]) assert.ok(events.includes(action), action);
}));
