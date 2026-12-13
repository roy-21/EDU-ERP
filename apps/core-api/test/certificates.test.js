// Needs PostgreSQL. Certificates: templates, signing, the seal, the public check, requests and the portal.
const assert = require("node:assert");
const test = require("node:test");
process.env.HOSTEL_SECRET_KEY ||= "test-secret-key-for-certificates-000000";
const { startModuleTests } = require("./module-helpers");
const { tokenFor } = require("./hostel-helpers");
const { tenant, ok, request, signInAs, school, studentLogin, teacherLogin, shift, today, live, postgresService } = startModuleTests();

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64")}`;

test("a certificate is signed by its people, sealed, and checked by anyone; a changed record fails", live(async () => {
  const ctx = tenant();
  const s = await school(ctx);
  const ready = ok(await ctx.call("POST", "/certificates/templates/ready-made"), 201).templates;
  assert.strictEqual(ready.length, 4);
  assert.strictEqual((await ctx.call("POST", "/certificates/templates/ready-made")).status, 409);
  assert.match((await ctx.call("POST", "/certificates/templates", { name: "X", title: "X", body: "{{salary}}" })).error, /salary/);
  assert.strictEqual((await ctx.call("GET", "/certificates", undefined, "TEACHER")).status, 403);

  const head = await teacherLogin(ctx, s.teachers[0]);
  const { rows: [account] } = await postgresService.query("SELECT id FROM erp_users WHERE institution_id = $1 AND linked_id = $2", [ctx.institution, s.teachers[0].employeeNo]);
  let people = ok(await ctx.call("POST", "/certificates/signatories", { name: "Rafiq Ahmed", designation: "Head of Department", userId: account.id, signature: PNG }), 201);
  people = ok(await ctx.call("POST", "/certificates/signatories", { name: "Dr Karim", designation: "Principal" }), 201);
  assert.strictEqual((await ctx.call("POST", "/certificates/signatories", { name: "X", designation: "Y", signature: "data:image/svg+xml;base64,AAAA" })).status, 400);
  const signer = people.find((item) => item.userId);
  const paper = people.find((item) => !item.userId);
  const template = ok(await ctx.call("POST", "/certificates/templates", { name: "Merit", title: "Certificate of Merit", body: "{{name}} ({{studentId}}) of {{program}}: {{purpose}}", signatoryIds: [signer.id, paper.id] }), 201).templates.find((item) => item.name === "Merit");

  const body = { templateId: template.id, studentIds: s.students.map((item) => item.id), purpose: "Good work" };
  const preview = ok(await ctx.call("POST", "/certificates", { ...body, preview: true }));
  assert.match(preview.preview[0].body, /^Amin \(.+\) of BSc in CSE: Good work$/);
  assert.match((await ctx.call("POST", "/certificates", { ...body, purpose: "" })).error, /purpose/, "a word with nothing to fill in");
  const made = ok(await ctx.call("POST", "/certificates", body), 201).certificates;
  assert.deepStrictEqual(made.map((item) => item.status), ["WAITING", "WAITING"]);
  assert.deepStrictEqual(made.map((item) => Number(item.number.split("-").pop())), [1, 2]);
  assert.strictEqual((await request("GET", `/public/certificates/${made[0].code}`)).status, 404, "not issued yet");

  // Only the person named signs; the admin cannot sign for them.
  assert.strictEqual((await ctx.call("POST", "/certificates/sign", { ids: [made[0].id] })).status, 409);
  const mine = ok(await head("GET", "/certificates/to-sign"));
  assert.strictEqual(mine.waiting.length, 2);
  ok(await head("POST", "/certificates/sign", { ids: [made[0].id] }));
  ok(await head("POST", `/certificates/${made[1].id}/cancel`, { reason: "Wrong student" }));
  const view = ok(await ctx.call("GET", `/certificates/${made[0].id}`));
  assert.strictEqual(view.status, "ISSUED");
  assert.strictEqual(view.signatures[0].picture, PNG);
  assert.deepStrictEqual([view.signatures[1].onPaper, view.signatures[1].signedAt], [true, null]);
  assert.match(view.qr, /<svg/);

  const checked = ok(await request("GET", `/public/certificates/${made[0].code.toLowerCase()}?q=1`));
  assert.deepStrictEqual([checked.result, checked.holderName, checked.holderNo, checked.body], ["VALID", "Amin", undefined, undefined], "only what is needed is shown");
  await postgresService.query("UPDATE cert_certificates SET holder_name = 'Somebody Else' WHERE id = $1", [made[0].id]);
  const changed = ok(await request("GET", `/public/certificates/${made[0].code}`));
  assert.deepStrictEqual([changed.result, changed.holderName], ["CHANGED", undefined]);
  await postgresService.query("UPDATE cert_certificates SET holder_name = 'Amin' WHERE id = $1", [made[0].id]);

  // The student sees their own only, once issued.
  const student = await studentLogin(ctx, s.students[0]);
  assert.strictEqual(ok(await student("GET", "/portal/certificates")).length, 1);
  ok(await student("GET", `/portal/certificates/${made[0].id}`));
  const other = await studentLogin(ctx, s.students[1]);
  assert.strictEqual((await other("GET", `/portal/certificates/${made[0].id}`)).status, 404);
  assert.strictEqual((await student("POST", "/certificates/sign", { ids: [made[0].id] })).status, 403);

  assert.strictEqual((await ctx.call("POST", `/certificates/${made[0].id}/revoke`, {})).status, 400, "say why");
  ok(await ctx.call("POST", `/certificates/${made[0].id}/revoke`, { reason: "Given by mistake" }));
  assert.strictEqual(ok(await request("GET", `/public/certificates/${made[0].code}`)).result, "REVOKED");
  const summary = ok(await ctx.call("GET", "/certificates/summary"));
  assert.deepStrictEqual([summary.revoked, summary.checks, summary.recentChecks.length], [1, 3, 3]);

  // A signatory whose time is over cannot sign, and no new ones are made with them.
  ok(await ctx.call("PUT", `/certificates/signatories/${signer.id}`, { name: "Rafiq Ahmed", designation: "Head", userId: account.id, validUntil: shift(today(), -1) }));
  assert.strictEqual((await ctx.call("POST", "/certificates", body)).status, 409);
  assert.strictEqual((await tenant().call("GET", `/certificates/${made[0].id}`)).status, 404);
}));

