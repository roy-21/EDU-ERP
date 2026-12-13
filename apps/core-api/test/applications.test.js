// Needs PostgreSQL. Application Management with a responsible person's leave as the application:
// the institution's flow, signatures in order, the inbox, declining, sending to someone else for a
// signature, skipping, and the final decision that approves the leave in Module 32.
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
  process.env.VOICE_API_URL = "http://127.0.0.1:9/api/v1"; // no AI Backend is needed here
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
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const statuses = (app) => app.steps.map((step) => [step.kind, step.status]);

test("a leave goes through the institution's signature flow before the decision", live(async () => {
  const ctx = tenant();
  const teacher = await ensureUser("TEACHER", ctx.institution);
  const staff = await ensureUser("STAFF", ctx.institution);
  await ensureUser("ACCOUNTANT", ctx.institution);
  const storekeeper = await ensureUser("STOREKEEPER", ctx.institution);
  await ensureUser("STUDENT", ctx.institution);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'voice-ai.answer_questions', 'ALLOW')", [teacher]);

  // The flow: the head (a person) signs, then any accountant approves, then the leave approver decides.
  assert.strictEqual((await ctx.call("PUT", "/applications/flows/AI_LEAVE", { steps: [] }, "TEACHER")).status, 403, "only flow managers");
  const flow = ok(await ctx.call("PUT", "/applications/flows/AI_LEAVE", { steps: [
    { kind: "SIGNATURE", targetType: "USER", target: staff, label: "Head of department" },
    { kind: "APPROVAL", targetType: "ROLE", target: "ACCOUNTANT" },
    { kind: "SIGNATURE", targetType: "USER", target: teacher, label: "Self" },
  ] }));
  assert.strictEqual(flow.steps.length, 3);

  const today = new Date().toISOString().slice(0, 10);
  const leave = ok(await ctx.call("POST", "/assistant/leaves", { title: "Family wedding", reason: "Sister's wedding", leaveType: "CASUAL", scope: "FULL",
    startDate: today, endDate: today, documentName: "invite.pdf", documentBase64: Buffer.from("%PDF-1.4 card").toString("base64") }, "TEACHER"), 201);
  assert.match(leave.application.referenceNo, /^APP-\d{4}-00001$/);
  assert.strictEqual(leave.application.currentStep, "Head of department");
  const id = leave.application.id;

  let app = ok(await ctx.call("GET", `/applications/${id}`, undefined, "TEACHER"));
  assert.deepStrictEqual(statuses(app), [["SIGNATURE", "PENDING"], ["APPROVAL", "WAITING"], ["DECISION", "WAITING"]],
    "the applicant is never asked to sign their own application");
  assert.ok(app.details.some(([label, value]) => label === "Reason" && value === "Sister's wedding"));
  assert.strictEqual(app.can.cancel, true);
  assert.strictEqual(app.can.act, false);

  // The inbox shows it only to the person whose step is open; others cannot even open it.
  assert.strictEqual(ok(await ctx.call("GET", "/applications?scope=inbox", undefined, "STAFF")).length, 1);
  assert.strictEqual(ok(await ctx.call("GET", "/applications?scope=inbox", undefined, "ACCOUNTANT")).length, 0);
  assert.strictEqual(ok(await ctx.call("GET", "/applications?scope=inbox")).length, 0, "the decision is not open yet");
  assert.strictEqual((await ctx.call("GET", `/applications/${id}`, undefined, "STUDENT")).status, 404);
  assert.strictEqual(ok(await ctx.call("GET", `/applications/${id}/attachment`, undefined, "STAFF")).name, "invite.pdf");

  // No decision before the signatures, from Application Management or from Module 32.
  assert.strictEqual((await ctx.call("POST", `/applications/${id}/decide`, { decision: "APPROVE" })).status, 409);
  assert.strictEqual((await ctx.call("POST", `/assistant/leaves/${leave.id}/approve`, {})).status, 409);
  assert.strictEqual((await ctx.call("POST", `/applications/${id}/sign`, { signatureKind: "TYPED", signature: "Me" }, "ACCOUNTANT")).status, 403, "not their step");

  // The head signs with a drawn signature.
  assert.strictEqual((await ctx.call("POST", `/applications/${id}/sign`, { signatureKind: "DRAWN", signature: "data:image/png;base64,???" }, "STAFF")).status, 400);
  app = ok(await ctx.call("POST", `/applications/${id}/sign`, { signatureKind: "DRAWN", signature: PNG, comment: "Recommended" }, "STAFF"));
  assert.deepStrictEqual(statuses(app), [["SIGNATURE", "SIGNED"], ["APPROVAL", "PENDING"], ["DECISION", "WAITING"]]);
  assert.strictEqual(app.steps[0].signature, PNG);
  assert.match(app.steps[0].signatureHash, /^[0-9a-f]{64}$/);
  assert.strictEqual(ok(await ctx.call("GET", "/applications?scope=inbox", undefined, "STAFF")).length, 0);
  assert.strictEqual(ok(await ctx.call("GET", "/applications?scope=inbox", undefined, "ACCOUNTANT")).length, 1);

  // The accountant declines (a reason is required); the decision maker gets it.
  assert.strictEqual((await ctx.call("POST", `/applications/${id}/decline`, {}, "ACCOUNTANT")).status, 400);
  app = ok(await ctx.call("POST", `/applications/${id}/decline`, { comment: "Exam week" }, "ACCOUNTANT"));
  assert.deepStrictEqual(statuses(app), [["SIGNATURE", "SIGNED"], ["APPROVAL", "DECLINED"], ["DECISION", "PENDING"]]);
  app = ok(await ctx.call("GET", `/applications/${id}`));
  assert.strictEqual(app.can.decide, true);
  assert.strictEqual(app.can.approveDecision, false, "a declined step blocks approval");
  assert.strictEqual((await ctx.call("POST", `/applications/${id}/decide`, { decision: "APPROVE" })).status, 409);

  // The decision maker sends it to the storekeeper for a signature, and skips the declined step.
  assert.strictEqual((await ctx.call("POST", `/applications/${id}/request-signature`, { userId: teacher })).status, 400, "not to the applicant");
  app = ok(await ctx.call("POST", `/applications/${id}/request-signature`, { userId: storekeeper, note: "Please countersign" }));
  assert.deepStrictEqual(statuses(app), [["SIGNATURE", "SIGNED"], ["APPROVAL", "DECLINED"], ["SIGNATURE", "WAITING"], ["DECISION", "PENDING"]],
    "the flow is stopped by the declined step until it is skipped");
  app = ok(await ctx.call("POST", `/applications/${id}/steps/${app.steps[1].id}/skip`, { reason: "Covered by another teacher" }));
  assert.deepStrictEqual(statuses(app), [["SIGNATURE", "SIGNED"], ["APPROVAL", "SKIPPED"], ["SIGNATURE", "PENDING"], ["DECISION", "WAITING"]]);
  ok(await ctx.call("POST", `/applications/${id}/sign`, { signatureKind: "TYPED", signature: "Test STOREKEEPER" }, "STOREKEEPER"));

  // The leave approver decides; the leave in Module 32 is approved with the chosen dates.
  assert.strictEqual(ok(await ctx.call("GET", "/applications?scope=inbox")).length, 1);
  app = ok(await ctx.call("POST", `/applications/${id}/decide`, { decision: "APPROVE", startDate: today, endDate: today, note: "Enjoy" }));
  assert.strictEqual(app.status, "APPROVED");
  const approved = ok(await ctx.call("GET", `/assistant/leaves/${leave.id}`));
  assert.strictEqual(approved.status, "APPROVED");
  assert.ok(approved.activatedAt, "starting today, it took effect at once");
  assert.deepStrictEqual(app.events.map((item) => item.action),
    ["SUBMITTED", "SIGNED", "DECLINED", "SENT_FOR_SIGNATURE", "SKIPPED", "SIGNED", "APPROVED"]);
  assert.strictEqual((await ctx.call("POST", `/applications/${id}/decide`, { decision: "REJECT", note: "x" })).status, 409, "decided once");

  // Lists: the applicant's own, and everything for the leave approver.
  const mine = ok(await ctx.call("GET", "/applications?scope=mine", undefined, "TEACHER"));
  assert.strictEqual(mine[0].status, "APPROVED");
  assert.strictEqual((await ctx.call("GET", "/applications?scope=all", undefined, "STAFF")).status, 403);
  assert.strictEqual(ok(await ctx.call("GET", "/applications?scope=all")).length, 1);
  const summary = ok(await ctx.call("GET", "/applications/summary", undefined, "TEACHER"));
  assert.strictEqual(summary.mine, 1);
}));

