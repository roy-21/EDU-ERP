// Needs PostgreSQL. Two-step sign-in, ending sessions, the Security Center's checks and lists,
// and the real lists of the API & Integration pages.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");
process.env.HOSTEL_SECRET_KEY = "test-key-test-key-test-key-test-key-123";
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { codeAt, newRecoveryCodes, newSecret, stepOf } = require("../dist/modules/identity/totp");
const recorder = require("../dist/modules/monitoring/recorder");
const { serverChecks } = require("../dist/modules/security/security.service");
const { DEMO_PASSWORD } = require("../dist/modules/identity/identity.seed");

let server;
let baseUrl;
const clients = [];
const PASSWORD = "Known-pass-1";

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
  return { status: res.status, data: json.data, error: json.error, code: json.code };
};
const signIn = (username, password = PASSWORD) => request("POST", "/auth/login", { username, password });
const person = async (ctx, role = "STAFF", fullName = "Desk Staff") => {
  const made = await ctx.call("POST", "/system/users", { fullName, email: `p${randomUUID().slice(0, 8)}@example.com`, role }, role === "ADMIN" ? "SUPER_ADMIN" : "ADMIN");
  assert.strictEqual(made.status, 201, made.error);
  const { id, username } = made.data.user;
  // An hour ago, so a session made in this same second is not too old for the password.
  await postgresService.query("UPDATE erp_users SET password_hash = $2, must_change_password = FALSE, password_changed_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [id, await bcrypt.hash(PASSWORD, 4)]);
  const login = await signIn(username);
  assert.strictEqual(login.status, 200, login.error);
  return { id, username, token: login.data.token };
};
// Sessions are told apart by the second, so one that must be older is made to be older.
const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1100));
const step = () => Math.floor(Date.now() / 30_000);
// Forget which codes were used, so a test need not wait half a minute for the next one.
const freshCode = async (who) => {
  await postgresService.query("UPDATE erp_users SET two_step_last = 0 WHERE id = $1", [who.id]);
  return codeAt(who.secret, step());
};
const switchOn = async (who) => {
  const started = await request("POST", "/account/security/two-step", { password: PASSWORD }, who.token);
  assert.strictEqual(started.status, 200, started.error);
  who.secret = started.data.secret.replace(/ /g, "");
  const done = await request("POST", "/account/security/two-step/confirm", { code: codeAt(who.secret, step()) }, who.token);
  assert.strictEqual(done.status, 200, done.error);
  who.codes = done.data.codes;
  who.token = done.data.session.token;
  return started.data;
};

test("the six digits follow RFC 6238", () => {
  const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // "12345678901234567890"
  for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]]) {
    assert.strictEqual(codeAt(secret, Math.floor(seconds / 30)), code);
  }
  const now = 1_800_000_000_000;
  const at = now / 30_000;
  assert.strictEqual(stepOf(secret, codeAt(secret, at), now), at);
  assert.strictEqual(stepOf(secret, codeAt(secret, at - 1), now), at - 1, "a phone half a minute slow");
  assert.strictEqual(stepOf(secret, codeAt(secret, at - 3), now), null);
  assert.strictEqual(stepOf(secret, "12345", now), null);
  assert.match(newSecret(), /^[A-Z2-7]{32}$/);
  assert.strictEqual(new Set(newRecoveryCodes()).size, 8);
});

