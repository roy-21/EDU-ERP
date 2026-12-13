// Module 16: attendance of employees, reviews, promotions and recruitment.
const test = require("node:test");
const assert = require("node:assert");
const { tenant, ok, request, school, teacherLogin, today, shift, live, postgresService } = require("./module-helpers").startModuleTests();

const staff = async (ctx, employeeNo, fullName, extra = {}) => ok(await ctx.call("POST", "/hr/staff", { employeeNo, fullName, designation: "Clerk", department: "Office", email: `${employeeNo.toLowerCase()}@example.com`, ...extra }), 201);

test("attendance: the register, holidays and leave, signing in alone, and absence cut from pay", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, []);
  const clerk = await staff(ctx, "S1", "Kamal");
  const day = today(), month = day.slice(0, 7), rafiq = s.teachers[0];
  const entry = (person, personType, rest) => ({ personType, personId: person.id, ...rest });
  await postgresService.query("INSERT INTO acad_calendar_settings (institution_id, weekly_off) VALUES ($1, '{}') ON CONFLICT (institution_id) DO UPDATE SET weekly_off = '{}'", [ctx.institution]);
  assert.strictEqual((await ctx.call("PUT", "/hr/attendance/day", { day: shift(day, 1), entries: [entry(clerk, "STAFF", { status: "PRESENT" })] })).status, 400, "not tomorrow");
  const saved = ok(await ctx.call("PUT", "/hr/attendance/day", { day, entries: [entry(clerk, "STAFF", { status: "ABSENT" }), entry(rafiq, "TEACHER", { status: "PRESENT", inAt: "09:40", outAt: "17:00" })] }));
  const of = (list, id) => list.find((item) => item.personId === id);
  assert.deepStrictEqual([of(saved.people, clerk.id).record.status, of(saved.people, rafiq.id).record.status, of(saved.people, s.teachers[1].id).record], ["ABSENT", "LATE", null]);
  const sheet = ok(await ctx.call("GET", `/hr/attendance/month?month=${month}`));
  assert.deepStrictEqual([of(sheet.people, clerk.id).absent, of(sheet.people, clerk.id).percent, of(sheet.people, rafiq.id).late], [1, 0, 1]);

  const nusrat = await teacherLogin(ctx, s.teachers[1]);
  assert.strictEqual((await nusrat("POST", "/hr/me/attendance")).status, 403, "off by default");
  ok(await ctx.call("PUT", "/hr/attendance/settings", { startsAt: "00:00", endsAt: "23:59", graceMinutes: 240, selfSignIn: true, officeIps: "10.9.9.9", deductAbsence: true }));
  assert.match((await nusrat("POST", "/hr/me/attendance")).error, /office network/);
  ok(await ctx.call("PUT", "/hr/attendance/settings", { startsAt: "00:00", endsAt: "23:59", graceMinutes: 240, selfSignIn: true, officeIps: "", deductAbsence: true }));
  const first = ok(await nusrat("POST", "/hr/me/attendance"));
  assert.ok(first.inAt && !first.outAt && first.source === "SELF");
  assert.ok(ok(await nusrat("POST", "/hr/me/attendance")).outAt);
  assert.strictEqual((await nusrat("GET", "/hr/attendance/day")).status, 403);
  const mine = ok(await nusrat("GET", "/hr/me/attendance"));
  assert.ok(mine.record.present + mine.record.late === 1 && mine.record.days.length === Number(day.slice(8)));

  ok(await ctx.call("PUT", `/hr/salaries/STAFF/${clerk.id}`, { basic: 31000 }));
  const run = ok(await ctx.call("POST", "/hr/payroll", { month }), 201), slip = run.payslips.find((item) => item.personId === clerk.id);
  const days = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
  assert.deepStrictEqual([slip.absentDays, slip.absenceDeduction, slip.netPay], [1, Math.round(3100000 / days) / 100, Math.round((31000 - Math.round(3100000 / days) / 100) * 100) / 100]);
  ok(await ctx.call("POST", `/hr/payroll/${run.id}/approve`));
  assert.strictEqual((await ctx.call("PUT", "/hr/attendance/day", { day, entries: [entry(clerk, "STAFF", { status: "PRESENT" })] })).status, 409, "paid months stay");
}));