test("rejecting needs a reason, and an applicant can withdraw", live(async () => {
  const ctx = tenant();
  const teacher = await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'voice-ai.answer_questions', 'ALLOW')", [teacher]);
  const day = "2030-01-10";
  const first = ok(await ctx.call("POST", "/assistant/leaves", { title: "Trip", reason: "Travel", leaveType: "ANNUAL", scope: "FULL", startDate: day, endDate: day }, "TEACHER"), 201);
  // No flow set up: the decision is open at once.
  const app = ok(await ctx.call("GET", `/applications/${first.application.id}`));
  assert.deepStrictEqual(statuses(app), [["DECISION", "PENDING"]]);
  assert.strictEqual((await ctx.call("POST", `/applications/${app.id}/decide`, { decision: "REJECT" })).status, 400);
  ok(await ctx.call("POST", `/assistant/leaves/${first.id}/reject`, { note: "Exam week" }));
  assert.strictEqual(ok(await ctx.call("GET", `/applications/${app.id}`)).status, "REJECTED");

  const second = ok(await ctx.call("POST", "/assistant/leaves", { title: "Trip", reason: "Travel", leaveType: "ANNUAL", scope: "FULL", startDate: "2030-02-01", endDate: "2030-02-02" }, "TEACHER"), 201);
  ok(await ctx.call("POST", `/assistant/leaves/${second.id}/cancel`, {}, "TEACHER"));
  assert.strictEqual(ok(await ctx.call("GET", `/applications/${second.application.id}`, undefined, "TEACHER")).status, "CANCELLED");
  assert.strictEqual(ok(await ctx.call("GET", `/assistant/leaves/${second.id}`)).status, "CANCELLED");
}));

