// Needs PostgreSQL. Education authorities link with institutions only with their consent: the
// authority asks, within its own area; the institution's admin accepts (choosing what it shares),
// declines, narrows or ends the link. Every step is in both sides' audit logs.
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
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await new Promise((resolve) => server.close(resolve));
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};

// A subscriber of a given type, with a profile in a given place.
const subscriber = async (type, name, place) => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  await postgresService.query("UPDATE erp_tenants SET type = $2, name = $3 WHERE id = $1", [ctx.institution, type, name]);
  if (place) ok(await ctx.call("PUT", "/institution/profile", place));
  return ctx;
};

test("a district office asks schools in its district; each school decides what it shares", live(async () => {
  const tag = Math.random().toString(36).slice(2, 6);
  const office = await subscriber("District Education Office", `Kurigram DEO ${tag}`, null);
  const rowmari = await subscriber("School", `Rowmari High ${tag}`, { division: "Rangpur", district: "Kurigram", upazila: "Rowmari", eiin: "990011" });
  const elsewhere = await subscriber("School", `Rangpur Zilla School ${tag}`, { division: "Rangpur", district: "Rangpur", upazila: "Sadar" });
  const hostel = await subscriber("Hostel", `Kurigram Hostel ${tag}`, { division: "Rangpur", district: "Kurigram", upazila: "Sadar" });

  assert.strictEqual((await rowmari.call("GET", "/oversight/summary")).status, 403, "a school is not an authority");
  let summary = ok(await office.call("GET", "/oversight/summary"));
  assert.deepStrictEqual([summary.authority.level, summary.authority.missing], ["DISTRICT", ["division", "district"]]);
  assert.strictEqual((await office.call("GET", "/oversight/directory")).status, 409, "its area comes first");
  const profile = ok(await office.call("PUT", "/institution/profile", { division: "Rangpur", district: "Kurigram" }));
  assert.deepStrictEqual(profile.completeness, { percent: 100, missing: [] }, "an authority's profile is its area");
  summary = ok(await office.call("GET", "/oversight/summary"));
  assert.strictEqual(summary.authority.area, "Kurigram, Rangpur");

  // Only schools in Kurigram are listed; not the other district, not the hostel.
  const found = ok(await office.call("GET", `/oversight/directory?q=${tag}`)).institutions;
  assert.deepStrictEqual(found.map((i) => i.name), [`Rowmari High ${tag}`]);
  assert.strictEqual(ok(await office.call("GET", "/oversight/directory?q=990011")).institutions[0].id, rowmari.institution, "found by EIIN");

  const asked = ok(await office.call("POST", "/oversight/requests", {
    institutionIds: [rowmari.institution, elsewhere.institution, hostel.institution], shares: ["ENROLMENT", "ATTENDANCE", "PROFILE"], note: "For the district plan.",
  }), 201);
  assert.deepStrictEqual(asked.results.map((r) => r.result), ["SENT", "NOT_IN_AREA", "NOT_IN_AREA"]);
  assert.strictEqual(ok(await office.call("POST", "/oversight/requests", { institutionIds: [rowmari.institution], shares: ["ENROLMENT"] }), 201).results[0].result, "ALREADY_ASKED");
  assert.strictEqual((await office.call("POST", "/oversight/requests", { institutionIds: [rowmari.institution], shares: ["SALARIES"] })).status, 400);

  // The school's admin sees the request, and accepts part of it.
  assert.strictEqual(ok(await rowmari.call("GET", "/dashboard/summary")).authorityRequests, 1);
  let mine = ok(await rowmari.call("GET", "/institution/authorities"));
  const request = mine.links[0];
  assert.deepStrictEqual([request.status, request.requestedShares, request.authority.area, request.note], ["PENDING", ["PROFILE", "ENROLMENT", "ATTENDANCE"], "Kurigram, Rangpur", "For the district plan."]);
  const staff = await ensureUser("STAFF", rowmari.institution);
  await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect) VALUES ($1, 'institution.read', 'ALLOW')", [staff]);
  ok(await rowmari.call("GET", "/institution/authorities", undefined, "STAFF"));
  assert.strictEqual((await rowmari.call("POST", `/institution/authorities/${request.id}/accept`, {}, "STAFF")).status, 403, "only who may edit the institution decides");
  assert.strictEqual((await rowmari.call("POST", `/institution/authorities/${request.id}/accept`, { shares: ["RESULTS"] })).status, 400, "not what was asked");
  mine = ok(await rowmari.call("POST", `/institution/authorities/${request.id}/accept`, { shares: ["ENROLMENT", "PROFILE"] }));
  assert.deepStrictEqual([mine.links[0].status, mine.links[0].shares], ["ACTIVE", ["PROFILE", "ENROLMENT"]]);
  assert.strictEqual((await rowmari.call("POST", `/institution/authorities/${request.id}/accept`, {})).status, 409, "answered once");

  let links = ok(await office.call("GET", "/oversight/links"));
  assert.deepStrictEqual(links.map((l) => [l.institution.name, l.status, l.shares]), [[`Rowmari High ${tag}`, "ACTIVE", ["PROFILE", "ENROLMENT"]]]);
  const card = ok(await office.call("GET", "/dashboard/summary")).cards.find((c) => c.moduleId === "oversight");
  assert.strictEqual(card.figures[0].value, 1);
  assert.ok(!ok(await rowmari.call("GET", "/dashboard/summary")).cards.some((c) => c.moduleId === "oversight"), "schools get no oversight card");

  // The school narrows what it shares, then ends the link. The office can ask again, then withdraw.
  mine = ok(await rowmari.call("PUT", `/institution/authorities/${request.id}/shares`, { shares: ["PROFILE"] }));
  assert.deepStrictEqual(mine.links[0].shares, ["PROFILE"]);
  ok(await rowmari.call("POST", `/institution/authorities/${request.id}/end`, { reason: "Term over." }));
  links = ok(await office.call("GET", "/oversight/links"));
  assert.deepStrictEqual([links[0].status, links[0].endReason], ["ENDED", "Term over."]);
  const again = ok(await office.call("POST", "/oversight/requests", { institutionIds: [rowmari.institution], shares: ["ENROLMENT"] }), 201);
  assert.strictEqual(again.results[0].result, "SENT");
  const pending = ok(await office.call("GET", "/oversight/links?status=PENDING"))[0];
  const closed = ok(await office.call("POST", `/oversight/links/${pending.id}/close`, {}));
  assert.strictEqual(closed.status, "WITHDRAWN");

  // Both sides' logs show what happened.
  const { rows } = await postgresService.query("SELECT action, summary FROM erp_audit_log WHERE institution_id = $1 AND entity_type = 'Authority Link' ORDER BY created_at", [rowmari.institution]);
  assert.deepStrictEqual(rows.map((r) => r.action), ["Received", "Accepted", "Updated", "Ended", "Received", "Withdrawn"]);
  assert.ok(rows[0].summary.includes(`Kurigram DEO ${tag}`));
}));