test("an approved request becomes a certificate and closes itself; a guest needs no student record", live(async () => {
  const ctx = tenant();
  const s = await school(ctx);
  ok(await ctx.call("POST", "/certificates/templates/ready-made"), 201);
  const { templates } = ok(await ctx.call("GET", "/certificates/templates"));
  const byName = (name) => templates.find((item) => item.name === name).id;
  const student = await studentLogin(ctx, s.students[0]);
  const asked = ok(await student("POST", "/portal/requests", { kind: "CERTIFICATE", answers: { certificate: "Character certificate", purpose: "A job", copies: 1 } }), 201);
  await postgresService.query("UPDATE student_requests SET status = 'APPROVED', decided_at = NOW() WHERE id = $1", [asked.id]);
  const [waiting] = ok(await ctx.call("GET", "/certificates/summary")).requests;
  assert.deepStrictEqual([waiting.id, waiting.studentId, waiting.purpose], [asked.id, s.students[0].id, "A job"]);
  const body = { templateId: byName("Character certificate"), requestId: asked.id, studentIds: [s.students[1].id] };
  assert.strictEqual((await ctx.call("POST", "/certificates", body)).status, 400, "another student's request");
  const [made] = ok(await ctx.call("POST", "/certificates", { ...body, studentIds: [s.students[0].id] }), 201).certificates;
  assert.strictEqual(made.status, "ISSUED", "nobody has to sign here");
  const request1 = ok(await student("GET", "/portal/requests")).requests[0];
  assert.strictEqual(request1.status, "COMPLETED");
  assert.match(request1.completionNote, new RegExp(made.number));
  assert.strictEqual((await ctx.call("POST", "/certificates", { ...body, studentIds: [s.students[0].id] })).status, 409);

  assert.match((await ctx.call("POST", "/certificates", { templateId: byName("Completion certificate"), studentIds: [s.students[0].id] })).error, /cgpa/, "no results yet");
  const [guest] = ok(await ctx.call("POST", "/certificates", { templateId: byName("Certificate of achievement"), holderName: "ডা. রহিমা খাতুন", purpose: "Speaking at our seminar" }), 201).certificates;
  assert.strictEqual(ok(await request("GET", `/public/certificates/${guest.code}`)).holderName, "ডা. রহিমা খাতুন");

  // Many at the same moment still get their own numbers.
  const burst = await Promise.all(Array.from({ length: 5 }, () => ctx.call("POST", "/certificates", { templateId: byName("Certificate of achievement"), holderName: "Guest", purpose: "Help" })));
  assert.strictEqual(new Set(burst.map((res) => ok(res, 201).certificates[0].number)).size, 5);
}));