test("the approver sets the dates and whether the leave covers everything or some categories", live(async () => {
  const ctx = tenant();
  const teacher = await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'voice-ai.answer_questions', 'ALLOW')", [teacher]);
  const meals = ok(await ctx.call("POST", "/assistant/categories", { name: "Meals", keywords: "canteen" }), 201);
  const exams = ok(await ctx.call("POST", "/assistant/categories", { name: "Exams", keywords: "exam" }), 201);
  const leave = ok(await ctx.call("POST", "/assistant/leaves", { title: "Rest", reason: "Tired", leaveType: "SICK", scope: "FULL",
    startDate: "2030-03-01", endDate: "2030-03-10" }, "TEACHER"), 201);

  assert.strictEqual((await ctx.call("POST", `/assistant/leaves/${leave.id}/approve`, { scope: "CATEGORY", categoryIds: [] })).status, 400, "pick categories");
  assert.strictEqual((await ctx.call("POST", `/assistant/leaves/${leave.id}/approve`, { startDate: "2030-03-05", endDate: "2030-03-02" })).status, 400);
  const approved = ok(await ctx.call("POST", `/assistant/leaves/${leave.id}/approve`, {
    startDate: "2030-03-02", endDate: "2030-03-04", scope: "CATEGORY", categoryIds: [meals.id],
  }));
  assert.strictEqual(approved.approvedStart, "2030-03-02");
  assert.strictEqual(approved.approvedEnd, "2030-03-04");
  assert.strictEqual(approved.scope, "CATEGORY");
  assert.deepStrictEqual(approved.categoryIds, [meals.id]);
  assert.match(approved.history.find((item) => item.action === "APPROVED").note, /only Meals \(dates changed from 2030-03-01 – 2030-03-10; asked for all responsibilities\)/);
  const app = ok(await ctx.call("GET", `/applications/${leave.application.id}`));
  assert.ok(app.details.some(([label, value]) => label === "Approved for" && value === "Only Meals"));
  assert.ok(app.details.some(([label, value]) => label === "Approved dates" && value === "2030-03-02 to 2030-03-04"));
  assert.ok(exams.id);
}));

