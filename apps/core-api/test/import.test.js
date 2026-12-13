// Module 30: sheets are read, checked row by row, carried out with the usual rules, and changed records come back the same way.
const test = require("node:test");
const assert = require("node:assert");
const { tenant, ok, request, school, signInAs, live, postgresService } = require("./module-helpers").startModuleTests();
const { tokenFor } = require("./hostel-helpers");
const { readTable, readCsv, readDate, writeXlsx } = require("../dist/utils/spreadsheet");

test("spreadsheets: what is written can be read; dates in the ways people write them", () => {
  const rows = [["আমিন & <Co>", 12.5, "2026-02-28"], ["", 0, ""], ['a "b"\nc', -3, "1999-12-31"]];
  const back = readTable(writeXlsx("Sheet/1", [{ label: "Name" }, { label: "N", type: "number" }, { label: "Day", type: "date" }], rows));
  assert.deepStrictEqual(back.slice(1).map((row) => [row[0], Number(row[1]), row[2] ? readDate(row[2]) : ""]), rows);
  assert.deepStrictEqual(readCsv('a;b\r\n"x;1";"say ""hi"""\r\n'), [["a", "b"], ["x;1", 'say "hi"']]);
  assert.deepStrictEqual(["31/12/2026", "2026-2-3", "30/02/2026", "soon"].map(readDate), ["2026-12-31", "2026-02-03", null, null]);
  assert.throws(() => readTable(Buffer.from("PK garbage that is long enough to look like a file")), /Excel/);
});

const finished = async (call, id) => {
  for (let n = 0; n < 100; n += 1) {
    const job = ok(await call("GET", `/imports/${id}`));
    if (job.state === "DONE") return job;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The import did not finish.");
};
const csv = (lines) => Buffer.from(lines.map((line) => line.join(",")).join("\n"), "utf8");

test("imports: check, carry out, correct what was refused, and change records", live(async () => {
  const ctx = tenant();
  const s = await school(ctx, ["Amin"]);
  const token = await tokenFor("SUPER_ADMIN", ctx.institution);
  const send = (kind, mode, lines) => request("POST", `/imports?kind=${kind}&mode=${mode}`, csv(lines), token, { "X-File-Name": "list.csv" });
  const sheet = async (path) => readTable(ok(await request("GET", path, undefined, token)));
  assert.deepStrictEqual(ok(await ctx.call("GET", "/imports/kinds")).map((kind) => kind.key), ["students", "teachers", "staff", "courses"]);
  const upload = async (kind, mode, lines) => ok(await send(kind, mode, lines), 201);

  const job = await upload("students", "CREATE", [
    ["Student Name", "DOB", "Sex", "Program", "Semester", "Section", "Roll", "Email", "Shoe size"],
    ["Rina Akter", "21/05/2010", "f", s.program.code, "1", "a", "7", `rina${s.x}@example.com`, "38"],
    ["Karim", "2010-13-40", "MALE", s.program.code, "", "", "", "", ""],
    ["Salma", "2011-01-01", "FEMALE", "NOPE", "", "", "", "", ""],
    ["Jamal", "2011-01-02", "MALE", s.program.code, "1", "A", "7", `jamal${s.x}@example.com`, ""],
  ]);
  assert.deepStrictEqual([job.state, job.total, job.ready, job.columns[8].field], ["CHECKED", 4, 2, null]);
  assert.match(job.rows[1].problems[0], /not a date/);
  assert.match(job.rows[2].problems[0], /no program "NOPE"/);
  assert.strictEqual(Number((await postgresService.query("SELECT COUNT(*) FROM acad_students WHERE institution_id = $1", [ctx.institution])).rows[0].count), 1, "nothing saved by checking");
  ok(await ctx.call("POST", `/imports/${job.id}/start`));
  const done = await finished(ctx.call, job.id);
  assert.deepStrictEqual([done.done, done.failed], [1, 1], "the roll number is taken by the first");
  assert.strictEqual((await ctx.call("POST", `/imports/${job.id}/start`)).status, 409);
  const { rows: [rina] } = await postgresService.query("SELECT * FROM acad_students WHERE institution_id = $1 AND full_name = 'Rina Akter'", [ctx.institution]);
  assert.deepStrictEqual([rina.date_of_birth, rina.gender, rina.section_id, rina.student_no === done.rows[0].result.text], ["2010-05-21", "FEMALE", s.section.id, true]);
  const left = await sheet(`/imports/${job.id}/leftovers`);
  assert.deepStrictEqual([left.length, left[0].at(-1)], [4, "What is wrong"]);

  // The list comes out, is changed, and goes back; an empty cell changes nothing.
  const list = await sheet("/imports/template/students?mode=UPDATE&format=csv");
  const at = (label) => list[0].indexOf(label);
  const mine = list.find((row) => row[at("Full name")] === "Rina Akter");
  assert.ok(mine && mine[at("Section")] === "A" && at("Admission date") < 0);
  const change = await upload("students", "UPDATE", [["Student ID", "Phone", "Roll"], [rina.student_no, "01711000000", ""], ["X-404", "01711000001", ""]]);
  assert.deepStrictEqual([change.ready, change.rows[1].problems.length], [1, 1]);
  ok(await ctx.call("POST", `/imports/${change.id}/start`));
  await finished(ctx.call, change.id);
  const { rows: [after] } = await postgresService.query("SELECT roll_no, phone, section_id FROM acad_students WHERE id = $1", [rina.id]);
  assert.deepStrictEqual([after.roll_no, after.section_id, /1711000000$/.test(after.phone)], ["7", s.section.id, true]);

  for (const [kind, lines] of [["teachers", [["Employee number", "Full name", "Department", "Joined on"], [`T9${s.x}`, "New Teacher", s.dept.code, "2020-07-01"]]], ["staff", [["Employee number", "Full name", "Post", "Email"], ["S9", "Clerk One", "Clerk", "s9@example.com"]]], ["courses", [["Course code", "Title", "Department code", "Credits"], [`C9${s.x}`, "Chemistry", s.dept.code, "2"]]]]) {
    const made = await upload(kind, "CREATE", lines);
    assert.strictEqual(made.ready, 1, JSON.stringify(made.rows));
    ok(await ctx.call("POST", `/imports/${made.id}/start`));
    const end = await finished(ctx.call, made.id);
    assert.strictEqual(end.done, 1, JSON.stringify(end.rows));
  }
  assert.strictEqual(ok(await ctx.call("GET", "/imports")).length, 5);
  assert.match((await send("teachers", "CREATE", [["Name"], ["A"]])).error, /"Employee number"/);

  const role = ok(await ctx.call("POST", "/system/roles", { name: "Clerk", permissionKeys: ["import-export.read", "import-export.create", "student.read", "student.create"] }), 201);
  const clerk = await signInAs(ok(await ctx.call("POST", "/system/users", { fullName: "Clerk", role: role.id, email: "clerk@example.com" }), 201).user.username);
  assert.deepStrictEqual(ok(await clerk("GET", "/imports/kinds")).map((kind) => [kind.key, kind.canCreate, kind.canUpdate]), [["students", true, false]]);
  assert.strictEqual((await clerk("GET", "/imports/template/students?mode=UPDATE")).status, 403);
  assert.strictEqual((await clerk("POST", `/imports/${change.id}/start`)).status, 403);
}));