test("a ministry covers the whole country; a declined request can be asked again", live(async () => {
  const tag = Math.random().toString(36).slice(2, 6);
  const ministry = await subscriber("Ministry / Directorate", `Ministry ${tag}`, null);
  const a = await subscriber("College", `Sylhet College ${tag}`, { division: "Sylhet", district: "Sylhet" });
  const b = await subscriber("Madrasa", `Barishal Madrasa ${tag}`, null);
  assert.deepStrictEqual(ok(await ministry.call("GET", "/oversight/summary")).authority.missing, [], "the country is its area");
  const found = ok(await ministry.call("GET", `/oversight/directory?q=${tag}`)).institutions.map((i) => i.name).sort();
  assert.deepStrictEqual(found, [`Barishal Madrasa ${tag}`, `Sylhet College ${tag}`], "even without a profile yet");
  ok(await ministry.call("POST", "/oversight/requests", { institutionIds: [a.institution, b.institution], shares: ["RESULTS"] }), 201);
  const request = ok(await a.call("GET", "/institution/authorities")).links[0];
  ok(await a.call("POST", `/institution/authorities/${request.id}/decline`, { reason: "Not now." }));
  const links = ok(await ministry.call("GET", "/oversight/links"));
  assert.deepStrictEqual(links.map((l) => l.status).sort(), ["DECLINED", "PENDING"]);
  assert.strictEqual(ok(await ministry.call("POST", "/oversight/requests", { institutionIds: [a.institution], shares: ["RESULTS"] }), 201).results[0].result, "SENT");
}));