test("student leave (by the student or a guardian) and staff leave are applications in one list", live(async () => {
  const ctx = tenant();
  const student = await ensureUser("STUDENT", ctx.institution);
  const guardian = await ensureUser("GUARDIAN", ctx.institution);
  const teacherUser = await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = 'S-501', full_name = 'Rahim' WHERE id = $1", [student]);
  await postgresService.query("INSERT INTO erp_guardian_links (guardian_user_id, institution_id, student_id, relationship) VALUES ($1, $2, 'S-501', 'Father')", [guardian, ctx.institution]);

  // The class teacher signs student leave before the decision.
  ok(await ctx.call("PUT", "/applications/flows/STUDENT_LEAVE", { steps: [{ kind: "SIGNATURE", targetType: "ROLE", target: "TEACHER", label: "Class teacher" }] }));
  const portal = ok(await ctx.call("GET", "/portal/leaves", undefined, "STUDENT"));
  assert.ok(portal.types.some((type) => type.id === "SICK"));
  const own = ok(await ctx.call("POST", "/portal/leaves", { leaveType: "SICK", fromDate: "2030-05-02", toDate: "2030-05-03", reason: "Fever",
    documentName: "note.pdf", documentBase64: Buffer.from("%PDF-1.4 doctor").toString("base64") }, "STUDENT"), 201);
  assert.strictEqual(own.days, 2);
  assert.strictEqual(own.application.currentStep, "Class teacher");
  assert.strictEqual((await ctx.call("POST", "/portal/leaves", { leaveType: "SICK", fromDate: "2030-05-03", toDate: "2030-05-04", reason: "x" }, "GUARDIAN")).status, 409, "overlap");
  const byGuardian = ok(await ctx.call("POST", "/portal/leaves", { leaveType: "FAMILY", fromDate: "2030-06-10", toDate: "2030-06-10", reason: "Wedding" }, "GUARDIAN"), 201);
  assert.strictEqual(byGuardian.appliedByRole, "GUARDIAN");
  assert.strictEqual(byGuardian.studentName, "Rahim");
  assert.strictEqual(ok(await ctx.call("GET", "/portal/leaves", undefined, "GUARDIAN")).leaves.length, 2, "the guardian sees the ward's leave");
  assert.strictEqual((await ctx.call("POST", `/portal/leaves/${own.id}/cancel`, {}, "GUARDIAN")).status, 403, "only the one who applied withdraws");

  // The teacher signs; the attendance approver decides with changed dates.
  const appId = own.application.id;
  ok(await ctx.call("POST", `/applications/${appId}/sign`, { signatureKind: "TYPED", signature: "Test TEACHER" }, "TEACHER"));
  const decided = ok(await ctx.call("POST", `/applications/${appId}/decide`, { decision: "APPROVE", startDate: "2030-05-02", endDate: "2030-05-02" }));
  assert.strictEqual(decided.status, "APPROVED");
  const after = ok(await ctx.call("GET", "/portal/leaves", undefined, "STUDENT")).leaves.find((item) => item.id === own.id);
  assert.deepStrictEqual([after.status, after.approvedFrom, after.approvedTo], ["APPROVED", "2030-05-02", "2030-05-02"]);
  ok(await ctx.call("POST", `/portal/leaves/${byGuardian.id}/cancel`, {}, "GUARDIAN"));

  // Staff leave from HR is an application too, decided by HR at the end.
  const casual = ok(await ctx.call("POST", "/hr/leave-types", { name: "Casual", daysPerYear: 10 }), 201);
  const clerk = ok(await ctx.call("POST", "/hr/staff", { employeeNo: "E-77", fullName: "Karim Mia", designation: "Clerk", department: "Accounts" }), 201);
  const recorded = ok(await ctx.call("POST", "/hr/leave", { personType: "STAFF", personId: clerk.id, leaveTypeId: casual.id, fromDate: "2030-07-01", toDate: "2030-07-02", reason: "Phoned in sick" }), 201);
  assert.match(recorded.application.referenceNo, /^APP-/);
  ok(await ctx.call("POST", `/hr/leave/${recorded.id}/decide`, { decision: "APPROVED" }));
  const hrApp = ok(await ctx.call("GET", `/applications/${recorded.application.id}`));
  assert.strictEqual(hrApp.status, "APPROVED");
  assert.ok(hrApp.details.some(([label, value]) => label === "Employee" && value === "Karim Mia (E-77)"));

  // Every kind of leave in one list for whoever may decide them.
  const all = ok(await ctx.call("GET", "/applications?scope=all&type=STUDENT_LEAVE,HR_LEAVE,AI_LEAVE"));
  assert.deepStrictEqual(all.map((item) => item.type).sort(), ["HR_LEAVE", "STUDENT_LEAVE", "STUDENT_LEAVE"]);
  assert.ok(teacherUser);
}));

