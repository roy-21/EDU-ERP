// Needs PostgreSQL. Module 03, phase 5: the student's skills and achievements with proof, the
// institution verifying them, and the public digital CV that shows only what the student chose
// and never anything sensitive.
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

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};
const digits = (n) => Array.from({ length: n }, (_, i) => (i === 0 ? 1 + Math.floor(Math.random() * 9) : Math.floor(Math.random() * 10))).join("");
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").toString("base64");

const setup = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("UPDATE erp_tenants SET name = 'Sunrise High School' WHERE id = $1", [ctx.institution]);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "School" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Higher Secondary (Science)", departmentId: dept.id, termCount: 4 }), 201);
  const birthRegNo = digits(17);
  const student = ok(await ctx.call("POST", "/students", {
    fullName: "Nusrat Jahan", nameBn: "নুসরাত জাহান", dateOfBirth: `2008-0${1 + Math.floor(Math.random() * 9)}-${10 + Math.floor(Math.random() * 18)}`, gender: "FEMALE", birthRegNo, nid: digits(10), programId: program.id,
    phone: "01711999888", address: "House 12, Dhanmondi", father: { name: "Kamal Hossain", nid: digits(13), phone: "01811999777" },
    medicalNotes: "Type 1 diabetes", guardian: { name: "Kamal Hossain", phone: "01811999777" },
  }), 201);
  ok(await ctx.call("POST", `/students/${student.id}/documents`, { documentType: "STUDENT_PHOTO", fileName: "n.png", contentBase64: PNG }), 201);
  const login = await ensureUser("STUDENT", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2 WHERE id = $1", [login, student.studentNo]);
  const me = (method, path, body) => ctx.call(method, path, body, "STUDENT");
  const anyone = (path) => ctx.call("GET", path, undefined, null);
  return { ctx, student, birthRegNo, me, anyone };
};

