// Needs PostgreSQL. Call-back requests: the phone assistant leaves one with its service token, the
// office sees it, records each try, and closes it. No email or SMS is sent for these.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { config } = require("../dist/config/environment");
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

const tenant = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  ctx.adminId = await ensureUser("ADMIN", ctx.institution);
  ctx.voice = async (method, path, body, institution = ctx.institution) => {
    const res = await fetch(`${baseUrl}${path}`, {
      method, body: body && JSON.stringify(body),
      headers: { "X-Service-Token": config.serviceSecretVoice, "X-Institution-Id": institution, "Content-Type": "application/json" },
    });
    const json = await res.json();
    return { status: res.status, data: json.data, error: json.error };
  };
  ctx.act = (id, action, note, role) => ctx.call("POST", `/voice/callbacks/${id}/actions`, { action, note }, role);
  return ctx;
};

const asked = { callerPhone: "+880 1711-000001", callerName: "Mina Das", requestedPerson: "Rahman", reason: "Connect me to Dr. Rahman", callSessionId: "call-1" };
const bells = async (ctx) => (await postgresService.query(
  "SELECT title, body, link, read_at FROM erp_user_notifications WHERE user_id = $1 AND kind = 'CALLBACK' ORDER BY created_at", [ctx.adminId])).rows;

test("a request reaches the office, every try is kept, and closing it clears the bell", live(async () => {
  const ctx = await tenant();
  const left = ok(await ctx.voice("POST", "/voice/callbacks", asked), 201);
  assert.match(left.referenceNo, /^CBK-\d{6}-\d{6}$/);
  assert.strictEqual(left.alreadyWaiting, false);
  const [bell] = await bells(ctx);
  assert.match(bell.title, /Mina Das wants to talk to Rahman/);
  assert.strictEqual(bell.link, "/admin/voice-ai/routing/callbacks");

  let list = ok(await ctx.call("GET", "/voice/callbacks?status=PENDING"));
  assert.deepStrictEqual([list.counts.PENDING, list.callbacks[0].callerPhone, list.callbacks[0].reason, list.callbacks[0].tries], [1, "01711000001", "Connect me to Dr. Rahman", 0]);

  ok(await ctx.act(left.id, "NO_ANSWER", "Rang twice"));
  assert.strictEqual((await ctx.act(left.id, "CANCELLED", "")).status, 400, "giving up needs a reason");
  assert.strictEqual((await ctx.act(left.id, "REOPENED")).status, 409);
  assert.strictEqual((await ctx.act(left.id, "DELETE")).status, 400);
  ok(await ctx.act(left.id, "DONE", "Passed on to Dr. Rahman"));
  assert.ok((await bells(ctx))[0].read_at, "nobody else needs to call");
  assert.strictEqual((await ctx.act(left.id, "DONE")).status, 409, "two people cannot both close it");

  list = ok(await ctx.call("GET", "/voice/callbacks?status=DONE"));
  const [done] = list.callbacks;
  assert.deepStrictEqual([done.status, done.tries, done.events.map((e) => [e.kind, e.name, e.note])], ["DONE", 1, [
    ["REQUESTED", "Voice assistant", ""], ["NO_ANSWER", "Test ADMIN", "Rang twice"], ["DONE", "Test ADMIN", "Passed on to Dr. Rahman"]]]);
  assert.ok(done.closedAt);
  ok(await ctx.act(left.id, "REOPENED"));
  list = ok(await ctx.call("GET", "/voice/callbacks"));
  assert.deepStrictEqual([list.counts, list.callbacks[0].closedAt], [{ PENDING: 1, DONE: 0, CANCELLED: 0 }, null]);
}));