const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test("approved student leave excuses absences, before and after attendance is taken", live(async () => {
  const ctx = tenant();
  const studentUser = await ensureUser("STUDENT", ctx.institution);
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${suffix}`, name: "Science" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${suffix}`, name: "BSc", departmentId: dept.id, termCount: 8 }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${suffix}`, startsOn: day(-60), endsOn: day(120), isCurrent: true }), 201);
  const section = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 1, name: "A", capacity: 5 }), 201);
  const course = ok(await ctx.call("POST", "/academics/courses", { code: `C${suffix}`, title: "Physics", departmentId: dept.id, credits: 3 }), 201);
  const klass = ok(await ctx.call("POST", "/academics/classes", { courseId: course.id, sectionId: section.id }), 201);
  const rahim = ok(await ctx.call("POST", "/students", { fullName: "Rahim", programId: program.id, sectionId: section.id }), 201);
  const karim = ok(await ctx.call("POST", "/students", { fullName: "Karim", programId: program.id, sectionId: section.id }), 201);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2, full_name = 'Rahim' WHERE id = $1", [studentUser, rahim.studentNo]);
  const absentBoth = [{ studentId: rahim.id, status: "ABSENT" }, { studentId: karim.id, status: "ABSENT" }];

  // Yesterday's attendance was taken before the leave was approved.
  ok(await ctx.call("POST", `/attendance/classes/${klass.id}`, { heldOn: day(-1), marks: absentBoth }));
  const leave = ok(await ctx.call("POST", "/portal/leaves", { leaveType: "SICK", fromDate: day(-1), toDate: day(0), reason: "Fever" }, "STUDENT"), 201);
  const decided = ok(await ctx.call("POST", `/applications/${leave.application.id}/decide`, { decision: "APPROVE" }));
  assert.ok(decided.details.some(([label, value]) => label === "Attendance" && value.startsWith("1 absence")), "the earlier absence is excused");
  const yesterday = ok(await ctx.call("GET", `/attendance/classes/${klass.id}/sheet?date=${day(-1)}`));
  const status = (sheet, id) => sheet.students.find((item) => item.studentId === id);
  assert.strictEqual(status(yesterday, rahim.id).status, "EXCUSED");
  assert.match(status(yesterday, rahim.id).note, /On approved leave \(APP-/);
  assert.strictEqual(status(yesterday, karim.id).status, "ABSENT", "other students are untouched");

  // Today, before attendance: the sheet shows the leave and suggests excused; marking absent is excused anyway.
  const today = ok(await ctx.call("GET", `/attendance/classes/${klass.id}/sheet?date=${day(0)}`));
  assert.strictEqual(status(today, rahim.id).onLeave, leave.application.referenceNo);
  assert.strictEqual(status(today, rahim.id).status, "EXCUSED");
  assert.strictEqual(status(today, karim.id).status, null);
  const saved = ok(await ctx.call("POST", `/attendance/classes/${klass.id}`, { heldOn: day(0), marks: absentBoth }));
  assert.deepStrictEqual([saved.absent, saved.excusedForLeave], [1, 1]);
  const report = ok(await ctx.call("GET", `/attendance/classes/${klass.id}/report`));
  const line = report.students.find((item) => item.studentId === rahim.id);
  assert.deepStrictEqual([line.absent, line.excused], [0, 2]);
}));

test("student requests go from the portal through the flow to the decision and are marked done", live(async () => {
  const ctx = tenant();
  const student = await ensureUser("STUDENT", ctx.institution);
  const guardian = await ensureUser("GUARDIAN", ctx.institution);
  await ensureUser("TEACHER", ctx.institution);
  await ensureUser("STAFF", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = 'S-700', full_name = 'Nusrat' WHERE id = $1", [student]);
  await postgresService.query("INSERT INTO erp_guardian_links (guardian_user_id, institution_id, student_id, relationship) VALUES ($1, $2, 'S-700', 'Mother')", [guardian, ctx.institution]);

  const portal = ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT"));
  assert.deepStrictEqual(portal.kinds.map((kind) => kind.id), ["TRANSCRIPT", "CERTIFICATE", "ID_CARD", "HOSTEL_SEAT", "SCHOLARSHIP", "GRIEVANCE"]);
  const flows = ok(await ctx.call("GET", "/applications/summary")).types.map((type) => type.id);
  assert.ok(["TRANSCRIPT", "GRIEVANCE"].every((id) => flows.includes(id)), "each kind has a flow to set up");

  // Validation follows each kind's fields.
  assert.strictEqual((await ctx.call("POST", "/portal/requests", { kind: "TRANSCRIPT", answers: { purpose: "Higher studies", copies: 0, delivery: "By courier" } }, "STUDENT")).status, 400);
  assert.strictEqual((await ctx.call("POST", "/portal/requests", { kind: "TRANSCRIPT", answers: { purpose: "Holiday", copies: 1, delivery: "By courier" } }, "STUDENT")).status, 400);
  assert.strictEqual((await ctx.call("POST", "/portal/requests", { kind: "NOPE", answers: {} }, "STUDENT")).status, 400);

  // The class teacher signs transcripts, then the registrar decides.
  ok(await ctx.call("PUT", "/applications/flows/TRANSCRIPT", { steps: [{ kind: "SIGNATURE", targetType: "ROLE", target: "TEACHER", label: "Advisor" }] }));
  const transcript = ok(await ctx.call("POST", "/portal/requests", { kind: "TRANSCRIPT",
    answers: { purpose: "Higher studies", copies: "2", delivery: "Collect from the office", notes: "" } }, "STUDENT"), 201);
  assert.strictEqual(transcript.title, "Transcript: 2 copies for higher studies");
  assert.strictEqual(transcript.application.currentStep, "Advisor");
  assert.strictEqual((await ctx.call("POST", "/portal/requests", { kind: "TRANSCRIPT", answers: { purpose: "Personal", copies: 1, delivery: "By courier" } }, "GUARDIAN")).status, 409,
    "one waiting request of a kind");
  const grievance = ok(await ctx.call("POST", "/portal/requests", { kind: "GRIEVANCE", answers: { category: "Exam result", subject: "Wrong marks", description: "Question 3 was not counted." },
    documentName: "script.pdf", documentBase64: Buffer.from("%PDF-1.4 script").toString("base64") }, "GUARDIAN"), 201);
  assert.strictEqual(grievance.appliedByRole, "GUARDIAN");
  assert.strictEqual(ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT")).requests.length, 2);

  // Only those who handle a kind see its list.
  assert.strictEqual((await ctx.call("GET", "/applications/requests/TRANSCRIPT", undefined, "STAFF")).status, 403);
  let office = ok(await ctx.call("GET", "/applications/requests/TRANSCRIPT"));
  assert.deepStrictEqual([office.requests.length, office.counts.PENDING], [1, 1]);
  const appId = transcript.application.id;
  let app = ok(await ctx.call("GET", `/applications/${appId}`));
  assert.ok(app.details.some(([label, value]) => label === "Copies" && value === "2"));
  assert.strictEqual(app.request.canComplete, false);
  assert.strictEqual((await ctx.call("POST", `/applications/requests/item/${transcript.id}/complete`, { note: "Ready" })).status, 409, "not before approval");

  ok(await ctx.call("POST", `/applications/${appId}/sign`, { signatureKind: "TYPED", signature: "Test TEACHER" }, "TEACHER"));
  ok(await ctx.call("POST", `/applications/${appId}/decide`, { decision: "APPROVE", note: "Fees are clear" }));
  app = ok(await ctx.call("GET", `/applications/${appId}`));
  assert.strictEqual(app.request.canComplete, true);
  assert.strictEqual((await ctx.call("POST", `/applications/requests/item/${transcript.id}/complete`, { note: "Ready" }, "TEACHER")).status, 403);
  const done = ok(await ctx.call("POST", `/applications/requests/item/${transcript.id}/complete`, { note: "Ready at the registrar office, room 102" }));
  assert.strictEqual(done.status, "COMPLETED");
  app = ok(await ctx.call("GET", `/applications/${appId}`));
  assert.ok(app.events.some((item) => item.action === "COMPLETED"));
  const mine = ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT")).requests.find((item) => item.id === transcript.id);
  assert.deepStrictEqual([mine.status, mine.decisionNote, mine.completionNote], ["COMPLETED", "Fees are clear", "Ready at the registrar office, room 102"]);
  office = ok(await ctx.call("GET", "/applications/requests/TRANSCRIPT?status=COMPLETED"));
  assert.strictEqual(office.requests.length, 1);

  // A grievance: the attachment reaches the grievance cell; the applicant withdraws it.
  assert.strictEqual(ok(await ctx.call("GET", `/applications/${grievance.application.id}/attachment`)).name, "script.pdf");
  assert.strictEqual((await ctx.call("POST", `/portal/requests/${grievance.id}/cancel`, {}, "STUDENT")).status, 403, "only the one who applied");
  assert.strictEqual(ok(await ctx.call("POST", `/portal/requests/${grievance.id}/cancel`, {}, "GUARDIAN")).status, "CANCELLED");
  assert.strictEqual(ok(await ctx.call("GET", `/applications/${grievance.application.id}`)).status, "CANCELLED");
}));

test("whoever a step waits for is emailed once, and the applicant hears the decision", live(async () => {
  const { startFakeSmtp, decodeMail } = require("./fake-gateways");
  const { notifyApplications } = require("../dist/modules/applications/applications-notify.service");
  const smtp = await startFakeSmtp();
  const keys = ["EMAIL_USER", "EMAIL_PASS", "EMAIL_SMTP_HOST", "EMAIL_SMTP_PORT", "EMAIL_SMTP_SECURE", "EMAIL_ALLOW_RESERVED"];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, { EMAIL_USER: "sender@example.com", EMAIL_PASS: "smtp-pass", EMAIL_SMTP_HOST: "127.0.0.1",
    EMAIL_SMTP_PORT: String(smtp.port), EMAIL_SMTP_SECURE: "false", EMAIL_ALLOW_RESERVED: "true" });
  try {
    const ctx = tenant();
    const student = await ensureUser("STUDENT", ctx.institution);
    const teacher = await ensureUser("TEACHER", ctx.institution);
    await ensureUser("ADMIN", ctx.institution);
    await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = 'S-800', full_name = 'Sakib' WHERE id = $1", [student]);
    const teacherEmail = (await postgresService.query("SELECT email FROM erp_users WHERE id = $1", [teacher])).rows[0].email;
    const studentEmail = (await postgresService.query("SELECT email FROM erp_users WHERE id = $1", [student])).rows[0].email;
    ok(await ctx.call("PUT", "/applications/flows/ID_CARD", { steps: [{ kind: "SIGNATURE", targetType: "USER", target: teacher, label: "Advisor" }] }));
    const request = ok(await ctx.call("POST", "/portal/requests", { kind: "ID_CARD", answers: { reason: "Lost" } }, "STUDENT"), 201);
    const to = (email) => smtp.state.messages.filter((item) => item.to.some((line) => line.toLowerCase().includes(email.toLowerCase())));

    await notifyApplications(ctx.institution);
    assert.strictEqual(to(teacherEmail).length, 1, "the advisor is asked to sign");
    assert.match(decodeMail(to(teacherEmail)[0].raw), /waiting for your signature/);
    await notifyApplications(ctx.institution);
    assert.strictEqual(to(teacherEmail).length, 1, "only once");
    const app = ok(await ctx.call("GET", `/applications/${request.application.id}`));
    assert.ok(app.steps[0].notifiedAt);

    ok(await ctx.call("POST", `/applications/${request.application.id}/sign`, { signatureKind: "TYPED", signature: "Test TEACHER" }, "TEACHER"));
    await notifyApplications(ctx.institution);
    assert.ok(smtp.state.messages.some((item) => /waiting for a decision/.test(decodeMail(item.raw))), "the decision makers hear next");
    ok(await ctx.call("POST", `/applications/${request.application.id}/decide`, { decision: "REJECT", note: "Report the loss to the office first" }));
    await notifyApplications(ctx.institution);
    assert.strictEqual(to(studentEmail).length, 1);
    assert.match(decodeMail(to(studentEmail)[0].raw), /rejected[\s\S]*Report the loss/);
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    await smtp.close();
  }
}));

// A department, program, current session and section, and one enrolled student linked to the STUDENT account.
const enrolledStudent = async (ctx, name) => {
  const user = await ensureUser("STUDENT", ctx.institution);
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${suffix}`, name: "Business" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${suffix}`, name: "BBA", departmentId: dept.id, termCount: 8 }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${suffix}`, startsOn: day(-60), endsOn: day(120), isCurrent: true }), 201);
  const section = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 1, name: "A", capacity: 5 }), 201);
  const student = ok(await ctx.call("POST", "/students", { fullName: name, programId: program.id, sectionId: section.id, phone: "01711000000", guardian: { name: "Father", phone: "01811000000", relationship: "Father" } }), 201);
  await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2, full_name = $3 WHERE id = $1", [user, student.studentNo, name]);
  return student;
};

