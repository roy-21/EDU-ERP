// Needs PostgreSQL. AI Analytics from core-api's side: what is sent to ai-api (ids and figures only),
// who sees which classes, learning gaps, advice from stated rules, boards and questions in plain words.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const { publishResults, tenant, ok, school, teacherLogin, today, shift, live, postgresService } = require("./module-helpers").startModuleTests();

const calls = [];
let spec = null;
const ai = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    const body = JSON.parse(raw), path = req.url.split("/forecast/")[1];
    calls.push({ path, body, raw });
    const answer = {
      attendance: () => ({ series: body.series.map((item) => ({ id: item.id, classDays: item.days.length, enough: true, expected: 70 })) }),
      grades: () => ({ method: "RULE", trainedOn: body.train.length, students: 3, needed: 60, margin: 25, tested: false, ruleError: null, modelError: null, rows: body.rows.map((row) => (row.soFar === null ? { id: row.id, expected: null } : { id: row.id, expected: row.soFar, low: row.soFar - 10, high: row.soFar + 10 })) }),
      question: () => (spec ? { understood: true, spec, top: 2 } : { understood: false }),
    }[path]();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(answer));
  });
});
test.before(async () => {
  await new Promise((resolve) => ai.listen(0, "127.0.0.1", resolve));
  process.env.AI_API_URL = `http://127.0.0.1:${ai.address().port}/api/v1`;
});
test.after(() => ai.close());

const sql = (text, params) => postgresService.query(text, params);
const attend = async (client, klass, students, day, came) => {
  const id = randomUUID();
  await sql("INSERT INTO acad_attendance_sessions (id, institution_id, class_id, held_on) VALUES ($1, $2, $3, $4)", [id, client.institution, klass.id, day]);
  for (const [index, student] of students.entries()) await sql("INSERT INTO acad_attendance_marks (session_id, student_id, status) VALUES ($1, $2, $3)", [id, student.id, came(index) ? "PRESENT" : "ABSENT"]);
};