test("the student keeps skills and achievements with proof; the public CV shows only what they share", live(async () => {
  const { ctx, student, birthRegNo, me, anyone } = await setup();
  assert.strictEqual((await me("POST", "/portal/portfolio/items", { kind: "SKILL", category: "COOKING", title: "x" })).status, 400);
  const python = ok(await me("POST", "/portal/portfolio/items", { kind: "SKILL", category: "PROGRAMMING", title: "Python", level: "ADVANCED" }), 201);
  ok(await me("POST", "/portal/portfolio/items", { kind: "SKILL", category: "LANGUAGE", title: "English", level: "EXPERT" }), 201);
  const olympiad = ok(await me("POST", "/portal/portfolio/items", {
    kind: "ACHIEVEMENT", category: "COMPETITION", title: "National Math Olympiad, bronze", organization: "BdMO", dateFrom: "2025-02-10", externalReference: "BdMO-2025-0441",
  }), 201);
  const project = ok(await me("POST", "/portal/portfolio/items", { kind: "ACHIEVEMENT", category: "PROJECT", title: "Flood alert app", description: "SMS alerts for river levels" }), 201);
  const diary = ok(await me("POST", "/portal/portfolio/items", { kind: "ACHIEVEMENT", category: "EXTRACURRICULAR", title: "Private diary club", isPublic: false }), 201);
  assert.strictEqual((await me("POST", `/portal/portfolio/items/${project.id}/evidence`, { kind: "LINK", url: "javascript:alert(1)" })).status, 400);
  ok(await me("POST", `/portal/portfolio/items/${project.id}/evidence`, { kind: "LINK", label: "GitHub", url: "https://github.com/nusrat/flood-alert" }), 201);
  const certificate = ok(await me("POST", `/portal/portfolio/items/${olympiad.id}/evidence`, { kind: "FILE", label: "Certificate", fileName: "bdmo.pdf", contentBase64: PDF }), 201);
  assert.strictEqual((await me("POST", `/portal/portfolio/items/${olympiad.id}/evidence`, { kind: "FILE", fileName: "x.exe", contentBase64: Buffer.from("MZ...").toString("base64") })).status, 400);

  // Not before the permanent ID exists; then public, private link, off.
  assert.match((await me("PUT", "/portal/portfolio/profile", { visibility: "PUBLIC" })).error, /permanent Student ID/);
  const { permanentId } = ok(await ctx.call("POST", `/students/${student.id}/verify`, {}));
  assert.strictEqual((await anyone(`/public/students/${permanentId}`)).status, 404, "off by default");
  const profile = ok(await me("PUT", "/portal/portfolio/profile", { visibility: "PUBLIC", headline: "Science student who builds things", contactEmail: "nusrat.cv@example.com" }));
  assert.strictEqual(profile.sections.results, false, "results are not shared unless chosen");
  const cv = ok(await anyone(`/public/students/${permanentId.toLowerCase()}`));
  assert.deepStrictEqual([cv.name, cv.nameBn, cv.headline, cv.contactEmail], ["Nusrat Jahan", "নুসরাত জাহান", "Science student who builds things", "nusrat.cv@example.com"]);
  assert.match(cv.photo, /^data:image\/png;base64,/);
  assert.deepStrictEqual(cv.education.map((e) => [e.institution, e.program, e.status]), [["Sunrise High School", "Higher Secondary (Science)", "Studying"]]);
  assert.deepStrictEqual(cv.items.map((i) => i.title).sort(), ["English", "Flood alert app", "National Math Olympiad, bronze", "Python"]);
  assert.ok(!cv.items.some((i) => i.id === diary.id), "a hidden item is not shown");
  // Nothing sensitive, anywhere in the answer.
  const raw = JSON.stringify(cv);
  for (const secret of [birthRegNo, "01711999888", "Dhanmondi", "Kamal", "01811999777", "diabetes", student.dateOfBirth, student.studentNo]) assert.ok(!raw.includes(secret), `leaked ${secret}`);

  // Proof files are served only for public items of shared sections.
  const file = await fetch(`${baseUrl}/public/students/${permanentId}/evidence/${certificate.id}`);
  assert.deepStrictEqual([file.status, file.headers.get("content-type")], [200, "application/pdf"]);
  ok(await me("PUT", "/portal/portfolio/profile", { sections: { achievements: false, skills: false } }));
  const fewer = ok(await anyone(`/public/students/${permanentId}`));
  assert.deepStrictEqual(fewer.items.map((i) => i.title), ["Flood alert app"], "projects are still shown");
  assert.strictEqual((await fetch(`${baseUrl}/public/students/${permanentId}/evidence/${certificate.id}`)).status, 404);

  // A private link: only with the key; a new key stops the old one; off hides everything.
  const linked = ok(await me("PUT", "/portal/portfolio/profile", { visibility: "LINK" }));
  assert.strictEqual((await anyone(`/public/students/${permanentId}`)).status, 404);
  ok(await anyone(`/public/students/${permanentId}?k=${linked.shareKey}`));
  const renewed = ok(await me("PUT", "/portal/portfolio/profile", { newShareKey: true }));
  assert.notStrictEqual(renewed.shareKey, linked.shareKey);
  assert.strictEqual((await anyone(`/public/students/${permanentId}?k=${linked.shareKey}`)).status, 404);
  ok(await me("PUT", "/portal/portfolio/profile", { visibility: "OFF" }));
  const off = await anyone(`/public/students/${permanentId}?k=${renewed.shareKey}`);
  const unknown = await anyone("/public/students/BD-2026-0000-0000");
  assert.deepStrictEqual([off.status, off.error], [404, unknown.error], "off and unknown look the same");
  assert.ok(ok(await me("GET", "/portal/portfolio")).profile.views >= 3);
  const events = ok(await ctx.call("GET", `/students/${student.id}`)).history.map((e) => e.action);
  assert.ok(events.filter((a) => a === "PROFILE_SHARING").length >= 3);
  void python;
}));

