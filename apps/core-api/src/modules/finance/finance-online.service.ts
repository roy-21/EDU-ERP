import { registerJob, runTracked } from "../monitoring/recorder";
import { randomBytes } from "crypto";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { GatewayAnswer, GatewayUnavailable, bkashApi, bkashConfig } from "../hostel/hostel-bkash.client";
import { apiUrl, appUrl, hashSecret, isSecretShaped, newSecret } from "../hostel/hostel-payment-links";
import { HostelError, newId, toIso, toMoney } from "../hostel/hostel.common";
import { nextNumber } from "../hostel/hostel-billing.service";
import { Actor, audit } from "../identity/identity.service";
import { deliverMessage, recipientsByUserIds } from "../applications/applications-notify.service";
import { notificationService } from "../notifications/notifications.service";
import { amount as moneyInput, fail, todayBd } from "../academics/academics.common";

// Tuition and fees paid online with bKash by a guardian or the student, through the institution's
// bKash account (the same one hostel rent and library fines use). One checkout pays one invoice:
// the whole balance or part of it. The browser's word is never trusted: bKash is always asked, and
// only when it says the money moved (with the amount, reference and invoice checked again) is a
// normal BKASH receipt written to fin_payments. Checkouts whose browser never came back are checked
// by the finance job.

const PROVIDER = "bKash";
const SUCCESS_CODE = "0000";
const HOLD_MINUTES = 15;
const RECHECK_MINUTES = 5;
const GIVE_UP_HOURS = 48;
const ABANDONED_CREATE_MINUTES = 60;
const NOT_FINAL_CODES = new Set(["2054", "2056"]);
const MIN_AMOUNT = 1;

const toCents = (value: number) => Math.round(value * 100);
const isCompleted = (answer: GatewayAnswer) => answer.transactionStatus === "Completed" && (!answer.statusCode || answer.statusCode === SUCCESS_CODE);
const gateway = (institutionId: string): Actor => ({ institutionId, userId: "system", email: "bKash gateway", role: "SYSTEM", permissions: [] });
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const code = (n: number) => [...randomBytes(n)].map((b) => LETTERS[b % LETTERS.length]).join("");

export type FeePayer = { userId: string; role: string; name: string };

const ask = async (call: () => Promise<GatewayAnswer>): Promise<GatewayAnswer | null> => {
  try {
    return await call();
  } catch (err) {
    if (err instanceof GatewayUnavailable) return null;
    throw err;
  }
};

const updateStatus = (tx: PoolClient, id: string, status: string, answer: GatewayAnswer | null, reason = "") =>
  tx.query(
    `UPDATE fin_online_payments SET status = $2, status_code = COALESCE($3, status_code), status_message = COALESCE($4, status_message),
       review_reason = $5, updated_at = NOW() WHERE id = $1`,
    [id, status, answer?.statusCode ?? null, answer ? answer.statusMessage.slice(0, 500) : null, reason]);

// Why bKash's answer cannot be accepted automatically, or null when everything matches.
const findProblem = async (tx: PoolClient, row: any, answer: GatewayAnswer): Promise<string | null> => {
  if (!answer.trxId) return "bKash reported completion without a transaction ID.";
  if (answer.paymentId && answer.paymentId !== row.gateway_payment_id) return "The payment ID does not match.";
  if (answer.amount === "" || toCents(Number(answer.amount)) !== toCents(toMoney(row.amount))) {
    return `bKash reported ${answer.amount || "no amount"}, but ${toMoney(row.amount)} was requested.`;
  }
  if (answer.currency && answer.currency !== "BDT") return `The currency is ${answer.currency}.`;
  if (answer.merchantInvoiceNumber && answer.merchantInvoiceNumber !== row.merchant_invoice_number) return "The payment reference does not match.";
  const used = await tx.query("SELECT id FROM fin_online_payments WHERE provider = $1 AND trx_id = $2 AND id <> $3", [PROVIDER, answer.trxId, row.id]);
  if (used.rows[0]) return `Transaction ${answer.trxId} was already used on another payment.`;
  const recorded = await tx.query("SELECT 1 FROM fin_payments WHERE institution_id = $1 AND LOWER(reference) = LOWER($2) AND status = 'CONFIRMED'", [row.institution_id, answer.trxId]);
  if (recorded.rows[0]) return `Transaction ${answer.trxId} is already recorded as a payment.`;
  await tx.query("SELECT id FROM fin_invoices WHERE id = $1 FOR UPDATE", [row.invoice_id]);
  const invoice = (await tx.query("SELECT * FROM fin_invoice_balances WHERE id = $1", [row.invoice_id])).rows[0];
  if (!invoice) return "The invoice no longer exists.";
  if (invoice.status === "CANCELLED") return "The invoice was cancelled meanwhile. A refund may be needed.";
  if (toCents(toMoney(invoice.outstanding_amount)) < toCents(toMoney(row.amount))) {
    return `The invoice now owes ${Math.max(0, toMoney(invoice.outstanding_amount))}, less than the ${toMoney(row.amount)} paid. A refund may be needed.`;
  }
  return null;
};

