// Needs PostgreSQL. The Dynamic Workflow Engine: conditions and time limits in a flow, the class
// teacher as a step, moving a step, workflows an institution designs itself, approval before fee
// waivers and admissions, automation rules, and the dashboard.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { runWorkflows } = require("../dist/modules/workflow/workflow.scheduler");
const { notifyApplications } = require("../dist/modules/applications/applications-notify.service");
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
const bad = (res, status, pattern) => {
  assert.strictEqual(res.status, status, res.error);
  if (pattern) assert.match(res.error, pattern);
};
const sql = async (text, params) => (await postgresService.query(text, params)).rows;
const day = (offset = 0) => new Date(Date.now() + 6 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const allow = (userId, ...keys) => Promise.all(keys.map((key) =>
  sql("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, $2, 'ALLOW') ON CONFLICT DO NOTHING", [userId, key])));
const bell = async (userId) => sql("SELECT * FROM erp_user_notifications WHERE user_id = $1 ORDER BY created_at", [userId]);
const label = (app) => app.steps.map((step) => step.label);
const makeLate = (applicationId) => sql("UPDATE app_steps SET due_at = NOW() - INTERVAL '1 minute' WHERE application_id = $1 AND status = 'PENDING'", [applicationId]);

const school = async (ctx) => {
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "Science" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "BSc", departmentId: dept.id, termCount: 8 }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: day(-60), endsOn: day(120), isCurrent: true }), 201);
  const section = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 1, name: "A", capacity: 3 }), 201);
  return { dept, program, section };
};

const roomForm = (extra = {}) => ({
  name: `Room booking ${Math.random().toString(36).slice(2, 7)}`, category: "GENERAL", status: "ACTIVE", starters: ["TEACHER"],
  fields: [
    { id: "room", type: "text", label: "Room", required: true }, { id: "people", type: "number", label: "People", required: false },
    { id: "projector", type: "checkbox", label: "Projector", required: false },
  ],
  decision: { label: "Principal" }, flow: { steps: [] }, ...extra,
});

test("a flow asks each step only when its condition holds, and finds the class teacher by itself", live(async () => {
  const ctx = tenant();
  const { section, program, dept } = await school(ctx);
  const teacherUser = await ensureUser("TEACHER", ctx.institution);
  const student = await ensureUser("STUDENT", ctx.institution);
  const teacher = ok(await ctx.call("POST", "/teachers", { fullName: "Salma Akter", employeeNo: "T-1", departmentId: dept.id }), 201);
  await sql("UPDATE erp_users SET linked_type = 'TEACHER', linked_id = 'T-1', full_name = 'Salma Akter' WHERE id = $1", [teacherUser]);
  await sql("UPDATE acad_sections SET class_teacher_id = $2 WHERE id = $1", [section.id, teacher.id]);
  const rahim = ok(await ctx.call("POST", "/students", { fullName: "Rahim", programId: program.id, sectionId: section.id }), 201);
  await sql("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2, full_name = 'Rahim' WHERE id = $1", [student, rahim.studentNo]);

  const flow = ok(await ctx.call("GET", "/applications/flows/STUDENT_LEAVE"));
  assert.deepStrictEqual([flow.facts.map((fact) => fact.key), flow.aboutStudent, flow.gate], [["days", "leaveType"], true, null]);
  const teacherStep = { kind: "SIGNATURE", targetType: "CLASS_TEACHER", label: "Class teacher" };
  const put = (steps, type = "STUDENT_LEAVE") => ctx.call("PUT", `/applications/flows/${type}`, { steps });
  bad(await put([{ ...teacherStep, when: { field: "price", operator: "gt", value: 3 } }]), 400, /does not have/);
  bad(await put([{ ...teacherStep, when: { field: "days", operator: "contains", value: 3 } }]), 400);
  bad(await put([{ ...teacherStep, when: { field: "leaveType", operator: "equals", value: "Holiday" } }]), 400, /listed values/);
  bad(await put([teacherStep], "HR_LEAVE"), 400, /not about a student/);
  bad(await put([{ kind: "APPROVAL", targetType: "ROLE", target: "STUDENT" }]), 400, /cannot sign/);
  const longLeave = { kind: "APPROVAL", targetType: "ROLE", target: "ACCOUNTANT", label: "Long leave", when: { field: "days", operator: "gt", value: 3 }, dueHours: 24 };
  const saved = ok(await put([teacherStep, longLeave]));
  assert.strictEqual(saved.steps[1].when.label, "Days is more than 3");

  const apply = async (from, to) => {
    const leave = ok(await ctx.call("POST", "/portal/leaves", { leaveType: "SICK", fromDate: day(from), toDate: day(to), reason: "Fever" }, "STUDENT"), 201);
    return ok(await ctx.call("GET", `/applications/${leave.application.id}`));
  };
  const short = await apply(1, 2);
  assert.deepStrictEqual(label(short), ["Class teacher", "Leave decision (attendance)"]);
  assert.strictEqual(short.steps[0].targetName, "Salma Akter");
  assert.ok(short.events.some((event) => event.action === "LEFT_OUT" && event.comment.includes("only when Days is more than 3")), "the timeline says why a step was left out");
  const long = await apply(10, 15);
  assert.deepStrictEqual(label(long), ["Class teacher", "Long leave", "Leave decision (attendance)"]);

  // A class without a teacher leaves the step out and says so.
  await sql("UPDATE acad_sections SET class_teacher_id = NULL WHERE id = $1", [section.id]);
  const none = await apply(20, 21);
  assert.deepStrictEqual(label(none), ["Leave decision (attendance)"]);
  assert.ok(none.events.some((event) => /no class teacher/.test(event.comment)));
  // A screen that sends only steps keeps the decision's time limit.
  ok(await ctx.call("PUT", "/applications/flows/STUDENT_LEAVE", { steps: [teacherStep], decision: { dueHours: 48, onOverdue: "REMIND" } }));
  assert.strictEqual(ok(await put([teacherStep])).decision.dueHours, 48);
}));

