import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { amount, fail, inTx, oneOf, text } from "../academics/academics.common";
import { createApplication, gateFor, registerApplicationType } from "../applications/applications.service";
import { invoicesService, paymentsService } from "./finance.service";

// Payment workflows: a fee waiver or discount, cancelling an invoice, and reversing a payment.
// Each can be done at once by someone with the right to. An institution may instead turn on
// "approval first": the action is then asked for, goes through the institution's steps, and only
// happens when someone else approves it. The same checks run when it is asked for and again when
// it is carried out, because money may have come in meanwhile.

type Action = "FEE_WAIVER" | "INVOICE_CANCEL" | "PAYMENT_REVERSAL";
const money = (value: number) => `Tk ${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const ACTIONS: Record<Action, { label: string; run: (tx: PoolClient, actor: Actor, id: string, body: any) => Promise<void> }> = {
  FEE_WAIVER: { label: "Fee waiver or discount", run: (tx, actor, id, body) => invoicesService.adjustIn(tx, actor, id, body) },
  INVOICE_CANCEL: { label: "Cancel an invoice", run: (tx, actor, id, body) => invoicesService.cancelIn(tx, actor, id, body) },
  PAYMENT_REVERSAL: { label: "Reverse a payment", run: (tx, actor, id, body) => paymentsService.reverseIn(tx, actor, id, body) },
};
const GATES: Record<Action, { label: string; about: string; amount: boolean }> = {
  FEE_WAIVER: { label: "Waivers and discounts need approval first", about: "Off: anyone who may approve in Finance gives a waiver at once. On: it is asked for, and someone else approves it. Fines are not affected.", amount: true },
  INVOICE_CANCEL: { label: "Cancelling an invoice needs approval first", about: "Off: anyone who may delete in Finance cancels at once. On: it is asked for, and someone else approves it.", amount: true },
  PAYMENT_REVERSAL: { label: "Reversing a payment needs approval first", about: "Off: anyone who may approve in Finance reverses at once. On: it is asked for, and someone else approves it.", amount: true },
};

for (const [type, action] of Object.entries(ACTIONS) as [Action, (typeof ACTIONS)[Action]][]) {
  registerApplicationType(type, {
    label: action.label,
    group: "PAYMENT",
    decisionPermission: "finance.approve",
    decisionLabel: "Finance decision",
    aboutStudent: true,
    facts: [
      { key: "amount", label: "Amount (Tk)", type: "number" },
      ...(type === "FEE_WAIVER" ? [{ key: "kind", label: "Kind", type: "choice" as const, options: ["Waiver", "Discount"] }] : []),
      ...(type === "PAYMENT_REVERSAL" ? [{ key: "method", label: "Method", type: "text" as const }] : []),
    ],
    gate: GATES[type],
    async onDecide(tx, actor, name, application, decision) {
      if (decision === "REJECT") return;
      const { id, body } = application.payload || {};
      if (!id) fail(409, "What this request was for is no longer kept. Reject it and ask again.");
      // Written down as asked by one person and approved by another.
      await action.run(tx, actor, id, { ...body, reason: `${body.reason} (${application.reference_no}, asked by ${application.applicant_name}, approved by ${name})`.slice(0, 500) });
    },
  });
}

const invoiceOf = async (tx: PoolClient, institutionId: string, id: string) => {
  const row = (await tx.query("SELECT * FROM fin_invoice_balances WHERE institution_id = $1 AND id = $2", [institutionId, id])).rows[0];
  if (!row) fail(404, "Invoice not found.");
  return row;
};

const ask = async (actor: Actor, type: Action, id: string, body: any) => {
  const reason = text(body?.reason, "Reason", 300, true);
  return inTx(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`finance-approval:${id}`]);
    // Every check runs now, by doing it and taking it back, so nobody waits days for something that cannot be done.
    await tx.query("SAVEPOINT trial");
    await ACTIONS[type].run(tx, actor, id, { ...body, reason });
    await tx.query("ROLLBACK TO SAVEPOINT trial");
    const open = (await tx.query(
      "SELECT reference_no FROM app_applications WHERE institution_id = $1 AND application_type = $2 AND status = 'IN_PROGRESS' AND payload->>'id' = $3", [actor.institutionId, type, id])).rows[0];
    if (open) fail(409, `${ACTIONS[type].label}: ${open.reference_no} is already waiting for a decision.`);

    const payment = type === "PAYMENT_REVERSAL"
      ? (await tx.query("SELECT * FROM fin_payments WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0] : null;
    const invoice = await invoiceOf(tx, actor.institutionId, payment ? payment.invoice_id : id);
    const kind = type === "FEE_WAIVER" ? oneOf(body?.kind, "Kind", ["WAIVER", "DISCOUNT"] as const) : null;
    const value = kind ? amount(body.amount, "Amount", 0.01) : payment ? toMoney(payment.amount) : toMoney(invoice.amount_due);
    const kindLabel = kind === "DISCOUNT" ? "Discount" : "Waiver";
    const title = kind ? `${kindLabel} of ${money(value)} on ${invoice.invoice_number}`
      : payment ? `Reverse receipt ${payment.receipt_number} of ${money(value)}` : `Cancel ${invoice.invoice_number} of ${money(value)}`;
    const applicant = (await tx.query("SELECT full_name FROM erp_users WHERE id = $1", [actor.userId])).rows[0]?.full_name || actor.email;
    const application = await createApplication(tx, {
      institutionId: actor.institutionId, type, title, applicantUserId: actor.userId, applicantName: applicant,
      summary: `${title}, ${invoice.student_name} (${invoice.student_no}): ${reason}`,
      details: [
        ["Student", `${invoice.student_name} (${invoice.student_no})`], ["Invoice", `${invoice.invoice_number}: ${invoice.title}`],
        ["Owed in all", money(toMoney(invoice.amount_due))], ["Paid so far", money(toMoney(invoice.paid_amount))],
        ...(kind ? [["Asked for", `${kindLabel} of ${money(value)}`] as [string, string], ["Left to pay after it", money(toMoney(invoice.outstanding_amount) - value)] as [string, string]] : []),
        ...(payment ? [["Receipt", `${payment.receipt_number}, ${money(value)} (${payment.method})`] as [string, string]] : []),
        ["Reason", reason],
      ],
      sourceModule: "finance", sourceId: newId(), studentNo: invoice.student_no,
      facts: { amount: value, kind: kindLabel, method: payment?.method },
      payload: { id, invoiceId: invoice.id, body: kind ? { kind, amount: value, reason } : { reason } },
    });
    await audit(tx, actor, "finance.approval.ask", payment ? "payment" : "invoice", id, `Asked: ${title} (${application.referenceNo}). Reason: ${reason}`);
    return { approval: { id: application.id, referenceNo: application.referenceNo, title } };
  });
};

// May this person do it at once, or must (or can) it only be asked for? holdsRight is the
// permission the direct action has always needed.
const mustAsk = async (actor: Actor, type: Action, value: () => Promise<number>, holdsRight: string) => {
  const gate = await gateFor(postgresService, actor.institutionId, type);
  const direct = actor.permissions.includes(holdsRight);
  if (!gate.enabled) {
    if (!direct) fail(403, `Forbidden: requires one of these permissions: ${holdsRight}.`);
    return false;
  }
  return !direct || (await value()) > gate.above;
};

export const financeApprovals = {
  async adjust(actor: Actor, id: string, body: any) {
    // A fine raises what is owed; it is not a waiver, so it stays as it was.
    if (body?.kind === "FINE") {
      if (!actor.permissions.includes("finance.approve")) fail(403, "Forbidden: requires one of these permissions: finance.approve.");
      return invoicesService.adjust(actor, id, body);
    }
    if (await mustAsk(actor, "FEE_WAIVER", async () => amount(body?.amount, "Amount", 0.01), "finance.approve")) return ask(actor, "FEE_WAIVER", id, body);
    return invoicesService.adjust(actor, id, body);
  },
  async cancel(actor: Actor, id: string, body: any) {
    const value = async () => toMoney((await postgresService.query("SELECT amount_due FROM fin_invoice_balances WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0]?.amount_due || 0);
    if (await mustAsk(actor, "INVOICE_CANCEL", value, "finance.delete")) return ask(actor, "INVOICE_CANCEL", id, body);
    return invoicesService.cancel(actor, id, body);
  },
  async reverse(actor: Actor, id: string, body: any) {
    const value = async () => toMoney((await postgresService.query("SELECT amount FROM fin_payments WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0]?.amount || 0);
    if (await mustAsk(actor, "PAYMENT_REVERSAL", value, "finance.approve")) return ask(actor, "PAYMENT_REVERSAL", id, body);
    return paymentsService.reverse(actor, id, body);
  },

  // For the finance screens: which actions must be asked for, and what is asked for on one invoice now.
  async settings(institutionId: string) {
    const [waiver, cancel, reversal] = await Promise.all((["FEE_WAIVER", "INVOICE_CANCEL", "PAYMENT_REVERSAL"] as const).map((type) => gateFor(postgresService, institutionId, type)));
    return { waiver, cancel, reversal };
  },
  async openOf(institutionId: string, invoiceId: string) {
    const { rows } = await postgresService.query(
      `SELECT a.id, a.reference_no, a.title, a.applicant_name, a.created_at, s.label FROM app_applications a LEFT JOIN app_steps s ON s.application_id = a.id AND s.status = 'PENDING'
       WHERE a.institution_id = $1 AND a.source_module = 'finance' AND a.status = 'IN_PROGRESS' AND a.payload->>'invoiceId' = $2 ORDER BY a.created_at`, [institutionId, invoiceId]);
    return rows.map((row: any) => ({ id: row.id, referenceNo: row.reference_no, title: row.title, askedBy: row.applicant_name, askedAt: toIso(row.created_at), waitingFor: row.label || "" }));
  },
};