test("an approved hostel seat request opens a hostel application and is done when the seat is given", live(async () => {
  const ctx = tenant();
  const student = await enrolledStudent(ctx, "Tanvir Hasan");
  const request = ok(await ctx.call("POST", "/portal/requests", { kind: "HOSTEL_SEAT", answers: { roomType: "Shared", fromDate: day(10), reason: "Home is 80 km away" } }, "STUDENT"), 201);
  let app = ok(await ctx.call("GET", `/applications/${request.application.id}`));
  assert.strictEqual(app.request.hostel, null, "nothing in Hostel yet");

  ok(await ctx.call("POST", `/applications/${request.application.id}/decide`, { decision: "APPROVE" }));
  const allocation = (await postgresService.query("SELECT * FROM hostel_allocations WHERE institution_id = $1 AND student_id = $2", [ctx.institution, student.studentNo])).rows[0];
  assert.strictEqual(allocation.status, "Pending");
  assert.deepStrictEqual([allocation.student_name, allocation.department, allocation.preferred_hostel, allocation.guardian_phone], ["Tanvir Hasan", "BBA", "Shared room", "01811000000"]);
  assert.match(allocation.notes, /From application APP-.*80 km/);
  app = ok(await ctx.call("GET", `/applications/${request.application.id}`));
  assert.deepStrictEqual([app.request.status, app.request.hostel.status, app.request.hostel.fromThisRequest], ["APPROVED", "Pending", true]);

  // The warden gives the seat in Hostel; the request is done by itself.
  await postgresService.query("UPDATE hostel_allocations SET status = 'Allocated', seat_number = 2, room_label = 'Main Hostel · Room 204', allocated_at = NOW() WHERE id = $1", [allocation.id]);
  const mine = ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT")).requests[0];
  assert.deepStrictEqual([mine.status, mine.completionNote], ["COMPLETED", "Seat 2, Main Hostel · Room 204"]);
  app = ok(await ctx.call("GET", `/applications/${request.application.id}`));
  assert.ok(app.events.some((item) => item.action === "COMPLETED" && item.actorName === "Hostel"));
  const again = await ctx.call("POST", "/portal/requests", { kind: "HOSTEL_SEAT", answers: { roomType: "Any", fromDate: day(20), reason: "Again" } }, "STUDENT");
  assert.strictEqual(again.status, 409, "a student with a seat cannot ask again");
}));