type Effect = { type: "paid"; receiptNumber: string } | { type: "failed" } | { type: "review"; reason: string } | { type: "none" };

const finalize = async (tx: PoolClient, row: any, answer: GatewayAnswer): Promise<Effect> => {
  const problem = await findProblem(tx, row, answer);
  if (problem) {
    await updateStatus(tx, row.id, "Review", answer, problem);
    await audit(tx, gateway(row.institution_id), "finance.payment.online_review", "online_payment", row.id, `bKash payment ${row.merchant_invoice_number} needs review: ${problem}`);
    return { type: "review", reason: problem };
  }
  const paidOn = todayBd();
  const paymentId = newId();
  const receiptNumber = await nextNumber(tx, "FRC", "fin_receipt_number_seq", paidOn);
  const invoice = (await tx.query("SELECT invoice_number, student_no FROM fin_invoices WHERE id = $1", [row.invoice_id])).rows[0];
  await tx.query(
    `INSERT INTO fin_payments (id, institution_id, invoice_id, amount, paid_on, method, reference, receipt_number, notes, idempotency_key, recorded_by)
     VALUES ($1, $2, $3, $4, $5, 'BKASH', $6, $7, $8, $9, 'bKash (online)')`,
    [paymentId, row.institution_id, row.invoice_id, toMoney(row.amount), paidOn, answer.trxId, receiptNumber,
      `Paid online with bKash by ${row.payer_name || "the payer"}${row.payer_role ? ` (${row.payer_role.toLowerCase()})` : ""}.`, `bkash:${row.id}`]);
  await tx.query(
    `UPDATE fin_online_payments SET status = 'Completed', trx_id = $2, payment_id = $3, receipt_number = $4, completed_at = NOW(),
       status_code = $5, status_message = $6, updated_at = NOW() WHERE id = $1`,
    [row.id, answer.trxId, paymentId, receiptNumber, answer.statusCode || SUCCESS_CODE, answer.statusMessage.slice(0, 500)]);
  await audit(tx, gateway(row.institution_id), "finance.payment.online", "payment", paymentId,
    `${row.payer_name || "Payer"} paid ${toMoney(row.amount)} for ${invoice.student_no} on ${invoice.invoice_number} with bKash (transaction ${answer.trxId}, receipt ${receiptNumber}).`);
  return { type: "paid", receiptNumber };
};

// Tells the payer, in the app and by email. A failed message never undoes the payment.
const announce = async (row: any, effect: Effect) => {
  if (effect.type !== "paid" || !row.payer_user_id) return;
  try {
    const invoice = (await postgresService.query("SELECT invoice_number, title FROM fin_invoices WHERE id = $1", [row.invoice_id])).rows[0];
    const brand = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [row.institution_id])).rows[0]?.name || "CERIMS";
    const title = `Payment received: BDT ${toMoney(row.amount)} for ${row.student_name}`;
    const body = `BDT ${toMoney(row.amount)} paid with bKash for ${invoice.title} (${invoice.invoice_number}). Receipt ${effect.receiptNumber}.`;
    await notificationService.send([{
      institutionId: row.institution_id, userId: row.payer_user_id, kind: "PAYMENT", refKey: `fee-payment:${row.id}`, studentNo: row.student_no,
      title, body, link: `/portal?student=${encodeURIComponent(row.student_no)}`, data: { receiptNumber: effect.receiptNumber, invoiceId: row.invoice_id },
    }]);
    const [person] = await recipientsByUserIds(row.institution_id, [row.payer_user_id]);
    if (person) {
      await deliverMessage(row.institution_id, person, {
        kind: "FEE_PAID", sentBy: "Finance", brand, subject: `Receipt ${effect.receiptNumber}: fee paid`, title,
        body: `Hello ${person.name || ""},\n\n${body}\n\nThank you.`,
        rows: [["Student", `${row.student_name} (${row.student_no})`], ["Invoice", `${invoice.invoice_number} · ${invoice.title}`], ["Amount", `BDT ${toMoney(row.amount)}`], ["Receipt", effect.receiptNumber]],
        path: "/portal",
      });
    }
  } catch (err: any) {
    console.warn("[Finance] online payment message:", err.message);
  }
};

