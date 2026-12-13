// Needs PostgreSQL. Library fines paid online with bKash, return receipts, and the "last day to
// collect" reminder. Uses the local fake bKash, so a pass shows how our code behaves; it does not
// show that the real bKash accepts our requests (see the hostel online payment test).
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { runLibraryJobs } = require("../dist/modules/library/library.scheduler");
const { createClient, ensureUser, live, removeInstitutions } = require("./hostel-helpers");
const { startFakeBkash } = require("./fake-gateways");

let server;
let baseUrl;
let bkash;
const clients = [];
const ENV_KEYS = ["HOSTEL_SECRET_KEY", "BKASH_ALLOW_TEST_BASE_URL", "EMAIL_USER", "EMAIL_PASS", "TO_EMAIL", "EMAIL_SMTP_HOST", "API_PUBLIC_URL", "APP_PUBLIC_URL",
  "HOSTEL_ALLOW_BKASH_PRODUCTION", "HOSTEL_SMS_API_URL"];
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
const get = async (url, { auth } = {}) => {
  const res = await fetch(url, { redirect: "manual", headers: auth ? { Authorization: `Bearer ${auth}` } : {} });
  return { status: res.status, location: res.headers.get("location") || "", type: res.headers.get("content-type") || "", buffer: Buffer.from(await res.arrayBuffer()) };
};

const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "Science" }), 201);
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "BSc", departmentId: dept.id, termCount: 8 }), 201);
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: shift(today(), -30), endsOn: shift(today(), 150), isCurrent: true }), 201);
  const section = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 1, name: "A", capacity: 40 }), 201);
  const admit = async (name) => ok(await ctx.call("POST", "/students", { fullName: name, email: `${name.split(" ")[0].toLowerCase()}${x}@example.com`, programId: program.id, sectionId: section.id }), 201);
  const s1 = await admit("Arif Hasan");
  const s2 = await admit("Mitu Akter");
  const studentUser = await ensureUser("STUDENT", ctx.institution);
  const studentIs = (student) => postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2, full_name = $3 WHERE id = $1", [studentUser, student.studentNo, student.fullName]);
  await studentIs(s1);
  // A returned loan, `late` days late, at 5 a day.
  const lateLoan = async (student, title, late) => {
    const book = ok(await ctx.call("POST", "/library/books", { title, totalCopies: 1 }), 201);
    const loan = ok(await ctx.call("POST", "/library/loans", { bookId: book.id, borrowerType: "STUDENT", borrower: student.studentNo }), 201);
    await postgresService.query("UPDATE lib_loans SET issued_on = $2, due_on = $3 WHERE id = $1", [loan.id, shift(today(), -14 - late), shift(today(), -late)]);
    return { book, loan: ok(await ctx.call("POST", `/library/loans/${loan.id}/return`, {})) };
  };
  ok(await ctx.call("PUT", "/library/settings", { finePerDay: 5 }));
  return { ctx, s1, s2, studentIs, lateLoan, me: (m, p, b) => ctx.call(m, p, b, "STUDENT") };
};

const fineOf = async (loanId) => (await postgresService.query("SELECT fine_status FROM lib_loans WHERE id = $1", [loanId])).rows[0].fine_status;
const enableBkash = (ctx) => ctx.call("PUT", "/library/bkash/config", { environment: "sandbox", enabled: true, apiBaseUrl: bkash.baseUrl, ...bkash.state.credentials });

// What the reader's browser does: to bKash, an answer there, and back through our callback.
const goThrough = async (checkoutUrl, action) => {
  const atBkash = await get(`${checkoutUrl}?action=${action}`);
  assert.strictEqual(atBkash.status, 302);
  const back = await get(atBkash.location);
  assert.strictEqual(back.status, 302);
  assert.ok(back.location.startsWith("http://app.test/library/payment/"));
  return back.location.split("/").pop();
};