test("an approved scholarship becomes a waiver on the student's unpaid invoices", live(async () => {
  const ctx = tenant();
  const student = await enrolledStudent(ctx, "Ayesha Rahman");
  const older = ok(await ctx.call("POST", "/finance/invoices", { studentId: student.id, title: "Term 1 Fees", dueDate: day(5), items: [{ description: "Tuition", amount: 10000 }] }), 201);
  const newer = ok(await ctx.call("POST", "/finance/invoices", { studentId: student.id, title: "Term 2 Fees", dueDate: day(90), items: [{ description: "Tuition", amount: 8000 }] }), 201);
  ok(await ctx.call("POST", "/finance/payments", { invoiceId: older.id, amount: 7000, method: "CASH" }), 201);

  const first = ok(await ctx.call("POST", "/portal/requests", { kind: "SCHOLARSHIP", answers: { scheme: "Need-based aid", income: "15000", reason: "Father lost his job" } }, "STUDENT"), 201);
  let app = ok(await ctx.call("GET", `/applications/${first.application.id}`));
  assert.deepStrictEqual(app.request.openInvoices.map((item) => [item.title, item.outstanding]), [["Term 1 Fees", 3000], ["Term 2 Fees", 8000]]);
  assert.ok(app.details.some(([label, value]) => label === "Family income per month (Tk)" && value === "Tk 15,000"));
  assert.strictEqual((await ctx.call("POST", `/applications/${first.application.id}/decide`, { decision: "APPROVE", awardType: "PERCENT", awardValue: 150 })).status, 400);

  // 50% of each invoice, but never more than is still owed: 3000 (not 5000) and 4000.
  ok(await ctx.call("POST", `/applications/${first.application.id}/decide`, { decision: "APPROVE", awardType: "PERCENT", awardValue: 50 }));
  const balance = async (id) => ok(await ctx.call("GET", `/finance/invoices/${id}`)).amountDue;
  assert.deepStrictEqual([await balance(older.id), await balance(newer.id)], [7000, 4000]);
  let mine = ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT")).requests.find((item) => item.id === first.id);
  assert.strictEqual(mine.status, "COMPLETED");
  assert.match(mine.completionNote, /Waiver of Tk 7,000 \(50%\)/);

  // A fixed amount is spread from the oldest unpaid invoice; "no fee waiver" leaves it for the office.
  const second = ok(await ctx.call("POST", "/portal/requests", { kind: "SCHOLARSHIP", answers: { scheme: "Merit", income: 15000, reason: "Top result" } }, "STUDENT"), 201);
  ok(await ctx.call("POST", `/applications/${second.application.id}/decide`, { decision: "APPROVE", awardType: "AMOUNT", awardValue: 1500 }));
  assert.strictEqual(await balance(newer.id), 2500);
  const third = ok(await ctx.call("POST", "/portal/requests", { kind: "SCHOLARSHIP", answers: { scheme: "Sports", income: 15000, reason: "Team captain" } }, "STUDENT"), 201);
  ok(await ctx.call("POST", `/applications/${third.application.id}/decide`, { decision: "APPROVE", awardType: "NONE" }));
  mine = ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT")).requests.find((item) => item.id === third.id);
  assert.strictEqual(mine.status, "APPROVED", "the office marks it done later");
}));

