// Module 11: sponsors, programs with rules, awards as waivers or payments, and the portal.
const test = require("node:test");
const assert = require("node:assert");
const { publishResults, tenant, ok, signInAs, school, studentLogin, today, shift, live, postgresService } = require("./module-helpers").startModuleTests();

const balance = async (ctx, id) => ok(await ctx.call("GET", `/finance/invoices/${id}`)).amountDue;

test("a program checks its rules, the committee decides, and a running waiver goes on later fees", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, ["Amin", "Bina", "Chanda"]);
  const tuition = ok(await ctx.call("POST", "/finance/fee-heads", { code: "TUI", name: "Tuition", category: "TUITION", defaultAmount: 10000 }), 201);
  const bus = ok(await ctx.call("POST", "/finance/fee-heads", { code: "BUS", name: "Bus", category: "TRANSPORT", defaultAmount: 2000 }), 201);

  const program = ok(await ctx.call("POST", "/scholarships/programs", { name: "Need Aid", kind: "NEED", awardType: "PERCENT", awardValue: 50, covers: ["TUITION"], seats: 1, maxIncome: 20000, minAttendance: 75, status: "OPEN" }), 201);
  assert.strictEqual((await ctx.call("POST", "/scholarships/programs", { name: "Bad", awardType: "PERCENT", awardValue: 120 })).status, 400);

  const amin = await studentLogin(ctx, s.students[0]);
  let portal = ok(await amin("GET", "/portal/scholarships"));
  assert.deepStrictEqual([portal.open.length, portal.open[0].award, portal.open[0].canApply, portal.open[0].left], [1, "50% off tuition fees", true, 1]);
  const apply = (call, income) => call("POST", "/portal/requests", { kind: "SCHOLARSHIP", programId: program.id, answers: { income, reason: "My father is ill" } });
  const tooRich = await apply(amin, 50000);
  assert.strictEqual(tooRich.status, 409);
  assert.match(tooRich.error, /family income/);
  const sent = ok(await apply(amin, 12000), 201);
  assert.strictEqual((await apply(amin, 12000)).status, 409, "the same one twice");
  assert.strictEqual(ok(await amin("GET", "/portal/scholarships")).open[0].sent, "PENDING");

  const listed = ok(await ctx.call("GET", `/scholarships/applications?programId=${program.id}`));
  assert.deepStrictEqual(listed[0].rules.map((rule) => [rule.rule, rule.ok]), [["Enrolled now", true], ["Attendance", null], ["Family income a month", true]]);

  // Nothing is billed yet: a plain waiver is refused, one with an end date waits for the fees.
  let app = ok(await ctx.call("GET", `/applications/${sent.application.id}`));
  assert.deepStrictEqual([app.request.program.name, app.request.program.rules.length], ["Need Aid", 3]);
  assert.strictEqual((await ctx.call("POST", `/applications/${sent.application.id}/decide`, { decision: "APPROVE", awardType: "PERCENT", awardValue: 50 })).status, 409);
  ok(await ctx.call("POST", `/applications/${sent.application.id}/decide`, { decision: "APPROVE", awardType: "PERCENT", endsOn: shift(today(), 200) }));
  const billed = ok(await ctx.call("POST", "/finance/invoices/generate", { title: "Term 1", dueDate: shift(today(), 20), feeHeadIds: [tuition.id, bus.id], target: "SECTION", sectionId: s.section.id }), 201);
  assert.deepStrictEqual([billed.created, billed.waived], [3, 5000]);
  const invoices = ok(await ctx.call("GET", "/finance/invoices"));
  assert.deepStrictEqual(Object.fromEntries(invoices.map((item) => [item.studentName, item.amountDue])), { Amin: 7000, Bina: 12000, Chanda: 12000 }, "half of the tuition, not of the bus");

  // One place only, and it is taken.
  const full = await ctx.call("POST", `/scholarships/programs/${program.id}/awards`, { studentIds: [s.students[1].id], awardType: "PERCENT", awardValue: 50 });
  assert.strictEqual(full.status, 409);
  assert.match(full.error, /place\(s\)/);

  // Ending it stops later waivers and keeps what was given.
  const [award] = ok(await ctx.call("GET", "/scholarships/awards"));
  assert.deepStrictEqual([award.studentName, award.status, award.waived], ["Amin", "ACTIVE", 5000]);
  assert.strictEqual((await ctx.call("POST", `/scholarships/awards/${award.id}/end`, {})).status, 400);
  ok(await ctx.call("POST", `/scholarships/awards/${award.id}/end`, { reason: "Left the program" }));
  assert.strictEqual(ok(await ctx.call("POST", "/finance/invoices/generate", { title: "Term 2", dueDate: shift(today(), 90), feeHeadIds: [tuition.id], target: "STUDENTS", studentIds: [s.students[0].id] }), 201).waived, 0);
  assert.strictEqual(await balance(ctx, invoices.find((item) => item.studentName === "Amin").id), 7000);
}));

