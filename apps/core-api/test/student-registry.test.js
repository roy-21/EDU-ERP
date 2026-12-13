// Needs PostgreSQL. Module 03, phase 1: the national student registry. Admission puts the child in
// the registry, duplicates are stopped, each institution sets its admission form, sensitive details
// are masked and every look at them is logged, and verification issues the permanent Student ID.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { newStudentUid, normalizeStudentUid, nameSimilarity } = require("../dist/modules/academics/student-registry.service");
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
const digits = (n) => Array.from({ length: n }, (_, i) => (i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10))).join("");
// A date of birth no other test child shares, so leftovers never look like duplicates.
const birthday = () => `20${10 + Math.floor(Math.random() * 6)}-${String(1 + Math.floor(Math.random() * 12)).padStart(2, "0")}-${String(1 + Math.floor(Math.random() * 28)).padStart(2, "0")}`;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");

const program = async (ctx) => {
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${suffix}`, name: "Primary" }), 201);
  return ok(await ctx.call("POST", "/academics/programs", { code: `C${suffix}`, name: "Class One", departmentId: dept.id, termCount: 1 }), 201);
};

const child = (programId, extra = {}) => ({
  fullName: "Rafiul Karim", nameBn: "রফিউল করিম", dateOfBirth: birthday(), gender: "MALE", birthRegNo: digits(17), bloodGroup: "B+",
  nationality: "Bangladeshi", address: "House 5, Road 2, Mirpur", permanentAddress: "Village Charpara, Mymensingh",
  father: { name: "Abdul Karim", nid: digits(10), occupation: "Farmer", phone: "01711000001" },
  mother: { name: "Rokeya Begum", nid: digits(13), occupation: "Teacher", phone: "01711000002" },
  guardian: { name: "Abdul Karim", phone: "01711000001", relationship: "Father" },
  emergencyContact: { name: "Jamal Uddin", relationship: "Uncle", phone: "01811000003" },
  medicalNotes: "Asthma; carries an inhaler", rollNo: "7",
  previousEducation: [{ institution: "Sunflower Kindergarten", className: "KG", year: "2025", result: "A" }],
  programId, ...extra,
});

test("the permanent Student ID has a check character that catches typing mistakes", () => {
  for (let i = 0; i < 200; i += 1) {
    const uid = newStudentUid(2026);
    assert.match(uid, /^BD-2026-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.strictEqual(normalizeStudentUid(uid), uid);
    assert.strictEqual(normalizeStudentUid(uid.toLowerCase().replace(/-/g, "")), uid, "typed without dashes");
    assert.strictEqual(normalizeStudentUid(uid.toLowerCase()), uid);
    // One character changed is always caught.
    const at = 8 + Math.floor(Math.random() * 4);
    const swapped = uid.slice(0, at) + (uid[at] === "7" ? "8" : "7") + uid.slice(at + 1);
    assert.strictEqual(normalizeStudentUid(swapped), null, `${swapped} should fail the check`);
  }
  assert.ok(nameSimilarity("Md. Rafiul Karim", "Mohammad Rafiul Karim") === 1);
  assert.ok(nameSimilarity("Rafiul Karim", "Rafiul Kareem") >= 0.85);
  assert.ok(nameSimilarity("Rafiul Karim", "Nusrat Jahan") < 0.3);
});

test("admission puts the child in the registry; sensitive details are masked and looking at them is logged", live(async () => {
  const ctx = tenant();
  await ensureUser("TEACHER", ctx.institution);
  const p = await program(ctx);
  const body = child(p.id);
  const student = ok(await ctx.call("POST", "/students", body), 201);
  assert.deepStrictEqual([student.identityStatus, student.permanentId, student.nameBn, student.rollNo], ["UNVERIFIED", null, "রফিউল করিম", "7"]);

  const full = ok(await ctx.call("GET", `/students/${student.id}`));
  assert.strictEqual(full.identity.birthRegNo, body.birthRegNo);
  assert.strictEqual(full.identity.father.nid, body.father.nid);
  assert.strictEqual(full.identity.medicalNotes, "Asthma; carries an inhaler");
  assert.deepStrictEqual(full.admission.previousEducation, body.previousEducation);
  assert.strictEqual(full.verification.ready, true, "nothing is required by default beyond a birth registration number");
  ok(await ctx.call("GET", `/students/${student.id}`));
  const views = full.history ? (ok(await ctx.call("GET", `/students/${student.id}`)).history.filter((e) => e.action === "VIEWED_SENSITIVE")) : [];
  assert.strictEqual(views.length, 1, "one logged look an hour per person");

  const masked = ok(await ctx.call("GET", `/students/${student.id}`, undefined, "TEACHER"));
  assert.strictEqual(masked.identity.birthRegNo, `${"•".repeat(13)}${body.birthRegNo.slice(-4)}`);
  assert.strictEqual(masked.identity.medicalNotes, "");
  assert.strictEqual(masked.identity.hasMedicalNotes, true);
  assert.strictEqual(masked.history, null, "a teacher does not see who looked");

  // The enrollment copy, used by hostel and finance, follows the identity.
  ok(await ctx.call("PUT", `/students/${student.id}`, { fullName: "Rafiul Karim Rafi", address: "House 9, Road 1, Mirpur" }));
  const row = (await postgresService.query("SELECT full_name, address FROM acad_students WHERE id = $1", [student.id])).rows[0];
  assert.deepStrictEqual([row.full_name, row.address], ["Rafiul Karim Rafi", "House 9, Road 1, Mirpur"]);
  const history = ok(await ctx.call("GET", `/students/${student.id}`)).history;
  assert.ok(history.some((e) => e.action === "UPDATED" && /name/.test(e.detail)));

  // An admission with only the old fields still works.
  const plain = ok(await ctx.call("POST", "/students", { fullName: "Nabila Haque", programId: p.id }), 201);
  assert.strictEqual(plain.identityStatus, "UNVERIFIED");
  assert.deepStrictEqual(ok(await ctx.call("GET", `/students/${plain.id}`)).verification.missing, ["Date of birth", "Gender", "Birth registration number or NID"]);
}));

test("the same child cannot be admitted twice, here or at another institution", live(async () => {
  const ctx = tenant();
  const other = tenant();
  const [p, q] = [await program(ctx), await program(other)];
  const body = child(p.id);
  const first = ok(await ctx.call("POST", "/students", body), 201);

  const again = await ctx.call("POST", "/students", child(p.id, { birthRegNo: body.birthRegNo, fullName: "Someone Else", dateOfBirth: birthday() }));
  assert.strictEqual(again.status, 409);
  assert.match(again.error, new RegExp(`already admitted here`));

  const elsewhere = await other.call("POST", "/students", child(q.id, { birthRegNo: body.birthRegNo }));
  assert.strictEqual(elsewhere.status, 409);
  assert.match(elsewhere.error, /another institution.*transfer/);
  assert.doesNotMatch(elsewhere.error, /Rafiul/, "another institution's student is not named");

  // A near-identical name with the same birthday, no shared numbers: a possible duplicate to confirm.
  const twin = child(q.id, { fullName: "Md. Rafiul Karim", birthRegNo: digits(17), dateOfBirth: body.dateOfBirth });
  const check = ok(await other.call("POST", "/students/check-duplicates", twin));
  assert.strictEqual(check.clear, false);
  assert.strictEqual(check.code, "POSSIBLE_DUPLICATE");
  assert.deepStrictEqual(check.candidates.map((c) => [c.where, c.name]), [["ANOTHER_INSTITUTION", "R***** K****"]]);
  assert.strictEqual((await other.call("POST", "/students", twin)).status, 409);
  const confirmed = ok(await other.call("POST", "/students", { ...twin, confirmNotDuplicate: true }), 201);
  const events = ok(await other.call("GET", `/students/${confirmed.id}`)).history;
  assert.ok(events.some((e) => e.action === "REGISTERED" && /confirmed/.test(e.detail)));

  // Changing a birth registration number to one already on file is refused too.
  const moved = await ctx.call("PUT", `/students/${first.id}`, { birthRegNo: twin.birthRegNo });
  assert.strictEqual(moved.status, 409);
  assert.ok(ok(await ctx.call("POST", "/students/check-duplicates", { fullName: "Anyone", birthRegNo: digits(17) })).clear);
}));

test("each institution chooses required admission fields and adds its own", live(async () => {
  const ctx = tenant();
  await ensureUser("TEACHER", ctx.institution);
  const p = await program(ctx);
  assert.strictEqual((await ctx.call("PUT", "/students/admission-form", { fields: {} }, "TEACHER")).status, 403);
  assert.strictEqual((await ctx.call("PUT", "/students/admission-form", { fields: { birthRegNo: "HIDDEN", nid: "HIDDEN" } })).status, 400);
  const form = ok(await ctx.call("PUT", "/students/admission-form", {
    fields: { dateOfBirth: "REQUIRED", fatherName: "REQUIRED", photo: "REQUIRED", religion: "HIDDEN" },
    customFields: [{ id: "transport", type: "select", label: "Comes by", required: true, options: ["School bus", "Walks", "Private"] }],
  }));
  assert.strictEqual(form.fields.find((f) => f.key === "photo").mode, "REQUIRED");
  assert.strictEqual(form.customFields[0].id, "transport");

  const noFather = await ctx.call("POST", "/students", child(p.id, { father: { name: "" }, customAnswers: { transport: "Walks" } }));
  assert.strictEqual(noFather.status, 400);
  assert.match(noFather.error, /Father's full name is required/);
  assert.match((await ctx.call("POST", "/students", child(p.id))).error, /Comes by/);
  assert.match((await ctx.call("POST", "/students", child(p.id, { customAnswers: { transport: "Rickshaw" } }))).error, /listed options/);
  const student = ok(await ctx.call("POST", "/students", child(p.id, { customAnswers: { transport: "School bus" } })), 201);
  const detail = ok(await ctx.call("GET", `/students/${student.id}`));
  assert.deepStrictEqual(detail.admission.customAnswers, { transport: "School bus" });
  assert.deepStrictEqual(detail.verification, { ready: false, missing: ["Student photograph"] });
  // An edit is not blocked by a field the student was admitted without.
  ok(await ctx.call("PUT", `/students/${student.id}`, { phone: "01911000000" }));
  // Removing every extra field stops asking them; adding one again brings the form back.
  assert.deepStrictEqual(ok(await ctx.call("PUT", "/students/admission-form", { customFields: [] })).customFields, []);
  ok(await ctx.call("POST", "/students", child(p.id)), 201);
  const back = ok(await ctx.call("PUT", "/students/admission-form", { customFields: [{ id: "house", type: "text", label: "House", required: false }] }));
  assert.deepStrictEqual(back.customFields.map((f) => f.id), ["house"]);
}));

test("verification issues a permanent Student ID once, and a verified identity is guarded", live(async () => {
  const ctx = tenant();
  const teacher = await ensureUser("TEACHER", ctx.institution);
  const clerk = await ensureUser("STAFF", ctx.institution);
  for (const key of ["student.read", "student.update"]) {
    await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, $2, 'ALLOW')", [clerk, key]);
  }
  ok(await ctx.call("PUT", "/students/admission-form", { fields: { photo: "REQUIRED", birthCertificate: "REQUIRED" } }));
  const p = await program(ctx);
  const student = ok(await ctx.call("POST", "/students", child(p.id, { admissionDate: "2025-01-05" })), 201);

  const early = await ctx.call("POST", `/students/${student.id}/verify`, {});
  assert.strictEqual(early.status, 400);
  assert.match(early.error, /Student photograph, Birth certificate/);
  ok(await ctx.call("POST", `/students/${student.id}/documents`, { documentType: "STUDENT_PHOTO", fileName: "rafi.png", contentBase64: PNG }), 201);
  ok(await ctx.call("POST", `/students/${student.id}/documents`, { documentType: "STUDENT_PHOTO", fileName: "rafi-new.png", contentBase64: PNG }), 201);
  assert.strictEqual((await ctx.call("POST", `/students/${student.id}/documents`, { documentType: "STUDENT_PHOTO", fileName: "x.pdf", contentBase64: PDF })).status, 400);
  const certificate = ok(await ctx.call("POST", `/students/${student.id}/documents`, { documentType: "BIRTH_CERTIFICATE", fileName: "birth.pdf", contentBase64: PDF }), 201);

  // Papers are sensitive: a teacher sees the photo but not the certificate.
  const seen = ok(await ctx.call("GET", `/students/${student.id}`, undefined, "TEACHER"));
  assert.deepStrictEqual([seen.documents.map((d) => [d.type, d.fileName]), seen.hiddenDocuments], [[["STUDENT_PHOTO", "rafi-new.png"]], 1]);
  assert.strictEqual((await ctx.call("GET", `/students/${student.id}/documents/${certificate.id}`, undefined, "TEACHER")).status, 403);
  const opened = ok(await ctx.call("GET", `/students/${student.id}/documents/${certificate.id}`));
  assert.strictEqual(Buffer.from(opened.contentBase64, "base64").toString().slice(0, 5), "%PDF-");

  assert.strictEqual((await ctx.call("POST", `/students/${student.id}/verify`, {}, "TEACHER")).status, 403);
  const { permanentId } = ok(await ctx.call("POST", `/students/${student.id}/verify`, { note: "Checked the birth certificate" }));
  assert.match(permanentId, /^BD-2025-/, "the year of first admission");
  assert.strictEqual(normalizeStudentUid(permanentId), permanentId);
  assert.match((await ctx.call("POST", `/students/${student.id}/verify`, {})).error, new RegExp(`Already verified.*${permanentId}`));
  const listed = ok(await ctx.call("GET", `/students?search=${permanentId}`));
  assert.deepStrictEqual(listed.map((s) => [s.id, s.permanentId, s.identityStatus]), [[student.id, permanentId, "VERIFIED"]]);
  assert.strictEqual(ok(await ctx.call("GET", "/students?identity=UNVERIFIED")).length, 0);

  // A clerk may edit, but not the proof of a verified identity, nor a sensitive number they cannot see.
  const blocked = await ctx.call("PUT", `/students/${student.id}`, { fullName: "Rafiul Islam" }, "STAFF");
  assert.strictEqual(blocked.status, 403);
  assert.match(blocked.error, /verified/);
  assert.strictEqual((await ctx.call("PUT", `/students/${student.id}`, { father: { nid: digits(10) } }, "STAFF")).status, 403);
  ok(await ctx.call("PUT", `/students/${student.id}`, { phone: "01611000000" }, "STAFF"));
  assert.strictEqual((await ctx.call("DELETE", `/students/${student.id}/documents/${certificate.id}`, undefined, "STAFF")).status, 403);
  ok(await ctx.call("PUT", `/students/${student.id}`, { fullName: "Rafiul Islam" }));

  const history = ok(await ctx.call("GET", `/students/${student.id}`)).history.map((e) => e.action);
  for (const action of ["REGISTERED", "DOCUMENT_ADDED", "VIEWED_DOCUMENT", "VERIFIED", "CORRECTED"]) assert.ok(history.includes(action), action);
  const stored = (await postgresService.query("SELECT student_uid, status FROM student_identities WHERE id = $1", [student.identityId])).rows[0];
  assert.deepStrictEqual([stored.student_uid, stored.status], [permanentId, "VERIFIED"]);
  void teacher;
}));