test("an institution designs its own workflow: form, who may send it, steps, who decides", live(async () => {
  const ctx = tenant();
  await ensureUser("TEACHER", ctx.institution);
  await ensureUser("ACCOUNTANT", ctx.institution);
  const librarian = await ensureUser("LIBRARIAN", ctx.institution);
  const staff = await ensureUser("STAFF", ctx.institution);
  const post = (body, role) => ctx.call("POST", "/workflow/definitions", body, role);

  bad(await post(roomForm(), "TEACHER"), 403);
  bad(await post(roomForm({ starters: [] })), 400, /who may send/);
  bad(await post(roomForm({ starters: ["NOPE"] })), 400);
  bad(await post(roomForm({ fields: [] })), 400);
  bad(await post(roomForm({ flow: { steps: [{ kind: "APPROVAL", targetType: "CLASS_TEACHER" }] } })), 400, /not about a student/);
  const body = roomForm({
    document: { enabled: true, label: "Plan", required: false },
    decision: { label: "Librarian decides", targetType: "USER", target: librarian },
    flow: { steps: [
      { kind: "APPROVAL", targetType: "USER", target: staff, label: "Many people", when: { field: "people", operator: "gte", value: 50 } },
      { kind: "APPROVAL", targetType: "ROLE", target: "ACCOUNTANT", label: "Projector", when: { field: "projector", operator: "equals", value: "Yes" } },
    ] },
  });
  const made = ok(await post(body), 201);
  assert.strictEqual(made.flow.steps[0].when.label, "People is at least 50");
  bad(await post(body), 409, /already a workflow/);

  // Only those it is open to see it and can send it.
  const startAt = `/applications/startable/${made.id}`;
  assert.deepStrictEqual(ok(await ctx.call("GET", "/applications/startable", undefined, "STAFF")), []);
  assert.strictEqual(ok(await ctx.call("GET", "/applications/startable", undefined, "TEACHER"))[0].id, made.id);
  bad(await ctx.call("POST", startAt, { answers: { room: "101" } }, "STAFF"), 404);
  bad(await ctx.call("POST", startAt, { answers: {} }, "TEACHER"), 400, /Room/);
  bad(await ctx.call("POST", startAt, { answers: { room: "1" }, documentName: "x.exe", documentBase64: "aGk=" }, "TEACHER"), 400, /PDF or a picture/);
  const sent = ok(await ctx.call("POST", startAt, {
    answers: { room: "101", people: 60, projector: false }, documentName: "plan.pdf", documentBase64: Buffer.from("%PDF plan").toString("base64"),
  }, "TEACHER"), 201);
  const at = `/applications/${sent.applicationId}`;

  let seen = ok(await ctx.call("GET", at, undefined, "TEACHER"));
  assert.deepStrictEqual([seen.typeLabel, label(seen)], [made.name, ["Many people", "Librarian decides"]]);
  assert.deepStrictEqual(seen.details, [["Room", "101"], ["People", "60"], ["Projector", "No"], ["Attachment", "plan.pdf"]]);
  assert.strictEqual(Buffer.from(ok(await ctx.call("GET", `${at}/attachment`, undefined, "STAFF")).contentBase64, "base64").toString(), "%PDF plan");
  bad(await ctx.call("GET", at, undefined, "ACCOUNTANT"), 404, /not found/);

  // The steps and the decision belong to the people chosen, not to whoever approves elsewhere.
  ok(await ctx.call("POST", `${at}/sign`, {}, "STAFF"));
  assert.strictEqual(ok(await ctx.call("GET", "/applications/summary", undefined, "LIBRARIAN")).waitingForMe, 1);
  bad(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }), 403, /cannot decide/);
  bad(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }, "TEACHER"), 403, /your own/);
  seen = ok(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE", note: "Booked" }, "LIBRARIAN"));
  assert.strictEqual(seen.status, "APPROVED");

  // A change of design does not touch what was sent; a used workflow is kept.
  ok(await ctx.call("PUT", `/workflow/definitions/${made.id}`, { ...body, fields: [{ id: "hall", type: "text", label: "Hall", required: true }], flow: { steps: [] } }));
  assert.deepStrictEqual(ok(await ctx.call("GET", at)).details[0], ["Room", "101"]);
  bad(await ctx.call("DELETE", `/workflow/definitions/${made.id}`), 409, /Pause it/);
  ok(await ctx.call("PUT", `/workflow/definitions/${made.id}/status`, { status: "PAUSED" }));
  bad(await ctx.call("POST", startAt, { answers: { hall: "B" } }, "TEACHER"), 404);
  const unused = ok(await post(roomForm({ status: "DRAFT" })), 201);
  ok(await ctx.call("DELETE", `/workflow/definitions/${unused.id}`));

  // Another institution has none of it.
  const other = tenant();
  bad(await other.call("GET", `/workflow/definitions/${made.id}`), 404);
  bad(await other.call("POST", "/workflow/definitions", roomForm({ decision: { targetType: "USER", target: librarian } })), 400, /active user/);
  // Without the module nobody can send one.
  ok(await ctx.call("PUT", `/workflow/definitions/${made.id}/status`, { status: "ACTIVE" }));
  await sql("DELETE FROM erp_tenant_modules WHERE tenant_id = $1 AND module_id = 'workflow'", [ctx.institution]);
  assert.deepStrictEqual(ok(await ctx.call("GET", "/applications/startable", undefined, "TEACHER")), []);
  bad(await ctx.call("GET", "/workflow/overview"), 403);
}));

