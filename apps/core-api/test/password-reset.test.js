// Needs PostgreSQL. "Forgot password?" links and "Keep me signed in", with a fake mail server.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { randomUUID } = require("node:crypto");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { createClient, live, removeInstitutions } = require("./hostel-helpers");
const { startFakeSmtp, decodeMail } = require("./fake-gateways");
process.env.HOSTEL_SECRET_KEY = "test-key-test-key-test-key-test-key-123";
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { isDeliverableEmail } = require("../dist/modules/applications/applications-notify.service");
const { codeAt, newSecret } = require("../dist/modules/identity/totp");
const { encryptSecret } = require("../dist/modules/hostel/hostel-secrets");

let server;
let baseUrl;
let smtp;
const clients = [];
const OLD = "Known-pass-1";
const NEW = "Brand-new-2";

test.before(async () => {
  await postgresService.initialize();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  smtp = await startFakeSmtp();
  Object.assign(process.env, { EMAIL_USER: "sender@example.com", EMAIL_PASS: "smtp-pass", EMAIL_SMTP_HOST: "127.0.0.1", EMAIL_SMTP_PORT: String(smtp.port),
    EMAIL_SMTP_SECURE: "false", EMAIL_ALLOW_RESERVED: "true", APP_PUBLIC_URL: "https://school.example.com" });
});
test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await smtp?.close();
  await new Promise((resolve) => server.close(resolve));
  setTimeout(() => process.exit(), 200).unref();
});