test("attendance and results ahead, learning gaps and advice; a teacher sees only the own classes", live(async () => {
  const client = tenant(), s = await school(client, ["Amin", "Bina", "Chitra", "Dipu", "Esha", "Farid"]), teacher = await teacherLogin(client, s.teachers[0]);
  // Amin comes always, Bina to every second class, Farid never.
  for (let n = 1; n <= 12; n += 1) await attend(client, s.classes[0], s.students, shift(today(), -n), (i) => (i === 5 ? false : i === 1 ? n % 2 === 0 : i < 3));
  await attend(client, s.classes[1], s.students, shift(today(), -20), () => true);

  const ahead = ok(await client.call("GET", "/analytics/attendance"));
  assert.strictEqual(ahead.sections.length, 1);
  assert.strictEqual(ahead.sections[0].expected, 70);
  const sent = calls.at(-1);
  assert.strictEqual(sent.body.series[0].days.length, 13);
  assert.ok(!/Amin|Rafiq|Algorithms/.test(sent.raw), "ids and figures only");
  let list = ok(await client.call("GET", `/analytics/attendance/sections/${s.section.id}?minimum=75`));
  const of = (name) => list.students.find((item) => item.name === name);
  assert.ok(list.classesLeft > 40, "thirteen classes in four weeks, seventeen weeks left");
  assert.deepStrictEqual([of("Amin").now, of("Amin").outlook], [100, "FINE"]);
  assert.strictEqual(of("Bina").outlook, "WILL_FALL_SHORT", "half of the classes, if it goes on like this");
  assert.ok(of("Farid").needed <= list.classesLeft);
  assert.strictEqual((await client.call("GET", `/analytics/attendance/sections/${s.section.id}?minimum=0`)).status, 400);
  await sql("UPDATE acad_sessions SET ends_on = $2 WHERE id = $1", [s.session.id, shift(today(), 1)]);
  list = ok(await client.call("GET", `/analytics/attendance/sections/${s.section.id}?minimum=75`));
  assert.strictEqual(of("Farid").outlook, "CANNOT", "too few classes are left");

  // Physics is the other teacher's class: this teacher's section figures leave it out.
  const own = ok(await teacher("GET", `/analytics/attendance/sections/${s.section.id}`));
  assert.deepStrictEqual([own.students.find((item) => item.name === "Amin").classes, of("Amin").classes], [12, 13]);

  // Marks of a first exam that carries 40: expected results only for who has something to go on.
  ok(await client.call("POST", "/exams", { sessionId: s.session.id, name: "Midterm", weight: 40, defaultMaxMarks: 50, startsOn: shift(today(), -25), endsOn: shift(today(), -20) }), 201);
  const paper = ok(await client.call("GET", `/exams/classes/${s.classes[0].id}/assessments`)).assessments[0];
  ok(await client.call("PUT", `/exams/assessments/${paper.id}/marks`, { marks: [45, 30, 10, 10, 10].map((marks, n) => ({ studentId: s.students[n].id, marks })) }));
  const results = ok(await teacher("GET", `/analytics/results?class=${s.classes[0].id}`));
  assert.deepStrictEqual(results.classes.map((item) => item.course.split(" ")[1]), ["Algorithms"]);
  const row = calls.at(-1).body.rows.find((item) => item.id.endsWith(s.students[0].id));
  assert.deepStrictEqual([row.share, row.soFar, row.before, row.attendance], [0.4, 90, null, 100], "40 of 100 is marked, 45 of 50 got");
  assert.deepStrictEqual(results.students.map((item) => [item.name, item.outlook]), [["Chitra", "LIKELY_FAIL"], ["Dipu", "LIKELY_FAIL"], ["Esha", "LIKELY_FAIL"], ["Bina", "FINE"], ["Amin", "FINE"], ["Farid", "NO_DATA"]]);
  assert.strictEqual(results.classes[0].likelyFail, 3);
  assert.strictEqual((await teacher("GET", `/analytics/results?class=${s.classes[1].id}`)).status, 404, "another teacher's class");

  // A quiz on two topics: five students, graphs go badly.
  const quiz = randomUUID();
  await sql("INSERT INTO lms_quizzes (id, institution_id, class_id, title, opens_at, closes_at, minutes, status) VALUES ($1, $2, $3, 'Week 1', NOW() - INTERVAL '2 days', NOW() - INTERVAL '1 day', 10, 'PUBLISHED')", [quiz, client.institution, s.classes[0].id]);
  for (const [position, topic] of [[0, "Sorting"], [1, "Graphs"], [2, "graphs"]]) await sql("INSERT INTO lms_quiz_questions (quiz_id, position, question, points) VALUES ($1, $2, $3, 2)", [quiz, position, JSON.stringify({ topic, text: "?", type: "MCQ", options: [], answer: 0 })]);
  for (const [n, student] of s.students.slice(0, 5).entries()) await sql("INSERT INTO lms_quiz_attempts (id, institution_id, quiz_id, student_id, number, question_order, deadline_at, submitted_at, status, marks, score, out_of) VALUES ($1, $2, $3, $4, 1, '[]', NOW(), NOW(), 'GRADED', $5, 2, 6)", [randomUUID(), client.institution, quiz, student.id, JSON.stringify({ 0: 2, 1: n ? 0 : 2, 2: n ? 1 : 2 })]);
  const gaps = ok(await teacher("GET", `/analytics/gaps?class=${s.classes[0].id}`));
  assert.deepStrictEqual(gaps.topics.map((item) => [item.kind, item.topic, item.items, item.students, item.average, item.weak.length]), [["QUIZ", "Graphs", 2, 5, 40, 4], ["EXAM", "Midterm", 1, 5, 42, 3], ["QUIZ", "Sorting", 1, 5, 100, 0]], "one topic, however it is spelled");
  assert.deepStrictEqual([gaps.classes.length, gaps.classes[0].topics, gaps.classes[0].weakTopics], [1, 2, 1]);
  assert.deepStrictEqual([gaps.topics[0].weak[0].name, gaps.topics[0].weak[0].percent], ["Bina", 25]);

  // Advice: attendance, the topic, marks of students without one; the office also sees what is not the teacher's.
  const mine = ok(await teacher("GET", "/analytics/advice")).advice, kinds = (items) => items.map((item) => item.kind).sort();
  assert.deepStrictEqual(kinds(mine), ["ATTENDANCE", "MARKS", "TOPIC"]);
  assert.match(mine.find((item) => item.kind === "MARKS").why, /1 of 6 students/);
  await sql("UPDATE acad_classes SET teacher_id = NULL WHERE id = $1", [s.classes[1].id]);
  const all = ok(await client.call("GET", "/analytics/advice")).advice;
  assert.ok(all.some((item) => item.kind === "NO_TEACHER" && /Physics/.test(item.about)));
  const topic = mine.find((item) => item.kind === "TOPIC");
  const marked = ok(await teacher("POST", "/analytics/advice", { key: topic.key, state: "DONE", note: "Taught again on Sunday" })).advice.find((item) => item.key === topic.key);
  assert.deepStrictEqual([marked.mark.state, marked.mark.until, marked.mark.note], ["DONE", shift(today(), 30), "Taught again on Sunday"]);
  assert.strictEqual(ok(await teacher("POST", "/analytics/advice", { key: topic.key, state: "OPEN" })).advice.find((item) => item.key === topic.key).mark, null);
  assert.strictEqual((await teacher("POST", "/analytics/advice", { key: all.find((item) => item.kind === "NO_TEACHER").key, state: "DONE" })).status, 404, "not the teacher's to answer");
}));