test("reviews: own words first, a reviewer's weighted score, and an answer; promotions carry the post and the pay", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, []);
  const [rafiq, nusrat] = [await teacherLogin(ctx, s.teachers[0]), await teacherLogin(ctx, s.teachers[1])];
  const round = { name: "2026", fromOn: shift(today(), -200), toOn: today(), dueOn: shift(today(), 10), who: "TEACHER" };
  assert.strictEqual((await ctx.call("POST", "/hr/review-cycles", { ...round, criteria: [{ name: "Work", weight: 90 }] })).status, 400, "weights add to 100");
  const cycle = ok(await ctx.call("POST", "/hr/review-cycles", { ...round, criteria: [{ name: "Teaching", weight: 70 }, { name: "Time", weight: 30 }] }), 201);
  assert.strictEqual(cycle.reviews.length, 2);
  const about = cycle.reviews.find((item) => item.personId === s.teachers[0].id), other = cycle.reviews.find((item) => item.personId === s.teachers[1].id);
  const boss = ok(await ctx.call("GET", "/hr/review-cycles/reviewers")).find((item) => item.name === "Nusrat Jahan");
  const given = ok(await ctx.call("POST", `/hr/review-cycles/${cycle.id}/assign`, { reviewerId: boss.id, reviewIds: [about.id, other.id] }));
  assert.strictEqual(given.changed, 1, "nobody reviews themselves");
  assert.strictEqual((await nusrat("POST", `/hr/reviews/${other.id}/finish`, {})).status, 403);
  ok(await rafiq("POST", `/hr/reviews/${about.id}/self`, { scores: { c1: 4, c2: 4 }, text: "Two new courses." }));
  assert.strictEqual((await rafiq("GET", `/hr/reviews/${other.id}`)).status, 404);
  const write = ok(await nusrat("GET", "/hr/me/reviews")).toWrite;
  assert.deepStrictEqual([write.length, write[0].self.text], [1, "Two new courses."]);
  assert.strictEqual((await nusrat("POST", `/hr/reviews/${about.id}/finish`, { scores: { c1: 5 }, strengths: "Good" })).status, 400);
  assert.strictEqual(ok(await nusrat("POST", `/hr/reviews/${about.id}/finish`, { scores: { c1: 5, c2: 3 }, strengths: "Clear lessons" })).result.score, 4.4);
  ok(await rafiq("POST", `/hr/reviews/${about.id}/seen`, { answer: "Thank you" }));
  assert.strictEqual((await nusrat("POST", `/hr/reviews/${about.id}/finish`, { scores: { c1: 1, c2: 1 }, strengths: "x" })).status, 409, "read, so it stays");

  ok(await ctx.call("PUT", `/hr/salaries/TEACHER/${s.teachers[0].id}`, { basic: 40000, houseRent: 16000 }));
  const person = { personType: "TEACHER", personId: s.teachers[0].id };
  assert.strictEqual((await ctx.call("POST", "/hr/career", { ...person, kind: "PROMOTION", effectiveOn: today(), reason: "x" })).status, 400);
  const change = ok(await ctx.call("POST", "/hr/career", { ...person, kind: "PROMOTION", toDesignation: "Professor", toBasic: 50000, effectiveOn: shift(today(), 3), reason: "Board decision 12" }), 201);
  assert.strictEqual((await ctx.call("POST", "/hr/career", { ...person, kind: "INCREMENT", toBasic: 60000, effectiveOn: today(), reason: "x" })).status, 409);
  assert.strictEqual(ok(await ctx.call("POST", `/hr/career/${change.id}/decide`, { decision: "APPROVE" })).status, "APPROVED");
  const find = async () => ok(await ctx.call("GET", "/hr/employees?personType=TEACHER")).find((item) => item.id === s.teachers[0].id);
  assert.notStrictEqual((await find()).designation, "Professor", "not before its day");
  await postgresService.query("UPDATE hr_career_changes SET effective_on = $2 WHERE id = $1", [change.id, today()]);
  assert.strictEqual(await require("../dist/modules/hr/hr-career.service").careerService.applyDue(ctx.institution), 1);
  const after = await find();
  assert.deepStrictEqual([after.designation, after.salary.basic, after.salary.houseRent], ["Professor", 50000, 20000]);
  assert.strictEqual(ok(await rafiq("GET", "/hr/me/career"))[0].toDesignation, "Professor");
  assert.strictEqual((await ctx.call("POST", `/hr/career/${change.id}/decide`, { decision: "CANCEL", note: "x" })).status, 409);
  const top = ok(await ctx.call("GET", "/hr/career/candidates")).find((item) => item.personId === s.teachers[0].id);
  assert.deepStrictEqual([top.score, top.yearsInPost], [4.4, 0]);
}));

