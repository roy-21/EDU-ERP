import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { toIso, toMoney } from "../hostel/hostel.common";
import { amount, date, fail, oneOf, text, todayBd } from "../academics/academics.common";

// The things a guardian or student can challenge: a published exam mark, an attendance mark, or a
// payment that did not reach the right place. Each challenge is checked against the record when it is
// raised, and a snapshot of what the record said then is kept with the case ("details"), so the office
// can see whether it changed since.

export const CHALLENGE_WINDOW_DAYS = 30;
export const ATTENDANCE_CLAIMS = ["PRESENT", "LATE", "EXCUSED"] as const;
export const PAYMENT_METHODS = ["BKASH", "NAGAD", "ROCKET", "BANK", "CARD", "CHEQUE", "CASH", "OTHER"] as const;

export type StudentRow = { id: string; student_no: string; full_name: string; section_id: string | null };

export const studentOf = async (institutionId: string, studentNo: string): Promise<StudentRow | null> =>
  (await postgresService.query(
    "SELECT id, student_no, full_name, section_id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)",
    [institutionId, studentNo])).rows[0] || null;

const windowStart = () => {
  const day = new Date(`${todayBd()}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - CHALLENGE_WINDOW_DAYS);
  return day.toISOString().slice(0, 10);
};

const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));

// ---- Exam results ---------------------------------------------------------

// Marks the student can see (the paper is locked or the class's results are published) and that were
// released in the last 30 days.
const RESULT_SQL = `
  SELECT a.id, a.max_marks, k.id AS class_id, c.code, c.title, e.name AS exam_name, mk.marks, COALESCE(mk.is_absent, FALSE) AS is_absent,
    COALESCE(k.results_published_at, a.locked_at) AS released_at
  FROM acad_assessments a JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses c ON c.id = k.course_id JOIN acad_exams e ON e.id = a.exam_id
  LEFT JOIN acad_marks mk ON mk.assessment_id = a.id AND mk.student_id = $2
  WHERE a.institution_id = $1 AND (a.locked_at IS NOT NULL OR k.results_published_at IS NOT NULL)
    AND (mk.student_id IS NOT NULL OR k.section_id = $3)`;

const resultItem = (row: any) => ({
  assessmentId: row.id, classId: row.class_id, courseCode: row.code, courseTitle: row.title, examName: row.exam_name,
  maxMarks: num(row.max_marks), marks: num(row.marks), absent: row.is_absent, releasedAt: toIso(row.released_at),
});

const resultOptions = async (institutionId: string, student: StudentRow) =>
  (await postgresService.query(
    `${RESULT_SQL} AND (COALESCE(k.results_published_at, a.locked_at) AT TIME ZONE 'Asia/Dhaka')::date >= $4::date ORDER BY released_at DESC, c.code LIMIT 100`,
    [institutionId, student.id, student.section_id || "", windowStart()])).rows.map(resultItem);

const resultChallenge = async (institutionId: string, student: StudentRow, input: any) => {
  const assessmentId = text(input?.assessmentId, "Exam", 64, true);
  const row = (await postgresService.query(`${RESULT_SQL} AND a.id = $4`, [institutionId, student.id, student.section_id || "", assessmentId])).rows[0];
  if (!row) fail(404, "That exam result was not found, or it has not been released yet.");
  const item = resultItem(row);
  const releasedOn = new Date(new Date(row.released_at).getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
  if (releasedOn < windowStart()) {
    fail(409, `Results can be challenged for ${CHALLENGE_WINDOW_DAYS} days after they are released. This one was released on ${releasedOn}.`);
  }
  const claimed = input?.claimedMarks === undefined || input?.claimedMarks === null || input?.claimedMarks === ""
    ? null : amount(input.claimedMarks, "The marks you expected", 0, item.maxMarks || 1000);
  const shown = item.absent ? "absent" : item.marks === null ? "missing" : `${item.marks}/${item.maxMarks}`;
  return {
    key: `assessment:${item.assessmentId}`,
    category: "EXAM",
    subject: `Result: ${item.courseCode} ${item.examName}, marks ${shown}`,
    details: { ...item, claimedMarks: claimed },
  };
};

// ---- Attendance -----------------------------------------------------------

const ATTENDANCE_SQL = `
  SELECT s.id, s.held_on, s.slot, m.status, k.id AS class_id, c.code, c.title
  FROM acad_attendance_marks m JOIN acad_attendance_sessions s ON s.id = m.session_id
  JOIN acad_classes k ON k.id = s.class_id JOIN acad_courses c ON c.id = k.course_id
  WHERE s.institution_id = $1 AND m.student_id = $2`;

const attendanceItem = (row: any) => ({
  sessionId: row.id, classId: row.class_id, courseCode: row.code, courseTitle: row.title, heldOn: row.held_on, slot: row.slot, markedStatus: row.status,
});

const attendanceOptions = async (institutionId: string, student: StudentRow) =>
  (await postgresService.query(
    `${ATTENDANCE_SQL} AND m.status IN ('ABSENT', 'LATE') AND s.held_on >= $3::date ORDER BY s.held_on DESC, s.slot LIMIT 100`,
    [institutionId, student.id, windowStart()])).rows.map(attendanceItem);

const attendanceChallenge = async (institutionId: string, student: StudentRow, input: any) => {
  const sessionId = text(input?.sessionId, "Class day", 64, true);
  const row = (await postgresService.query(`${ATTENDANCE_SQL} AND s.id = $3`, [institutionId, student.id, sessionId])).rows[0];
  if (!row) fail(404, "That attendance record was not found.");
  const item = attendanceItem(row);
  if (!["ABSENT", "LATE"].includes(item.markedStatus)) fail(409, `This day is already marked ${item.markedStatus.toLowerCase()}.`);
  if (item.heldOn < windowStart()) fail(409, `Attendance can be challenged for ${CHALLENGE_WINDOW_DAYS} days. This class was on ${item.heldOn}.`);
  const claimed = oneOf(input?.claimedStatus, "What it should be", ATTENDANCE_CLAIMS, "PRESENT");
  if (claimed === item.markedStatus) fail(400, `It is already marked ${claimed.toLowerCase()}.`);
  return {
    key: `attendance:${item.sessionId}`,
    category: "ATTENDANCE",
    subject: `Attendance: ${item.courseCode} on ${item.heldOn} (period ${item.slot}) marked ${item.markedStatus.toLowerCase()}`,
    details: { ...item, claimedStatus: claimed },
  };
};

// ---- Payments -------------------------------------------------------------

const paymentOptions = async (institutionId: string, student: StudentRow) =>
  (await postgresService.query(
    `SELECT id, invoice_number, title, due_date, amount_due, paid_amount, outstanding_amount FROM fin_invoice_balances
     WHERE institution_id = $1 AND student_id = $2 AND status = 'ISSUED' AND issued_on >= CURRENT_DATE - 400
     ORDER BY issued_on DESC LIMIT 60`, [institutionId, student.id])).rows.map((row: any) => ({
    invoiceId: row.id, invoiceNumber: row.invoice_number, title: row.title, dueDate: row.due_date,
    amountDue: toMoney(row.amount_due), paid: toMoney(row.paid_amount), outstanding: toMoney(row.outstanding_amount),
  }));

const paymentChallenge = async (institutionId: string, student: StudentRow, input: any) => {
  const invoiceId = text(input?.invoiceId, "Invoice", 64) || null;
  const trxId = text(input?.trxId, "Transaction ID", 100).replace(/\s+/g, "");
  if (!invoiceId && !trxId) fail(400, "Pick the invoice the payment was for, or give the transaction ID.");
  const paid = input?.amount === undefined || input?.amount === null || input?.amount === "" ? null : amount(input.amount, "Amount paid", 1);
  const paidOn = date(input?.paidOn, "Date paid");
  if (paidOn && paidOn > todayBd()) fail(400, "The date paid cannot be in the future.");
  const method = input?.method ? oneOf(input.method, "How it was paid", PAYMENT_METHODS) : null;
  let invoice: any = null;
  if (invoiceId) {
    invoice = (await postgresService.query(
      "SELECT id, invoice_number, title FROM fin_invoices WHERE institution_id = $1 AND id = $2 AND student_id = $3",
      [institutionId, invoiceId, student.id])).rows[0];
    if (!invoice) fail(404, "That invoice was not found for this student.");
  }
  const parts = [paid !== null ? `Tk ${paid}` : "", trxId ? `trx ${trxId}` : "", invoice ? `for ${invoice.invoice_number}` : ""].filter(Boolean);
  return {
    key: trxId ? `trx:${trxId.toLowerCase()}` : `invoice:${invoice.id}`,
    category: "FEES",
    subject: `Payment: ${parts.join(" ")}`.slice(0, 200),
    details: { invoiceId: invoice?.id || null, invoiceNumber: invoice?.invoice_number || null, invoiceTitle: invoice?.title || null, trxId: trxId || null, amount: paid, paidOn, method },
  };
};

// An open case about the same mark, class day or payment. A payment is the same when the transaction ID
// matches, or when the invoice does and either case does not say which transaction it means.
export const openTwin = async (tx: PoolClient, c: { institutionId: string; kind: string; studentNo: string; details: any; exceptId?: string }): Promise<string | null> => {
  if (!c.details?.key) return null;
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`cmp:${c.institutionId}:${c.kind}:${c.studentNo.toLowerCase()}`]);
  const { rows } = await tx.query(
    `SELECT reference_no FROM cmp_complaints
     WHERE institution_id = $1 AND kind = $2 AND LOWER(student_no) = LOWER($3) AND status IN ('OPEN', 'IN_PROGRESS') AND id <> $4
       AND (details->>'key' = $5
         OR ($2 = 'PAYMENT' AND details->>'invoiceId' = $6 AND ($7::text IS NULL OR details->>'trxId' IS NULL)))
     LIMIT 1`,
    [c.institutionId, c.kind, c.studentNo, c.exceptId || "", c.details.key, c.details.invoiceId || null, c.details.trxId || null]);
  return rows[0]?.reference_no || null;
};

export const challenges = {
  async options(institutionId: string, studentNo: string, kind: string) {
    const student = await studentOf(institutionId, studentNo);
    if (!student) return { kind, items: [] };
    const items = kind === "RESULT" ? await resultOptions(institutionId, student)
      : kind === "ATTENDANCE" ? await attendanceOptions(institutionId, student)
        : kind === "PAYMENT" ? await paymentOptions(institutionId, student)
          : fail(400, "Type must be one of: RESULT, ATTENDANCE, PAYMENT.");
    // Items that already have a challenge being looked at. An invoice may have a case about one payment
    // (with its transaction ID) and still be picked for another payment.
    const open = (await postgresService.query(
      "SELECT details FROM cmp_complaints WHERE institution_id = $1 AND kind = $2 AND LOWER(student_no) = LOWER($3) AND status IN ('OPEN', 'IN_PROGRESS')",
      [institutionId, kind, studentNo])).rows.map((row: any) => row.details || {});
    const challenged = (item: any) => open.some((d: any) => (kind === "RESULT" ? d.assessmentId === item.assessmentId
      : kind === "ATTENDANCE" ? d.sessionId === item.sessionId : d.invoiceId === item.invoiceId && !d.trxId));
    const otherPaymentOpen = (item: any) => kind === "PAYMENT" && open.some((d: any) => d.invoiceId === item.invoiceId && d.trxId);
    return { kind, windowDays: CHALLENGE_WINDOW_DAYS, items: items.map((item: any) => ({ ...item, challenged: challenged(item), otherPaymentOpen: otherPaymentOpen(item) })) };
  },

  async build(kind: string, institutionId: string, student: StudentRow, input: any) {
    if (kind === "RESULT") return resultChallenge(institutionId, student, input);
    if (kind === "ATTENDANCE") return attendanceChallenge(institutionId, student, input);
    return paymentChallenge(institutionId, student, input);
  },

  // What the record says now, for the office looking at a challenge.
  async context(row: any) {
    const details = row.details || {};
    if (row.kind === "RESULT" && details.assessmentId) {
      const now = (await postgresService.query(
        `SELECT a.max_marks, a.locked_at, k.results_published_at, mk.marks, COALESCE(mk.is_absent, FALSE) AS is_absent, mk.updated_at, mk.entered_by
         FROM acad_assessments a JOIN acad_classes k ON k.id = a.class_id
         LEFT JOIN acad_students st ON st.institution_id = a.institution_id AND LOWER(st.student_no) = LOWER($3)
         LEFT JOIN acad_marks mk ON mk.assessment_id = a.id AND mk.student_id = st.id
         WHERE a.institution_id = $1 AND a.id = $2`, [row.institution_id, details.assessmentId, row.student_no])).rows[0];
      if (!now) return { missing: true };
      const marks = num(now.marks);
      return {
        maxMarks: num(now.max_marks), marks, absent: now.is_absent, locked: Boolean(now.locked_at), published: Boolean(now.results_published_at),
        lastChangedAt: toIso(now.updated_at), lastChangedBy: now.entered_by || null,
        changed: marks !== details.marks || now.is_absent !== details.absent,
        fixWhere: "/admin/examination/marks-entry",
      };
    }
    if (row.kind === "ATTENDANCE" && details.sessionId) {
      const now = (await postgresService.query(
        `SELECT m.status, m.note, s.taken_by FROM acad_attendance_marks m JOIN acad_attendance_sessions s ON s.id = m.session_id
         JOIN acad_students st ON st.id = m.student_id
         WHERE s.institution_id = $1 AND s.id = $2 AND LOWER(st.student_no) = LOWER($3)`, [row.institution_id, details.sessionId, row.student_no])).rows[0];
      if (!now) return { missing: true };
      return { status: now.status, note: now.note, takenBy: now.taken_by || null, changed: now.status !== details.markedStatus };
    }
    if (row.kind === "PAYMENT") {
      const [invoice, payments, matches] = await Promise.all([
        details.invoiceId ? postgresService.query(
          "SELECT invoice_number, title, due_date, amount_due, paid_amount, outstanding_amount, status FROM fin_invoice_balances WHERE institution_id = $1 AND id = $2",
          [row.institution_id, details.invoiceId]) : null,
        details.invoiceId ? postgresService.query(
          "SELECT receipt_number, amount, paid_on, method, reference, status FROM fin_payments WHERE invoice_id = $1 ORDER BY paid_on DESC, created_at DESC LIMIT 20",
          [details.invoiceId]) : null,
        // Where else the transaction ID shows up: a payment the office recorded, or an online payment.
        details.trxId ? postgresService.query(
          `SELECT 'RECORDED' AS source, p.receipt_number AS ref, p.amount, p.paid_on::text AS paid_on, p.status, i.invoice_number, i.student_no
           FROM fin_payments p JOIN fin_invoices i ON i.id = p.invoice_id WHERE p.institution_id = $1 AND LOWER(p.reference) = LOWER($2)
           UNION ALL
           SELECT 'ONLINE', o.merchant_invoice_number, o.amount, COALESCE(o.completed_at, o.created_at)::date::text, o.status, i.invoice_number, o.student_no
           FROM fin_online_payments o JOIN fin_invoices i ON i.id = o.invoice_id WHERE o.institution_id = $1 AND LOWER(o.trx_id) = LOWER($2)
           LIMIT 20`, [row.institution_id, details.trxId]) : null,
      ]);
      const inv = invoice?.rows[0];
      return {
        invoice: inv ? {
          invoiceNumber: inv.invoice_number, title: inv.title, dueDate: inv.due_date, status: inv.status,
          amountDue: toMoney(inv.amount_due), paid: toMoney(inv.paid_amount), outstanding: toMoney(inv.outstanding_amount),
        } : null,
        payments: (payments?.rows || []).map((p: any) => ({ receiptNumber: p.receipt_number, amount: toMoney(p.amount), paidOn: p.paid_on, method: p.method, reference: p.reference, status: p.status })),
        trxMatches: (matches?.rows || []).map((m: any) => ({ source: m.source, ref: m.ref, amount: toMoney(m.amount), paidOn: m.paid_on, status: m.status, invoiceNumber: m.invoice_number, studentNo: m.student_no })),
        fixWhere: "/admin/finance/payments",
      };
    }
    return null;
  },
};