test("a student or a guardian sends a custom request in the portal and can withdraw it", live(async () => {
  const ctx = tenant();
  const student = await ensureUser("STUDENT", ctx.institution);
  const guardian = await ensureUser("GUARDIAN", ctx.institution);
  await sql("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = 'S-9', full_name = 'Nusrat' WHERE id = $1", [student]);
  await sql("INSERT INTO erp_guardian_links (guardian_user_id, institution_id, student_id, relationship) VALUES ($1, $2, 'S-9', 'Mother')", [guardian, ctx.institution]);
  const trip = ok(await ctx.call("POST", "/workflow/definitions",
    roomForm({ name: "Study tour", starters: ["GUARDIAN"], fields: [{ id: "ok", type: "checkbox", label: "I agree", required: true }] })), 201);

  assert.deepStrictEqual(ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT")).workflows, []);
  bad(await ctx.call("POST", `/portal/workflows/${trip.id}`, { answers: { ok: true } }, "STUDENT"), 404);
  assert.deepStrictEqual(ok(await ctx.call("GET", "/portal/requests", undefined, "GUARDIAN")).workflows.map((item) => item.name), ["Study tour"]);
  const sent = ok(await ctx.call("POST", `/portal/workflows/${trip.id}`, { answers: { ok: true } }, "GUARDIAN"), 201);
  const list = ok(await ctx.call("GET", "/portal/requests", undefined, "STUDENT")).workflowRequests;
  assert.deepStrictEqual([list.length, list[0].status, list[0].currentStep, list[0].mine], [1, "IN_PROGRESS", "Principal", false]);
  bad(await ctx.call("POST", `/portal/workflow-requests/${sent.id}/cancel`, {}, "STUDENT"), 404);
  ok(await ctx.call("POST", `/portal/workflow-requests/${sent.id}/cancel`, {}, "GUARDIAN"));
  assert.strictEqual(ok(await ctx.call("GET", "/portal/requests", undefined, "GUARDIAN")).workflowRequests[0].status, "CANCELLED");
}));

test("a late step is reminded, given to someone else or skipped, as the flow says", live(async () => {
  const ctx = tenant();
  await ensureUser("TEACHER", ctx.institution);
  await ensureUser("ADMIN", ctx.institution);
  const staff = await ensureUser("STAFF", ctx.institution);
  const accountant = await ensureUser("ACCOUNTANT", ctx.institution);
  const librarian = await ensureUser("LIBRARIAN", ctx.institution);
  const run = () => runWorkflows(ctx.institution);
  const step = (who, name, extra) => ({ kind: "APPROVAL", targetType: "USER", target: who, label: name, dueHours: 24, ...extra });
  const post = (flow) => ctx.call("POST", "/workflow/definitions", roomForm({ flow }));
  bad(await post({ steps: [step(staff, "A", { onOverdue: "ESCALATE" })] }), 400);
  bad(await post({ steps: [], decision: { dueHours: 24, onOverdue: "SKIP" } }), 400);
  bad(await post({ steps: [], decision: { dueHours: 24, onOverdue: "ESCALATE", overdueTo: { targetType: "USER", target: staff } } }), 400);
  const made = ok(await post({
    steps: [step(staff, "Escalates", { onOverdue: "ESCALATE", overdueTo: { targetType: "USER", target: accountant } }), step(librarian, "Skips", { onOverdue: "SKIP" })],
    decision: { dueHours: 48, onOverdue: "TELL", overdueTo: { targetType: "USER", target: staff } },
  }), 201);
  const sent = ok(await ctx.call("POST", `/applications/startable/${made.id}`, { answers: { room: "1" } }, "TEACHER"), 201);
  const at = `/applications/${sent.applicationId}`;
  const get = async () => ok(await ctx.call("GET", at, undefined, "TEACHER"));
  const pending = (app) => app.steps.find((item) => item.status === "PENDING");

  // Not late yet: nothing happens. The first person's bell rang once.
  await notifyApplications(ctx.institution);
  assert.strictEqual((await run()).late, 0);
  const rung = await bell(staff);
  assert.deepStrictEqual([rung.length, rung[0].kind, rung[0].link, rung[0].read_at], [1, "APPLICATION", `/admin/application/${sent.applicationId}`, null]);

  await makeLate(sent.applicationId);
  assert.strictEqual((await run()).late, 1);
  let app = await get();
  assert.deepStrictEqual([pending(app).label, pending(app).targetName, pending(app).overdue], ["Escalates", "Test ACCOUNTANT", false]);
  assert.ok(new Date(pending(app).dueAt) > new Date(), "the next person has their own time");
  assert.ok((await bell(staff))[0].read_at, "the first person is not asked any more");
  bad(await ctx.call("POST", `${at}/sign`, {}, "STAFF"), 403);
  // The second person is late too: reminded, at most three times, a day apart.
  await makeLate(sent.applicationId);
  await run();
  await notifyApplications(ctx.institution);
  assert.match((await bell(accountant)).at(-1).title, /^Reminder 1: APP-/);
  assert.strictEqual((await run()).late, 0, "not again at once");
  for (let k = 0; k < 4; k += 1) {
    await sql("UPDATE app_steps SET next_reminder_at = NOW() WHERE application_id = $1 AND next_reminder_at IS NOT NULL", [sent.applicationId]);
    await run();
  }
  assert.strictEqual(pending(await get()).reminders, 3);
  ok(await ctx.call("POST", `${at}/sign`, {}, "ACCOUNTANT"));
  assert.ok((await bell(accountant)).every((item) => item.read_at), "signing clears the notice");

  await makeLate(sent.applicationId);
  await run();
  app = await get();
  assert.deepStrictEqual([app.steps[1].status, app.steps[1].actedBy, pending(app).kind], ["SKIPPED", "Workflow", "DECISION"]);
  // A decision is never made by the clock.
  await makeLate(sent.applicationId);
  await run();
  app = await get();
  assert.deepStrictEqual([app.status, pending(app).kind], ["IN_PROGRESS", "DECISION"]);
  assert.match((await bell(staff)).at(-1).title, /is late$/);
  assert.deepStrictEqual(app.events.map((event) => event.action).filter((action) => ["OVERDUE", "ESCALATED", "SKIPPED", "TOLD"].includes(action)),
    ["OVERDUE", "ESCALATED", "OVERDUE", "OVERDUE", "SKIPPED", "OVERDUE", "TOLD"]);
  ok(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }));
}));