test("two-step sign-in: set up, sign in with a code, recovery codes, switch off", live(async () => {
  const ctx = tenant();
  const who = await person(ctx);
  const elsewhere = who.token;
  const before = await request("GET", "/account/security", undefined, who.token);
  assert.deepStrictEqual([before.status, before.data.twoStep, before.data.available, before.data.codesLeft], [200, false, true, null]);
  assert.ok(before.data.signIns.some((item) => item.ok));

  assert.strictEqual((await request("POST", "/account/security/two-step", { password: "wrong" }, who.token)).status, 403, "403, so the page does not sign the person out");
  await nextSecond();
  const started = await switchOn(who);
  assert.match(started.picture, /^data:image\/png;base64,/);
  assert.strictEqual(who.codes.length, 8);
  assert.strictEqual((await request("GET", "/account/security", undefined, who.token)).data.twoStep, true, "the new session works at once");
  assert.strictEqual((await request("GET", "/account/security", undefined, elsewhere)).status, 401, "a session from before ended");
  const { rows: [kept] } = await postgresService.query("SELECT two_step_secret, two_step_codes FROM erp_users WHERE id = $1", [who.id]);
  assert.ok(!kept.two_step_secret.includes(who.secret), "the secret is kept encrypted");
  assert.ok(!kept.two_step_codes.includes(who.codes[0]), "recovery codes are kept as hashes");

  // The password alone gives a ticket, and the ticket opens nothing.
  const first = await signIn(who.username);
  assert.deepStrictEqual(Object.keys(first.data).sort(), ["ticket", "twoStepRequired"]);
  assert.strictEqual((await request("GET", "/auth/me", undefined, first.data.ticket)).status, 401);
  assert.strictEqual((await request("POST", "/auth/two-step", { ticket: who.token, code: await freshCode(who) })).code, "TICKET_EXPIRED", "a session is not a ticket");
  assert.strictEqual((await request("POST", "/auth/two-step", { ticket: "x", code: "123456" })).code, "TICKET_EXPIRED");

  const code = await freshCode(who);
  const second = await request("POST", "/auth/two-step", { ticket: first.data.ticket, code: `${code.slice(0, 3)} ${code.slice(3)}` });
  assert.strictEqual(second.status, 200, second.error);
  assert.strictEqual((await request("GET", "/auth/me", undefined, second.data.token)).status, 200);
  assert.strictEqual((await request("POST", "/auth/two-step", { ticket: first.data.ticket, code })).status, 401, "a code works once");

  const recovered = await request("POST", "/auth/two-step", { ticket: first.data.ticket, code: who.codes[0].toUpperCase() });
  assert.strictEqual(recovered.status, 200, recovered.error);
  assert.strictEqual((await request("POST", "/auth/two-step", { ticket: first.data.ticket, code: who.codes[0] })).status, 401, "so does a recovery code");
  assert.strictEqual((await request("GET", "/account/security", undefined, who.token)).data.codesLeft, 7);

  // Changing the password must not go round the code.
  const change = { username: who.username, currentPassword: PASSWORD, newPassword: "Another-pass-2" };
  assert.strictEqual((await request("POST", "/auth/change-password", change)).status, 403);
  const other = await person(ctx);
  assert.strictEqual((await request("POST", "/auth/change-password", change, other.token)).status, 403, "someone else's session does not help");
  const changed = await request("POST", "/auth/change-password", change, who.token);
  assert.strictEqual(changed.status, 200, changed.error);
  who.token = changed.data.token;

  const body = { password: "Another-pass-2", code: await freshCode(who) };
  const renewed = await request("POST", "/account/security/two-step/codes", body, who.token);
  assert.strictEqual(renewed.status, 200, renewed.error);
  assert.strictEqual((await request("POST", "/auth/two-step", { ticket: first.data.ticket, code: who.codes[1] })).status, 401, "old recovery codes are over");
  assert.strictEqual((await request("POST", "/account/security/two-step/off", { password: "Another-pass-2" }, who.token)).status, 400, "needs a code too");
  const off = await request("POST", "/account/security/two-step/off", { password: "Another-pass-2", code: renewed.data.codes[0] }, who.token);
  assert.strictEqual(off.status, 200, off.error);
  assert.ok((await signIn(who.username, "Another-pass-2")).data.token);
}));

test("wrong codes lock the account, and the same code cannot be used twice at once", live(async () => {
  const ctx = tenant();
  const who = await person(ctx);
  await switchOn(who);
  const { ticket } = (await signIn(who.username)).data;
  const code = await freshCode(who);
  const both = await Promise.all([1, 2, 3].map(() => request("POST", "/auth/two-step", { ticket, code })));
  assert.strictEqual(both.filter((res) => res.status === 200).length, 1);

  await postgresService.query("UPDATE erp_users SET failed_logins = 0, locked_until = NULL WHERE id = $1", [who.id]);
  for (let index = 0; index < 5; index += 1) {
    // The right password in between must not give five more tries.
    assert.ok((await signIn(who.username)).data.ticket);
    assert.strictEqual((await request("POST", "/auth/two-step", { ticket, code: "zzzzz-zzzz" })).status, 401);
  }
  assert.strictEqual((await request("POST", "/auth/two-step", { ticket, code: await freshCode(who) })).status, 423);
  assert.strictEqual((await signIn(who.username)).status, 423);
  const locked = await ctx.call("GET", "/security/people?filter=locked");
  assert.deepStrictEqual(locked.data.items.map((item) => item.id), [who.id]);
  assert.strictEqual((await ctx.call("PUT", `/system/users/${who.id}`, { unlock: true })).status, 200);
  assert.ok((await signIn(who.username)).data.ticket);
}));