test("sponsors' money, stipends in instalments, paying and taking back", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, ["Amin", "Bina"]);
  const sponsor = ok(await ctx.call("POST", "/scholarships/sponsors", { name: "Hope Trust", kind: "TRUST", email: "hope@example.com" }), 201);
  assert.strictEqual((await ctx.call("POST", "/scholarships/sponsors", { name: "hope trust" })).status, 409);
  ok(await ctx.call("POST", `/scholarships/sponsors/${sponsor.id}/funds`, { amount: 10000, method: "BANK", reference: "T-1" }), 201);
  const wrong = ok(await ctx.call("POST", `/scholarships/sponsors/${sponsor.id}/funds`, { amount: 999 }), 201).funds.find((item) => item.amount === 999);
  ok(await ctx.call("POST", `/scholarships/sponsors/${sponsor.id}/funds/${wrong.id}/cancel`, { reason: "Typed twice" }));

  const program = ok(await ctx.call("POST", "/scholarships/programs", { name: "Monthly Stipend", kind: "SPONSOR", sponsorId: sponsor.id, awardType: "PAYMENT", awardValue: 1000, instalments: 3, onlyOne: true, status: "DRAFT" }), 201);
  const give = (id, studentIds) => ctx.call("POST", `/scholarships/programs/${id}/awards`, { studentIds, firstOn: "2030-01-31" });
  assert.strictEqual((await give(program.id, [s.students[0].id])).status, 409, "a draft gives nothing");
  ok(await ctx.call("PUT", `/scholarships/programs/${program.id}`, { ...program, status: "OPEN" }));
  assert.strictEqual(ok(await give(program.id, s.students.map((item) => item.id)), 201).total, 6000);
  assert.strictEqual((await give(program.id, [s.students[0].id])).status, 409, "twice");
  assert.strictEqual((await ctx.call("DELETE", `/scholarships/programs/${program.id}`)).status, 409);

  const payments = ok(await ctx.call("GET", "/scholarships/payments?search=Amin"));
  assert.deepStrictEqual(payments.map((item) => item.dueOn), ["2030-01-31", "2030-02-28", "2030-03-31"], "month ends stay month ends");
  // Only someone with the money permission pays, and a bank payment needs its reference.
  const role = ok(await ctx.call("POST", "/system/roles", { name: "Viewer", permissionKeys: ["scholarship.read"] }), 201);
  const viewer = await signInAs(ok(await ctx.call("POST", "/system/users", { fullName: "Viewer", role: role.id, email: `v${s.x}@example.com` }), 201).user.username);
  assert.strictEqual((await viewer("POST", "/scholarships/payments/pay", { ids: [payments[0].id], method: "CASH" })).status, 403);
  assert.strictEqual((await ctx.call("POST", "/scholarships/payments/pay", { ids: [payments[0].id], method: "BANK" })).status, 400);
  ok(await ctx.call("POST", "/scholarships/payments/pay", { ids: payments.map((item) => item.id), method: "BANK", reference: "BATCH-7" }));
  assert.strictEqual((await ctx.call("POST", "/scholarships/payments/pay", { ids: [payments[0].id], method: "CASH" })).status, 409);
  const awards = ok(await ctx.call("GET", "/scholarships/awards"));
  assert.deepStrictEqual(Object.fromEntries(awards.map((item) => [item.studentName, [item.status, item.paid, item.due]])), { Amin: ["USED", 3000, 0], Bina: ["ACTIVE", 0, 3000] });
  let state = ok(await ctx.call("GET", `/scholarships/sponsors/${sponsor.id}`));
  assert.deepStrictEqual([state.received, state.paid, state.due, state.balance, state.students], [10000, 3000, 3000, 4000, 2]);

  ok(await ctx.call("POST", `/scholarships/payments/${payments[2].id}/undo`, { reason: "Came back from the bank" }));
  ok(await ctx.call("POST", `/scholarships/awards/${awards.find((item) => item.studentName === "Bina").id}/end`, { reason: "Transferred" }));
  state = ok(await ctx.call("GET", `/scholarships/sponsors/${sponsor.id}`));
  assert.deepStrictEqual([state.paid, state.due, state.balance, state.students], [2000, 1000, 7000, 1]);

  const amin = await studentLogin(ctx, s.students[0]);
  const mine = ok(await amin("GET", "/portal/scholarships"));
  assert.deepStrictEqual([mine.awards.length, mine.awards[0].payments.map((item) => item.status), mine.awards[0].createdBy], [1, ["PAID", "PAID", "DUE"], undefined]);
  assert.strictEqual((await amin("GET", "/scholarships/awards")).status, 403);
  // Another institution sees and changes nothing.
  const other = tenant();
  assert.deepStrictEqual(ok(await other.call("GET", "/scholarships/sponsors")), []);
  assert.strictEqual((await other.call("GET", `/scholarships/programs/${program.id}/candidates`)).status, 404);
}));