const tenant = () => {
  const client = createClient(() => baseUrl);
  clients.push(client);
  return client;
};
const post = async (path, body, token) => {
  const res = await fetch(`${baseUrl}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const json = await res.json();
  return { status: res.status, data: json.data, error: json.error };
};
const person = async (ctx, email = `p${randomUUID().slice(0, 8)}@example.com`) => {
  await ctx.call("GET", "/auth/me");
  const id = randomUUID();
  const username = `u${randomUUID().slice(0, 10)}`;
  await postgresService.query(`INSERT INTO erp_users (id, institution_id, username, email, full_name, password_hash, role, must_change_password, password_changed_at)
    VALUES ($1, $2, $3, $4, 'Some One', $5, 'TEACHER', FALSE, NOW() - INTERVAL '1 hour')`, [id, ctx.institution, username, email, await bcrypt.hash(OLD, 4)]);
  return { id, username, email };
};
const mailsTo = (email) => smtp.state.messages.filter((item) => item.to.some((line) => line.includes(email)));
const waitFor = async (check) => {
  for (let i = 0; i < 60; i += 1) {
    const found = await check();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return null;
};
const keyIn = (mail) => decodeMail(mail.raw).match(/https:\/\/school\.example\.com\/reset-password#([\w-]{43})/)[1];
const linkFor = async (who) => {
  const before = mailsTo(who.email).length;
  assert.strictEqual((await post("/auth/forgot-password", { identifier: who.username })).status, 200);
  return keyIn(await waitFor(() => mailsTo(who.email)[before]));
};
const logged = (who) => waitFor(async () => (await postgresService.query("SELECT 1 FROM erp_audit_log WHERE entity_id = $1 AND action = 'Reset Link'", [who.id])).rows[0]);

test("a link by email gives a new password, once", live(async () => {
  const ctx = tenant();
  const who = await person(ctx);
  const session = (await post("/auth/login", { username: who.username, password: OLD })).data.token;
  await postgresService.query("UPDATE erp_users SET failed_logins = 5, locked_until = NOW() + INTERVAL '10 minutes' WHERE id = $1", [who.id]);
  const key = await linkFor(who);
  await logged(who);
  const { rows } = await postgresService.query("SELECT token_hash FROM erp_password_links WHERE user_id = $1", [who.id]);
  assert.ok(rows.length === 1 && rows[0].token_hash !== key, "only a hash is kept");
  const { rows: [mail] } = await postgresService.query("SELECT kind, status FROM erp_email_log WHERE user_id = $1", [who.id]);
  assert.deepStrictEqual(mail, { kind: "PASSWORD_LINK", status: "SENT" });

  assert.deepStrictEqual((await post("/auth/reset-password/look", { token: key })).data.username, who.username);
  assert.strictEqual((await post("/auth/reset-password", { token: key, newPassword: "short" })).status, 400);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const both = await Promise.all([1, 2].map(() => post("/auth/reset-password", { token: key, newPassword: NEW })));
  assert.deepStrictEqual(both.map((res) => res.status).sort(), [200, 410], "two at once: one works");
  assert.ok(!JSON.stringify(both).includes("eyJ"), "nobody is signed in by it");
  assert.strictEqual((await post("/auth/reset-password/look", { token: key })).status, 410);
  assert.strictEqual((await post("/auth/login", { username: who.username, password: OLD })).status, 401);
  assert.strictEqual((await post("/auth/login", { username: who.username, password: NEW })).status, 200, "the lock is gone too");
  const me = await fetch(`${baseUrl}/auth/me`, { headers: { Authorization: `Bearer ${session}` } });
  assert.strictEqual(me.status, 401, "older sessions are over");
}));

test("the answer never tells whether an account exists, and links are few", live(async () => {
  const ctx = tenant();
  const who = await person(ctx);
  const unknown = await post("/auth/forgot-password", { identifier: "nobody.at.all" });
  const known = await post("/auth/forgot-password", { identifier: who.username });
  assert.deepStrictEqual(unknown, known);
  assert.strictEqual((await post("/auth/forgot-password", { identifier: " " })).status, 400);
  await Promise.all(Array.from({ length: 6 }, () => post("/auth/forgot-password", { identifier: who.username })));
  await waitFor(() => mailsTo(who.email).length >= 3);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.strictEqual(mailsTo(who.email).length, 3, "three an hour");

  // The same email at two institutions: each account gets its own link, and the mail names it.
  const shared = `s${randomUUID().slice(0, 8)}@example.com`;
  const [one, two] = [await person(ctx, shared), await person(tenant(), shared)];
  await post("/auth/forgot-password", { identifier: shared.toUpperCase() });
  await waitFor(() => mailsTo(shared).length === 2);
  const text = mailsTo(shared).map((mail) => decodeMail(mail.raw)).join("\n");
  assert.ok(text.includes(one.username) && text.includes(two.username));

  for (const change of ["status = 'INACTIVE'", "password_hash = '!none'"]) {
    const shut = await person(ctx);
    await postgresService.query(`UPDATE erp_users SET ${change} WHERE id = $1`, [shut.id]);
    await post("/auth/forgot-password", { identifier: shut.username });
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.strictEqual(mailsTo(shut.email).length, 0, change);
  }
  const pass = process.env.EMAIL_PASS;
  process.env.EMAIL_PASS = "";
  assert.strictEqual((await post("/auth/forgot-password", { identifier: "nobody.at.all" })).status, 503);
  process.env.EMAIL_PASS = pass;
}));

test("old links stop working", live(async () => {
  const ctx = tenant();
  const look = async (key) => (await post("/auth/reset-password/look", { token: key })).status;
  const late = await person(ctx);
  const lateKey = await linkFor(late);
  assert.strictEqual(await look(lateKey), 200);
  await postgresService.query("UPDATE erp_password_links SET expires_at = NOW() - INTERVAL '1 second' WHERE user_id = $1", [late.id]);
  assert.strictEqual(await look(lateKey), 410, "too old");
  const moved = await person(ctx);
  const movedKey = await linkFor(moved);
  await postgresService.query("UPDATE erp_users SET email = $2 WHERE id = $1", [moved.id, `new-${moved.email}`]);
  assert.strictEqual(await look(movedKey), 410, "the address changed");
  const changed = await person(ctx);
  const changedKey = await linkFor(changed);
  await postgresService.query("UPDATE erp_users SET password_changed_at = NOW() + INTERVAL '1 second' WHERE id = $1", [changed.id]);
  assert.strictEqual(await look(changedKey), 410, "the password was changed another way");
  for (const key of ["", "x", "a".repeat(43), null, { a: 1 }]) assert.strictEqual(await look(key), 410);
}));

test("an inbox alone does not get past two-step sign-in", live(async () => {
  const who = await person(tenant());
  const secret = newSecret();
  await postgresService.query("UPDATE erp_users SET two_step_on_at = NOW(), two_step_secret = $2, failed_logins = 4 WHERE id = $1", [who.id, encryptSecret(secret)]);
  const key = await linkFor(who);
  assert.strictEqual((await post("/auth/reset-password", { token: key, newPassword: NEW })).status, 200);
  const login = await post("/auth/login", { username: who.username, password: NEW, remember: true });
  assert.ok(login.data.twoStepRequired && !login.data.token);
  const { rows: [row] } = await postgresService.query("SELECT failed_logins FROM erp_users WHERE id = $1", [who.id]);
  assert.strictEqual(row.failed_logins, 4, "wrong codes are still counted");
  const done = await post("/auth/two-step", { ticket: login.data.ticket, code: codeAt(secret, Math.floor(Date.now() / 30_000)) });
  assert.strictEqual(done.data.remember, true, "the choice made with the password is kept");
}));

test("keep me signed in: 30 days, or 8 hours", live(async () => {
  const who = await person(tenant());
  const hours = (token) => { const { iat, exp } = jwt.decode(token); return (exp - iat) / 3600; };
  const short = (await post("/auth/login", { username: who.username, password: OLD })).data;
  assert.deepStrictEqual([short.remember, hours(short.token)], [false, 8]);
  assert.strictEqual(hours((await post("/auth/login", { username: who.username, password: OLD, remember: "yes" })).data.token), 8);
  const long = (await post("/auth/login", { username: who.username, password: OLD, remember: true })).data;
  assert.deepStrictEqual([long.remember, hours(long.token)], [true, 720]);
  const renewed = (await post("/account/security/sign-out-others", {}, long.token)).data.session;
  assert.deepStrictEqual([renewed.remember, hours(renewed.token)], [true, 720], "a replaced session stays as long");
  const changed = (await post("/auth/change-password", { username: who.username, currentPassword: OLD, newPassword: NEW }, short.token)).data;
  assert.strictEqual(hours(changed.token), 8);
  await postgresService.query("UPDATE erp_users SET must_change_password = TRUE WHERE id = $1", [who.id]);
  assert.strictEqual(hours((await post("/auth/login", { username: who.username, password: NEW, remember: true })).data.token), 0.25, "a temporary password never lasts");
}));

test("nothing is ever sent to the demo accounts' borrowed domain", () => {
  process.env.EMAIL_ALLOW_RESERVED = "";
  for (const email of ["admin@institution.edu", "x@student.institution.edu", "a@example.com"]) assert.strictEqual(isDeliverableEmail(email), false, email);
  assert.strictEqual(isDeliverableEmail("a@myinstitution.edu"), true);
  process.env.EMAIL_ALLOW_RESERVED = "true";
});