test("ending sessions, and an admin's help for a lost phone", live(async () => {
  const ctx = tenant();
  const who = await person(ctx);
  const old = who.token;
  await nextSecond();
  const mine = await request("POST", "/account/security/sign-out-others", undefined, who.token);
  assert.strictEqual(mine.status, 200, mine.error);
  assert.strictEqual((await request("GET", "/auth/me", undefined, old)).status, 401);
  assert.strictEqual((await request("GET", "/auth/me", undefined, mine.data.session.token)).status, 200);

  await nextSecond();
  assert.strictEqual((await ctx.call("POST", `/security/people/${who.id}/sign-out`)).status, 200);
  assert.strictEqual((await request("GET", "/auth/me", undefined, mine.data.session.token)).status, 401);

  who.token = (await signIn(who.username)).data.token;
  assert.strictEqual((await ctx.call("DELETE", `/security/people/${who.id}/two-step`)).status, 409, "it is off");
  await switchOn(who);
  assert.strictEqual((await tenant().call("DELETE", `/security/people/${who.id}/two-step`)).status, 404, "another institution");
  assert.strictEqual((await ctx.call("DELETE", `/security/people/${who.id}/two-step`)).status, 200);
  assert.ok((await signIn(who.username)).data.token);

  const boss = await ensureUser("SUPER_ADMIN", ctx.institution);
  assert.strictEqual((await ctx.call("POST", `/security/people/${boss}/sign-out`)).status, 403);
  assert.strictEqual((await ctx.call("DELETE", `/security/people/${boss}/two-step`)).status, 403);
  assert.strictEqual((await ctx.call("DELETE", `/security/people/${boss}/two-step`, undefined, "SUPER_ADMIN")).status, 403, "one's own is switched off on one's own page");
}));

test("the Security Center: checks, people, sign-ins, and who may see them", live(async () => {
  const ctx = tenant();
  const anna = await person(ctx, "STAFF", "Anna Desk");
  const admin = await person(ctx, "ADMIN", "Bob Admin");
  for (let index = 0; index < 3; index += 1) await signIn(anna.username, "nope");
  const of = async (role) => (await ctx.call("GET", "/security/overview", undefined, role)).data;
  let seen = await of();
  const level = (key) => seen.accounts.find((item) => item.key === key).level;
  assert.deepStrictEqual([seen.staff, seen.twoStep, seen.locked, seen.server.length, seen.whole], [2, 0, 0, 0, false]);
  assert.deepStrictEqual(seen.week, { signIns: 2, failed: 3, people: 2 });
  assert.deepStrictEqual(["demo", "admins", "guessing", "temporary", "unused"].map(level), ["OK", "WARN", "OK", "OK", "OK"]);
  assert.ok((await of("SUPER_ADMIN")).server.length >= 5);

  await postgresService.query("UPDATE erp_users SET created_by = 'seed', password_hash = $2, must_change_password = TRUE, password_changed_at = NOW() - INTERVAL '40 days', last_login_at = NOW() - INTERVAL '200 days' WHERE id = $1",
    [anna.id, await bcrypt.hash(DEMO_PASSWORD, 4)]);
  await postgresService.query(
    `INSERT INTO erp_audit_log (id, institution_id, actor_id, actor_email, action, entity_type, entity_id, summary, ip_address, created_at)
     SELECT 'sg-' || gen_random_uuid(), $1, $2, '', 'Sign-in Failed', 'Session', $2, 'Wrong password', '203.0.113.9', NOW() - INTERVAL '1 hour' FROM generate_series(1, 12)`, [ctx.institution, anna.id]);
  await switchOn(admin);
  seen = await of();
  assert.deepStrictEqual(["demo", "admins", "guessing", "temporary", "unused"].map(level), ["BAD", "OK", "WARN", "WARN", "WARN"]);
  assert.ok(seen.accounts[0].detail.includes(anna.username));
  const ids = async (filter) => (await ctx.call("GET", `/security/people?filter=${filter}`)).data.items.map((item) => item.id);
  assert.deepStrictEqual([await ids("temporary"), await ids("unused"), await ids("two-step"), await ids("no-two-step")], [[anna.id], [anna.id], [admin.id], [anna.id]]);
  assert.strictEqual((await ctx.call("GET", "/security/people?filter=other")).status, 400);

  // Twelve rows share one moment: every one is shown exactly once, page after page.
  const all = new Set();
  let before = "";
  let pages = 0;
  do {
    const page = await ctx.call("GET", `/security/sign-ins?failed=1&limit=4${before && `&before=${encodeURIComponent(before)}`}`);
    assert.strictEqual(page.status, 200, page.error);
    for (const item of page.data.items) {
      assert.ok(!item.ok && !all.has(item.id));
      all.add(item.id);
    }
    before = page.data.nextBefore;
    pages += 1;
  } while (before);
  assert.deepStrictEqual([all.size, pages], [15, 4]);
  assert.strictEqual((await ctx.call("GET", "/security/sign-ins?before=x")).status, 400);
  assert.strictEqual((await ctx.call("GET", "/security/sign-ins?search=203.0.113.9")).data.items.length, 12);
  assert.ok((await ctx.call("GET", "/security/sign-ins?search=bob")).data.items.every((item) => item.name === "Bob Admin"));
  assert.strictEqual((await tenant().call("GET", "/security/sign-ins")).data.items.length, 0, "another institution sees nothing");

  for (const path of ["/security/overview", "/security/people", "/security/sign-ins"]) {
    for (const role of ["TEACHER", "STUDENT", "GUARDIAN"]) assert.strictEqual((await ctx.call("GET", path, undefined, role)).status, 403, `${role} ${path}`);
  }
  assert.strictEqual((await ctx.call("GET", "/account/security", undefined, "STUDENT")).status, 200, "one's own account needs no permission");
}));

