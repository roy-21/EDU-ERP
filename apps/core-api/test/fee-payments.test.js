// Needs PostgreSQL. A guardian pays the child's tuition invoice online with bKash: part or all of it,
// resume, cancel, a tab closed after paying, and an invoice cancelled meanwhile (review, not paid twice).
// Uses the local fake bKash, so a pass shows how our code behaves; it does not show that the real
// bKash accepts our requests.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const jwt = require("jsonwebtoken");
const { createApp } = require("../dist/app");
const { config } = require("../dist/config/environment");
const { postgresService } = require("../dist/database/postgres");
const { feePaymentsService } = require("../dist/modules/finance/finance-online.service");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");
const { startFakeBkash } = require("./fake-gateways");

let server;
let baseUrl;
let bkash;
const clients = [];
const ENV_KEYS = ["HOSTEL_SECRET_KEY", "BKASH_ALLOW_TEST_BASE_URL", "API_PUBLIC_URL", "APP_PUBLIC_URL", "HOSTEL_ALLOW_BKASH_PRODUCTION"];
const savedEnv = {};
const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

test.before(async () => {
  ENV_KEYS.forEach((key) => { savedEnv[key] = process.env[key]; delete process.env[key]; });
  await postgresService.initialize();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  bkash = await startFakeBkash();
  Object.assign(process.env, {
    HOSTEL_SECRET_KEY: "test-key-test-key-test-key-test-key-123",
    BKASH_ALLOW_TEST_BASE_URL: "true",
    API_PUBLIC_URL: `http://127.0.0.1:${server.address().port}`,
    APP_PUBLIC_URL: "http://app.test",
  });
});

test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await bkash?.close();
  await new Promise((resolve) => server.close(resolve));
  ENV_KEYS.forEach((key) => { if (savedEnv[key] === undefined) delete process.env[key]; else process.env[key] = savedEnv[key]; });
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 200) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};
const get = async (url) => {
  const res = await fetch(url, { redirect: "manual" });
  return { status: res.status, location: res.headers.get("location") || "" };
};
const publicResult = async (secret) => {
  const res = await fetch(`${baseUrl}/public/finance/payment/${secret}`);
  const json = await res.json();
  return { status: res.status, data: json.data, error: json.error };
};

// What the payer's browser does: to bKash, an answer there, and back through our callback.
const goThrough = async (checkoutUrl, action) => {
  const atBkash = await get(`${checkoutUrl}?action=${action}`);
  assert.strictEqual(atBkash.status, 302);
  const back = await get(atBkash.location);
  assert.strictEqual(back.status, 302);
  assert.ok(back.location.startsWith("http://app.test/payment/fees/"), back.location);
  return back.location.split("/").pop();
};

