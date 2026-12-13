// Module 25: one message over every channel (all gateways are fakes on this computer), planned and repeating messages, and daily alerts.
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const crypto = require("node:crypto");
const { tenant, ok, school, signInAs, studentLogin, teacherLogin, today, shift, live, postgresService } = require("./module-helpers").startModuleTests();
const { startFakeSmtp, decodeMail } = require("./fake-gateways");
const { sendMessages } = require("../dist/modules/notifications/messages.service");
const { runAlerts } = require("../dist/modules/notifications/alerts.service");
const { isPushAddress } = require("../dist/modules/notifications/web-push");

const calls = [];
let gateway, smtp, updates = [], pushStatus = 201, smsStatus = 200;
test.before(async () => {
  smtp = await startFakeSmtp();
  gateway = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (part) => parts.push(part)).on("end", () => {
      const body = Buffer.concat(parts), json = (status, value) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(value)); };
      calls.push({ url: req.url, headers: req.headers, body });
      if (req.url.includes("/getMe")) return json(200, { ok: true, result: { username: "school_bot" } });
      if (req.url.includes("/getUpdates")) return json(200, { ok: true, result: updates });
      if (req.url.includes("/sendMessage")) return json(200, { ok: true, result: {} });
      if (req.url.startsWith("/push/")) { res.statusCode = pushStatus; return res.end(); }
      if (req.url === "/sms") return json(smsStatus, {});
      return json(200, { messages: [{ id: "x" }] });
    });
  });
  await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${gateway.address().port}`;
  Object.assign(process.env, { EMAIL_SMTP_HOST: "127.0.0.1", EMAIL_SMTP_PORT: String(smtp.port), EMAIL_SMTP_SECURE: "false", EMAIL_USER: "sender@example.com", EMAIL_PASS: "smtp-pass", EMAIL_ALLOW_RESERVED: "true", SMS_API_URL: `${base}/sms`, TELEGRAM_API_URL: base, WHATSAPP_API_URL: `${base}/wa`, PUSH_ALLOW_LOCAL: "true", HOSTEL_SECRET_KEY: "k".repeat(40) });
});
test.after(async () => { await smtp.close(); gateway.close(); });

// What a browser does with a push (RFC 8291), written apart from the server's code.
const openPush = (sealed, ecdh, auth) => {
  const salt = sealed.subarray(0, 16), size = sealed[20], theirs = sealed.subarray(21, 21 + size), data = sealed.subarray(21 + size);
  const hmac = (key, value) => crypto.createHmac("sha256", key).update(value).digest();
  const key = hmac(hmac(auth, ecdh.computeSecret(theirs)), Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), theirs, Buffer.from([1])]));
  const prk = hmac(salt, key), cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const open = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  open.setAuthTag(data.subarray(-16));
  const plain = Buffer.concat([open.update(data.subarray(0, -16)), open.final()]);
  assert.strictEqual(plain.at(-1), 2);
  return JSON.parse(plain.subarray(0, -1).toString("utf8"));
};
const wait = async (check) => { for (let n = 0; n < 80; n += 1) { const value = await check(); if (value) return value; await new Promise((resolve) => setTimeout(resolve, 100)); } throw new Error("It took too long."); };

test("messages: every channel, who is reached, planned, repeating, failed and sent again", live(async () => {
  const ctx = tenant(), s = await school(ctx, ["Amin", "Bina"]);
  await postgresService.query("UPDATE acad_students SET phone = '01711000001', guardian_name = 'Father Amin', guardian_phone = '01811000001', guardian_email = 'father@example.com' WHERE id = $1", [s.students[0].id]);
  const amin = await studentLogin(ctx, s.students[0]);
  const browser = crypto.createECDH("prime256v1"), auth = crypto.randomBytes(16), base = `http://127.0.0.1:${gateway.address().port}`;
  browser.generateKeys();
  const keys = { p256dh: browser.getPublicKey().toString("base64url"), auth: auth.toString("base64url") };
  assert.strictEqual((await amin("POST", "/notify/me/browser", { endpoint: "https://evil.example.com/x", keys })).status, 400, "only known push services");
  assert.deepStrictEqual([isPushAddress("https://fcm.googleapis.com/fcm/send/a"), isPushAddress("https://fcm.googleapis.com.evil.com/a"), isPushAddress("http://fcm.googleapis.com/a"), isPushAddress("https://10.0.0.1/")], [true, false, false, false]);
  const me = ok(await amin("POST", "/notify/me/browser", { endpoint: `${base}/push/amin`, keys, label: "Chrome" }));
  assert.deepStrictEqual([me.links.length, me.links[0].label, me.telegramBot], [1, "Chrome", null]);
  assert.strictEqual((await amin("POST", "/notify/messages", {})).status, 403);

  assert.strictEqual((await ctx.call("PUT", "/notify/channels/TELEGRAM", { token: "nonsense" })).status, 400);
  ok(await ctx.call("PUT", "/notify/channels/TELEGRAM", { token: `123456789:${"A".repeat(35)}` }));
  const list = ok(await ctx.call("PUT", "/notify/channels/WHATSAPP", { token: "secret-wa-token", phoneNumberId: "1234567890", template: "school_notice", language: "en" }));
  assert.ok(list.every((item) => item.isReady) && !JSON.stringify(list).includes("secret-wa"), "the key is never shown");
  assert.ok(!JSON.stringify((await postgresService.query("SELECT * FROM ntf_channels WHERE institution_id = $1", [ctx.institution])).rows).includes("secret-wa"));
  const { code } = ok(await amin("POST", "/notify/me/telegram"));
  updates = [{ update_id: 7, message: { text: "/start WRONGWRONGAA", chat: { id: 5, type: "private" } } }, { update_id: 8, message: { text: `/start ${code}`, chat: { id: 42, type: "private", username: "amin" } } }];
  assert.ok(ok(await amin("POST", "/notify/me/telegram/check")).links.some((item) => item.channel === "TELEGRAM" && item.label === "@amin"));
  updates = [];

  const audience = { groups: ["STUDENTS", "GUARDIANS"], place: { kind: "SECTION", id: s.section.id } };
  const preview = ok(await ctx.call("POST", "/notify/preview", { audience })), reach = (key) => preview.channels.find((item) => item.channel === key).reached;
  assert.deepStrictEqual([preview.people, reach("APP"), reach("EMAIL"), reach("SMS"), reach("PUSH"), reach("TELEGRAM")], [3, 1, 3, 2, 1, 1]);
  assert.strictEqual((await ctx.call("POST", "/notify/preview", { audience: { groups: ["STAFF"], place: audience.place } })).status, 400);
  calls.length = 0;
  const made = ok(await ctx.call("POST", "/notify/messages", { title: "School is closed", body: "Because of rain.\nStay safe.", link: "/portal", channels: ["APP", "EMAIL", "SMS", "PUSH", "TELEGRAM", "WHATSAPP"], audience }), 201);
  const done = await wait(async () => { const item = ok(await ctx.call("GET", `/notify/messages/${made.id}`)); return item.state === "DONE" && item; });
  assert.deepStrictEqual([done.sent, done.failed, done.skipped], [1 + 3 + 2 + 1 + 1 + 2, 0, 2 + 1 + 2 + 2 + 1], JSON.stringify(done.deliveries));
  const pushed = calls.find((item) => item.url === "/push/amin");
  assert.deepStrictEqual(openPush(pushed.body, browser, auth), { title: "School is closed", body: "Because of rain.\nStay safe.", url: "/portal" });
  const [, token, publicKey] = /^vapid t=(.+), k=(.+)$/.exec(pushed.headers.authorization), [head, claims, seal] = token.split("."), raw = Buffer.from(publicKey, "base64url");
  const verifier = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: raw.subarray(1, 33).toString("base64url"), y: raw.subarray(33).toString("base64url") }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${head}.${claims}`), { key: verifier, dsaEncoding: "ieee-p1363" }, Buffer.from(seal, "base64url")));
  assert.deepStrictEqual([JSON.parse(Buffer.from(claims, "base64url")).aud, publicKey], [base, me.pushKey]);
  const wa = calls.filter((item) => item.url.startsWith("/wa/1234567890/")).map((item) => JSON.parse(item.body));
  assert.ok(wa.some((item) => item.to === "8801811000001" && item.template.components[0].parameters[1].text.startsWith("Because of rain. Stay safe.")));
  assert.strictEqual(JSON.parse(calls.find((item) => item.url.includes("/sendMessage")).body).chat_id, "42");
  assert.ok(ok(await amin("GET", "/notifications")).items.some((item) => item.title === "School is closed" && item.link === "/portal"));
  assert.ok(smtp.state.messages.some((mail) => decodeMail(mail.raw).includes("Stay safe.")));
  assert.strictEqual((await ctx.call("POST", "/notify/messages", { title: "x", body: "y", link: "//evil.com", channels: ["APP"], audience })).status, 400);

  // A gateway that says no: tried again later, and by hand.
  smsStatus = 500;
  const bad = ok(await ctx.call("POST", "/notify/messages", { title: "Fees", body: "Pay.", channels: ["SMS"], audience: { groups: ["GUARDIANS"] } }), 201);
  for (let round = 0; round < 3; round += 1) { await wait(async () => (await postgresService.query("SELECT 1 FROM ntf_deliveries WHERE message_id = $1 AND attempts > $2 AND status <> 'SENDING'", [bad.id, round])).rows.length); await postgresService.query("UPDATE ntf_deliveries SET due_at = NOW() WHERE message_id = $1", [bad.id]); await sendMessages(ctx.institution); }
  const failed = ok(await ctx.call("GET", `/notify/messages/${bad.id}`));
  assert.deepStrictEqual([failed.state, failed.failed, /HTTP 500/.test(failed.deliveries[0].note)], ["DONE", 1, true]);
  smsStatus = 200;
  ok(await ctx.call("POST", `/notify/messages/${bad.id}/retry`));
  await wait(async () => ok(await ctx.call("GET", `/notify/messages/${bad.id}`)).sent === 1);
  // A browser that gave up its address is forgotten.
  pushStatus = 410;
  const gone = ok(await ctx.call("POST", "/notify/messages", { title: "Hi", body: "Hi", channels: ["PUSH"], audience: { groups: ["STUDENTS"] } }), 201);
  await wait(async () => ok(await ctx.call("GET", `/notify/messages/${gone.id}`)).failed === 1);
  assert.ok(!ok(await amin("GET", "/notify/me")).links.some((item) => item.channel === "PUSH"));

  const plan = ok(await ctx.call("POST", "/notify/messages", { title: "Weekly", body: "Meeting", channels: ["APP"], audience: { groups: ["STUDENTS"] }, sendAt: new Date(Date.now() + 3_600_000).toISOString(), repeat: "WEEKLY", repeatUntil: shift(today(), 10) }), 201);
  await sendMessages(ctx.institution);
  assert.strictEqual(ok(await ctx.call("GET", `/notify/messages/${plan.id}`)).state, "SCHEDULED");
  await postgresService.query("UPDATE ntf_messages SET send_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [plan.id]);
  await Promise.all([sendMessages(ctx.institution), sendMessages(ctx.institution)]);
  const weekly = ok(await ctx.call("GET", "/notify/messages")).filter((item) => item.title === "Weekly");
  assert.deepStrictEqual([weekly.length, weekly.filter((item) => item.sent === 1).length], [2, 1], "one copy went, once");
  const next = weekly.find((item) => item.id === plan.id);
  assert.ok(next.state === "SCHEDULED" && Math.abs(Date.parse(next.sendAt) - Date.now() - 7 * 86_400_000) < 3_600_000);
  await postgresService.query("UPDATE ntf_messages SET send_at = NOW() - INTERVAL '1 minute', repeat_until = $2 WHERE id = $1", [plan.id, today()]);
  await sendMessages(ctx.institution);
  assert.strictEqual(ok(await ctx.call("GET", `/notify/messages/${plan.id}`)).state, "DONE", "the last day has passed");
  const stop = ok(await ctx.call("POST", "/notify/messages", { title: "Later", body: "x", channels: ["APP"], audience: { groups: ["STUDENTS"] }, sendAt: new Date(Date.now() + 3_600_000).toISOString() }), 201);
  assert.strictEqual(ok(await ctx.call("POST", `/notify/messages/${stop.id}/cancel`)).state, "CANCELLED");
}));

test("alerts: the right people hear once; families never see the early-warning score", live(async () => {
  const ctx = tenant(), s = await school(ctx, ["Amin", "Bina"]);
  for (const days of [-9, -7, -5, -3, -1]) ok(await ctx.call("POST", `/attendance/classes/${s.classes[0].id}`, { heldOn: shift(today(), days), marks: [{ studentId: s.students[0].id, status: "ABSENT" }, { studentId: s.students[1].id, status: "PRESENT" }] }));
  await postgresService.query("UPDATE acad_students SET guardian_name = 'Father Amin', guardian_email = 'father2@example.com' WHERE id = $1", [s.students[0].id]);
  const guardian = await signInAs(ok(await ctx.call("POST", `/students/${s.students[0].id}/guardian-account`), 201).username), teacher = await teacherLogin(ctx, s.teachers[0]);
  const rule = { isOn: true, threshold: 75, tell: ["TEACHER", "GUARDIAN"], channels: ["APP"], quietDays: 14 };
  const saved = ok(await ctx.call("PUT", "/notify/alerts/LOW_ATTENDANCE", rule));
  assert.ok(saved.rules.find((item) => item.kind === "LOW_ATTENDANCE").isOn);
  assert.deepStrictEqual(ok(await ctx.call("PUT", "/notify/alerts/HIGH_RISK", { ...rule, isOn: false })).rules.find((item) => item.kind === "HIGH_RISK").tell, ["TEACHER"], "never guardians");
  assert.strictEqual((await teacher("PUT", "/notify/alerts/LOW_ATTENDANCE", rule)).status, 403);
  assert.strictEqual(ok(await ctx.call("POST", "/notify/alerts/run")).found, 1);
  await wait(async () => ok(await teacher("GET", "/notifications")).items.some((item) => item.title === "Low attendance: 1 student" && item.body.includes("Amin")));
  const heard = await wait(async () => ok(await guardian("GET", "/notifications")).items.find((item) => item.title === "Amin: low attendance"));
  assert.match(heard.body, /attendance 0%/);
  assert.strictEqual(await runAlerts(ctx.institution, true), 0, "not again within the quiet days");
  const log = ok(await ctx.call("GET", "/notify/alerts")).log;
  assert.deepStrictEqual([log.length, log[0].name], [1, "Amin"]);
  assert.ok(ok(await ctx.call("GET", "/notify/messages?source=ALERT")).length === 2 && !ok(await ctx.call("GET", "/notify/messages")).length);
}));