test("a waiting step can be given to someone else, never to the applicant", live(async () => {
  const ctx = tenant();
  const teacher = await ensureUser("TEACHER", ctx.institution);
  const staff = await ensureUser("STAFF", ctx.institution);
  const librarian = await ensureUser("LIBRARIAN", ctx.institution);
  const accountant = await ensureUser("ACCOUNTANT", ctx.institution);
  const made = ok(await ctx.call("POST", "/workflow/definitions", roomForm({
    decision: { label: "Head", targetType: "USER", target: staff }, flow: { steps: [{ kind: "APPROVAL", targetType: "USER", target: librarian, label: "Check" }] },
  })), 201);
  const sent = ok(await ctx.call("POST", `/applications/startable/${made.id}`, { answers: { room: "1" } }, "TEACHER"), 201);
  const at = `/applications/${sent.applicationId}`;
  const app = ok(await ctx.call("GET", at));
  assert.deepStrictEqual([app.can.move, app.can.moveDecision, app.can.decide], [true, true, false]);
  // The librarian leaves; the dashboard says nobody can act on it.
  await sql("UPDATE erp_users SET status = 'INACTIVE' WHERE id = $1", [librarian]);
  let board = ok(await ctx.call("GET", "/workflow/overview"));
  assert.deepStrictEqual([board.open, board.stuck, board.waiting[0].stuck, board.waiting[0].referenceNo], [1, 1, true, sent.referenceNo]);
  assert.ok(!JSON.stringify(board).includes("Test TEACHER"), "the dashboard does not say who applied");

  const move = (stepId, body, role) => ctx.call("POST", `${at}/steps/${stepId}/move`, body, role);
  bad(await move(app.steps[0].id, { target: accountant, reason: "On leave" }, "ACCOUNTANT"), 403);
  bad(await move(app.steps[0].id, { target: accountant }), 400, /Reason/);
  bad(await move(app.steps[0].id, { target: teacher, reason: "x" }), 400, /applicant/);
  bad(await move(app.steps[0].id, { target: librarian, reason: "x" }), 400, /active/);
  ok(await move(app.steps[0].id, { target: accountant, reason: "The librarian left" }));
  ok(await ctx.call("POST", `${at}/sign`, {}, "ACCOUNTANT"));
  // The decision can move too, with the permission, because the institution chose a person for it.
  bad(await move(app.steps[1].id, { target: accountant, reason: "x" }, "STAFF"), 403);
  ok(await move(app.steps[1].id, { targetType: "ROLE", target: "ACCOUNTANT", reason: "Head is abroad" }));
  ok(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }, "ACCOUNTANT"));
  board = ok(await ctx.call("GET", "/workflow/overview"));
  assert.deepStrictEqual([board.open, board.last30.approved, board.kinds[0].label], [0, 1, made.name]);

  // A built-in decision belongs to everyone with the permission, so it cannot be given away.
  const user = await ensureUser("STUDENT", ctx.institution);
  await sql("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = 'S-1' WHERE id = $1", [user]);
  const leave = ok(await ctx.call("POST", "/portal/leaves", { leaveType: "SICK", fromDate: day(1), toDate: day(1), reason: "Fever" }, "STUDENT"), 201);
  const detail = ok(await ctx.call("GET", `/applications/${leave.application.id}`));
  bad(await ctx.call("POST", `/applications/${detail.id}/steps/${detail.steps[0].id}/move`, { target: accountant, reason: "x" }), 409, /holds the permission/);
}));