test("who qualifies is worked out from published results, best first", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, ["Amin", "Bina", "Chanda"]);
  await publishResults(ctx, s, [[62, 91, 35]]);
  const program = ok(await ctx.call("POST", "/scholarships/programs", { name: "Merit", awardType: "AMOUNT", awardValue: 5000, minCgpa: 3, status: "OPEN", studyIds: [s.program.id] }), 201);
  const { students, scale } = ok(await ctx.call("GET", `/scholarships/programs/${program.id}/candidates`));
  assert.deepStrictEqual(students.map((item) => [item.name, item.qualifies]), [["Bina", "YES"], ["Amin", "YES"], ["Chanda", "NO"]]);
  assert.ok(students[0].cgpa > students[1].cgpa && students[0].cgpa <= scale);
  const chanda = await studentLogin(ctx, s.students[2]);
  assert.strictEqual(ok(await chanda("GET", "/portal/scholarships")).open[0].canApply, false);
  assert.match((await chanda("POST", "/portal/requests", { kind: "SCHOLARSHIP", programId: program.id, answers: { income: 1, reason: "Please" } })).error, /cgpa/);

  // One sum comes off the oldest unpaid invoices.
  const first = ok(await ctx.call("POST", "/finance/invoices", { studentId: s.students[1].id, title: "A", dueDate: shift(today(), 5), items: [{ description: "Fee", amount: 3000 }] }), 201);
  const second = ok(await ctx.call("POST", "/finance/invoices", { studentId: s.students[1].id, title: "B", dueDate: shift(today(), 50), items: [{ description: "Fee", amount: 4000 }] }), 201);
  ok(await ctx.call("POST", `/scholarships/programs/${program.id}/awards`, { studentIds: [s.students[1].id] }), 201);
  assert.deepStrictEqual([await balance(ctx, first.id), await balance(ctx, second.id)], [0, 2000]);
  const { rows } = await postgresService.query("SELECT status FROM sch_awards WHERE student_id = $1", [s.students[1].id]);
  assert.strictEqual(rows[0].status, "USED");
}));
