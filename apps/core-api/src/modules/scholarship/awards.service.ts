import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { amount, date, fail, inTx, oneOf, text, todayBd, whole } from "../academics/academics.common";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";

// What a scholarship gives a student:
//   PERCENT  part of each invoice is waived, now and (with an end date) on every later fee invoice;
//   AMOUNT   one sum, taken off the unpaid invoices from the oldest;
//   PAYMENT  money paid to the student, in one or more instalments.
// This file never asks whether the student should get it: the committee has decided.

export const AWARD_TYPES = ["PERCENT", "AMOUNT", "PAYMENT"] as const;
export const PAY_METHODS = ["BANK", "BKASH", "NAGAD", "ROCKET", "CASH", "CHEQUE", "OTHER"] as const;
const money2 = (value: number) => Math.round(value * 100) / 100;
export const taka = (value: number) => `Tk ${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export type Award = { type: (typeof AWARD_TYPES)[number]; value: number; instalments: number; firstOn: string | null; endsOn: string | null; covers: string[] };

export const awardOf = (body: any, defaults: any = null): Award => {
  const type = oneOf(body?.awardType, "Award", AWARD_TYPES, defaults?.award_type);
  const raw = body?.awardValue === undefined || body?.awardValue === "" ? (defaults ? Number(defaults.award_value) : undefined) : body.awardValue;
  const value = type === "PERCENT" ? whole(raw, "Percentage", 1, 100) : amount(raw, "Amount", 1);
  const instalments = type === "PAYMENT" ? whole(body?.instalments || defaults?.instalments || 1, "Instalments", 1, 24) : 1;
  const firstOn = type === "PAYMENT" ? date(body?.firstOn, "First payment") || todayBd() : null;
  const endsOn = date(body?.endsOn, "End date");
  if (endsOn && endsOn < todayBd()) fail(400, "The end date is in the past.");
  return { type, value, instalments, firstOn, endsOn: type === "PERCENT" ? endsOn : null, covers: defaults?.covers || [] };
};

const monthsLater = (iso: string, months: number) => {
  const [year, month, day] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
};

// The part of an invoice a scholarship looks at: every item, or only those of the fees it covers.
const coveredPart = async (tx: PoolClient, invoice: any, covers: string[]) => {
  if (!covers.length) return Number(invoice.amount_due);
  const { rows: [row] } = await tx.query("SELECT COALESCE(SUM(i.amount), 0) AS total FROM fin_invoice_items i JOIN fin_fee_heads h ON h.id = i.fee_head_id WHERE i.invoice_id = $1 AND h.category = ANY($2)", [invoice.id, covers]);
  return Math.min(Number(row.total), Number(invoice.amount_due));
};

const waive = async (tx: PoolClient, actor: Actor, awardId: string, invoice: any, value: number, reason: string) => {
  const id = newId();
  await tx.query("INSERT INTO fin_adjustments (id, institution_id, invoice_id, kind, amount, reason, created_by) VALUES ($1, $2, $3, 'WAIVER', $4, $5, $6)", [id, actor.institutionId, invoice.id, -value, reason.slice(0, 500), actor.email]);
  await tx.query("INSERT INTO sch_waivers (id, award_id, invoice_id, adjustment_id, amount) VALUES ($1, $2, $3, $4, $5)", [newId(), awardId, invoice.id, id, value]);
};

export type Given = { awardId: string; total: number; invoices: { invoice: string; amount: number }[]; note: string };

// Puts the award in the books. `name` is the scholarship's name, `reference` the application's number.
export const giveAward = async (tx: PoolClient, actor: Actor, input: { program: any | null; name: string; student: { id: string; student_no: string; full_name?: string }; award: Award; requestId?: string | null; reference?: string; note?: string }): Promise<Given> => {
  const { program, student, award } = input;
  if (program) {
    await tx.query("SELECT id FROM sch_programs WHERE id = $1 FOR UPDATE", [program.id]);
    const { rows: [taken] } = await tx.query("SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE student_id = $2)::int AS mine FROM sch_awards WHERE program_id = $1 AND status <> 'ENDED'", [program.id, student.id]);
    if (taken.mine) fail(409, `${student.full_name || student.student_no} already has this scholarship.`);
    if (program.seats && taken.n >= program.seats) fail(409, `All ${program.seats} place(s) of ${program.name} are taken.`);
    if (program.only_one) {
      const { rows: [other] } = await tx.query("SELECT program_name FROM sch_awards WHERE student_id = $1 AND (status = 'ACTIVE' OR status = 'USED' AND created_at >= $2::date) LIMIT 1", [student.id, program.opens_on]);
      if (other) fail(409, `${student.full_name || student.student_no} already has ${other.program_name}, and ${program.name} cannot be held together with another scholarship.`);
    }
  }
  const awardId = newId();
  await tx.query(
    `INSERT INTO sch_awards (id, institution_id, program_id, program_name, sponsor_id, student_id, request_id, award_type, award_value, covers, ends_on, note, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [awardId, actor.institutionId, program?.id || null, input.name.slice(0, 150) || "Scholarship", program?.sponsor_id || null, student.id, input.requestId || null, award.type, award.value, award.covers, award.endsOn, (input.note || "").slice(0, 500), actor.email]);
  const reason = `Scholarship: ${input.name}${input.reference ? ` (${input.reference})` : ""}`;

  if (award.type === "PAYMENT") {
    for (let index = 0; index < award.instalments; index += 1) {
      await tx.query("INSERT INTO sch_payments (id, institution_id, award_id, amount, due_on) VALUES ($1, $2, $3, $4, $5)", [newId(), actor.institutionId, awardId, award.value, monthsLater(award.firstOn as string, index)]);
    }
    const total = money2(award.value * award.instalments);
    await audit(tx, actor, "scholarship.award", "sch_award", awardId, `${input.name} for ${student.student_no}: ${award.instalments} payment(s) of ${award.value}.`);
    return { awardId, total, invoices: [], note: award.instalments === 1 ? `${taka(total)} to be paid on ${award.firstOn}` : `${taka(total)} in ${award.instalments} monthly payments of ${taka(award.value)}, the first on ${award.firstOn}` };
  }

  await tx.query("SELECT id FROM fin_invoices WHERE institution_id = $1 AND student_id = $2 AND status = 'ISSUED' FOR UPDATE", [actor.institutionId, student.id]);
  const { rows: invoices } = await tx.query(
    `SELECT id, invoice_number, amount_due, outstanding_amount FROM fin_invoice_balances
     WHERE institution_id = $1 AND student_id = $2 AND status = 'ISSUED' AND outstanding_amount > 0 ORDER BY due_date, created_at`, [actor.institutionId, student.id]);
  const applied: Given["invoices"] = [];
  let left = award.type === "AMOUNT" ? award.value : Infinity;
  for (const invoice of invoices) {
    const part = await coveredPart(tx, invoice, award.covers);
    const wanted = award.type === "PERCENT" ? Math.round(part * award.value) / 100 : Math.min(left, part);
    const value = money2(Math.min(wanted, Number(invoice.outstanding_amount)));
    if (value <= 0) continue;
    await waive(tx, actor, awardId, invoice, value, reason);
    applied.push({ invoice: invoice.invoice_number, amount: value });
    left = money2(left - value);
    if (left <= 0) break;
  }
  const total = money2(applied.reduce((sum, item) => sum + item.amount, 0));
  if (!applied.length && !award.endsOn) {
    fail(409, award.type === "PERCENT"
      ? "The student has no unpaid invoice to apply the waiver to. Give an end date so it goes on the fees billed until then, or approve with No fee waiver."
      : "The student has no unpaid invoice to apply the waiver to. Approve with No fee waiver and add it when the fees are billed.");
  }
  // One sum is used up at once. A percentage with an end date stays for the invoices still to come.
  if (!award.endsOn) await tx.query("UPDATE sch_awards SET status = 'USED', ended_at = NOW() WHERE id = $1", [awardId]);
  await audit(tx, actor, "scholarship.award", "sch_award", awardId, `${input.name} for ${student.student_no}: waiver of ${total} on ${applied.map((item) => item.invoice).join(", ") || "no invoice yet"}${award.endsOn ? `, and on fees billed until ${award.endsOn}` : ""}.`);
  const size = award.type === "PERCENT" ? `${award.value}%` : taka(award.value);
  const note = [
    applied.length ? `Waiver of ${taka(total)} (${size}) put on ${applied.map((item) => `${item.invoice} (${taka(item.amount)})`).join(", ")}` : "",
    award.endsOn ? `${size} off every fee invoice billed until ${award.endsOn}` : "",
  ].filter(Boolean).join(". ");
  return { awardId, total, invoices: applied, note };
};