test("the server's own checks", live(async () => {
  const levels = async (env, keys) => Object.fromEntries((await serverChecks(env, keys)).map((item) => [item.key, item.level]));
  const own = "x".repeat(40);
  const example = await levels({ APP_PUBLIC_URL: "http://cerims.example.com" }, { jwt: "erp_dev_super_secret_jwt_key_32chars_min", ai: own, voice: "voice_service_internal_secret_key_8802" });
  assert.deepStrictEqual([example.jwt, example.services, example.https, example.encryption], ["BAD", "BAD", "BAD", "OK"]);
  const good = await levels({ APP_PUBLIC_URL: "https://cerims.example.com" }, { jwt: own, ai: own, voice: own });
  assert.deepStrictEqual([good.jwt, good.services, good.https], ["OK", "OK", "OK"]);
  assert.strictEqual((await levels({}, { jwt: "short", ai: own, voice: own })).jwt, "BAD");
  assert.strictEqual((await levels({}, { jwt: own, ai: own, voice: own })).https, "WARN");
}));

test("API & Integration shows what is there", live(async () => {
  const ctx = tenant();
  recorder.startRecording({ autoSave: false });
  const first = await ctx.call("GET", "/integrations/overview");
  assert.strictEqual(first.status, 200, first.error);
  const state = (key) => first.data.connections.find((item) => item.key === key)?.state;
  assert.deepStrictEqual([state("bkash"), state("email"), state("sms"), state("phone"), state("repository")], ["EMPTY", "EMPTY", "EMPTY", "EMPTY", "READY"]);
  assert.deepStrictEqual(first.data.messages, { email: { sent: 0, failed: 0 }, sms: { sent: 0, failed: 0 } });

  await postgresService.query(
    `INSERT INTO erp_email_log (id, institution_id, kind, recipient, status)
     SELECT 'sg-' || gen_random_uuid(), $1, k, 'a@example.com', s FROM (VALUES ('RECEIPT', 'SENT'), ('RECEIPT', 'FAILED'), ('RECEIPT_SMS', 'SENT')) v(k, s)`, [ctx.institution]);
  assert.deepStrictEqual((await ctx.call("GET", "/integrations/overview")).data.messages, { email: { sent: 1, failed: 1 }, sms: { sent: 1, failed: 0 } });
  assert.strictEqual((await tenant().call("GET", "/integrations/overview")).data.messages.email.sent, 0);

  const rest = (await ctx.call("GET", "/integrations/rest")).data;
  const area = rest.areas.find((item) => item.area === "integrations");
  assert.ok(rest.total > 500 && rest.total === rest.areas.reduce((sum, item) => sum + item.addresses.length, 0));
  assert.strictEqual(area.addresses.find((item) => item.path === "/integrations/overview").requests, 2);
  for (const path of ["/integrations/overview", "/integrations/rest"]) assert.strictEqual((await ctx.call("GET", path, undefined, "STUDENT")).status, 403);
  recorder.stopRecording();
}));