// The only place an online payment changes the books. The row lock is held through the bKash call,
// so repeated callbacks wait here and then see the final status.
const settle = async (id: string, signal: "success" | "failure" | "cancel" | "reconcile") => {
  const outcome = await postgresService.transaction(async (tx) => {
    const row = (await tx.query("SELECT * FROM fin_online_payments WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!row || row.status !== "Initiated") return { row, effect: { type: "none" } as Effect };
    const query = () => ask(() => bkashApi.queryPayment(row.institution_id, row.gateway_payment_id));
    const execute = () => ask(() => bkashApi.executePayment(row.institution_id, row.gateway_payment_id));
    const later = async () => {
      await tx.query("UPDATE fin_online_payments SET next_check_at = NOW() + ($2 || ' minutes')::interval, updated_at = NOW() WHERE id = $1", [id, String(RECHECK_MINUTES)]);
      return { row, effect: { type: "none" } as Effect };
    };

    if (signal === "failure" || signal === "cancel") {
      const status = await query();
      if (!status) return later();
      if (isCompleted(status)) return { row, effect: await finalize(tx, row, status) };
      await updateStatus(tx, id, signal === "cancel" ? "Cancelled" : "Failed", status);
      return { row, effect: { type: signal === "cancel" ? "none" : "failed" } as Effect };
    }
    if (signal === "reconcile") {
      const status = await query();
      if (status && isCompleted(status)) return { row, effect: await finalize(tx, row, status) };
    }
    const executed = await execute();
    if (executed && isCompleted(executed)) return { row, effect: await finalize(tx, row, executed) };
    // A failed or timed-out execute may still have taken the money, so the query decides.
    const status = signal === "reconcile" && !executed ? null : await query();
    if (status && isCompleted(status)) return { row, effect: await finalize(tx, row, status) };
    if (executed && !NOT_FINAL_CODES.has(executed.statusCode) && executed.statusCode !== SUCCESS_CODE) {
      await updateStatus(tx, id, "Failed", executed);
      return { row, effect: { type: "failed" } as Effect };
    }
    if (signal === "reconcile" && (Date.now() - new Date(row.created_at).getTime()) / 3_600_000 >= GIVE_UP_HOURS) {
      await updateStatus(tx, id, "Expired", status || executed);
      return { row, effect: { type: "none" } as Effect };
    }
    return later();
  });
  if (outcome.row) await announce(outcome.row, outcome.effect);
};

const byCallback = async (secret: string) => {
  if (!isSecretShaped(secret)) return null;
  return (await postgresService.query("SELECT * FROM fin_online_payments WHERE callback_hash = $1", [hashSecret(secret)])).rows[0] || null;
};

const paymentView = (row: any) => ({
  id: row.id, invoiceId: row.invoice_id, invoiceNumber: row.invoice_number || null, invoiceTitle: row.invoice_title || null,
  studentNo: row.student_no, studentName: row.student_name, payerName: row.payer_name, payerRole: row.payer_role,
  amount: toMoney(row.amount), status: row.status, receiptNumber: row.status === "Completed" ? row.receipt_number : null,
  trxId: row.status === "Completed" ? row.trx_id : "", environment: row.environment, statusMessage: row.status_message, reviewReason: row.review_reason,
  createdAt: toIso(row.created_at), completedAt: toIso(row.completed_at),
});
const VIEW_SELECT = `SELECT o.*, i.invoice_number, i.title AS invoice_title FROM fin_online_payments o JOIN fin_invoices i ON i.id = o.invoice_id`;

export const feePaymentsService = {
  async availability(institutionId: string) {
    const on = await bkashConfig.isAvailable(institutionId);
    return { bkash: on, sandbox: on && (await bkashConfig.environmentOf(institutionId)) === "sandbox", minAmount: MIN_AMOUNT };
  },

  // Starts a bKash payment of one of the student's invoices: the whole balance, or `amount` of it.
  async start(institutionId: string, payer: FeePayer, studentNo: string, invoiceId: string, rawAmount?: unknown) {
    if (!(await bkashConfig.isAvailable(institutionId))) fail(409, "Online payment is not set up here. Pay at the accounts office.");
    const secret = newSecret();
    const prepared = await postgresService.transaction(async (tx) => {
      const locked = (await tx.query(
        "SELECT id FROM fin_invoices WHERE institution_id = $1 AND id = $2 AND LOWER(student_no) = LOWER($3) FOR UPDATE", [institutionId, String(invoiceId), studentNo])).rows[0];
      if (!locked) throw new HostelError(404, "Invoice not found.");
      const invoice = (await tx.query("SELECT * FROM fin_invoice_balances WHERE id = $1", [locked.id])).rows[0];
      if (invoice.status === "CANCELLED") throw new HostelError(409, "This invoice is cancelled.");
      const outstanding = toMoney(invoice.outstanding_amount);
      if (outstanding <= 0) throw new HostelError(409, "This invoice is already paid.");
      const amount = rawAmount === undefined || rawAmount === null || rawAmount === "" ? outstanding : moneyInput(rawAmount, "Amount", MIN_AMOUNT);
      if (amount < MIN_AMOUNT) throw new HostelError(400, `Online payments start at BDT ${MIN_AMOUNT}. Pay this at the accounts office.`);
      if (toCents(amount) > toCents(outstanding)) throw new HostelError(400, `The amount is more than what is owed (${outstanding}).`);
      const open = await tx.query(
        `SELECT amount, checkout_url FROM fin_online_payments WHERE invoice_id = $1 AND status IN ('Created', 'Initiated')
           AND created_at > NOW() - ($2 || ' minutes')::interval`, [locked.id, String(HOLD_MINUTES)]);
      // Opening the same payment again continues it instead of starting a second one.
      const same = open.rows.find((row: any) => row.checkout_url && toCents(toMoney(row.amount)) === toCents(amount));
      if (same) return { resumeUrl: same.checkout_url as string, amount };
      if (open.rows.length) throw new HostelError(409, `A payment of this invoice is in progress. Finish it, or try again in ${HOLD_MINUTES} minutes.`);
      const id = newId();
      const merchantInvoiceNumber = `FEE-${code(10)}`;
      await tx.query(
        `INSERT INTO fin_online_payments (id, institution_id, invoice_id, student_no, student_name, payer_user_id, payer_role, payer_name, amount, environment, callback_hash, merchant_invoice_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [id, institutionId, locked.id, invoice.student_no, invoice.student_name, payer.userId, payer.role, payer.name.slice(0, 255), amount,
          await bkashConfig.environmentOf(institutionId), hashSecret(secret), merchantInvoiceNumber]);
      return { id, amount, merchantInvoiceNumber, studentNo: invoice.student_no as string };
    });
    if ("resumeUrl" in prepared) return { checkoutUrl: prepared.resumeUrl, amount: prepared.amount };

    const setFailed = (message: string, statusCode = "") =>
      postgresService.query("UPDATE fin_online_payments SET status = 'Failed', status_code = $2, status_message = $3, updated_at = NOW() WHERE id = $1",
        [prepared.id, statusCode, message.slice(0, 500)]);
    let answer: GatewayAnswer;
    try {
      answer = await bkashApi.createPayment(institutionId, {
        amount: prepared.amount, merchantInvoiceNumber: prepared.merchantInvoiceNumber, payerReference: prepared.studentNo,
        callbackURL: `${apiUrl()}/api/v1/public/finance/bkash/callback/${secret}`,
      });
    } catch (err: any) {
      // The payer was never sent to bKash, so no money can have moved.
      await setFailed(err.message);
      if (err instanceof GatewayUnavailable) throw new HostelError(503, "bKash is not reachable right now. Please try again.");
      throw err;
    }
    if (answer.statusCode !== SUCCESS_CODE || !answer.bkashUrl || !answer.paymentId) {
      await setFailed(answer.statusMessage || "bKash did not start the payment.", answer.statusCode);
      throw new HostelError(502, answer.statusMessage || "bKash could not start this payment. Please try again.");
    }
    await postgresService.query(
      `UPDATE fin_online_payments SET status = 'Initiated', gateway_payment_id = $2, checkout_url = $3, status_code = $4, status_message = $5,
         next_check_at = NOW() + ($6 || ' minutes')::interval, updated_at = NOW() WHERE id = $1`,
      [prepared.id, answer.paymentId, answer.bkashUrl, answer.statusCode, answer.statusMessage.slice(0, 500), String(RECHECK_MINUTES)]);
    return { checkoutUrl: answer.bkashUrl, amount: prepared.amount };
  },

  // bKash sends the browser back here. The secret in the address ties it to one checkout.
  async handleCallback(secret: string, query: { paymentID?: unknown; paymentId?: unknown; status?: unknown }) {
    const resultUrl = `${appUrl()}/payment/fees/${encodeURIComponent(secret)}`;
    const row = await byCallback(secret);
    if (!row) return resultUrl;
    if (String(query.paymentID ?? query.paymentId ?? "") !== row.gateway_payment_id) return resultUrl;
    await settle(row.id, query.status === "success" ? "success" : query.status === "cancel" ? "cancel" : "failure");
    return resultUrl;
  },

  // The result page: only what the payer needs.
  async result(secret: string) {
    const row = await byCallback(secret);
    if (!row) throw new HostelError(404, "Payment not found.");
    const [invoice, brand] = await Promise.all([
      postgresService.query("SELECT invoice_number, title FROM fin_invoices WHERE id = $1", [row.invoice_id]),
      postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [row.institution_id]),
    ]);
    return {
      status: row.status, amount: toMoney(row.amount), institution: brand.rows[0]?.name || "CERIMS", studentName: row.student_name, studentNo: row.student_no,
      invoiceNumber: invoice.rows[0]?.invoice_number || "", invoiceTitle: invoice.rows[0]?.title || "",
      receiptNumber: row.status === "Completed" ? row.receipt_number : "", trxId: row.status === "Completed" ? row.trx_id : "",
      message: row.status === "Failed" ? row.status_message : row.status === "Review" ? "The accounts office is checking this payment. You will hear from them." : "",
      portalPath: "/portal",
    };
  },

  // Online payments for one student, newest first (the portal).
  async ofStudent(institutionId: string, studentNo: string) {
    const { rows } = await postgresService.query(`${VIEW_SELECT} WHERE o.institution_id = $1 AND LOWER(o.student_no) = LOWER($2) ORDER BY o.created_at DESC LIMIT 50`,
      [institutionId, studentNo]);
    return rows.map(paymentView);
  },

  async list(institutionId: string, status?: string) {
    const { rows } = await postgresService.query(`${VIEW_SELECT} WHERE o.institution_id = $1 AND ($2 = '' OR o.status = $2) ORDER BY o.created_at DESC LIMIT 300`,
      [institutionId, status || ""]);
    return rows.map(paymentView);
  },

  // The accounts office asks bKash about a payment now, instead of waiting for the next check.
  async verifyNow(actor: Actor, id: string) {
    const row = (await postgresService.query("SELECT * FROM fin_online_payments WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
    if (!row) fail(404, "Payment not found.");
    if (row.status !== "Initiated") fail(409, `This payment is already ${String(row.status).toLowerCase()}.`);
    await settle(id, "reconcile");
    const after = (await postgresService.query(`${VIEW_SELECT} WHERE o.id = $1`, [id])).rows[0];
    await audit(postgresService, actor, "finance.payment.online_verify", "online_payment", id, `Checked an online fee payment with bKash: ${after.status}.`);
    return paymentView(after);
  },

  // Payments whose browser never came back, including a tab closed after the PIN.
  async reconcileOpen(institutionId: string | null = null) {
    await postgresService.query(
      `UPDATE fin_online_payments SET status = 'Expired', updated_at = NOW() WHERE status = 'Created' AND created_at < NOW() - ($1 || ' minutes')::interval
         AND (($2::text IS NULL AND institution_id NOT LIKE 'test-%') OR institution_id = $2)`, [String(ABANDONED_CREATE_MINUTES), institutionId]);
    const { rows } = await postgresService.query(
      `SELECT id FROM fin_online_payments WHERE status = 'Initiated' AND next_check_at <= NOW()
         AND (($1::text IS NULL AND institution_id NOT LIKE 'test-%') OR institution_id = $1) ORDER BY next_check_at LIMIT 100`, [institutionId]);
    let checked = 0;
    for (const { id } of rows) {
      try {
        await settle(id, "reconcile");
        checked += 1;
      } catch (err: any) {
        console.warn("[Finance] online payment check:", err.message);
      }
    }
    return checked;
  },
};

export const startFinanceScheduler = (): void => {
  registerJob("fee-payment-checks", "Finance: online payment checks", 120);
  const tick = async () => {
    if (!postgresService.isLive()) return;
    try {
      await runTracked("fee-payment-checks", () => feePaymentsService.reconcileOpen());
    } catch (err: any) {
      console.error("[Finance] online payment checks:", err?.message);
    }
  };
  setTimeout(tick, 15_000).unref();
  setInterval(tick, 2 * 60_000).unref();
};