test("documents: versions, archive, who may look, and what the student sees", live(async () => {
  const ctx = tenant();
  const s = await school(ctx);
  const admin = await tokenFor("ADMIN", ctx.institution);
  const pdf = (text) => Buffer.from(`%PDF-1.4 ${text}`);
  const upload = (query, content, name = "paper.pdf", token = admin) => request("POST", `/documents?${new URLSearchParams(query)}`, content, token, { "X-File-Name": encodeURIComponent(name) });

  assert.strictEqual((await upload({ ownerKind: "OFFICE", title: "Bad" }, Buffer.from("<script>"))).status, 400, "not a document");
  assert.strictEqual((await upload({ ownerKind: "STUDENT", title: "No owner" }, pdf("a"))).status, 400);
  const mark = ok(await upload({ ownerKind: "STUDENT", ownerId: s.students[0].id, title: "Marksheet", category: "Result", isShared: "true", expiresOn: shift(today(), 10) }, pdf("one"), "মার্কশিট.pdf"), 201);
  assert.deepStrictEqual([mark.fileName, mark.ownerName, mark.version], ["মার্কশিট.pdf", "Amin", 1]);
  const policy = ok(await upload({ ownerKind: "DEPARTMENT", ownerId: s.dept.id, title: "Lab rules" }, pdf("rules")), 201);
  const teacherDoc = ok(await upload({ ownerKind: "TEACHER", ownerId: s.teachers[0].id, title: "Joining letter", isShared: "true" }, pdf("join")), 201);

  const second = await request("POST", `/documents/${mark.id}/versions?note=Corrected`, pdf("two"), admin, { "X-File-Name": "marksheet-2.pdf" });
  assert.strictEqual(ok(second, 201).version, 2);
  assert.strictEqual((await request("POST", `/documents/${mark.id}/versions`, pdf("two"), admin)).status, 409, "the same file");
  assert.match((await request("GET", `/documents/${mark.id}/file?version=1`, undefined, admin)).data.toString(), /one/);
  const restored = ok(await request("POST", `/documents/${mark.id}/versions/1/restore`, {}, admin));
  assert.deepStrictEqual([restored.version, restored.versions.length], [3, 3]);
  assert.match((await request("GET", `/documents/${mark.id}/file`, undefined, admin)).data.toString(), /one/);

  // A teacher without permissions sees only what is shared with them.
  const teacher = await teacherLogin(ctx, s.teachers[0]);
  assert.deepStrictEqual(ok(await teacher("GET", "/documents")).map((item) => item.id), [teacherDoc.id]);
  assert.strictEqual((await teacher("GET", `/documents/${mark.id}/file`)).status, 404);
  assert.strictEqual((await teacher("POST", "/documents?ownerKind=OFFICE&title=x", pdf("x"))).status, 403);
  // document.read without view_people: no personal papers.
  const role = ok(await ctx.call("POST", "/system/roles", { name: "Filing", permissionKeys: ["document.read", "document.create"] }), 201);
  const clerk = await signInAs(ok(await ctx.call("POST", "/system/users", { fullName: "Clerk", role: role.id, email: `clerk${s.x}@example.com` }), 201).user.username);
  assert.deepStrictEqual(ok(await clerk("GET", "/documents")).map((item) => item.id), [policy.id]);
  assert.strictEqual((await clerk("POST", `/documents?ownerKind=STUDENT&ownerId=${s.students[0].id}&title=x`, pdf("x"))).status, 403);
  assert.strictEqual((await clerk("GET", `/documents/${mark.id}`)).status, 404);

  const student = await studentLogin(ctx, s.students[0]);
  assert.deepStrictEqual(ok(await student("GET", "/portal/documents")).map((item) => item.title), ["Marksheet"]);
  assert.strictEqual((await student("GET", `/portal/documents/${mark.id}/file`)).status, 200);
  assert.strictEqual((await (await studentLogin(ctx, s.students[1]))("GET", `/portal/documents/${mark.id}/file`)).status, 404);
  assert.strictEqual((await student("GET", "/documents")).status, 403);

  const summary = ok(await request("GET", "/documents/summary", undefined, admin));
  assert.deepStrictEqual([summary.student, summary.teacher, summary.department, summary.expiring, summary.versions], [1, 1, 1, 1, 5]);
  assert.strictEqual((await request("DELETE", `/documents/${policy.id}`, undefined, admin)).status, 409, "archive first");
  ok(await request("POST", `/documents/${mark.id}/archive`, { reason: "Student left" }, admin));
  assert.deepStrictEqual(ok(await student("GET", "/portal/documents")), []);
  assert.strictEqual(ok(await request("GET", "/documents?archived=1", undefined, admin)).length, 1);
  ok(await request("POST", `/documents/${mark.id}/archive`, { archived: false }, admin));
  ok(await request("POST", `/documents/${policy.id}/archive`, { reason: "Old" }, admin));
  ok(await request("DELETE", `/documents/${policy.id}`, undefined, admin));
  assert.strictEqual((await request("GET", `/documents/${mark.id}`, undefined, await tokenFor("ADMIN", tenant().institution))).status, 404);
}));