test("recruitment: a public page, an application with a CV, stages, and hiring into the staff list", live(async () => {
  const ctx = tenant();
  const body = { title: "Accountant", department: "Accounts", description: "Keeps the books.", closesOn: shift(today(), 20), status: "DRAFT" };
  const draft = ok(await ctx.call("POST", "/hr/vacancies", body), 201);
  const { rows: [{ code }] } = await postgresService.query("SELECT code FROM erp_tenants WHERE id = $1", [ctx.institution]);
  assert.deepStrictEqual(ok(await request("GET", `/public/jobs/${code}`)).vacancies, []);
  ok(await ctx.call("PUT", `/hr/vacancies/${draft.id}`, { ...body, status: "OPEN" }));
  const [open] = ok(await request("GET", `/public/jobs/${code}`)).vacancies;
  assert.deepStrictEqual([open.title, open.candidates], ["Accountant", undefined]);
  const send = { fullName: "Salma Begum", email: "salma@example.com", phone: "01711000000", cover: "Five years in a college office.", agree: true, cvName: "cv.pdf", cvBase64: Buffer.from("%PDF-1.4 test").toString("base64") };
  const apply = (extra) => request("POST", `/public/jobs/${code}/${draft.id}`, { ...send, ...extra });
  assert.strictEqual((await apply({ agree: false })).status, 400);
  assert.strictEqual((await apply({ cvName: "cv.exe" })).status, 400);
  const { token } = ok(await apply(), 201);
  assert.strictEqual((await apply()).status, 409, "once for a post");
  assert.strictEqual(ok(await request("GET", `/public/jobs/application/${token}`)).stage, "NEW");
  const [person] = ok(await ctx.call("GET", `/hr/vacancies/${draft.id}`)).list;
  const cv = await request("GET", `/hr/candidates/${person.id}/cv`, undefined, ctx.token || (await require("./hostel-helpers").tokenFor("ADMIN", ctx.institution)));
  assert.strictEqual(cv.data.subarray(0, 5).toString(), "%PDF-");
  ok(await ctx.call("POST", `/hr/candidates/${person.id}/move`, { stage: "SHORTLISTED", score: 8, note: "Strong" }));
  assert.strictEqual(ok(await request("GET", `/public/jobs/application/${token}`)).stage, "NEW", "the shortlist stays inside");
  assert.strictEqual((await ctx.call("POST", `/hr/candidates/${person.id}/move`, { stage: "INTERVIEW" })).status, 400);
  ok(await ctx.call("POST", `/hr/candidates/${person.id}/move`, { stage: "INTERVIEW", interviewAt: new Date(Date.now() + 864e5).toISOString(), interviewPlace: "Room 4" }));
  assert.strictEqual(ok(await request("GET", `/public/jobs/application/${token}`)).interviewPlace, "Room 4");
  assert.strictEqual((await ctx.call("POST", `/hr/candidates/${person.id}/move`, { stage: "OFFERED", tell: true, message: "Hello" })).status, 409, "a reserved address gets no email");
  assert.strictEqual((await ctx.call("POST", `/hr/candidates/${person.id}/hire`, { employeeNo: "A1", joinedOn: today() })).status, 409);
  ok(await ctx.call("POST", `/hr/candidates/${person.id}/move`, { stage: "OFFERED" }));
  assert.strictEqual(ok(await ctx.call("POST", `/hr/candidates/${person.id}/hire`, { employeeNo: "A1", joinedOn: today() }), 201).hiredNo, "A1");
  assert.strictEqual(ok(await ctx.call("GET", "/hr/employees?search=Salma"))[0].designation, "Accountant");
  assert.strictEqual((await request("DELETE", `/public/jobs/application/${token}`)).status, 404, "a hired person's record stays");
}));