test("fee waivers, cancellations and reversals can need someone else's approval first", live(async () => {
  const ctx = tenant();
  const { program } = await school(ctx);
  const staff = await ensureUser("STAFF", ctx.institution);
  await ensureUser("ACCOUNTANT", ctx.institution);
  await allow(staff, "finance.approve", "finance.read");
  const rahim = ok(await ctx.call("POST", "/students", { fullName: "Rahim", programId: program.id }), 201);
  const bill = async (title) => ok(await ctx.call("POST", "/finance/invoices", { studentId: rahim.id, title, dueDate: day(5), items: [{ description: "Tuition", amount: 10000 }] }), 201);
  const invoice = await bill("January");
  const waive = (body, role) => ctx.call("POST", `/finance/invoices/${invoice.id}/adjustments`, { kind: "WAIVER", amount: 500, reason: "Poor family", ...body }, role);
  const owed = async () => ok(await ctx.call("GET", `/finance/invoices/${invoice.id}`)).outstanding;

  // As before while nothing is turned on.
  bad(await waive({}, "ACCOUNTANT"), 403);
  ok(await waive({}), 201);
  assert.strictEqual(await owed(), 9500);

  // A finance approver cannot switch off the check on themselves.
  bad(await ctx.call("PUT", "/applications/flows/FEE_WAIVER", { steps: [], gate: { enabled: true, above: 1000 } }, "STAFF"), 403, /manages workflows/);
  const flow = ok(await ctx.call("PUT", "/applications/flows/FEE_WAIVER", {
    steps: [{ kind: "APPROVAL", targetType: "ROLE", target: "LIBRARIAN", label: "Committee", when: { field: "amount", operator: "gt", value: 5000 } }], gate: { enabled: true, above: 1000 },
  }));
  assert.deepStrictEqual([flow.gate.enabled, flow.gate.above, flow.deciders], [true, 1000, 2]);
  ok(await waive({ amount: 500 }), 201);
  assert.strictEqual(await owed(), 9000, "up to the amount it is done at once");
  ok(await waive({ kind: "FINE", amount: 2000 }), 201);
  bad(await waive({ amount: 50000 }), 400, /owe less/);
  const asked = await waive({ amount: 3000 });
  assert.strictEqual(asked.status, 202);
  assert.strictEqual(await owed(), 11000, "nothing happens until it is approved");
  bad(await waive({ amount: 3000 }), 409, /already waiting/);
  assert.strictEqual(ok(await ctx.call("GET", `/finance/invoices/${invoice.id}`)).waitingApproval[0].referenceNo, asked.data.approval.referenceNo);
  const at = `/applications/${asked.data.approval.id}`;
  bad(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }), 403, /your own/);
  ok(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }, "STAFF"));
  const after = ok(await ctx.call("GET", `/finance/invoices/${invoice.id}`));
  assert.deepStrictEqual([after.outstanding, after.waitingApproval], [8000, []]);
  assert.match(after.adjustments.at(-1).reason, /^Poor family \(APP-.* approved by Test STAFF\)$/);
  assert.strictEqual((await sql("SELECT payload FROM app_applications WHERE id = $1", [asked.data.approval.id]))[0].payload, null, "the order is not kept");

  // An accountant may ask even for a small one, and for what they could not do themselves.
  const small = await waive({ amount: 100 }, "ACCOUNTANT");
  assert.strictEqual(small.status, 202);
  ok(await ctx.call("POST", `/applications/${small.data.approval.id}/decide`, { decision: "REJECT", note: "No" }, "STAFF"));
  assert.strictEqual(await owed(), 8000);

  // Asked for, then paid meanwhile: the check runs again when it is approved.
  ok(await ctx.call("PUT", "/applications/flows/INVOICE_CANCEL", { steps: [], gate: { enabled: true } }));
  const second = await bill("February");
  const cancel = await ctx.call("POST", `/finance/invoices/${second.id}/cancel`, { reason: "Billed twice" });
  assert.strictEqual(cancel.status, 202);
  const payment = ok(await ctx.call("POST", "/finance/payments", { invoiceId: second.id, amount: 1000, method: "CASH" }), 201);
  bad(await ctx.call("POST", `/applications/${cancel.data.approval.id}/decide`, { decision: "APPROVE" }, "STAFF"), 409, /has payments/);
  assert.strictEqual(ok(await ctx.call("GET", `/applications/${cancel.data.approval.id}`)).status, "IN_PROGRESS");

  ok(await ctx.call("PUT", "/applications/flows/PAYMENT_REVERSAL", { steps: [], gate: { enabled: true } }));
  const reversal = await ctx.call("POST", `/finance/payments/${payment.id}/reverse`, { reason: "Wrong student" });
  assert.strictEqual(reversal.status, 202);
  ok(await ctx.call("POST", `/applications/${reversal.data.approval.id}/decide`, { decision: "APPROVE" }, "STAFF"));
  assert.strictEqual(ok(await ctx.call("GET", `/finance/payments/${payment.id}`)).status, "REVERSED");
  ok(await ctx.call("POST", `/applications/${cancel.data.approval.id}/decide`, { decision: "APPROVE" }, "STAFF"));
  assert.strictEqual(ok(await ctx.call("GET", `/finance/invoices/${second.id}`)).status, "CANCELLED");
}));

