import { randomBytes } from "crypto";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { GatewayAnswer, GatewayUnavailable, bkashApi, bkashConfig } from "../hostel/hostel-bkash.client";
import { apiUrl, appUrl, hashSecret, isSecretShaped, newSecret } from "../hostel/hostel-payment-links";
import { HostelError, newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { deliverMessage } from "../applications/applications-notify.service";
import { fail } from "../academics/academics.common";
import { BorrowerType } from "./library.common";

// Paying library fines online with bKash, through the institution's bKash account (the same one
// hostel rent uses). The reader picks fines (or all of them), is sent to bKash, and comes back to a
// result page. The browser's word is never trusted: bKash is always asked, and the fines are marked
// paid only when it says the money moved, with the amount, the reference and the fines checked
// again. Payments whose browser never came back are checked by the library jobs.

const PROVIDER = "bKash";
const SUCCESS_CODE = "0000";
// While a checkout is open its fines are held, so two tabs cannot pay the same fine twice.
const HOLD_MINUTES = 15;
const RECHECK_MINUTES = 5;
const GIVE_UP_HOURS = 48;
const ABANDONED_CREATE_MINUTES = 60;
// These mean the payment may still finish: not approved yet, or already completed.
const NOT_FINAL_CODES = new Set(["2054", "2056"]);
const MIN_AMOUNT = 1;

const toCents = (value: number) => Math.round(value * 100);
const isCompleted = (answer: GatewayAnswer) => answer.transactionStatus === "Completed" && (!answer.statusCode || answer.statusCode === SUCCESS_CODE);
const gateway = (institutionId: string): Actor => ({ institutionId, userId: "system", email: "bKash gateway", role: "SYSTEM", permissions: [] });
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const code = (n: number) => [...randomBytes(n)].map((b) => LETTERS[b % LETTERS.length]).join("");

export type Payer = { type: BorrowerType; id: string };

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
    `UPDATE lib_fine_payments SET status = $2, status_code = COALESCE($3, status_code), status_message = COALESCE($4, status_message),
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
  const used = await tx.query("SELECT id FROM lib_fine_payments WHERE provider = $1 AND trx_id = $2 AND id <> $3", [PROVIDER, answer.trxId, row.id]);
  if (used.rows[0]) return `Transaction ${answer.trxId} was already used on another payment.`;
  const { rows } = await tx.query("SELECT id, fine_status, fine_amount FROM lib_loans WHERE id = ANY($1) ORDER BY id FOR UPDATE", [row.loan_ids]);
  if (rows.length !== row.loan_ids.length) return "A fine in this payment no longer exists.";
  const settled = rows.filter((loan: any) => loan.fine_status !== "DUE");
  if (settled.length) return `${settled.length} of these fines were settled another way meanwhile. A refund may be needed.`;
  const owed = rows.reduce((sum: number, loan: any) => sum + toCents(toMoney(loan.fine_amount)), 0);
  if (owed !== toCents(toMoney(row.amount))) return `The fines now come to ${owed / 100}, but ${toMoney(row.amount)} was paid.`;
  return null;
};

type Effect = { type: "paid"; receiptNo: string } | { type: "failed" } | { type: "review"; reason: string } | { type: "none" };

const finalize = async (tx: PoolClient, row: any, answer: GatewayAnswer): Promise<Effect> => {
  const problem = await findProblem(tx, row, answer);
  if (problem) {
    await updateStatus(tx, row.id, "Review", answer, problem);
    await audit(tx, gateway(row.institution_id), "library.fine.online_review", "fine_payment", row.id, `bKash payment ${row.merchant_invoice_number} needs review: ${problem}`);
    return { type: "review", reason: problem };
  }
  const receiptNo = `LF-${new Date().getFullYear()}-${code(6)}`;
  await tx.query(
    `UPDATE lib_loans SET fine_status = 'PAID', fine_settled_by = 'bKash (online)', fine_note = $2, fine_paid_at = NOW(), fine_payment_ref = $3
     WHERE id = ANY($1)`,
    [row.loan_ids, `Paid online with bKash, transaction ${answer.trxId}, receipt ${receiptNo}.`, answer.trxId]);
  await tx.query(
    `UPDATE lib_fine_payments SET status = 'Completed', trx_id = $2, receipt_no = $3, completed_at = NOW(), status_code = $4, status_message = $5, updated_at = NOW()
     WHERE id = $1`,
    [row.id, answer.trxId, receiptNo, answer.statusCode || SUCCESS_CODE, answer.statusMessage.slice(0, 500)]);
  await audit(tx, gateway(row.institution_id), "library.fine.online_paid", "fine_payment", row.id,
    `${row.borrower_no} paid fines of ${toMoney(row.amount)} with bKash (transaction ${answer.trxId}, receipt ${receiptNo}).`);
  return { type: "paid", receiptNo };
};

// Tells the reader their fines are paid. A failed message never undoes the payment.
const announce = async (row: any, effect: Effect) => {
  if (effect.type !== "paid") return;
  try {
    const table = row.borrower_type === "STUDENT" ? "acad_students" : "acad_teachers";
    const person = (await postgresService.query(`SELECT email FROM ${table} WHERE id = $1`, [row.borrower_id])).rows[0];
    const brand = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [row.institution_id])).rows[0]?.name || "Library";
    const subject = `Library fine paid: ${effect.receiptNo}`;
    await deliverMessage(row.institution_id, { id: row.borrower_id, email: person?.email || "", name: row.borrower_name, phone: "" }, {
      kind: "LIBRARY_FINE_PAID", sentBy: "Library", brand, subject, title: subject,
      body: `Hello ${row.borrower_name},\n\nYour library fines of BDT ${toMoney(row.amount)} are paid with bKash. You can borrow again.`,
      rows: [["Receipt", effect.receiptNo], ["Amount", `BDT ${toMoney(row.amount)}`]], path: row.borrower_type === "STUDENT" ? "/portal" : "/admin/library/my",
    });
  } catch (err: any) {
    console.warn("[Library] fine payment message:", err.message);
  }
};

// The only place an online payment changes the fines. The row lock is held through the bKash call,
// so repeated callbacks wait here and then see the final status.
const settle = async (id: string, signal: "success" | "failure" | "cancel" | "reconcile") => {
  const outcome = await postgresService.transaction(async (tx) => {
    const row = (await tx.query("SELECT * FROM lib_fine_payments WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!row || row.status !== "Initiated") return { row, effect: { type: "none" } as Effect };
    const query = () => ask(() => bkashApi.queryPayment(row.institution_id, row.gateway_payment_id));
    const execute = () => ask(() => bkashApi.executePayment(row.institution_id, row.gateway_payment_id));
    const later = async () => {
      await tx.query("UPDATE lib_fine_payments SET next_check_at = NOW() + ($2 || ' minutes')::interval, updated_at = NOW() WHERE id = $1", [id, String(RECHECK_MINUTES)]);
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
  return (await postgresService.query("SELECT * FROM lib_fine_payments WHERE callback_hash = $1", [hashSecret(secret)])).rows[0] || null;
};

const paymentView = (row: any) => ({
  id: row.id, amount: toMoney(row.amount), status: row.status, receiptNo: row.receipt_no, trxId: row.status === "Completed" ? row.trx_id : "",
  borrowerType: row.borrower_type, borrowerNo: row.borrower_no, borrowerName: row.borrower_name, loans: row.loan_ids.length,
  environment: row.environment, statusMessage: row.status_message, reviewReason: row.review_reason,
  createdAt: toIso(row.created_at), completedAt: toIso(row.completed_at),
});

export const finePaymentsService = {
  // Whether readers can pay online here, and in which bKash environment.
  async availability(institutionId: string) {
    const on = await bkashConfig.isAvailable(institutionId);
    return { bkash: on, sandbox: on && (await bkashConfig.environmentOf(institutionId)) === "sandbox", minAmount: MIN_AMOUNT };
  },

  // Starts a bKash payment of the reader's unpaid fines: the ones named, or all of them.
  async start(institutionId: string, payer: Payer, loanIds?: unknown) {
    if (!(await bkashConfig.isAvailable(institutionId))) fail(409, "Online payment is not set up here. Pay at the library desk.");
    const wanted = Array.isArray(loanIds) && loanIds.length ? loanIds.map(String).slice(0, 50) : null;
    const secret = newSecret();
    const prepared = await postgresService.transaction(async (tx) => {
      const { rows: loans } = await tx.query(
        `SELECT id, fine_amount, borrower_no, borrower_name FROM lib_loans
         WHERE institution_id = $1 AND borrower_type = $2 AND borrower_id = $3 AND fine_status = 'DUE' AND ($4::text[] IS NULL OR id = ANY($4))
         ORDER BY id FOR UPDATE`,
        [institutionId, payer.type, payer.id, wanted]);
      if (!loans.length) throw new HostelError(409, "There are no unpaid fines to pay.");
      if (wanted && loans.length !== new Set(wanted).size) throw new HostelError(404, "A fine you chose is not yours or is already settled.");
      const ids = loans.map((loan: any) => loan.id as string);
      const amount = loans.reduce((sum: number, loan: any) => sum + toCents(toMoney(loan.fine_amount)), 0) / 100;
      if (amount < MIN_AMOUNT) throw new HostelError(400, `Online payments start at BDT ${MIN_AMOUNT}. Pay this at the desk.`);
      const open = await tx.query(
        `SELECT loan_ids, amount, checkout_url FROM lib_fine_payments WHERE institution_id = $1 AND status IN ('Created', 'Initiated') AND loan_ids && $2::text[]
           AND created_at > NOW() - ($3 || ' minutes')::interval`, [institutionId, ids, String(HOLD_MINUTES)]);
      // Opening the same payment again continues it instead of starting a second one.
      const same = open.rows.find((row: any) => row.checkout_url && toCents(toMoney(row.amount)) === toCents(amount) && [...row.loan_ids].sort().join() === [...ids].sort().join());
      if (same) return { resumeUrl: same.checkout_url as string, amount };
      if (open.rows.length) throw new HostelError(409, `A payment of these fines is in progress. Finish it, or try again in ${HOLD_MINUTES} minutes.`);
      const id = newId();
      const merchantInvoiceNumber = `LIBF-${code(10)}`;
      await tx.query(
        `INSERT INTO lib_fine_payments (id, institution_id, borrower_type, borrower_id, borrower_no, borrower_name, loan_ids, amount, environment, callback_hash, merchant_invoice_number)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, institutionId, payer.type, payer.id, loans[0].borrower_no, loans[0].borrower_name, ids, amount, await bkashConfig.environmentOf(institutionId),
          hashSecret(secret), merchantInvoiceNumber]);
      return { id, amount, merchantInvoiceNumber, payerNo: loans[0].borrower_no as string };
    });
    if ("resumeUrl" in prepared) return { checkoutUrl: prepared.resumeUrl, amount: prepared.amount };

    const setFailed = (message: string, statusCode = "") =>
      postgresService.query("UPDATE lib_fine_payments SET status = 'Failed', status_code = $2, status_message = $3, updated_at = NOW() WHERE id = $1",
        [prepared.id, statusCode, message.slice(0, 500)]);
    let answer: GatewayAnswer;
    try {
      answer = await bkashApi.createPayment(institutionId, {
        amount: prepared.amount, merchantInvoiceNumber: prepared.merchantInvoiceNumber, payerReference: prepared.payerNo,
        callbackURL: `${apiUrl()}/api/v1/public/library/bkash/callback/${secret}`,
      });
    } catch (err: any) {
      // The reader was never sent to bKash, so no money can have moved.
      await setFailed(err.message);
      if (err instanceof GatewayUnavailable) throw new HostelError(503, "bKash is not reachable right now. Please try again.");
      throw err;
    }
    if (answer.statusCode !== SUCCESS_CODE || !answer.bkashUrl || !answer.paymentId) {
      await setFailed(answer.statusMessage || "bKash did not start the payment.", answer.statusCode);
      throw new HostelError(502, answer.statusMessage || "bKash could not start this payment. Please try again.");
    }
    await postgresService.query(
      `UPDATE lib_fine_payments SET status = 'Initiated', gateway_payment_id = $2, checkout_url = $3, status_code = $4, status_message = $5,
         next_check_at = NOW() + ($6 || ' minutes')::interval, updated_at = NOW() WHERE id = $1`,
      [prepared.id, answer.paymentId, answer.bkashUrl, answer.statusCode, answer.statusMessage.slice(0, 500), String(RECHECK_MINUTES)]);
    return { checkoutUrl: answer.bkashUrl, amount: prepared.amount };
  },

  // bKash sends the browser back here. The secret in the address ties it to one checkout.
  async handleCallback(secret: string, query: { paymentID?: unknown; paymentId?: unknown; status?: unknown }) {
    const resultUrl = `${appUrl()}/library/payment/${encodeURIComponent(secret)}`;
    const row = await byCallback(secret);
    if (!row) return resultUrl;
    if (String(query.paymentID ?? query.paymentId ?? "") !== row.gateway_payment_id) return resultUrl;
    await settle(row.id, query.status === "success" ? "success" : query.status === "cancel" ? "cancel" : "failure");
    return resultUrl;
  },

  // The result page: only what the reader needs.
  async result(secret: string) {
    const row = await byCallback(secret);
    if (!row) throw new HostelError(404, "Payment not found.");
    const [books, brand] = await Promise.all([
      postgresService.query("SELECT b.title, l.fine_amount FROM lib_loans l JOIN lib_books b ON b.id = l.book_id WHERE l.id = ANY($1) ORDER BY b.title", [row.loan_ids]),
      postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [row.institution_id]),
    ]);
    return {
      status: row.status, amount: toMoney(row.amount), institution: brand.rows[0]?.name || "Library", readerName: row.borrower_name, readerNo: row.borrower_no,
      fines: books.rows.map((book: any) => ({ title: book.title, amount: toMoney(book.fine_amount) })),
      receiptNo: row.status === "Completed" ? row.receipt_no : "", trxId: row.status === "Completed" ? row.trx_id : "",
      message: row.status === "Failed" ? row.status_message : row.status === "Review" ? "The library is checking this payment. You will hear from them." : "",
      portalPath: row.borrower_type === "STUDENT" ? "/portal" : "/admin/library/my",
    };
  },

  async byCallbackRow(secret: string) {
    const row = await byCallback(secret);
    if (!row) throw new HostelError(404, "Payment not found.");
    return row;
  },

  // A reader's own online payments, newest first.
  async mine(institutionId: string, payer: Payer) {
    const { rows } = await postgresService.query(
      "SELECT * FROM lib_fine_payments WHERE institution_id = $1 AND borrower_type = $2 AND borrower_id = $3 ORDER BY created_at DESC LIMIT 50",
      [institutionId, payer.type, payer.id]);
    return rows.map(paymentView);
  },

  async list(institutionId: string) {
    const { rows } = await postgresService.query("SELECT * FROM lib_fine_payments WHERE institution_id = $1 ORDER BY created_at DESC LIMIT 300", [institutionId]);
    return rows.map(paymentView);
  },

  async get(institutionId: string, id: string) {
    const row = (await postgresService.query("SELECT * FROM lib_fine_payments WHERE institution_id = $1 AND id = $2", [institutionId, id])).rows[0];
    if (!row) fail(404, "Payment not found.");
    return row;
  },

  // The library asks bKash about a payment now, instead of waiting for the next check.
  async verifyNow(actor: Actor, id: string) {
    const row = await this.get(actor.institutionId, id);
    if (row.status !== "Initiated") fail(409, `This payment is already ${String(row.status).toLowerCase()}.`);
    await settle(id, "reconcile");
    const after = await this.get(actor.institutionId, id);
    await audit(postgresService, actor, "library.fine.online_verify", "fine_payment", id, `Checked an online fine payment with bKash: ${after.status}.`);
    return paymentView(after);
  },

  // Payments whose browser never came back, including a tab closed after the PIN.
  async reconcileOpen(institutionId: string | null = null) {
    await postgresService.query(
      "UPDATE lib_fine_payments SET status = 'Expired', updated_at = NOW() WHERE status = 'Created' AND created_at < NOW() - ($1 || ' minutes')::interval",
      [String(ABANDONED_CREATE_MINUTES)]);
    const { rows } = await postgresService.query(
      `SELECT id FROM lib_fine_payments WHERE status = 'Initiated' AND next_check_at <= NOW()
         AND (($1::text IS NULL AND institution_id NOT LIKE 'test-%') OR institution_id = $1) ORDER BY next_check_at LIMIT 100`, [institutionId]);
    let checked = 0;
    for (const { id } of rows) {
      try {
        await settle(id, "reconcile");
        checked += 1;
      } catch (err: any) {
        console.warn("[Library] fine payment check:", err.message);
      }
    }
    return checked;
  },
};
