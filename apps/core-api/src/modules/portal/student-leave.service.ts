import { postgresService } from "../../database/postgres";
import { daysBetween, newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { date, fail, inTx, oneOf, text } from "../academics/academics.common";
import { applicationsService, createApplication, registerApplicationType } from "../applications/applications.service";

// Leave of students. The student, or a guardian linked to them, applies in the portal; each
// leave is an application (STUDENT_LEAVE) that goes through the institution's signature flow
// (for example the class teacher), and whoever approves attendance decides at the end. The
// approver may change the dates.

const TYPES = ["SICK", "FAMILY", "PERSONAL", "RELIGIOUS", "OTHER"] as const;
const TYPE_LABELS: Record<string, string> = { SICK: "Sick", FAMILY: "Family", PERSONAL: "Personal", RELIGIOUS: "Religious", OTHER: "Other" };
const DOCUMENT_TYPES: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;

const SELECT = `SELECT l.id, l.institution_id, l.student_no, l.student_name, l.applied_by_name, l.applied_by_role, l.leave_type,
    to_char(l.from_date, 'YYYY-MM-DD') AS from_date, to_char(l.to_date, 'YYYY-MM-DD') AS to_date, l.days, l.reason, l.document_name,
    l.status, to_char(l.approved_from, 'YYYY-MM-DD') AS approved_from, to_char(l.approved_to, 'YYYY-MM-DD') AS approved_to,
    l.decided_by, l.decided_at, l.decision_note, l.created_at, l.application_id, a.reference_no, a.status AS application_status,
    (SELECT s.label FROM app_steps s WHERE s.application_id = a.id AND s.status = 'PENDING' LIMIT 1) AS current_step
  FROM student_leaves l LEFT JOIN app_applications a ON a.id = l.application_id`;

const fromRow = (row: any) => ({
  id: row.id,
  studentNo: row.student_no,
  studentName: row.student_name,
  appliedBy: row.applied_by_name,
  appliedByRole: row.applied_by_role,
  leaveType: row.leave_type,
  leaveTypeLabel: TYPE_LABELS[row.leave_type] || row.leave_type,
  fromDate: row.from_date,
  toDate: row.to_date,
  days: Number(row.days),
  reason: row.reason,
  documentName: row.document_name,
  status: row.status,
  approvedFrom: row.approved_from,
  approvedTo: row.approved_to,
  decidedBy: row.decided_by,
  decidedAt: toIso(row.decided_at),
  decisionNote: row.decision_note,
  createdAt: toIso(row.created_at),
  application: row.application_id ? { id: row.application_id, referenceNo: row.reference_no, status: row.application_status, currentStep: row.current_step || "" } : null,
});

registerApplicationType("STUDENT_LEAVE", {
  group: "LEAVE", aboutStudent: true,
  facts: [{ key: "days", label: "Days", type: "number" }, { key: "leaveType", label: "Leave type", type: "choice", options: Object.values(TYPE_LABELS) }],
  label: "Student leave",
  decisionPermission: "attendance.approve",
  decisionLabel: "Leave decision (attendance)",
  async onDecide(tx, actor, name, application, decision, body) {
    const row = (await tx.query(`SELECT *, to_char(from_date, 'YYYY-MM-DD') AS from_text, to_char(to_date, 'YYYY-MM-DD') AS to_text
      FROM student_leaves WHERE id = $1 FOR UPDATE`, [application.source_id])).rows[0];
    if (!row) fail(404, "The leave of this application no longer exists.");
    if (row.status !== "PENDING") fail(409, "This leave is already decided.");
    if (decision === "REJECT") {
      const note = text(body?.note, "Reason", 1000, true);
      await tx.query("UPDATE student_leaves SET status = 'REJECTED', decided_by = $2, decided_at = NOW(), decision_note = $3 WHERE id = $1", [row.id, name, note]);
      await audit(tx, actor, "student.leave.reject", "student_leave", row.id, `Rejected leave of ${row.student_no}. ${note}`);
      return;
    }
    const from = (date(body?.startDate, "Leave from") || row.from_text) as string;
    const to = (date(body?.endDate, "Leave until") || row.to_text) as string;
    if (to < from) fail(400, "The last day must be on or after the first day.");
    const note = text(body?.note, "Comment", 1000);
    await tx.query(
      "UPDATE student_leaves SET status = 'APPROVED', approved_from = $2, approved_to = $3, decided_by = $4, decided_at = NOW(), decision_note = $5 WHERE id = $1",
      [row.id, from, to, name, note]);
    // Attendance already taken on those days: an absence becomes excused. Later days are excused
    // when attendance is taken (see the attendance sheet).
    const excused = await tx.query(
      `UPDATE acad_attendance_marks m SET status = 'EXCUSED', note = $5
       FROM acad_attendance_sessions s, acad_students st
       WHERE s.id = m.session_id AND st.id = m.student_id AND s.institution_id = $1 AND st.institution_id = $1
         AND LOWER(st.student_no) = LOWER($2) AND s.held_on BETWEEN $3 AND $4 AND m.status = 'ABSENT'`,
      [row.institution_id, row.student_no, from, to, `On approved leave (${application.reference_no})`]);
    await tx.query("UPDATE app_applications SET details = details || $2::jsonb WHERE id = $1",
      [application.id, JSON.stringify([["Approved dates", `${from} to ${to}`],
        ...(excused.rowCount ? [["Attendance", `${excused.rowCount} absence${excused.rowCount === 1 ? "" : "s"} already recorded on these days now excused`]] : [])])]);
    await audit(tx, actor, "student.leave.approve", "student_leave", row.id, `Approved leave of ${row.student_no} from ${from} to ${to}.`);
  },
  async onCancel(tx, application) {
    await tx.query("UPDATE student_leaves SET status = 'CANCELLED' WHERE id = $1 AND status = 'PENDING'", [application.source_id]);
  },
  async attachment(application) {
    const row = (await postgresService.query("SELECT document_name, document_type, document_base64 FROM student_leaves WHERE id = $1", [application.source_id])).rows[0];
    return row?.document_base64 ? { name: row.document_name, mimeType: row.document_type, contentBase64: row.document_base64 } : null;
  },
});

export const studentLeaveService = {
  // studentNo is the portal's subject: the student themself, or a ward of the guardian.
  async apply(actor: Actor & { fullName: string }, role: "STUDENT" | "GUARDIAN", studentNo: string, studentName: string, body: any) {
    const leaveType = oneOf(body?.leaveType, "Leave type", TYPES);
    const fromDate = date(body?.fromDate, "From", true) as string;
    const toDate = date(body?.toDate, "To", true) as string;
    if (toDate < fromDate) fail(400, "The last day must be on or after the first day.");
    const days = daysBetween(fromDate, toDate) + 1;
    if (days > 60) fail(400, "One leave can cover at most 60 days.");
    const reason = text(body?.reason, "Reason", 1000, true);
    let document: { name: string; type: string; base64: string } | null = null;
    if (body?.documentBase64) {
      const name = text(body?.documentName, "Document name", 200, true);
      const type = DOCUMENT_TYPES[name.split(".").pop()?.toLowerCase() || ""];
      if (!type) fail(400, "Attach a PDF or a picture (PDF, JPG, PNG).");
      const base64 = String(body.documentBase64).replace(/\s+/g, "");
      if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) fail(400, "The document could not be read.");
      if (Math.floor((base64.length * 3) / 4) > MAX_DOCUMENT_BYTES) fail(400, "The document must be 3 MB or smaller.");
      document = { name, type, base64 };
    }
    const id = newId();
    await inTx(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`student-leave:${actor.institutionId}:${studentNo.toLowerCase()}`]);
      const overlap = (await tx.query(
        `SELECT 1 FROM student_leaves WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND status IN ('PENDING', 'APPROVED')
           AND COALESCE(approved_from, from_date) <= $4 AND COALESCE(approved_to, to_date) >= $3`,
        [actor.institutionId, studentNo, fromDate, toDate])).rows[0];
      if (overlap) fail(409, "There is already a leave application for some of these days.");
      await tx.query(
        `INSERT INTO student_leaves (id, institution_id, student_no, student_name, applied_by_user, applied_by_name, applied_by_role, leave_type, from_date, to_date,
           days, reason, document_name, document_type, document_base64) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [id, actor.institutionId, studentNo, studentName, actor.userId, actor.fullName, role, leaveType, fromDate, toDate, days, reason,
          document?.name || "", document?.type || "", document?.base64 || null]);
      const application = await createApplication(tx, {
        institutionId: actor.institutionId, type: "STUDENT_LEAVE", title: `${TYPE_LABELS[leaveType]} leave: ${days} day${days === 1 ? "" : "s"}`,
        applicantUserId: actor.userId, applicantName: actor.fullName,
        summary: `${studentName} (${studentNo}) asks for ${TYPE_LABELS[leaveType].toLowerCase()} leave from ${fromDate} to ${toDate}: ${reason}`,
        details: [
          ["Student", `${studentName} (${studentNo})`], ["Applied by", `${actor.fullName} (${role === "GUARDIAN" ? "guardian" : "student"})`],
          ["Leave type", TYPE_LABELS[leaveType]], ["From", fromDate], ["To", toDate], ["Days", String(days)], ["Reason", reason],
          ...(document ? [["Attachment", document.name] as [string, string]] : []),
        ],
        sourceModule: "student", sourceId: id, studentNo, facts: { days, leaveType: TYPE_LABELS[leaveType] },
      });
      await tx.query("UPDATE student_leaves SET application_id = $2 WHERE id = $1", [id, application.id]);
      await audit(tx, actor, "student.leave.apply", "student_leave", id, `Leave for ${studentNo} from ${fromDate} to ${toDate} (${application.referenceNo}).`);
    });
    return this.get(actor.institutionId, id);
  },

  async get(institutionId: string, id: string) {
    const row = (await postgresService.query(`${SELECT} WHERE l.institution_id = $1 AND l.id = $2`, [institutionId, id])).rows[0];
    if (!row) fail(404, "Leave not found.");
    return fromRow(row);
  },

  async ofStudent(institutionId: string, studentNo: string) {
    const { rows } = await postgresService.query(`${SELECT} WHERE l.institution_id = $1 AND LOWER(l.student_no) = LOWER($2) ORDER BY l.from_date DESC LIMIT 100`,
      [institutionId, studentNo]);
    return rows.map(fromRow);
  },

  // Whoever applied may withdraw it while it is waiting.
  async cancel(actor: Actor, studentNo: string, id: string) {
    const row = (await postgresService.query("SELECT * FROM student_leaves WHERE institution_id = $1 AND id = $2 AND LOWER(student_no) = LOWER($3)",
      [actor.institutionId, id, studentNo])).rows[0];
    if (!row) fail(404, "Leave not found.");
    if (row.applied_by_user !== actor.userId) fail(403, "Only the person who applied can withdraw it.");
    if (row.status !== "PENDING") fail(409, "Only a leave that is still waiting can be withdrawn.");
    await applicationsService.cancel(actor, row.application_id);
    return this.get(actor.institutionId, id);
  },

  types: () => TYPES.map((id) => ({ id, label: TYPE_LABELS[id] })),
};
