// A server, throwaway institutions and a small school, for the tests of one module.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { createClient, live, removeInstitutions } = require("./hostel-helpers");

const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

exports.startModuleTests = () => {
  let server;
  const clients = [];
  const ctx = { baseUrl: "" };
  test.before(async () => {
    await postgresService.initialize();
    server = http.createServer(createApp());
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    ctx.baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  });
  test.after(async () => {
    try {
      if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
    } finally {
      await new Promise((resolve) => server.close(resolve));
      setTimeout(() => process.exit(), 200).unref();
    }
  });

  const tenant = () => {
    const client = createClient(() => ctx.baseUrl);
    clients.push(client);
    return client;
  };
  const ok = (res, status = 200) => {
    assert.strictEqual(res.status, status, res.error);
    return res.data;
  };
  // Any request; a Buffer body is sent as a file.
  const request = async (method, path, body, token, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(`${ctx.baseUrl}${path}`, {
      method, body: raw ? body : body ? JSON.stringify(body) : undefined,
      headers: { "Content-Type": raw ? "application/octet-stream" : "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    });
    if (!/json/.test(res.headers.get("content-type") || "")) return { status: res.status, data: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") };
    const json = await res.json();
    return { status: res.status, data: json.data, error: json.error };
  };
  // Signs in as an account the API made, by giving it a known password.
  const signInAs = async (username) => {
    await postgresService.query("UPDATE erp_users SET password_hash = $2, must_change_password = FALSE WHERE LOWER(username) = LOWER($1)", [username, await bcrypt.hash("Known-pass-1", 4)]);
    const login = ok(await request("POST", "/auth/login", { username, password: "Known-pass-1" }));
    const call = (method, path, body, headers) => request(method, path, body, login.token, headers);
    call.userId = login.user?.id || login.user?.userId;
    return call;
  };
  // One department, program, current session and section with two teachers, two courses and the students named.
  const school = async (client, names = ["Amin", "Bina"]) => {
    const x = randomUUID().slice(0, 4).toUpperCase();
    const make = async (path, body) => ok(await client.call("POST", path, body), 201);
    const dept = await make("/academics/departments", { code: `D${x}`, name: "Computer Science" });
    const program = await make("/academics/programs", { code: `P${x}`, name: "BSc in CSE", departmentId: dept.id, termCount: 8 });
    const session = await make("/academics/sessions", { name: `S${x}`, startsOn: shift(today(), -60), endsOn: shift(today(), 120), isCurrent: true });
    const teachers = [await make("/teachers", { employeeNo: `T1${x}`, fullName: "Rafiq Ahmed", email: `a${x}@example.com`, departmentId: dept.id }), await make("/teachers", { employeeNo: `T2${x}`, fullName: "Nusrat Jahan", email: `b${x}@example.com`, departmentId: dept.id })];
    const section = await make("/academics/sections", { programId: program.id, sessionId: session.id, termNo: 1, name: "A", capacity: 50, classTeacherId: teachers[0].id });
    const courses = [await make("/academics/courses", { code: `C1${x}`, title: "Algorithms", departmentId: dept.id, credits: 3 }), await make("/academics/courses", { code: `C2${x}`, title: "Physics", departmentId: dept.id, credits: 1 })];
    const classes = [];
    for (const [index, course] of courses.entries()) classes.push(await make("/academics/classes", { courseId: course.id, sectionId: section.id, teacherId: teachers[index].id }));
    const students = [];
    for (const name of names) students.push(await make("/students", { fullName: name, email: `${name.toLowerCase()}${x}@example.com`, programId: program.id, sectionId: section.id }));
    return { x, dept, program, session, teachers, section, courses, classes, students };
  };
  const studentLogin = async (client, student) => signInAs(ok(await client.call("POST", `/students/${student.id}/account`), 201).username);
  const teacherLogin = async (client, teacher) => signInAs(ok(await client.call("POST", `/teachers/${teacher.id}/account`), 201).username);
  // One exam that carries the whole result, with these marks (a list per class, in the order of the students), locked and published.
  const publishResults = async (client, made, marksOfClasses) => {
    ok(await client.call("POST", "/exams", { sessionId: made.session.id, name: "Final", weight: 100, defaultMaxMarks: 100 }), 201);
    for (const [index, marks] of marksOfClasses.entries()) {
      const base = `/exams/classes/${made.classes[index].id}`, paper = ok(await client.call("GET", `${base}/assessments`)).assessments[0];
      ok(await client.call("PUT", `/exams/assessments/${paper.id}/marks`, { marks: marks.map((value, n) => ({ studentId: made.students[n].id, marks: value })) }));
      ok(await client.call("POST", `/exams/assessments/${paper.id}/lock`));
      ok(await client.call("POST", `${base}/publish`));
    }
  };
  return { publishResults, tenant, ok, request, signInAs, school, studentLogin, teacherLogin, today, shift, live, postgresService };
};