// Called when Finance bills fees: running percentage scholarships of the student come off the new invoice.
export const waiveNewInvoice = async (tx: PoolClient, actor: Actor, studentId: string, invoiceId: string, issuedOn: string): Promise<number> => {
  const { rows: awards } = await tx.query(
    "SELECT * FROM sch_awards WHERE student_id = $1 AND award_type = 'PERCENT' AND status = 'ACTIVE' AND ends_on >= $2::date ORDER BY created_at", [studentId, issuedOn]);
  let total = 0;
  for (const award of awards) {
    const { rows: [invoice] } = await tx.query("SELECT id, invoice_number, amount_due, outstanding_amount, total_amount FROM fin_invoice_balances WHERE id = $1", [invoiceId]);
    // Every scholarship counts from the full fee, but together they never go below zero.
    const part = await coveredPart(tx, { id: invoice.id, amount_due: invoice.total_amount }, award.covers);
    const value = money2(Math.min(Math.round(part * Number(award.award_value)) / 100, Number(invoice.outstanding_amount)));
    if (value <= 0) continue;
    await waive(tx, actor, award.id, invoice, value, `Scholarship: ${award.program_name}`);
    total = money2(total + value);
  }
  return total;
};

const AWARD_SELECT = `SELECT a.*, st.student_no, st.full_name, p.name AS study, sp.name AS sponsor_name,
    COALESCE((SELECT SUM(w.amount) FROM sch_waivers w JOIN fin_invoices i ON i.id = w.invoice_id AND i.status = 'ISSUED' WHERE w.award_id = a.id), 0) AS waived,
    COALESCE((SELECT SUM(y.amount) FROM sch_payments y WHERE y.award_id = a.id AND y.status = 'PAID'), 0) AS paid,
    COALESCE((SELECT SUM(y.amount) FROM sch_payments y WHERE y.award_id = a.id AND y.status = 'DUE'), 0) AS due
  FROM sch_awards a JOIN acad_students st ON st.id = a.student_id JOIN acad_programs p ON p.id = st.program_id LEFT JOIN sch_sponsors sp ON sp.id = a.sponsor_id`;
