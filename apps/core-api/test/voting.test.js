// Module 14: elections, referendums and surveys; the voter list, secrecy, counting and receipts.
const test = require("node:test");
const assert = require("node:assert");
const { tenant, ok, school, studentLogin, teacherLogin, live, postgresService } = require("./module-helpers").startModuleTests();

const hours = (n) => new Date(Date.now() + n * 3600e3).toISOString();
const NAMES = ["Amin", "Bina", "Chanda", "Dipu"];
const closeNow = (ctx, id) => ctx.call("POST", `/voting/ballots/${id}/change`, { action: "CLOSE", reason: "Everyone has voted" });

test("a student election: one vote each, secret papers, turnout only while open, then winners and ties", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, NAMES);
  const voters = []; for (const student of s.students) voters.push(await studentLogin(ctx, student));
  const teacher = await teacherLogin(ctx, s.teachers[0]);
  const body = {
    kind: "STUDENT_ELECTION", title: "Council 2027", opensAt: hours(-1), closesAt: hours(24), audience: { who: ["STUDENT"], sectionIds: [s.section.id] },
    questions: [{ text: "President", maxChoices: 1, options: [{ label: "Rina" }, { label: "Sumon", detail: "More books" }] }, { text: "Members", maxChoices: 2, options: [{ label: "A" }, { label: "B" }, { label: "C" }] }],
  };
  assert.strictEqual((await ctx.call("POST", "/voting/ballots", { ...body, questions: [{ text: "President", maxChoices: 3, options: [{ label: "Rina" }] }] })).status, 400);
  const draft = ok(await ctx.call("POST", "/voting/ballots", body), 201);
  assert.strictEqual(draft.eligible, 4);
  assert.deepStrictEqual(ok(await voters[0]("GET", "/my/votes")), [], "a draft is not shown");
  const ballot = ok(await ctx.call("POST", `/voting/ballots/${draft.id}/publish`));
  assert.deepStrictEqual([ballot.state, ballot.voters, ballot.isSecret], ["OPEN", 4, true]);
  assert.strictEqual((await ctx.call("PUT", `/voting/ballots/${draft.id}`, body)).status, 409, "fixed once published");
  assert.strictEqual((await teacher("POST", `/my/votes/${draft.id}`, { answers: {} })).status, 404, "a teacher is not on the list");

  const [president, members] = ok(await voters[0]("GET", `/my/votes/${draft.id}`)).questions;
  const give = (call, first, others) => call("POST", `/my/votes/${draft.id}`, { answers: { [president.id]: first === null ? [] : [president.options[first].id], [members.id]: others.map((n) => members.options[n].id) } });
  assert.strictEqual((await give(voters[0], 0, [0, 1, 2])).status, 400, "more than two members");
  const { receipt } = ok(await give(voters[0], 0, [0, 1]), 201);
  assert.strictEqual((await give(voters[0], 1, [])).status, 409, "only once");
  // The same person twice at the same moment still counts once.
  const twice = await Promise.all([give(voters[1], 0, [0]), give(voters[1], 1, [1])]);
  assert.deepStrictEqual(twice.map((item) => item.status).sort(), [201, 409]);
  ok(await give(voters[2], 0, [0, 1]), 201);

  const during = ok(await ctx.call("GET", `/voting/ballots/${draft.id}/results`));
  assert.deepStrictEqual([during.open, during.count.turnout, during.count.questions], [true, 75, []]);
  assert.strictEqual((await ctx.call("POST", `/voting/ballots/${draft.id}/results`)).status, 409);
  const { rows: papers } = await postgresService.query("SELECT user_id FROM vote_papers WHERE ballot_id = $1", [draft.id]);
  assert.ok(papers.every((row) => row.user_id === null), "no name on a secret paper");
  assert.strictEqual(ok(await voters[0]("GET", `/my/votes/${draft.id}/receipt?code=${receipt.toLowerCase()}`)).inTheBox, true);
  assert.strictEqual(ok(await voters[0]("GET", `/my/votes/${draft.id}/receipt?code=AAAA-BBBB-CCCC-DDDD`)).inTheBox, false);

  assert.strictEqual((await ctx.call("POST", `/voting/ballots/${draft.id}/change`, { action: "CLOSE" })).status, 400, "a reason");
  ok(await closeNow(ctx, draft.id));
  assert.strictEqual((await give(voters[3], 0, [])).status, 409);
  const after = ok(await ctx.call("GET", `/voting/ballots/${draft.id}/results`));
  const label = (question, id) => question.options.find((item) => item.id === id).label;
  const [first, second] = after.count.questions;
  assert.strictEqual(after.sealOk, true);
  assert.ok(first.outcome.elected.length === 1 || first.outcome.tied.length === 2);
  assert.strictEqual(label(second, second.outcome.elected[0]), "A");
  assert.strictEqual(ok(await voters[0]("GET", `/my/votes/${draft.id}`)).results, null, "not published yet");
  ok(await ctx.call("POST", `/voting/ballots/${draft.id}/results`, {}));
  assert.strictEqual(ok(await voters[3]("GET", `/my/votes/${draft.id}`)).results.papers, 3);

  // A paper changed in the database is noticed.
  await postgresService.query("UPDATE vote_answers SET option_id = $2 WHERE question_id = $1", [president.id, president.options[1].id]);
  assert.strictEqual(ok(await ctx.call("GET", `/voting/ballots/${draft.id}/results`)).sealOk, false);
  assert.strictEqual((await ctx.call("POST", `/voting/ballots/${draft.id}/results`, {})).status, 409);
}));