test("the same caller asking for the same person is one request until it is dealt with", live(async () => {
  const ctx = await tenant();
  const send = (change) => ctx.voice("POST", "/voice/callbacks", { ...asked, ...change });
  const first = ok(await send({}), 201);
  const retry = ok(await send({}), 201);
  assert.deepStrictEqual([retry.id, retry.alreadyWaiting], [first.id, true]);
  // Rings again later, from the same phone written another way.
  const again = ok(await send({ callerPhone: "01711000001", requestedPerson: "rahman", callSessionId: "call-2", reason: "Still waiting" }), 201);
  assert.strictEqual(again.referenceNo, first.referenceNo);
  assert.match((await bells(ctx))[0].title, /^Asked again/);
  const other = ok(await send({ requestedPerson: "Karim" }), 201);
  const sameTime = await Promise.all([1, 2, 3].map(() => send({ requestedPerson: "Salma" })));
  assert.strictEqual(new Set(sameTime.map((res) => ok(res, 201).id)).size, 1);

  const { callbacks } = ok(await ctx.call("GET", "/voice/callbacks"));
  assert.deepStrictEqual(callbacks.map((c) => c.requestedPerson), ["Rahman", "Karim", "Salma"], "who waits longest comes first");
  assert.deepStrictEqual(callbacks[0].events.map((e) => [e.kind, e.note]), [["REQUESTED", ""], ["REPEATED", "Still waiting"]]);

  // Once dealt with, asking again is a new request, and the old one cannot be reopened next to it.
  ok(await ctx.act(other.id, "CANCELLED", "Wrong number"));
  const fresh = ok(await send({ requestedPerson: "Karim" }), 201);
  assert.notStrictEqual(fresh.id, other.id);
  const reopen = await ctx.act(other.id, "REOPENED");
  assert.deepStrictEqual([reopen.status, /newer request/.test(reopen.error)], [409, true]);

  const found = async (search) => ok(await ctx.call("GET", `/voice/callbacks?search=${encodeURIComponent(search)}`)).callbacks.length;
  assert.deepStrictEqual([await found("+880 1711-000001"), await found("salma"), await found(first.referenceNo), await found("nobody")], [4, 1, 1, 0]);
}));

test("only the assistant leaves requests, only permitted staff of the institution see them", live(async () => {
  const ctx = await tenant();
  const elsewhere = await tenant();
  const { id } = ok(await ctx.voice("POST", "/voice/callbacks", asked), 201);
  assert.strictEqual((await ctx.call("POST", "/voice/callbacks", asked)).status, 403);
  assert.strictEqual((await ctx.voice("GET", "/voice/callbacks")).status, 403, "the service token cannot read callers' numbers");
  assert.strictEqual((await ctx.voice("POST", `/voice/callbacks/${id}/actions`, { action: "DONE" })).status, 403);
  for (const role of ["TEACHER", "STUDENT", "GUARDIAN"]) {
    assert.strictEqual((await ctx.call("GET", "/voice/callbacks", undefined, role)).status, 403, role);
    assert.strictEqual((await ctx.act(id, "DONE", "", role)).status, 403, role);
  }
  assert.strictEqual(ok(await elsewhere.call("GET", "/voice/callbacks")).callbacks.length, 0);
  assert.strictEqual((await elsewhere.act(id, "DONE")).status, 404);

  for (const bad of [{ callerPhone: "" }, { callerPhone: "anonymous" }, { requestedPerson: " " }, { reason: "x".repeat(1001) }]) {
    assert.strictEqual((await ctx.voice("POST", "/voice/callbacks", { ...asked, ...bad })).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.strictEqual((await ctx.voice("POST", "/voice/callbacks", asked, `test-missing-${Date.now()}`)).status, 404);
  await postgresService.query("UPDATE erp_tenant_modules SET status = 'SUSPENDED' WHERE tenant_id = $1 AND module_id = 'voice-ai'", [elsewhere.institution]);
  assert.strictEqual((await elsewhere.voice("POST", "/voice/callbacks", asked)).status, 409);
}));

test("complaints from the same call are shown with the request", live(async () => {
  const ctx = await tenant();
  const filed = ok(await ctx.voice("POST", "/objections", { category: "FEE_DISPUTE", severity: "HIGH", title: "Voice call: fee", description: "Charged twice", callSessionId: "call-1" }), 201);
  ok(await ctx.voice("POST", "/voice/callbacks", asked), 201);
  ok(await ctx.voice("POST", "/voice/callbacks", { ...asked, requestedPerson: "Karim", callSessionId: "call-9" }), 201);
  const { callbacks } = ok(await ctx.call("GET", "/voice/callbacks"));
  assert.deepStrictEqual(callbacks.map((c) => c.cases.map((item) => item.referenceNo)), [[filed.referenceNo], []]);
}));