test("library fines paid online with bKash: checkout, callback, receipts, resume, cancel, an abandoned tab, a fine settled meanwhile", live(async () => {
  const { ctx, s1, s2, studentIs, lateLoan, me } = await school();
  const { loan } = await lateLoan(s1, "Data Structures", 3);
  assert.deepStrictEqual([loan.fineAmount, loan.fineStatus, loan.lateDays], [15, "DUE", 3]);

  // Return receipt: for staff, and for the reader's own loan only.
  const token = (role) => require("./hostel-helpers").tokenFor(role, ctx.institution);
  const staffPdf = await get(`${baseUrl}/library/loans/${loan.id}/receipt.pdf`, { auth: await token("ADMIN") });
  assert.deepStrictEqual([staffPdf.status, staffPdf.type, staffPdf.buffer.subarray(0, 5).toString()], [200, "application/pdf", "%PDF-"]);
  assert.strictEqual((await get(`${baseUrl}/portal/library/loans/${loan.id}/receipt.pdf`, { auth: await token("STUDENT") })).status, 200);
  await studentIs(s2);
  assert.strictEqual((await get(`${baseUrl}/portal/library/loans/${loan.id}/receipt.pdf`, { auth: await token("STUDENT") })).status, 404, "not someone else's");
  await studentIs(s1);
  const outBook = ok(await ctx.call("POST", "/library/books", { title: "Still Out", totalCopies: 1 }), 201);
  const outLoan = ok(await ctx.call("POST", "/library/loans", { bookId: outBook.id, borrowerType: "STUDENT", borrower: s2.studentNo }), 201);
  assert.strictEqual((await ctx.call("GET", `/library/loans/${outLoan.id}/receipt.pdf`)).status, 409, "no receipt before the return");

  // Not set up yet: no online payment.
  assert.strictEqual(ok(await me("GET", "/portal/library/overview")).online.bkash, false);
  assert.strictEqual((await me("POST", "/portal/library/fines/pay", {})).status, 409);
  assert.strictEqual((await ctx.call("GET", "/library/bkash/config", undefined, "TEACHER")).status, 403, "only library approvers touch the bKash account");
  ok(await enableBkash(ctx));
  assert.deepStrictEqual(ok(await me("GET", "/portal/library/overview")).online, { bkash: true, sandbox: true, minAmount: 1 });

  // Pay: opening it twice continues the same checkout.
  const started = ok(await me("POST", "/portal/library/fines/pay", {}));
  assert.strictEqual(started.amount, 15);
  assert.strictEqual(ok(await me("POST", "/portal/library/fines/pay", {})).checkoutUrl, started.checkoutUrl, "resumed, not a second payment");
  const secret = await goThrough(started.checkoutUrl, "success");
  const result = ok(await (async () => { const r = await fetch(`${baseUrl}/public/library/payment/${secret}`); const j = await r.json(); return { status: r.status, data: j.data, error: j.error }; })());
  assert.deepStrictEqual([result.status, result.amount, result.fines.map((f) => f.title)], ["Completed", 15, ["Data Structures"]]);
  assert.match(result.receiptNo, /^LF-\d{4}-[A-Z2-9]{6}$/);
  assert.ok(result.trxId);
  const paid = ok(await ctx.call("GET", `/library/loans?search=${s1.studentNo}&state=SETTLED`));
  assert.deepStrictEqual(paid.map((l) => [l.id, l.fineStatus]), [[loan.id, "PAID"]]);
  assert.strictEqual((await postgresService.query("SELECT fine_payment_ref FROM lib_loans WHERE id = $1", [loan.id])).rows[0].fine_payment_ref, result.trxId);
  const overview = ok(await me("GET", "/portal/library/overview"));
  assert.deepStrictEqual([overview.finesDue, overview.stats.finesPaid], [0, 15]);
  const fineReceipt = await get(`${baseUrl}/public/library/payment/${secret}/receipt.pdf`);
  assert.deepStrictEqual([fineReceipt.status, fineReceipt.buffer.subarray(0, 5).toString()], [200, "%PDF-"]);
  const mine = ok(await me("GET", "/portal/library/payments"));
  assert.deepStrictEqual(mine.map((p) => [p.status, p.receiptNo]), [["Completed", result.receiptNo]]);
  assert.strictEqual((await get(`${baseUrl}/portal/library/payments/${mine[0].id}/receipt.pdf`, { auth: await token("STUDENT") })).status, 200);
  assert.strictEqual((await me("POST", "/portal/library/fines/pay", {})).status, 409, "nothing left to pay");
  assert.strictEqual((await get(`${baseUrl}/public/library/bkash/callback/${secret}?paymentID=x&status=success`)).status, 302, "a replayed callback changes nothing");

  // Cancelled at bKash: the fine stays unpaid.
  const second = (await lateLoan(s1, "Operating Systems", 2)).loan;
  const cancelled = await goThrough(ok(await me("POST", "/portal/library/fines/pay", { loanIds: [second.id] })).checkoutUrl, "cancel");
  assert.strictEqual(ok(await (async () => { const r = await fetch(`${baseUrl}/public/library/payment/${cancelled}`); const j = await r.json(); return { status: r.status, data: j.data }; })()).status, "Cancelled");
  assert.strictEqual((await fineOf(second.id)), "DUE");

  // The reader approves at bKash but closes the tab: the library jobs find it and settle it.
  const abandoned = ok(await me("POST", "/portal/library/fines/pay", { loanIds: [second.id] }));
  const paymentId = abandoned.checkoutUrl.split("/").pop();
  bkash.approve(paymentId);
  await postgresService.query("UPDATE lib_fine_payments SET next_check_at = NOW() - INTERVAL '1 minute' WHERE gateway_payment_id = $1", [paymentId]);
  assert.strictEqual((await runLibraryJobs(ctx.institution)).paymentsChecked, 1);
  assert.strictEqual((await fineOf(second.id)), "PAID");

  // The desk waives a fine while its online payment is open: the payment goes to review, not paid twice.
  const third = (await lateLoan(s1, "Compilers", 1)).loan;
  const racing = ok(await me("POST", "/portal/library/fines/pay", { loanIds: [third.id] }));
  ok(await ctx.call("POST", `/library/loans/${third.id}/fine`, { action: "WAIVED", note: "First time" }));
  const reviewed = await goThrough(racing.checkoutUrl, "success");
  const review = ok(await (async () => { const r = await fetch(`${baseUrl}/public/library/payment/${reviewed}`); const j = await r.json(); return { status: r.status, data: j.data }; })());
  assert.strictEqual(review.status, "Review");
  assert.strictEqual((await fineOf(third.id)), "WAIVED");
  const staffList = ok(await ctx.call("GET", "/library/online-payments"));
  assert.deepStrictEqual(staffList.payments.map((p) => p.status).sort(), ["Cancelled", "Completed", "Completed", "Review"]);
  assert.ok(staffList.payments.find((p) => p.status === "Review").reviewReason.includes("settled another way"));
  assert.strictEqual((await me("POST", "/portal/library/fines/pay", { loanIds: [loan.id] })).status, 409, "a paid fine cannot be paid again");
}));

test("library reminders: on the last day to collect, the reader is reminded once", live(async () => {
  const { ctx, s1 } = await school();
  const book = ok(await ctx.call("POST", "/library/books", { title: "Last Day Book", totalCopies: 1 }), 201);
  const hold = ok(await ctx.call("POST", "/library/holds", { bookId: book.id, borrowerType: "STUDENT", borrower: s1.studentNo }), 201);
  assert.strictEqual(hold.status, "READY");
  await runLibraryJobs(ctx.institution);
  assert.strictEqual((await postgresService.query("SELECT last_day_notified FROM lib_holds WHERE id = $1", [hold.id])).rows[0].last_day_notified, false, "not yet the last day");
  await postgresService.query("UPDATE lib_holds SET ready_until = $2 WHERE id = $1", [hold.id, today()]);
  await runLibraryJobs(ctx.institution);
  assert.strictEqual((await postgresService.query("SELECT last_day_notified FROM lib_holds WHERE id = $1", [hold.id])).rows[0].last_day_notified, true);
  const ticket = ok(await ctx.call("GET", `/library/tickets/${hold.ticketNo}`));
  assert.strictEqual(ticket.stage, "COLLECT", "the last day still counts");
}));