const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "General" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "Secondary", departmentId: dept.id, termCount: 10, termLabel: "Class" }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: shift(today(), -60), endsOn: shift(today(), 120), isCurrent: true }), 201);
  const a = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 7, name: "A", capacity: 40 }), 201);
  const rina = ok(await ctx.call("POST", "/students", { fullName: "Rina Das", programId: program.id, sectionId: a.id, guardian: { name: "Mina Das", email: `mina${x.toLowerCase()}@example.com`, relationship: "Mother" } }), 201);
  const bilkis = ok(await ctx.call("POST", "/students", { fullName: "Bilkis Ara", programId: program.id, sectionId: a.id, guardian: { name: "Rahim Uddin", email: `rahim${x.toLowerCase()}@example.com`, relationship: "Father" } }), 201);
  for (const s of [rina, bilkis]) await ctx.call("POST", `/students/${s.id}/guardian-account`);
  const guardianId = (await postgresService.query("SELECT guardian_user_id FROM erp_guardian_links WHERE institution_id = $1 AND student_id = $2", [ctx.institution, rina.studentNo])).rows[0].guardian_user_id;
  await postgresService.query("UPDATE erp_users SET must_change_password = FALSE, password_changed_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [guardianId]);
  const token = jwt.sign({ userId: guardianId, institutionId: ctx.institution, role: "GUARDIAN", email: "g@example.com" }, config.jwtSecret);
  const mina = async (method, path, body) => {
    const res = await fetch(`${baseUrl}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    return { status: res.status, data: json.data, error: json.error };
  };
  const invoice = async (student, title, total) => ok(await ctx.call("POST", "/finance/invoices", {
    studentId: student.id, title, dueDate: shift(today(), 20), items: [{ description: title, amount: total }] }), 201);
  return { ctx, rina, bilkis, mina, guardianId, invoice };
};

test("fees paid online with bKash by a guardian: part payment, resume, cancel, a closed tab, and a cancelled invoice", live(async () => {
  const { ctx, rina, bilkis, mina, guardianId, invoice } = await school();
  const term = await invoice(rina, "Term 1 Tuition", 5000);
  const other = await invoice(bilkis, "Term 1 Tuition", 5000);
  const pay = (inv, body = {}, student = rina.studentNo) => mina("POST", `/portal/fees/invoices/${inv.id}/pay?student=${student}`, body);

  // Not set up yet: the portal says so and refuses.
  assert.strictEqual(ok(await mina("GET", "/portal/fees")).online.bkash, false);
  assert.strictEqual((await pay(term)).status, 409);
  ok(await ctx.call("PUT", "/finance/bkash/config", { environment: "sandbox", enabled: true, apiBaseUrl: bkash.baseUrl, ...bkash.state.credentials }));
  assert.deepStrictEqual(ok(await mina("GET", "/portal/fees")).online, { bkash: true, sandbox: true, minAmount: 1 });

  // Someone else's invoice, or a child not theirs, is refused.
  assert.strictEqual((await pay(other)).status, 404, "not Rina's invoice");
  assert.strictEqual((await pay(other, {}, bilkis.studentNo)).status, 404, "not their child");
  assert.strictEqual((await pay(term, { amount: 6000 })).status, 400, "more than owed");
  assert.strictEqual((await pay(term, { amount: 0.5 })).status, 400);

  // Part of it: 2000 now. Opening it again continues the same checkout; another amount waits.
  const started = ok(await pay(term, { amount: 2000 }));
  assert.strictEqual(started.amount, 2000);
  assert.strictEqual(ok(await pay(term, { amount: 2000 })).checkoutUrl, started.checkoutUrl);
  assert.strictEqual((await pay(term, { amount: 3000 })).status, 409, "one checkout at a time");
  const secret = await goThrough(started.checkoutUrl, "success");
  const result = ok(await publicResult(secret));
  assert.deepStrictEqual([result.status, result.amount, result.studentName, result.invoiceTitle], ["Completed", 2000, "Rina Das", "Term 1 Tuition"]);
  assert.match(result.receiptNumber, /^FRC-\d{6}-\d{6}$/);
  assert.ok(result.trxId);
  const fees = ok(await mina("GET", "/portal/fees"));
  assert.deepStrictEqual([fees.invoices[0].paidAmount, fees.invoices[0].outstanding, fees.invoices[0].state], [2000, 3000, "PARTIAL"]);
  assert.deepStrictEqual(fees.payments.map((p) => [p.method, p.reference, p.receiptNumber]), [["BKASH", result.trxId, result.receiptNumber]]);
  assert.deepStrictEqual(fees.onlinePayments.map((p) => [p.status, p.payerName, p.payerRole]), [["Completed", "Mina Das", "GUARDIAN"]]);
  const notice = ok(await mina("GET", "/notifications")).items.find((n) => n.kind === "PAYMENT");
  assert.strictEqual(notice.title, "Payment received: BDT 2000 for Rina Das");
  // A replayed callback records nothing more.
  assert.strictEqual((await get(`${baseUrl}/public/finance/bkash/callback/${secret}?paymentID=x&status=success`)).status, 302);
  const count = async () => Number((await postgresService.query("SELECT COUNT(*) FROM fin_payments WHERE invoice_id = $1", [term.id])).rows[0].count);
  assert.strictEqual(await count(), 1);
  assert.strictEqual((await publicResult("not-a-real-secret")).status, 404);

  // Cancelled at bKash: still owed.
  const cancelled = await goThrough(ok(await pay(term)).checkoutUrl, "cancel");
  assert.strictEqual(ok(await publicResult(cancelled)).status, "Cancelled");
  assert.strictEqual(ok(await mina("GET", "/portal/fees")).invoices[0].outstanding, 3000);

  // Paid at bKash, but the tab was closed: the finance job finds it and records it.
  const abandoned = ok(await pay(term));
  assert.strictEqual(abandoned.amount, 3000, "the rest by default");
  const paymentId = abandoned.checkoutUrl.split("/").pop();
  bkash.approve(paymentId);
  await postgresService.query("UPDATE fin_online_payments SET next_check_at = NOW() - INTERVAL '1 minute' WHERE gateway_payment_id = $1", [paymentId]);
  assert.strictEqual(await feePaymentsService.reconcileOpen(ctx.institution), 1);
  const after = ok(await mina("GET", "/portal/fees")).invoices[0];
  assert.deepStrictEqual([after.outstanding, after.state], [0, "PAID"]);
  assert.strictEqual(await count(), 2);
  assert.strictEqual((await pay(term)).status, 409, "nothing left to pay");

  // The office cancels the invoice while its payment is open: review, nothing recorded.
  const lab = await invoice(rina, "Lab Fee", 800);
  const racing = ok(await pay(lab));
  ok(await ctx.call("POST", `/finance/invoices/${lab.id}/cancel`, { reason: "Billed by mistake" }));
  const reviewed = await goThrough(racing.checkoutUrl, "success");
  const review = ok(await publicResult(reviewed));
  assert.strictEqual(review.status, "Review");
  assert.match(review.message, /accounts office is checking/);
  assert.strictEqual(Number((await postgresService.query("SELECT COUNT(*) FROM fin_payments WHERE invoice_id = $1", [lab.id])).rows[0].count), 0);

  // The accounts office sees every online payment, with the reason a payment needs review.
  const office = ok(await ctx.call("GET", "/finance/online-payments"));
  assert.deepStrictEqual(office.payments.map((p) => p.status).sort(), ["Cancelled", "Completed", "Completed", "Review"]);
  assert.match(office.payments.find((p) => p.status === "Review").reviewReason, /cancelled meanwhile/);
  const audit = (await postgresService.query("SELECT COUNT(*) FROM erp_audit_log WHERE institution_id = $1 AND action = 'finance.payment.online'", [ctx.institution])).rows[0].count;
  assert.strictEqual(Number(audit), 2);
  assert.ok(guardianId);
}));