test("an admission can wait for approval; the student exists only after it", live(async () => {
  const ctx = tenant();
  const { program, section } = await school(ctx);
  const staff = await ensureUser("STAFF", ctx.institution);
  await allow(staff, "student.approve", "student.read");
  ok(await ctx.call("PUT", "/applications/flows/ADMISSION", { steps: [], gate: { enabled: true } }));
  const form = (name, extra) => ({ fullName: name, programId: program.id, sectionId: section.id, dateOfBirth: "2010-01-05", gender: "FEMALE", nid: "1234567890", ...extra });
  const students = async () => ok(await ctx.call("GET", "/students"));

  bad(await ctx.call("POST", "/students", form("")), 400);
  const asked = await ctx.call("POST", "/students", form("Nusrat Jahan"));
  assert.strictEqual(asked.status, 202, asked.error);
  assert.strictEqual((await students()).length, 0);
  assert.strictEqual((await sql("SELECT 1 FROM student_identities WHERE created_institution_id = $1", [ctx.institution])).length, 0, "nobody goes into the registry either");
  bad(await ctx.call("POST", "/students", form("Nusrat Jahan")), 409, /already waiting/);
  const at = `/applications/${asked.data.approval.id}`;
  const seen = ok(await ctx.call("GET", at, undefined, "STAFF"));
  assert.ok(!JSON.stringify(seen).includes("1234567890"), "identity numbers are not shown to signers");
  bad(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }), 403);

  // The section filled up meanwhile: the approval says so, and works once there is room.
  await sql("UPDATE acad_sections SET capacity = 1 WHERE id = $1", [section.id]);
  ok(await ctx.call("PUT", "/applications/flows/ADMISSION", { steps: [], gate: { enabled: false } }));
  ok(await ctx.call("POST", "/students", form("First In", { nid: undefined })), 201);
  bad(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }, "STAFF"), 409, /full/);
  await sql("UPDATE acad_sections SET capacity = 5 WHERE id = $1", [section.id]);
  const done = ok(await ctx.call("POST", `${at}/decide`, { decision: "APPROVE" }, "STAFF"));
  const admittedAs = done.details.find(([key]) => key === "Admitted as")[1];
  assert.ok((await students()).some((student) => student.studentNo === admittedAs && student.fullName === "Nusrat Jahan"));
  assert.strictEqual((await sql("SELECT payload FROM app_applications WHERE id = $1", [asked.data.approval.id]))[0].payload, null);
}));