test("a referendum needs its share and turnout; a survey may ask with names; few secret answers stay hidden", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, NAMES);
  const voters = []; for (const student of s.students) voters.push(await studentLogin(ctx, student));
  const teacher = await teacherLogin(ctx, s.teachers[0]);
  const make = async (body) => { const made = ok(await ctx.call("POST", "/voting/ballots", { opensAt: hours(-1), closesAt: hours(5), ...body }), 201); ok(await ctx.call("POST", `/voting/ballots/${made.id}/publish`)); return ok(await ctx.call("GET", `/voting/ballots/${made.id}`)); };

  const ref = await make({ kind: "REFERENDUM", title: "Start at 8?", audience: { who: ["STUDENT", "TEACHER"] }, quorum: 50, passPercent: 60, questions: [{ text: "Start at 8?", options: [{ label: "Yes" }, { label: "No" }] }] });
  assert.strictEqual(ref.voters, 5);
  const [question] = ref.questions;
  assert.strictEqual((await voters[0]("POST", `/my/votes/${ref.id}`, { answers: {} })).status, 400, "a referendum wants an answer");
  for (const [index, choice] of [0, 0, 1].entries()) ok(await voters[index]("POST", `/my/votes/${ref.id}`, { answers: { [question.id]: question.options[choice].id } }), 201);
  // Someone who gets an account later is added by hand.
  assert.strictEqual(ok(await ctx.call("POST", `/voting/ballots/${ref.id}/roll`)).added, 0);
  ok(await teacherLogin(ctx, s.teachers[1]) && { status: 200, data: {} });
  assert.strictEqual(ok(await ctx.call("POST", `/voting/ballots/${ref.id}/roll`)).added, 1);
  assert.strictEqual(ok(await ctx.call("POST", `/voting/ballots/${ref.id}/remind`)).reminded, 3);
  ok(await closeNow(ctx, ref.id));
  const result = ok(await ctx.call("GET", `/voting/ballots/${ref.id}/results`)).count;
  assert.deepStrictEqual([result.turnout, result.quorumMet, result.questions[0].options[0].percent, result.questions[0].outcome.passed], [50, true, 66.7, true]);

  const survey = await make({ kind: "SURVEY", title: "Library", isSecret: false, audience: { who: ["STUDENT"] }, questions: [{ kind: "RATING", text: "How good?", isRequired: true }, { kind: "TEXT", text: "What is missing?" }, { kind: "CHOICE", text: "When?", maxChoices: 2, options: [{ label: "Morning" }, { label: "Evening" }] }] });
  const [rate, words] = survey.questions;
  assert.strictEqual((await voters[0]("POST", `/my/votes/${survey.id}`, { answers: { [rate.id]: 6 } })).status, 400);
  ok(await voters[0]("POST", `/my/votes/${survey.id}`, { answers: { [rate.id]: 4, [words.id]: "More chairs" } }), 201);
  const live1 = ok(await ctx.call("GET", `/voting/ballots/${survey.id}/results`));
  assert.deepStrictEqual([live1.open, live1.count.questions[0].average, live1.count.questions[1].texts], [true, 4, [{ text: "More chairs", by: "Amin" }]]);

  const secret = await make({ kind: "SURVEY", title: "Food", audience: { who: ["STUDENT"] }, questions: [{ kind: "TEXT", text: "Say it" }] });
  ok(await voters[0]("POST", `/my/votes/${secret.id}`, { answers: { [secret.questions[0].id]: "Bad rice" } }), 201);
  const few = ok(await ctx.call("GET", `/voting/ballots/${secret.id}/results`)).count;
  assert.deepStrictEqual([few.tooFew, few.questions], [true, []]);

  assert.strictEqual((await teacher("GET", "/voting/ballots")).status, 403);
  assert.strictEqual((await tenant().call("GET", `/voting/ballots/${ref.id}`)).status, 404);
  ok(await ctx.call("POST", `/voting/ballots/${secret.id}/change`, { action: "CANCEL", reason: "Wrong question" }));
  assert.strictEqual((await voters[1]("POST", `/my/votes/${secret.id}`, { answers: {} })).status, 409);
}));
