// Needs PostgreSQL. Exam timetable, halls and seats, retakes and improvements, tabulation.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { placeStudents } = require("../dist/modules/examination/seating.service");
const { createClient, live, removeInstitutions } = require("./hostel-helpers");

let server;
let baseUrl;
const clients = [];
const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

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
const request = async (method, path, body, token) => {
  const res = await fetch(`${baseUrl}${path}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, data: json.data, error: json.error };
};
const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};
const signInAs = async (username) => {
  await postgresService.query("UPDATE erp_users SET password_hash = $2, must_change_password = FALSE WHERE LOWER(username) = LOWER($1)", [username, await bcrypt.hash("Known-pass-1", 4)]);
  const login = ok(await request("POST", "/auth/login", { username, password: "Known-pass-1" }));
  return (method, path, body) => request(method, path, body, login.token);
};

// One program and session, two sections of two students, each with two courses; a Midterm and a Final.
const school = async (ctx) => {
  const x = randomUUID().slice(0, 4).toUpperCase();
  const make = async (path, body) => ok(await ctx.call("POST", path, body), 201);
  const dept = await make("/academics/departments", { code: `D${x}`, name: "Computer Science" });
  const program = await make("/academics/programs", { code: `P${x}`, name: "BSc", departmentId: dept.id, termCount: 8 });
  const session = await make("/academics/sessions", { name: `S${x}`, startsOn: shift(today(), -60), endsOn: shift(today(), 120), isCurrent: true });
  const teachers = [await make("/teachers", { employeeNo: `T1${x}`, fullName: "Rafiq Ahmed", email: `a${x}@example.com` }), await make("/teachers", { employeeNo: `T2${x}`, fullName: "Nusrat Jahan", email: `b${x}@example.com` })];
  const sections = [];
  for (const [index, name] of ["A", "B"].entries()) sections.push(await make("/academics/sections", { programId: program.id, sessionId: session.id, termNo: 1, name, capacity: 10, classTeacherId: teachers[index].id }));
  const courses = [await make("/academics/courses", { code: `C1${x}`, title: "Algorithms", departmentId: dept.id, credits: 3 }), await make("/academics/courses", { code: `C2${x}`, title: "Physics", departmentId: dept.id, credits: 1 })];
  const classes = [];
  for (const section of sections) for (const course of courses) classes.push(await make("/academics/classes", { courseId: course.id, sectionId: section.id, teacherId: teachers[0].id }));
  const students = [];
  for (const [index, name] of ["Amin", "Bina", "Chanda", "Dipu"].entries()) students.push(await make("/students", { fullName: name, email: `${name}${x}@example.com`, programId: program.id, sectionId: sections[index < 2 ? 0 : 1].id }));
  const exam = await make("/exams", { sessionId: session.id, name: "Final", weight: 100, startsOn: shift(today(), 1), endsOn: shift(today(), 20) });
  return { x, dept, program, session, teachers, sections, courses, classes, students, exam };
};
const mark = async (ctx, klass, marks) => {
  const { assessments } = ok(await ctx.call("GET", `/exams/classes/${klass.id}/assessments`));
  ok(await ctx.call("PUT", `/exams/assessments/${assessments[0].id}/marks`, { marks: marks.map(([student, value]) => ({ studentId: student.id, marks: value })) }));
  ok(await ctx.call("POST", `/exams/assessments/${assessments[0].id}/lock`));
};

test("seats: everyone sits once, papers are mixed, and empty seats are kept when asked", () => {
  const people = (paper, count) => Array.from({ length: count }, (_, index) => ({ studentId: `${paper}${index}`, assessmentId: paper }));
  const room = (id, rows, columns) => ({ id, rows, columns });
  const mixed = placeStudents([people("a", 10), people("b", 10)], [room("r", 5, 4)], false);
  assert.deepStrictEqual([mixed.seats.length, mixed.left, mixed.sameBeside], [20, 0, 0]);
  assert.strictEqual(new Set(mixed.seats.map((seat) => seat.studentId)).size, 20);
  assert.strictEqual(new Set(mixed.seats.map((seat) => `${seat.row}|${seat.column}`)).size, 20);
  assert.strictEqual(placeStudents([people("a", 10)], [room("r", 2, 3)], false).left, 4, "too small");
  const spaced = placeStudents([people("a", 10)], [room("r", 5, 4)], true);
  assert.deepStrictEqual([spaced.left, spaced.sameBeside], [0, 0]);
  assert.ok(spaced.seats.every((seat) => (seat.row + seat.column) % 2 === 0));
  assert.strictEqual(placeStudents([people("a", 12)], [room("r", 2, 2), room("q", 4, 2)], false).seats.filter((seat) => seat.roomId === "q").length, 8, "the next room takes the rest");
});

test("timetable and seat plan: clashes, rooms, invigilators, publishing, and what a student sees", live(async () => {
  const ctx = tenant();
  const s = await school(ctx);
  const base = `/examination/exams/${s.exam.id}`;
  const view = ok(await ctx.call("GET", `${base}/timetable`));
  assert.strictEqual(view.papers.length, 4);
  const paper = (section, course) => view.papers.find((item) => item.sectionId === s.sections[section].id && item.courseCode === s.courses[course].code).assessmentId;
  const day = shift(today(), 3);
  const at = (section, course, startsAt, endsAt, examDate = day) => ({ assessmentId: paper(section, course), examDate, startsAt, endsAt });
  const save = (papers, role) => ctx.call("PUT", `${base}/timetable`, { papers }, role);

  assert.strictEqual((await save([at(0, 0, "10:00", "12:00")], "TEACHER")).status, 403);
  assert.strictEqual((await save([at(0, 0, "10:00", "09:00")])).status, 400, "ends before it starts");
  assert.strictEqual((await save([at(0, 0, "10:00", "12:00", shift(today(), 40))])).status, 400, "outside the exam");
  assert.match((await save([at(0, 0, "10:00", "12:00"), at(0, 1, "11:00", "13:00")])).error, /at the same time/);
  ok(await save([at(0, 0, "10:00", "12:00"), at(1, 1, "10:00", "12:30"), at(0, 1, "14:00", "15:00")]));
  assert.match((await save([at(1, 0, "12:00", "13:00")])).error, /same time/, "also against papers saved before");

  const student = await signInAs(ok(await ctx.call("POST", `/students/${s.students[0].id}/account`), 201).username);
  assert.deepStrictEqual(ok(await student("GET", "/portal/exams")).exams, [], "not published yet");
  const published = ok(await ctx.call("POST", `${base}/timetable/publish`));
  assert.ok(published.exam.publishedAt);
  assert.strictEqual(published.undated, 1);
  let mine = ok(await student("GET", "/portal/exams")).exams;
  assert.deepStrictEqual(mine[0].papers.map((item) => [item.courseTitle, item.startsAt, item.seat]), [["Algorithms", "10:00", null], ["Physics", "14:00", null]]);

  // Rooms and seats.
  const addRoom = async (name, rows, columns) => ok(await ctx.call("POST", "/examination/rooms", { name, rows, columns }), 201).find((item) => item.name === name);
  const small = await addRoom("Small", 1, 2);
  const hall = await addRoom("Hall", 2, 3);
  assert.strictEqual((await ctx.call("POST", "/examination/rooms", { name: "hall", rows: 2, columns: 2 })).status, 409);
  assert.strictEqual((await ctx.call("GET", "/examination/rooms", undefined, "STUDENT")).status, 403);
  const sitting = { date: day, startsAt: "10:00" };
  const { sittings } = ok(await ctx.call("GET", `${base}/sittings`));
  assert.deepStrictEqual(sittings.map((item) => [item.startsAt, item.endsAt, item.students, item.seated]), [["10:00", "12:30", 4, 0], ["14:00", "15:00", 2, 0]]);
  assert.match((await ctx.call("POST", `${base}/seats`, { ...sitting, roomIds: [small.id] })).error, /2 of 4/);
  const made = ok(await ctx.call("POST", `${base}/seats`, { ...sitting, roomIds: [hall.id] }));
  assert.deepStrictEqual([made.placed, made.sameBeside], [4, 0]);
  assert.strictEqual(made.rooms.find((item) => item.id === hall.id).taken.length, 4);
  assert.strictEqual((await ctx.call("POST", `${base}/seats/publish`)).status, 409, "the afternoon has no seats");
  ok(await ctx.call("POST", `${base}/seats`, { date: day, startsAt: "14:00", roomIds: [small.id] }));

  // Another exam at the same time cannot use the hall; nor can a teacher watch two rooms.
  const watch = (startsAt, roomId, teacherIds) => ctx.call("PUT", `${base}/invigilators`, { date: day, startsAt, roomId, teacherIds });
  assert.strictEqual((await watch("10:00", small.id, [s.teachers[0].id])).status, 409, "nobody sits there");
  ok(await watch("10:00", hall.id, [s.teachers[0].id]));
  ok(await watch("14:00", small.id, [s.teachers[0].id]));
  const other = await school(ctx);
  const otherView = ok(await ctx.call("GET", `/examination/exams/${other.exam.id}/timetable`));
  ok(await ctx.call("PUT", `/examination/exams/${other.exam.id}/timetable`, { papers: [{ assessmentId: otherView.papers[0].assessmentId, examDate: day, startsAt: "12:00", endsAt: "13:00" }] }));
  const second = { date: day, startsAt: "12:00" };
  assert.match((await ctx.call("POST", `/examination/exams/${other.exam.id}/seats`, { ...second, roomIds: [hall.id] })).error, /used by another exam/);
  ok(await ctx.call("POST", `/examination/exams/${other.exam.id}/seats`, { ...second, roomIds: [small.id] }));
  assert.match((await ctx.call("PUT", `/examination/exams/${other.exam.id}/invigilators`, { ...second, roomId: small.id, teacherIds: [s.teachers[0].id] })).error, /already watches Hall/);

  ok(await ctx.call("POST", `${base}/seats/publish`));
  mine = ok(await student("GET", "/portal/exams")).exams;
  assert.deepStrictEqual(mine[0].papers.map((item) => item.seat.room), ["Hall", "Small"]);
  assert.strictEqual((await ctx.call("DELETE", `/examination/rooms/${hall.id}`)).status, 409);
  assert.strictEqual((await ctx.call("PUT", `/examination/rooms/${hall.id}`, { name: "Hall", rows: 1, columns: 1 })).status, 409, "seats are in use");

  // A moved paper loses its seats, and so its invigilators.
  const moved = ok(await save([at(0, 1, "15:00", "16:00")]));
  assert.strictEqual(moved.seatsCleared, 2);
  assert.strictEqual(ok(await ctx.call("GET", `${base}/seats?date=${day}&startsAt=14:00`)).rooms.find((item) => item.id === small.id).invigilators.length, 0);
  const outsider = tenant();
  assert.strictEqual((await outsider.call("GET", `${base}/timetable`)).status, 404);
  assert.strictEqual((await outsider.call("POST", `${base}/seats`, { ...sitting, roomIds: [hall.id] })).status, 404);
}));

test("retakes and improvements change the result, the transcript and the tabulation", live(async () => {
  const ctx = tenant();
  const s = await school(ctx);
  const [amin, bina] = s.students;
  await mark(ctx, s.classes[0], [[amin, 20], [bina, 60]]);
  await mark(ctx, s.classes[1], [[amin, 70], [bina, 60]]);
  for (const klass of s.classes.slice(0, 2)) ok(await ctx.call("POST", `/exams/classes/${klass.id}/publish`));

  const sheet = () => ctx.call("GET", `/examination/tabulation/${s.sections[0].id}`).then((res) => ok(res));
  const row = (data, student) => data.students.find((item) => item.studentId === student.id);
  let data = await sheet();
  assert.deepStrictEqual([row(data, amin).failed, row(data, amin).position, row(data, bina).position, data.summary.passed], [1, 2, 1, 1], "a failed course puts you below those who passed");

  // Who may open the sheet.
  const classTeacher = await signInAs(ok(await ctx.call("POST", `/teachers/${s.teachers[0].id}/account`), 201).username);
  assert.strictEqual(ok(await classTeacher("GET", "/examination/tabulation")).length, 1);
  assert.strictEqual((await classTeacher("GET", `/examination/tabulation/${s.sections[0].id}`)).status, 200);
  assert.strictEqual((await classTeacher("GET", `/examination/tabulation/${s.sections[1].id}`)).status, 403);
  assert.strictEqual((await classTeacher("GET", "/examination/resits")).status, 403);

  const student = await signInAs(ok(await ctx.call("POST", `/students/${amin.id}/account`), 201).username);
  const portal = ok(await student("GET", "/portal/exams"));
  assert.deepStrictEqual(portal.choices.map((item) => [item.courseTitle, item.kind]).sort(), [["Algorithms", "RETAKE"], ["Physics", "IMPROVEMENT"]]);
  const asked = ok(await student("POST", "/portal/exams/resits", { classId: s.classes[0].id, reason: "I was ill." }), 201);
  assert.strictEqual(asked.resits[0].status, "REQUESTED");
  assert.strictEqual(asked.resits[0].requestedBy, undefined);
  assert.strictEqual((await student("POST", "/portal/exams/resits", { classId: s.classes[0].id })).status, 409, "once at a time");
  assert.strictEqual((await student("POST", "/portal/exams/resits", { classId: s.classes[2].id })).status, 404, "not their class");
  const id = asked.resits[0].id;
  assert.strictEqual((await ctx.call("POST", `/examination/resits/${id}/result`, { percent: 75 })).status, 409, "approve first");
  assert.strictEqual((await ctx.call("POST", `/examination/resits/${id}/decide`, { approve: false })).status, 400, "say why");
  ok(await ctx.call("POST", `/examination/resits/${id}/decide`, { approve: true, examDate: shift(today(), 5), startsAt: "10:00", venue: "Room 3" }));
  assert.strictEqual((await student("POST", `/portal/exams/resits/${id}/cancel`)).status, 409);

  // A retake worth at most 2.0 here.
  ok(await ctx.call("PUT", "/examination/resits/rules", { isOpen: true, allowImprovement: false, retakeMaxPoint: 2, maxTimes: 1 }));
  ok(await ctx.call("POST", `/examination/resits/${id}/result`, { percent: 75 }));
  let mine = ok(await ctx.call("GET", `/examination/students/${amin.id}/transcript`));
  let algo = mine.transcript.terms[0].courses.find((item) => item.courseTitle === "Algorithms");
  assert.deepStrictEqual([algo.percent, algo.gradePoint, algo.passed, algo.resit.before], [75, 2, true, 20]);
  assert.ok(mine.choices.every((item) => !item.allowed), "no improvements, and the retake is used up");
  data = await sheet();
  assert.strictEqual(row(data, amin).failed, 0);

  // Without the limit the full grade counts; a worse second result never harms.
  ok(await ctx.call("PUT", "/examination/resits/rules", { isOpen: false, allowImprovement: true, maxTimes: 2 }));
  algo = ok(await ctx.call("GET", `/examination/students/${amin.id}/transcript`)).transcript.terms[0].courses.find((item) => item.courseTitle === "Algorithms");
  assert.ok(algo.gradePoint > 2);
  assert.strictEqual((await student("POST", "/portal/exams/resits", { classId: s.classes[1].id })).status, 409, "requests are closed");
  const office = ok(await ctx.call("POST", "/examination/resits", { studentId: amin.id, classId: s.classes[1].id }), 201);
  assert.strictEqual(office.kind, "IMPROVEMENT");
  ok(await ctx.call("POST", `/examination/resits/${office.id}/decide`, { approve: true }));
  ok(await ctx.call("POST", `/examination/resits/${office.id}/result`, { percent: 10 }));
  const physics = ok(await ctx.call("GET", `/examination/students/${amin.id}/transcript`)).transcript.terms[0].courses.find((item) => item.courseTitle === "Physics");
  assert.strictEqual(physics.percent, 70);
  ok(await ctx.call("POST", `/examination/resits/${office.id}/result`, { absent: true }));

  const notices = await postgresService.query("SELECT title, link FROM erp_user_notifications WHERE institution_id = $1 ORDER BY created_at", [ctx.institution]);
  assert.ok(notices.rows.some((item) => /retake: approved/.test(item.title)));
  assert.strictEqual(ok(await ctx.call("GET", "/examination/students?search=ami")).length, 1);
  assert.strictEqual(ok(await ctx.call("GET", "/examination/students?search=%25")).length, 0);
  assert.strictEqual((await tenant().call("GET", `/examination/students/${amin.id}/transcript`)).status, 404);
}));
