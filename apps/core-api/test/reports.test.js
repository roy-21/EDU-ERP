// Module 24: every kind of data runs, choices are checked, files, kept reports and their data address.
const test = require("node:test");
const assert = require("node:assert");
const { tenant, ok, request, school, signInAs, publishResults, live, postgresService } = require("./module-helpers").startModuleTests();
const { readTable } = require("../dist/utils/spreadsheet");

test("reports: every dataset and ready report runs, and only with the right to its module", live(async () => {
  const ctx = tenant(), other = tenant();
  const s = await school(ctx, ["Amin", "Bina", "=Cemal"]);
  await school(other, ["Stranger"]);
  await publishResults(ctx, s, [[85, 60, 20], [90, 55, 70]]);
  const catalog = ok(await ctx.call("GET", "/reports/catalog"));
  const run = async (spec, call = ctx.call) => ok(await call("POST", "/reports/run", { spec }));
  assert.strictEqual(catalog.datasets.length, 11);
  for (const dataset of catalog.datasets) {
    const all = await run({ dataset: dataset.key, columns: dataset.columns.map((column) => column.key) });
    assert.strictEqual(all.columns.length, dataset.columns.length, dataset.key);
    for (const column of dataset.columns) {
      await run({ dataset: dataset.key, groupBy: [column.type === "date" ? `${column.key}:month` : column.key], measures: [{ fn: "count" }] });
      if (column.type === "choice") assert.ok(Array.isArray(ok(await ctx.call("GET", `/reports/values/${dataset.key}/${column.key}`))));
    }
  }
  for (const preset of catalog.presets) await run(preset.spec);
  const students = await run({ dataset: "students", columns: ["full_name", "section"], sort: { key: "full_name", desc: true } });
  assert.deepStrictEqual(students.rows, [["Bina", "A"], ["Amin", "A"], ["=Cemal", "A"]], "no other institution's student");
  const standing = await run({ dataset: "standing", columns: ["full_name", "cgpa", "failed"], filters: [{ key: "failed", op: "gte", value: "1" }] });
  assert.deepStrictEqual([standing.rows.length, standing.rows[0][0], standing.rows[0][2]], [1, "=Cemal", 1]);
  const grouped = await run({ dataset: "students", groupBy: ["program"], measures: [{ fn: "count" }], filters: [{ key: "admitted_on", op: "last", value: "7" }, { key: "full_name", op: "contains", value: "in" }] });
  assert.deepStrictEqual([grouped.rows, grouped.totals], [[["BSc in CSE", 2]], [null, 2]]);

  const bad = async (spec) => (await ctx.call("POST", "/reports/run", { spec })).status;
  assert.deepStrictEqual([await bad({ dataset: "students", columns: ['student_no" FROM erp_users --'] }), await bad({ dataset: "erp_users" }), await bad({ dataset: "students", measures: [{ fn: "sum", key: "full_name" }] }), await bad({ dataset: "students", filters: [{ key: "admitted_on", op: "gte", value: "soon" }] }), await bad({ dataset: "standing", measures: [{ fn: "sum", key: "attendance" }] })], [400, 400, 400, 400, 400]);
  assert.strictEqual((await run({ dataset: "students", filters: [{ key: "full_name", op: "contains", value: "' OR 1=1 --" }] })).rows.length, 0);

  const role = ok(await ctx.call("POST", "/system/roles", { name: "Office", permissionKeys: ["reports.read", "reports.create", "student.read"] }), 201);
  const made = ok(await ctx.call("POST", "/system/users", { fullName: "Office Person", role: role.id, email: "office@example.com" }), 201);
  const office = await signInAs(made.user.username);
  assert.deepStrictEqual(ok(await office("GET", "/reports/catalog")).datasets.map((item) => item.key), ["students", "standing", "departments"]);
  assert.strictEqual((await office("POST", "/reports/run", { spec: { dataset: "payslips" } })).status, 403);

  const spec = { dataset: "students", columns: ["full_name", "admitted_on"], sort: { key: "full_name" } };
  const xlsx = ok(await office("POST", "/reports/file", { format: "xlsx", title: "Our students", spec }));
  const sheet = readTable(xlsx);
  assert.deepStrictEqual([sheet[0], sheet[1][0], sheet.length], [["Name", "Admitted on"], "=Cemal", 4]);
  assert.match(ok(await office("POST", "/reports/file", { format: "csv", title: "x", spec })).toString("utf8"), /'=Cemal/, "a formula stays text in CSV");

  const saved = ok(await office("POST", "/reports/saved", { title: "All", spec, isShared: true }), 201);
  assert.ok(ok(await ctx.call("GET", "/reports/saved")).some((item) => item.id === saved.id && !item.isMine));
  assert.strictEqual((await ctx.call("DELETE", `/reports/saved/${saved.id}`)).status, 404, "only its owner");
  const { key } = ok(await office("POST", `/reports/saved/${saved.id}/feed`));
  assert.notStrictEqual((await postgresService.query("SELECT feed_hash FROM rpt_saved WHERE id = $1", [saved.id])).rows[0].feed_hash, key);
  assert.match((await request("GET", `/public/reports/${key}.csv`)).data.toString("utf8"), /Amin/);
  assert.strictEqual((await request("GET", `/public/reports/${key}x.csv`)).status, 404);
  ok(await ctx.call("PUT", `/system/roles/${role.id}`, { name: "Office", permissionKeys: ["student.read"] }));
  assert.strictEqual((await request("GET", `/public/reports/${key}.csv`)).status, 403, "ends with the owner's right");
}));