test("the institution verifies items; changing a verified item makes it self-declared again", live(async () => {
  const { ctx, student, me, anyone } = await setup();
  const { permanentId } = ok(await ctx.call("POST", `/students/${student.id}/verify`, {}));
  const debate = ok(await me("POST", "/portal/portfolio/items", { kind: "ACHIEVEMENT", category: "AWARD", title: "Inter-school debate, winner", organization: "Dhaka Debate Forum" }), 201);
  const course = ok(await me("POST", "/portal/portfolio/items", { kind: "ACHIEVEMENT", category: "CERTIFICATION", title: "Machine Learning course" }), 201);

  assert.strictEqual((await ctx.call("POST", `/students/${student.id}/portfolio/items/${debate.id}/verify`, { verification: "INSTITUTION_VERIFIED", note: "x" }, "TEACHER")).status, 403);
  assert.strictEqual((await ctx.call("POST", `/students/${student.id}/portfolio/items/${debate.id}/verify`, { verification: "INSTITUTION_VERIFIED" })).status, 400, "say what was checked");
  ok(await ctx.call("POST", `/students/${student.id}/portfolio/items/${debate.id}/verify`, { verification: "INSTITUTION_VERIFIED", note: "Our team; trophy in the office" }));
  assert.match((await ctx.call("POST", `/students/${student.id}/portfolio/items/${course.id}/verify`, { verification: "EXTERNALLY_VERIFIED", note: "x" })).error, /certificate number/);
  ok(await me("PUT", `/portal/portfolio/items/${course.id}`, { kind: "ACHIEVEMENT", category: "CERTIFICATION", title: "Machine Learning course", externalReference: "https://coursera.org/verify/ABC123" }));
  ok(await ctx.call("POST", `/students/${student.id}/portfolio/items/${course.id}/verify`, { verification: "EXTERNALLY_VERIFIED", note: "Checked on the issuer's site" }));

  // The institution records an award it gave.
  const staffView = ok(await ctx.call("POST", `/students/${student.id}/portfolio/items`, { kind: "ACHIEVEMENT", category: "ACADEMIC", title: "Best student of the year 2025", dateFrom: "2025-12-20" }), 201);
  assert.strictEqual(staffView.items.find((i) => i.title.startsWith("Best student")).verification, "INSTITUTION_VERIFIED");

  ok(await me("PUT", "/portal/portfolio/profile", { visibility: "PUBLIC" }));
  let cv = ok(await anyone(`/public/students/${permanentId}`));
  const byTitle = (title) => cv.items.find((i) => i.title === title);
  assert.deepStrictEqual([byTitle("Inter-school debate, winner").verification, byTitle("Inter-school debate, winner").verifiedInstitution], ["INSTITUTION_VERIFIED", "Sunrise High School"]);
  assert.strictEqual(byTitle("Machine Learning course").verification, "EXTERNALLY_VERIFIED");
  assert.strictEqual(byTitle("Best student of the year 2025").verification, "INSTITUTION_VERIFIED");
  assert.strictEqual(byTitle("Inter-school debate, winner").verificationNote, undefined, "the office's notes stay inside");

  // Hiding keeps the badge; changing what it says removes it.
  ok(await me("PUT", `/portal/portfolio/items/${debate.id}`, { kind: "ACHIEVEMENT", category: "AWARD", title: "Inter-school debate, winner", organization: "Dhaka Debate Forum", isPublic: false }));
  let mine = ok(await me("GET", "/portal/portfolio")).items.find((i) => i.id === debate.id);
  assert.strictEqual(mine.verification, "INSTITUTION_VERIFIED");
  ok(await me("PUT", `/portal/portfolio/items/${debate.id}`, { kind: "ACHIEVEMENT", category: "AWARD", title: "Inter-school debate, champion", organization: "Dhaka Debate Forum" }));
  mine = ok(await me("GET", "/portal/portfolio")).items.find((i) => i.id === debate.id);
  assert.deepStrictEqual([mine.verification, mine.verificationNote], ["SELF_DECLARED", "Changed after it was verified"]);
  cv = ok(await anyone(`/public/students/${permanentId}`));
  assert.strictEqual(byTitle("Inter-school debate, champion").verification, "SELF_DECLARED");

  // The institution can withdraw its own verification.
  ok(await ctx.call("POST", `/students/${student.id}/portfolio/items/${course.id}/verify`, { verification: "SELF_DECLARED", note: "Certificate link no longer works" }));
  const history = ok(await ctx.call("GET", `/students/${student.id}`)).history.map((e) => e.action);
  for (const action of ["PORTFOLIO_VERIFIED", "PORTFOLIO_UNVERIFIED"]) assert.ok(history.includes(action), action);
}));