const awardFromRow = (row: any) => ({
  id: row.id, programId: row.program_id, programName: row.program_name, sponsorName: row.sponsor_name || "", studentId: row.student_id, studentNo: row.student_no, studentName: row.full_name, study: row.study,
  type: row.award_type, value: toMoney(row.award_value), endsOn: row.ends_on, note: row.note, waived: toMoney(row.waived), paid: toMoney(row.paid), due: toMoney(row.due),
  // A percentage whose end date has passed simply stops; nobody has to close it.
  status: row.status === "ACTIVE" && row.ends_on && row.ends_on < todayBd() ? "USED" : row.status, endReason: row.end_reason, createdBy: row.created_by, createdAt: toIso(row.created_at),
});
const paymentFromRow = (row: any) => ({
  id: row.id, awardId: row.award_id, programName: row.program_name, studentNo: row.student_no, studentName: row.full_name, amount: toMoney(row.amount), dueOn: row.due_on, status: row.status, isLate: row.status === "DUE" && row.due_on < todayBd(),
  method: row.method, reference: row.reference, paidOn: row.paid_on, paidBy: row.paid_by, note: row.note,
});
const PAYMENT_SELECT = "SELECT y.*, a.program_name, st.student_no, st.full_name FROM sch_payments y JOIN sch_awards a ON a.id = y.award_id JOIN acad_students st ON st.id = a.student_id";