test("automation rules tell people and start workflows, once for each event", live(async () => {
  const ctx = tenant();
  const { program } = await school(ctx);
  await ensureUser("TEACHER", ctx.institution);
  const staff = await ensureUser("STAFF", ctx.institution);
  const guardian = await ensureUser("GUARDIAN", ctx.institution);
  const booking = ok(await ctx.call("POST", "/workflow/definitions", roomForm({ name: "Booking" })), 201);
  const card = ok(await ctx.call("POST", "/workflow/definitions",
    roomForm({ name: "Key card", starters: ["STAFF"], fields: [{ id: "note", type: "text", label: "Note", required: false }] })), 201);
  const send = async (people) => ok(await ctx.call("POST", `/applications/startable/${booking.id}`, { answers: { room: "1", people } }, "TEACHER"), 201);
  await send(90);

  const tell = (extra) => ({ kind: "NOTIFY", to: "USER", target: staff, title: "{reference} came in", message: "{applicant} sent {type}.", ...extra });
  const rule = (extra) => ({ name: "Big booking", trigger: "SUBMITTED", applicationType: booking.type, condition: { field: "people", operator: "gt", value: 50 }, actions: [tell()], ...extra });
  const post = (body, role) => ctx.call("POST", "/workflow/rules", body, role);
  bad(await post(rule(), "TEACHER"), 403);
  bad(await post(rule({ actions: [] })), 400);
  bad(await post(rule({ actions: [tell({ title: "{password}" })] })), 400, /not known/);
  bad(await post(rule({ applicationType: "", condition: { field: "people", operator: "gt", value: 1 } })), 400, /Choose one kind/);
  bad(await post(rule({ actions: [{ kind: "START_WORKFLOW", workflowId: booking.id }] })), 400, /cannot start itself/);
  bad(await post(rule({ applicationType: card.type, condition: null, actions: [{ kind: "START_WORKFLOW", workflowId: booking.id }] })), 400, /only a person/);
  const made = ok(await post(rule()), 201);
  ok(await post({ name: "Card after booking", trigger: "APPROVED", actions: [{ kind: "START_WORKFLOW", workflowId: card.id }] }), 201);

  await send(10);
  const big = await send(80);
  await runWorkflows(ctx.institution);
  await runWorkflows(ctx.institution);
  const told = async (userId) => (await bell(userId)).filter((item) => item.kind === "WORKFLOW");
  assert.deepStrictEqual((await told(staff)).map((item) => [item.title, item.body]), [[`${big.referenceNo} came in`, "Test TEACHER sent Booking."]],
    "only the one that matches, once, and none from before the rule");

  // Approving starts the next workflow for the same person; that one does not start another.
  ok(await ctx.call("POST", `/applications/${big.applicationId}/decide`, { decision: "APPROVE" }));
  await runWorkflows(ctx.institution);
  const cards = async () => ok(await ctx.call("GET", "/applications?scope=mine", undefined, "TEACHER")).filter((item) => item.typeLabel === "Key card");
  assert.strictEqual((await cards()).length, 1);
  ok(await ctx.call("POST", `/applications/${(await cards())[0].id}/decide`, { decision: "APPROVE" }));
  await runWorkflows(ctx.institution);
  assert.strictEqual((await cards()).length, 1);
  const runs = ok(await ctx.call("GET", "/workflow/rules/runs"));
  assert.ok(runs.every((item) => item.status === "DONE") && runs.some((item) => /was not started/.test(item.detail)));
  bad(await ctx.call("DELETE", `/workflow/definitions/${card.id}`), 409);

  // Turned off: nothing. A fee that becomes overdue tells the guardian once.
  ok(await ctx.call("PUT", `/workflow/rules/${made.id}`, rule({ isActive: false })));
  await send(99);
  const rahim = ok(await ctx.call("POST", "/students", { fullName: "Rahim", programId: program.id }), 201);
  await sql("INSERT INTO erp_guardian_links (guardian_user_id, institution_id, student_id, relationship) VALUES ($1, $2, $3, 'Mother')", [guardian, ctx.institution, rahim.studentNo]);
  const bill = async (title, due) => ok(await ctx.call("POST", "/finance/invoices",
    { studentId: rahim.id, title, dueDate: day(due), issuedOn: day(-40), items: [{ description: "Tuition", amount: 2500 }] }), 201);
  await bill("Old", -30);
  await bill("Due now", -3);
  await bill("Later", 4);
  ok(await post({
    name: "Late fee", trigger: "INVOICE_OVERDUE", daysLate: 3, condition: { field: "amount", operator: "gte", value: 1000 },
    actions: [{ kind: "NOTIFY", to: "GUARDIANS", title: "Fee of {student} is late", message: "{amount} was due on {dueDate}." }],
  }), 201);
  await runWorkflows(ctx.institution);
  await runWorkflows(ctx.institution);
  assert.deepStrictEqual((await told(guardian)).map((item) => [item.title, item.body, item.link]), [["Fee of Rahim is late", `Tk 2,500 was due on ${day(-3)}.`, "/portal"]]);
  assert.strictEqual((await told(staff)).length, 1);

  const other = tenant();
  assert.deepStrictEqual(ok(await other.call("GET", "/workflow/rules")), []);
  bad(await other.call("PUT", `/workflow/rules/${made.id}`, { ...rule(), applicationType: "", condition: null, actions: [tell({ to: "APPLICANT" })] }), 404);
}));