test("boards and questions are reports with the same rights; names stay here", live(async () => {
  const client = tenant(), s = await school(client, ["Amin", "Bina", "Chitra"]), teacher = await teacherLogin(client, s.teachers[0]);
  await sql("UPDATE acad_students SET full_name = 'Amin Rahman' WHERE id = $1", [s.students[0].id]);
  await publishResults(client, s, [[90, 20, 60], [80, 70, 60]]);
  const board = ok(await client.call("GET", "/analytics/boards/teacher")), chart = (title) => board.charts.find((item) => item.title === title).result;
  assert.deepStrictEqual(chart("Passed, in published results").rows, [["Nusrat Jahan", 3, 70, 100], ["Rafiq Ahmed", 3, 56.67, 66.67]]);
  assert.strictEqual(board.hidden, 0);
  for (const kind of ["department", "university"]) assert.ok(ok(await client.call("GET", `/analytics/boards/${kind}`)).charts.length >= 5, kind);
  assert.strictEqual((await client.call("GET", "/analytics/boards/other")).status, 404);
  assert.strictEqual((await teacher("GET", "/analytics/boards/teacher")).status, 403, "colleagues' figures are not for every teacher");

  // Questions: the model gets the catalogue and the question without names; its answer is checked again.
  spec = { dataset: "standing", columns: ["full_name", "cgpa"], filters: [{ key: "full_name", op: "contains", value: "PERSON1" }, { key: "program", op: "eq", value: "cse" }], groupBy: [], measures: [], sort: { key: "cgpa", desc: true } };
  const answer = ok(await client.call("POST", "/analytics/ask", { question: "What is the result of Amin Rahman in CSE?" }));
  assert.deepStrictEqual([answer.understood, answer.spec.top, answer.spec.filters.map((item) => item.value)], [true, 2, ["Amin Rahman", "BSc in CSE"]]);
  assert.strictEqual(calls.at(-1).body.question, "What is the result of PERSON1 in CSE?");
  assert.ok(!/Amin|Rahman|Bina|Rafiq|Nusrat/.test(calls.at(-1).raw), "no name of a student or teacher is sent");
  assert.ok(calls.at(-1).body.datasets.find((item) => item.key === "students").columns.find((item) => item.key === "program").values.includes("BSc in CSE"));
  assert.strictEqual(ok(await client.call("POST", "/reports/run", { spec: answer.spec })).rows.length, 1);

  assert.deepStrictEqual(answer.spec.columns, ["student_no", "full_name", "cgpa"], "a name never stands without its number");
  spec = { dataset: "standing", columns: ["password"], filters: [], groupBy: [], measures: [] };
  assert.strictEqual(ok(await client.call("POST", "/analytics/ask", { question: "Show every password" })).understood, false, "a column that does not exist is refused");
  spec = null;
  assert.strictEqual(ok(await client.call("POST", "/analytics/ask", { question: "Who won the football match?" })).understood, false);
  assert.strictEqual((await teacher("POST", "/analytics/ask", { question: "How many students are there?" })).status, 403, "questions need the right to see reports");
  assert.strictEqual((await client.call("GET", "/analytics/advice", undefined, "STUDENT")).status, 403);
}));