export const tellStudent = async (institutionId: string, studentId: string, title: string, body: string, refKey: string) => {
  const { rows } = await postgresService.query(
    "SELECT u.id, s.student_no FROM erp_users u JOIN acad_students s ON s.institution_id = u.institution_id AND LOWER(s.student_no) = LOWER(u.linked_id) WHERE s.id = $1 AND u.linked_type = 'STUDENT' AND u.status = 'ACTIVE'", [studentId]);
  await notificationService.send(rows.map((user: any) => ({ institutionId, userId: user.id, kind: "SCHOLARSHIP", title, body, studentNo: user.student_no, link: "/portal?tab=scholarships", refKey })));
};

export const awardsService = {
  async list(institutionId: string, filters: { status?: string; programId?: string; search?: string }) {
    const { rows } = await postgresService.query(
      `${AWARD_SELECT} WHERE a.institution_id = $1 AND ($2 = '' OR a.status = $2) AND ($3 = '' OR a.program_id = $3)
         AND ($4 = '' OR st.full_name ILIKE '%' || $4 || '%' OR st.student_no ILIKE '%' || $4 || '%' OR a.program_name ILIKE '%' || $4 || '%') ORDER BY a.created_at DESC LIMIT 500`,
      [institutionId, filters.status || "", filters.programId || "", (filters.search || "").replace(/[%_\\]/g, "\\$&")]);
    return rows.map(awardFromRow);
  },

  async ofStudent(institutionId: string, studentId: string) {
    const { rows } = await postgresService.query(`${AWARD_SELECT} WHERE a.institution_id = $1 AND a.student_id = $2 ORDER BY a.created_at DESC`, [institutionId, studentId]);
    const { rows: payments } = await postgresService.query(`${PAYMENT_SELECT} WHERE a.institution_id = $1 AND a.student_id = $2 AND y.status <> 'CANCELLED' ORDER BY y.due_on`, [institutionId, studentId]);
    return rows.map((row: any) => {
      const { createdBy, note, endReason, sponsorName, ...award } = awardFromRow(row);
      return { ...award, sponsorName, payments: payments.filter((item: any) => item.award_id === row.id).map((item: any) => ({ amount: toMoney(item.amount), dueOn: item.due_on, status: item.status, paidOn: item.paid_on, method: item.method })) };
    });
  },

  // Stops what is still to come. What has been waived or paid stays in the books.
  async end(actor: Actor, id: string, body: any) {
    const reason = text(body?.reason, "Reason", 500, true);
    const row = await inTx(async (tx) => {
      const { rows: [award] } = await tx.query("SELECT a.*, st.student_no FROM sch_awards a JOIN acad_students st ON st.id = a.student_id WHERE a.institution_id = $1 AND a.id = $2 FOR UPDATE OF a", [actor.institutionId, id]);
      if (!award) fail(404, "Award not found.");
      if (award.status !== "ACTIVE") fail(409, "This award has already ended.");
      await tx.query("UPDATE sch_awards SET status = 'ENDED', ended_at = NOW(), end_reason = $2 WHERE id = $1", [id, reason]);
      await tx.query("UPDATE sch_payments SET status = 'CANCELLED', note = $2 WHERE award_id = $1 AND status = 'DUE'", [id, reason]);
      await audit(tx, actor, "scholarship.award.end", "sch_award", id, `Ended ${award.program_name} of ${award.student_no}. Reason: ${reason}`);
      return award;
    });
    await tellStudent(actor.institutionId, row.student_id, `${row.program_name} has ended`, reason, `scholarship-end:${id}`);
    return { ended: true };
  },

  async payments(institutionId: string, filters: { status?: string; search?: string; from?: string; to?: string }) {
    const { rows } = await postgresService.query(
      `${PAYMENT_SELECT} WHERE y.institution_id = $1 AND ($2 = '' OR y.status = $2) AND ($3 = '' OR st.full_name ILIKE '%' || $3 || '%' OR st.student_no ILIKE '%' || $3 || '%' OR a.program_name ILIKE '%' || $3 || '%')
         AND ($4::date IS NULL OR y.due_on >= $4) AND ($5::date IS NULL OR y.due_on <= $5) ORDER BY (y.status = 'DUE') DESC, CASE WHEN y.status = 'DUE' THEN y.due_on END, y.paid_on DESC, st.student_no LIMIT 1000`,
      [institutionId, filters.status || "", (filters.search || "").replace(/[%_\\]/g, "\\$&"), date(filters.from, "From"), date(filters.to, "To")]);
    return rows.map(paymentFromRow);
  },

  // Records that the money has reached the students. One reference may cover a bank list.
  async pay(actor: Actor, body: any) {
    const ids: string[] = Array.isArray(body?.ids) ? [...new Set<string>(body.ids.map(String))] : [];
    if (!ids.length || ids.length > 500) fail(400, "Choose 1 to 500 payments.");
    const method = oneOf(body?.method, "Method", PAY_METHODS);
    const reference = text(body?.reference, "Reference", 100, method !== "CASH");
    const paidOn = date(body?.paidOn, "Paid on") || todayBd();
    if (paidOn > todayBd()) fail(400, "The payment date cannot be in the future.");
    const done = await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT y.*, a.student_id, a.program_name FROM sch_payments y JOIN sch_awards a ON a.id = y.award_id WHERE y.institution_id = $1 AND y.id = ANY($2) ORDER BY y.id FOR UPDATE OF y", [actor.institutionId, ids]);
      if (rows.length !== ids.length) fail(404, "Some of these payments were not found.");
      if (rows.some((row: any) => row.status !== "DUE")) fail(409, "Some of these payments are already paid or cancelled. Reload the page.");
      await tx.query("UPDATE sch_payments SET status = 'PAID', method = $2, reference = $3, paid_on = $4, paid_by = $5, paid_at = NOW() WHERE id = ANY($1)", [ids, method, reference, paidOn, actor.email]);
      // The last payment made: the award is used up.
      await tx.query("UPDATE sch_awards a SET status = 'USED', ended_at = NOW() WHERE a.id = ANY($1) AND a.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM sch_payments y WHERE y.award_id = a.id AND y.status = 'DUE')", [[...new Set(rows.map((row: any) => row.award_id))]]);
      const total = money2(rows.reduce((sum: number, row: any) => sum + Number(row.amount), 0));
      await audit(tx, actor, "scholarship.pay", "sch_payment", ids[0], `Paid ${rows.length} scholarship payment(s), ${total} in all, by ${method}${reference ? ` (${reference})` : ""}.`);
      return { rows, total };
    });
    for (const row of done.rows) await tellStudent(actor.institutionId, row.student_id, `${taka(Number(row.amount))} of ${row.program_name} was paid`, `By ${method.toLowerCase()} on ${paidOn}${reference ? `, reference ${reference}` : ""}. Tell the accounts office if it did not reach you.`, `scholarship-pay:${row.id}`);
    return { paid: done.rows.length, total: done.total };
  },

  // A payment that came back or was recorded by mistake is due again.
  async undo(actor: Actor, id: string, body: any) {
    const reason = text(body?.reason, "Reason", 500, true);
    return inTx(async (tx) => {
      const { rows: [row] } = await tx.query("SELECT * FROM sch_payments WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      if (!row) fail(404, "Payment not found.");
      if (row.status !== "PAID") fail(409, "Only a paid payment can be taken back.");
      await tx.query("UPDATE sch_payments SET status = 'DUE', method = '', reference = '', paid_on = NULL, paid_by = '', paid_at = NULL, note = $2 WHERE id = $1", [id, `Taken back: ${reason}`]);
      await tx.query("UPDATE sch_awards SET status = 'ACTIVE', ended_at = NULL WHERE id = $1 AND status = 'USED'", [row.award_id]);
      await audit(tx, actor, "scholarship.pay.undo", "sch_payment", id, `Took back a payment of ${row.amount} (${row.method} ${row.reference}). Reason: ${reason}`);
      return { undone: true };
    });
  },
};