test("signers and the applicant also get an SMS when an SMS gateway is set up", live(async () => {
  const { notifyApplications } = require("../dist/modules/applications/applications-notify.service");
  const received = [];
  const gateway = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => { received.push({ auth: req.headers.authorization, ...JSON.parse(body) }); res.end(JSON.stringify({ id: "sms-1" })); });
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const saved = { SMS_API_URL: process.env.SMS_API_URL, SMS_API_KEY: process.env.SMS_API_KEY };
  Object.assign(process.env, { SMS_API_URL: `http://127.0.0.1:${gateway.address().port}/send`, SMS_API_KEY: "sms-key" });
  try {
    const ctx = tenant();
    const student = await ensureUser("STUDENT", ctx.institution);
    const teacher = await ensureUser("TEACHER", ctx.institution);
    await postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = 'S-900', phone = '+8801711-222333' WHERE id = $1", [student]);
    await postgresService.query("UPDATE erp_users SET phone = '01911 444555' WHERE id = $1", [teacher]);
    ok(await ctx.call("PUT", "/applications/flows/CERTIFICATE", { steps: [{ kind: "SIGNATURE", targetType: "USER", target: teacher, label: "Advisor" }] }));
    const request = ok(await ctx.call("POST", "/portal/requests", { kind: "CERTIFICATE", answers: { certificate: "Testimonial", purpose: "Visa", copies: 1 } }, "STUDENT"), 201);
    await notifyApplications(ctx.institution);
    assert.deepStrictEqual(received.map((item) => [item.to, item.channel, item.auth]), [["01911444555", "SMS", "Bearer sms-key"]]);
    assert.match(received[0].text, /^APP-\d{4}-\d{5} is waiting for your signature: Testimonial/);
    ok(await ctx.call("POST", `/applications/${request.application.id}/sign`, { signatureKind: "TYPED", signature: "Test TEACHER" }, "TEACHER"));
    ok(await ctx.call("POST", `/applications/${request.application.id}/decide`, { decision: "APPROVE" }));
    await notifyApplications(ctx.institution);
    const toStudent = received.filter((item) => item.to === "+8801711222333");
    assert.strictEqual(toStudent.length, 1);
    assert.match(toStudent[0].text, /was approved/);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await new Promise((resolve) => gateway.close(resolve));
  }
}));