test("each page lists its own kinds, and people without the permission stay out", live(async () => {
  const ctx = tenant();
  const groups = {};
  for (const group of ["LEAVE", "CERTIFICATE", "ADMISSION", "PAYMENT", "GENERAL"]) {
    groups[group] = ok(await ctx.call("GET", `/workflow/groups/${group}`)).builtIn.map((item) => item.type).sort();
  }
  assert.deepStrictEqual(groups, {
    LEAVE: ["AI_LEAVE", "HR_LEAVE", "STUDENT_LEAVE"], CERTIFICATE: ["CERTIFICATE", "ID_CARD", "TRANSCRIPT"], ADMISSION: ["ADMISSION", "TRANSFER_OUT"],
    PAYMENT: ["FEE_WAIVER", "INVOICE_CANCEL", "PAYMENT_REVERSAL", "SCHOLARSHIP"], GENERAL: ["GRIEVANCE", "HOSTEL_SEAT"],
  });
  bad(await ctx.call("GET", "/workflow/groups/NOPE"), 400);
  for (const path of ["overview", "groups/LEAVE", "definitions", "rules", "rules/runs"]) bad(await ctx.call("GET", `/workflow/${path}`, undefined, "TEACHER"), 403);
  const board = ok(await ctx.call("GET", "/workflow/overview"));
  assert.deepStrictEqual([board.open, board.late, board.stuck, board.weeks.length], [0, 0, 0, 12]);
}));
