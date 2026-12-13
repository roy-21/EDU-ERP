import { createHash, randomInt } from "crypto";
import PDFDocument from "pdfkit";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { applicationsService, createApplication, registerApplicationType } from "../applications/applications.service";
import { HostelError, newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { fail, inTx, oneOf, text, todayBd } from "./academics.common";
import { closeTerm } from "./promotion.service";
import { identityView, logEvent, normalizeStudentUid } from "./student-registry.service";

// Module 03, phase 3: moving between institutions without a second record.
//   Leaving: the institution asks to release the student (an application, so its signature flow
//   applies and someone other than the asker decides). Release closes the class history, marks the
//   student transferred, and issues the transfer certificate. The office then gives the family a
//   one-time transfer code.
//   Joining: another institution enters the permanent ID. With the transfer code it may see the
//   record at once; without it, it asks the institution holding the student, which approves or not.
//   With access it admits the same identity; nothing is copied and nothing is duplicated.

type Db = PoolClient | typeof postgresService;

const failWith = (status: number, message: string, details: unknown): never => {
  const err = new HostelError(status, message);
  (err as any).details = details;
  throw err;
};

const ENROLLED = ["ACTIVE", "SUSPENDED"];
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_DAYS = 180;
const MAX_CODE_FAILURES = 5;

const normalizeCode = (value: unknown) => String(value || "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
const hashCode = (identityId: string, code: string) => createHash("sha256").update(`${identityId}:${normalizeCode(code)}`).digest("hex");
const newCode = () => {
  const raw = Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(32)]).join("");
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
};
const mask = (value: string) => String(value || "").split(/\s+/).map((part) => (part ? `${part[0]}${"*".repeat(Math.max(part.length - 1, 2))}` : part)).join(" ");
const tenantName = async (db: Db, id: string) => (await db.query("SELECT name FROM erp_tenants WHERE id = $1", [id])).rows[0]?.name || "Another institution";
const userName = async (db: Db, actor: Actor) =>
  (await db.query("SELECT full_name FROM erp_users WHERE id = $1", [actor.userId])).rows[0]?.full_name || actor.email;

// What this institution may see of an identity: its own enrollment, or a grant.
export const accessOf = async (db: Db, institutionId: string, identityId: string) => {
  const { rows } = await db.query(
    `SELECT EXISTS (SELECT 1 FROM acad_students WHERE institution_id = $1 AND identity_id = $2) AS enrolled_here,
            EXISTS (SELECT 1 FROM student_access_grants WHERE institution_id = $1 AND identity_id = $2) AS granted`,
    [institutionId, identityId]
  );
  return { enrolledHere: rows[0].enrolled_here as boolean, granted: rows[0].granted as boolean, any: rows[0].enrolled_here || rows[0].granted };
};

const activeElsewhere = async (db: Db, institutionId: string, identityId: string) =>
  (await db.query(
    "SELECT institution_id FROM acad_students WHERE identity_id = $1 AND institution_id <> $2 AND status = ANY($3) LIMIT 1",
    [identityId, institutionId, ENROLLED]
  )).rows[0] || null;

const identityByUid = async (db: Db, value: unknown) => {
  const uid = normalizeStudentUid(value);
  if (!uid) fail(400, "That is not a valid permanent Student ID. Check each character; the last one is a check character.");
  const { rows } = await db.query("SELECT * FROM student_identities WHERE student_uid = $1", [uid]);
  if (!rows[0]) fail(404, `No student has the permanent ID ${uid}.`);
  return rows[0];
};

// ---- What is still open at release ------------------------------------------------------------

const openItems = async (db: Db, institutionId: string, student: any) => {
  const fees = toMoney((await db.query(
    "SELECT COALESCE(SUM(outstanding_amount), 0) AS due FROM fin_invoice_balances WHERE institution_id = $1 AND student_id = $2 AND status = 'ISSUED'",
    [institutionId, student.id]
  )).rows[0].due);
  const hostel = (await db.query(
    "SELECT room_label, seat_number FROM hostel_allocations WHERE institution_id = $1 AND LOWER(student_id) = LOWER($2) AND status = 'Allocated' LIMIT 1",
    [institutionId, student.student_no]
  )).rows[0];
  const books = Number((await db.query(
    "SELECT COUNT(*) AS n FROM lib_loans WHERE institution_id = $1 AND borrower_type = 'STUDENT' AND borrower_id = $2 AND returned_on IS NULL",
    [institutionId, student.id]
  )).rows[0].n);
  const lines: string[] = [];
  if (fees > 0) lines.push(`Fees outstanding: Tk ${fees.toLocaleString("en-US")}`);
  if (hostel) lines.push(`Hostel seat still allocated: ${hostel.room_label || ""}${hostel.seat_number ? `, seat ${hostel.seat_number}` : ""}`);
  if (books > 0) lines.push(`${books} library book(s) not returned`);
  return { fees, hostel: Boolean(hostel), books, lines };
};

// ---- Transfer certificate ----------------------------------------------------------------------

export const renderTc = (data: { institution: string; tcNumber: string; rows: [string, string][]; note: string }) =>
  new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 56, info: { Title: `Transfer Certificate ${data.tcNumber}` } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font("Helvetica-Bold").fontSize(18).fillColor("#0f172a").text(data.institution, { align: "center" });
    doc.moveDown(0.4).font("Helvetica-Bold").fontSize(14).fillColor("#1e3a8a").text("TRANSFER CERTIFICATE", { align: "center" });
    doc.moveDown(0.2).font("Helvetica").fontSize(10).fillColor("#475569").text(`No. ${data.tcNumber}`, { align: "center" });
    doc.moveDown(1.2);
    for (const [label, value] of data.rows) {
      const y = doc.y;
      doc.font("Helvetica").fontSize(11).fillColor("#64748b").text(label, 56, y, { width: 190 });
      doc.font("Helvetica-Bold").fillColor("#0f172a").text(value || "-", 250, y, { width: 290 });
      doc.moveDown(0.6);
    }
    doc.moveDown(1).font("Helvetica").fontSize(10).fillColor("#334155").text(data.note, 56, doc.y, { width: 484 });
    doc.moveDown(4).font("Helvetica").fontSize(10).fillColor("#0f172a").text("______________________________", 340);
    doc.text("Head of Institution", 340);
    doc.moveDown(2).fontSize(8).fillColor("#64748b").text("Generated by the system. The permanent Student ID stays the same at every institution; the receiving institution checks this record with it.", 56);
    doc.end();
  });

const ascii = (value: string) => String(value || "").replace(/[^\x20-\x7E]/g, "").trim();

const release = async (tx: PoolClient, actor: Actor, decidedBy: string, transfer: any) => {
  const { rows } = await tx.query("SELECT * FROM acad_students WHERE id = $1 FOR UPDATE", [transfer.from_student_id]);
  const student = rows[0];
  if (!student || !ENROLLED.includes(student.status)) fail(409, "The student is no longer enrolled here, so there is nothing to release.");
  const identity = (await tx.query("SELECT * FROM student_identities WHERE id = $1 FOR UPDATE", [transfer.identity_id])).rows[0];
  const lastTerm = (await tx.query(
    `SELECT t.*, s.name AS section_name, p.name AS program_name, p.term_label, se.name AS session_name FROM acad_student_terms t
     JOIN acad_sections s ON s.id = t.section_id JOIN acad_programs p ON p.id = t.program_id JOIN acad_sessions se ON se.id = t.session_id
     WHERE t.student_id = $1 ORDER BY (t.outcome = 'IN_PROGRESS') DESC, t.started_on DESC LIMIT 1`,
    [student.id]
  )).rows[0];
  const lastResult = (await tx.query(
    "SELECT gpa, outcome FROM acad_student_terms WHERE student_id = $1 AND gpa IS NOT NULL AND outcome NOT IN ('IN_PROGRESS') ORDER BY started_on DESC LIMIT 1",
    [student.id]
  )).rows[0];
  await closeTerm(tx, actor, student.id, "TRANSFERRED", transfer.reason);
  await tx.query("UPDATE acad_students SET status = 'TRANSFERRED', status_reason = $2, updated_at = NOW() WHERE id = $1",
    [student.id, `Transferred${transfer.destination ? ` to ${transfer.destination}` : ""}: ${transfer.reason}`.slice(0, 500)]);
  await tx.query("UPDATE erp_users SET status = 'INACTIVE', updated_at = NOW() WHERE institution_id = $1 AND linked_type = 'STUDENT' AND LOWER(linked_id) = LOWER($2)",
    [student.institution_id, student.student_no]);

  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`tc:${student.institution_id}`]);
  const year = new Date().getFullYear();
  const count = Number((await tx.query("SELECT COUNT(*) AS n FROM student_transfers WHERE from_institution_id = $1 AND tc_number LIKE $2",
    [student.institution_id, `TC-${year}-%`])).rows[0].n);
  const tcNumber = `TC-${year}-${String(count + 1).padStart(5, "0")}`;
  const items = await openItems(tx, student.institution_id, student);
  const institution = await tenantName(tx, student.institution_id);
  const pdf = await renderTc({
    institution: ascii(institution) || "Institution",
    tcNumber,
    rows: [
      ["Student's name", ascii(identity.name_en)],
      ["Permanent Student ID", identity.student_uid],
      ["Institution student ID", student.student_no],
      ["Date of birth", identity.date_of_birth || "-"],
      ["Father's name", ascii(identity.father?.name || "")],
      ["Mother's name", ascii(identity.mother?.name || "")],
      ["Admitted on", student.admission_date],
      ["Last class attended", lastTerm ? ascii(`${lastTerm.program_name}, ${lastTerm.term_label} ${lastTerm.term_no} (${lastTerm.section_name}), ${lastTerm.session_name}`) : "-"],
      ["Last result", lastResult ? `GPA ${toMoney(lastResult.gpa)} (${lastResult.outcome.toLowerCase()})` : "-"],
      ["Leaving on", todayBd()],
      ["Reason for leaving", ascii(transfer.reason)],
      ["Going to", ascii(transfer.destination) || "-"],
      ["Dues", items.fees > 0 ? `Tk ${items.fees.toLocaleString("en-US")} outstanding` : "No dues"],
    ],
    note: "This is to certify that the student named above studied at this institution and has been released on transfer. The academic record is kept under the permanent Student ID.",
  });
  const documentId = newId();
  await tx.query(
    `INSERT INTO student_documents (id, identity_id, institution_id, document_type, title, file_name, mime_type, size_bytes, content, uploaded_by)
     VALUES ($1, $2, $3, 'TRANSFER_CERTIFICATE', $4, $5, 'application/pdf', $6, $7, 'System')`,
    [documentId, identity.id, student.institution_id, tcNumber, `${tcNumber}.pdf`, pdf.length, pdf]
  );
  await tx.query(
    "UPDATE student_transfers SET status = 'RELEASED', released_by = $2, released_at = NOW(), tc_number = $3, tc_document_id = $4 WHERE id = $1",
    [transfer.id, decidedBy, tcNumber, documentId]
  );
  await logEvent(tx, identity.id, actor, "TRANSFERRED_OUT", `Released on transfer from ${institution}${transfer.destination ? ` to ${transfer.destination}` : ""}; ${tcNumber}. ${transfer.reason}`);
  await audit(tx, actor, "Transferred", "Student", student.id, `${student.full_name} (${student.student_no}) released on transfer; ${tcNumber}.`);
};

registerApplicationType("TRANSFER_OUT", {
  group: "ADMISSION", aboutStudent: true,
  facts: [{ key: "stillOpen", label: "Dues, hostel seat or books still open", type: "choice", options: ["Yes", "No"] }],
  label: "Student transfer (leaving)",
  decisionPermission: "student.transfer",
  decisionLabel: "Release the student on transfer",
  async onDecide(tx, actor, name, application, decision, body) {
    const transfer = (await tx.query("SELECT * FROM student_transfers WHERE id = $1 FOR UPDATE", [application.source_id])).rows[0];
    if (!transfer) fail(404, "The transfer of this application no longer exists.");
    if (transfer.status !== "PENDING") fail(409, "This transfer is already decided.");
    if (decision === "REJECT") {
      await tx.query("UPDATE student_transfers SET status = 'REJECTED' WHERE id = $1", [transfer.id]);
      await logEvent(tx, transfer.identity_id, actor, "TRANSFER_REJECTED", `Transfer request rejected. ${text(body?.note, "Comment", 1000)}`);
      return;
    }
    await release(tx, actor, name, transfer);
  },
  async onCancel(tx, application) {
    await tx.query("UPDATE student_transfers SET status = 'CANCELLED' WHERE id = $1 AND status = 'PENDING'", [application.source_id]);
  },
});

// ---- Views -------------------------------------------------------------------------------------

const transferFromRow = (row: any) => ({
  id: row.id,
  studentId: row.from_student_id,
  studentNo: row.student_no,
  studentName: row.student_name,
  permanentId: row.student_uid || null,
  reason: row.reason,
  destination: row.destination,
  status: row.status,
  applicationId: row.application_id,
  referenceNo: row.reference_no || null,
  requestedBy: row.requested_by,
  releasedBy: row.released_by,
  releasedAt: toIso(row.released_at),
  tcNumber: row.tc_number,
  tcDocumentId: row.tc_document_id,
  codeIssuedAt: toIso(row.code_issued_at),
  codeExpiresAt: toIso(row.code_expires_at),
  codeUsedAt: toIso(row.code_used_at),
  joinedInstitution: row.to_name || null,
  joinedAt: toIso(row.joined_at),
  createdAt: toIso(row.created_at),
});

const TRANSFER_SELECT = `
  SELECT t.*, i.student_uid, a.reference_no, tt.name AS to_name FROM student_transfers t
  JOIN student_identities i ON i.id = t.identity_id LEFT JOIN app_applications a ON a.id = t.application_id
  LEFT JOIN erp_tenants tt ON tt.id = t.to_institution_id`;

// The student's enrollments and class history at other institutions, for an institution with access.
export const otherInstitutions = async (institutionId: string, identityId: string) => {
  const access = await accessOf(postgresService, institutionId, identityId);
  const { rows: enrollments } = await postgresService.query(
    `SELECT st.id, st.student_no, st.status, st.status_reason, st.admission_date, st.institution_id, t.name AS institution, p.name AS program
     FROM acad_students st JOIN erp_tenants t ON t.id = st.institution_id JOIN acad_programs p ON p.id = st.program_id
     WHERE st.identity_id = $1 AND st.institution_id <> $2 ORDER BY st.admission_date`,
    [identityId, institutionId]
  );
  if (!enrollments.length) return null;
  if (!access.granted) return { hidden: true, count: enrollments.length, enrollments: [], terms: [] };
  const { rows: terms } = await postgresService.query(
    `SELECT t.*, tn.name AS institution, s.name AS section_name, p.name AS program_name, p.term_label, se.name AS session_name
     FROM acad_student_terms t JOIN erp_tenants tn ON tn.id = t.institution_id JOIN acad_sections s ON s.id = t.section_id
     JOIN acad_programs p ON p.id = t.program_id JOIN acad_sessions se ON se.id = t.session_id
     WHERE t.identity_id = $1 AND t.institution_id <> $2 ORDER BY t.started_on, t.created_at`,
    [identityId, institutionId]
  );
  return {
    hidden: false,
    count: enrollments.length,
    enrollments: enrollments.map((row: any) => ({
      institution: row.institution, studentNo: row.student_no, program: row.program, admittedOn: row.admission_date, status: row.status, statusReason: row.status_reason,
    })),
    terms: terms.map((row: any) => ({
      id: row.id, institution: row.institution, session: row.session_name, program: row.program_name, term: `${row.term_label} ${row.term_no}`, section: row.section_name,
      rollNo: row.roll_no, startedOn: row.started_on, endedOn: row.ended_on, howStarted: row.how_started, outcome: row.outcome,
      gpa: row.gpa === null ? null : toMoney(row.gpa), attendancePercent: row.attendance_percent === null ? null : toMoney(row.attendance_percent),
      results: row.results || [], note: row.note,
    })),
  };
};

// ---- The service ----------------------------------------------------------------------------------

export const transfersService = {
  async requestOut(actor: Actor, studentId: string, body: any) {
    const reason = text(body?.reason, "Reason for leaving", 500, true);
    const destination = text(body?.destination, "Institution the student is going to", 200);
    let applicationId = "";
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT * FROM acad_students WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, studentId]);
      const student = rows[0];
      if (!student) fail(404, "Student not found.");
      if (!ENROLLED.includes(student.status)) fail(409, `${student.full_name} is not enrolled here now (${student.status.toLowerCase()}).`);
      const identity = (await tx.query("SELECT * FROM student_identities WHERE id = $1", [student.identity_id])).rows[0];
      if (!identity || identity.status !== "VERIFIED") fail(409, "Verify the student's identity first: a transfer needs the permanent Student ID.");
      const open = (await tx.query("SELECT status FROM student_transfers WHERE identity_id = $1 AND status IN ('PENDING', 'RELEASED')", [identity.id])).rows[0];
      if (open) fail(409, open.status === "PENDING" ? "A transfer request for this student is already waiting." : "This student is already released on transfer.");
      const items = await openItems(tx, actor.institutionId, student);
      const id = newId();
      const section = student.section_id ? (await tx.query(
        "SELECT s.name, s.term_no, p.term_label, p.code, se.name AS session FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id WHERE s.id = $1",
        [student.section_id])).rows[0] : null;
      await tx.query(
        `INSERT INTO student_transfers (id, identity_id, from_institution_id, from_student_id, student_no, student_name, reason, destination, requested_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, identity.id, actor.institutionId, student.id, student.student_no, student.full_name, reason, destination, actor.email]
      );
      const application = await createApplication(tx, {
        institutionId: actor.institutionId, type: "TRANSFER_OUT", title: `Transfer: ${student.full_name}`,
        applicantUserId: actor.userId, applicantName: await userName(tx, actor),
        summary: `${student.full_name} (${student.student_no}, ${identity.student_uid}) leaves${destination ? ` for ${destination}` : ""}: ${reason}`,
        details: [
          ["Student", `${student.full_name} (${student.student_no})`],
          ["Permanent Student ID", identity.student_uid],
          ["Class", section ? `${section.code} ${section.term_label} ${section.term_no} (${section.name}), ${section.session}` : "Not placed"],
          ["Reason", reason],
          ["Going to", destination || "Not given"],
          ["Still open", items.lines.join("; ") || "Nothing: no dues, hostel seat or library books"],
        ],
        sourceModule: "student-transfer", sourceId: id, studentNo: student.student_no, facts: { stillOpen: items.lines.length ? "Yes" : "No" },
      });
      applicationId = application.id;
      await tx.query("UPDATE student_transfers SET application_id = $2 WHERE id = $1", [id, application.id]);
      await logEvent(tx, identity.id, actor, "TRANSFER_REQUESTED", `Transfer requested (${application.referenceNo}): ${reason}`);
    });
    return applicationsService.get(actor, applicationId);
  },

  // The open transfer of this institution's student, if any.
  async ofStudent(institutionId: string, studentId: string) {
    const { rows } = await postgresService.query(
      `${TRANSFER_SELECT} WHERE t.from_institution_id = $1 AND t.from_student_id = $2 ORDER BY t.created_at DESC LIMIT 1`,
      [institutionId, studentId]
    );
    return rows[0] ? transferFromRow(rows[0]) : null;
  },

  // A new one-time code for the family; any earlier code stops working. Shown once.
  async issueCode(actor: Actor, studentId: string) {
    const code = newCode();
    let result: any = null;
    await inTx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT t.*, i.student_uid FROM student_transfers t JOIN student_identities i ON i.id = t.identity_id
         WHERE t.from_institution_id = $1 AND t.from_student_id = $2 AND t.status = 'RELEASED' FOR UPDATE OF t`,
        [actor.institutionId, studentId]
      );
      const transfer = rows[0];
      if (!transfer) fail(409, "The student must be released on transfer first.");
      const expires = new Date(Date.now() + CODE_DAYS * 86_400_000);
      await tx.query("UPDATE student_transfers SET code_hash = $2, code_issued_at = NOW(), code_expires_at = $3, code_used_at = NULL WHERE id = $1",
        [transfer.id, hashCode(transfer.identity_id, code), expires]);
      await logEvent(tx, transfer.identity_id, actor, "CODE_ISSUED", "A transfer code was issued to the family; any earlier code stopped working.");
      result = { code, permanentId: transfer.student_uid, expiresAt: expires.toISOString(), tcNumber: transfer.tc_number };
    });
    return result;
  },

  async list(actor: Actor) {
    const [outgoing, incoming, mine] = await Promise.all([
      postgresService.query(`${TRANSFER_SELECT} WHERE t.from_institution_id = $1 ORDER BY t.created_at DESC LIMIT 200`, [actor.institutionId]),
      postgresService.query(
        `SELECT r.*, i.student_uid, i.name_en, t.name AS requester FROM student_access_requests r JOIN student_identities i ON i.id = r.identity_id
         JOIN erp_tenants t ON t.id = r.requester_institution_id WHERE r.holder_institution_id = $1 ORDER BY (r.status = 'PENDING') DESC, r.created_at DESC LIMIT 200`,
        [actor.institutionId]
      ),
      postgresService.query(
        `SELECT r.*, i.student_uid, i.name_en, t.name AS holder,
           EXISTS (SELECT 1 FROM student_access_grants g WHERE g.identity_id = r.identity_id AND g.institution_id = r.requester_institution_id) AS granted
         FROM student_access_requests r JOIN student_identities i ON i.id = r.identity_id
         JOIN erp_tenants t ON t.id = r.holder_institution_id WHERE r.requester_institution_id = $1 ORDER BY r.created_at DESC LIMIT 200`,
        [actor.institutionId]
      ),
    ]);
    const request = (row: any, name: string, other: string) => ({
      id: row.id, permanentId: row.student_uid, studentName: name, institution: other, note: row.note, status: row.status,
      requestedBy: row.requested_by, decidedBy: row.decided_by, decisionNote: row.decision_note, createdAt: toIso(row.created_at), decidedAt: toIso(row.decided_at),
    });
    return {
      transfers: outgoing.rows.map(transferFromRow),
      incomingRequests: incoming.rows.map((row: any) => request(row, row.name_en, row.requester)),
      myRequests: mine.rows.map((row: any) => request(row, row.granted ? row.name_en : mask(row.name_en), row.holder)),
    };
  },

  // Who a permanent ID belongs to, as far as this institution may know.
  async lookup(actor: Actor, permanentId: unknown) {
    const identity = await identityByUid(postgresService, permanentId);
    const access = await accessOf(postgresService, actor.institutionId, identity.id);
    const elsewhere = await activeElsewhere(postgresService, actor.institutionId, identity.id);
    const here = (await postgresService.query(
      "SELECT id, student_no, status FROM acad_students WHERE institution_id = $1 AND identity_id = $2 ORDER BY created_at DESC LIMIT 1",
      [actor.institutionId, identity.id]
    )).rows[0];
    const released = (await postgresService.query("SELECT 1 FROM student_transfers WHERE identity_id = $1 AND status = 'RELEASED'", [identity.id])).rows[0];
    const pending = (await postgresService.query(
      "SELECT id, created_at FROM student_access_requests WHERE identity_id = $1 AND requester_institution_id = $2 AND status = 'PENDING'",
      [identity.id, actor.institutionId]
    )).rows[0];
    await logEvent(postgresService, identity.id, actor, "LOOKED_UP", "Looked up by permanent ID.");
    return {
      permanentId: identity.student_uid,
      name: access.any ? identity.name_en : mask(identity.name_en),
      birthYear: identity.date_of_birth ? Number(String(identity.date_of_birth).slice(0, 4)) : null,
      standing: here && ENROLLED.includes(here.status) ? "ENROLLED_HERE" : here ? "WAS_HERE" : elsewhere ? "ENROLLED_ELSEWHERE" : released ? "RELEASED" : "NOT_ENROLLED",
      studentHereId: here?.id || null,
      access: access.granted ? "GRANTED" : pending ? "REQUESTED" : "NONE",
    };
  },

  // With the family's transfer code the record opens at once; without it, a request goes to the
  // institution holding the student.
  async requestAccess(actor: Actor, body: any) {
    const identity = await identityByUid(postgresService, body?.permanentId);
    const access = await accessOf(postgresService, actor.institutionId, identity.id);
    if (access.granted) return { access: "GRANTED" };
    if (access.enrolledHere) fail(409, "This student is, or was, a student here: open their record from the student list.");
    const note = text(body?.note, "Note", 500);
    if (body?.transferCode) {
      const failures = Number((await postgresService.query(
        "SELECT COUNT(*) AS n FROM student_identity_events WHERE identity_id = $1 AND institution_id = $2 AND action = 'CODE_FAILED' AND created_at > NOW() - INTERVAL '1 day'",
        [identity.id, actor.institutionId]
      )).rows[0].n);
      if (failures >= MAX_CODE_FAILURES) fail(429, "Too many wrong transfer codes for this student today. Ask the previous institution, or try again tomorrow.");
      let granted = false;
      await inTx(async (tx) => {
        const { rows } = await tx.query(
          `SELECT * FROM student_transfers WHERE identity_id = $1 AND status = 'RELEASED' AND code_hash = $2 AND code_used_at IS NULL AND code_expires_at > NOW() FOR UPDATE`,
          [identity.id, hashCode(identity.id, body.transferCode)]
        );
        if (!rows[0]) return;
        await tx.query("UPDATE student_transfers SET code_used_at = NOW() WHERE id = $1", [rows[0].id]);
        await tx.query(
          "INSERT INTO student_access_grants (identity_id, institution_id, granted_via, granted_by) VALUES ($1, $2, 'TRANSFER_CODE', $3) ON CONFLICT DO NOTHING",
          [identity.id, actor.institutionId, actor.email]
        );
        await tx.query("UPDATE student_access_requests SET status = 'WITHDRAWN', decided_at = NOW(), decision_note = 'Opened with the transfer code' WHERE identity_id = $1 AND requester_institution_id = $2 AND status = 'PENDING'",
          [identity.id, actor.institutionId]);
        await logEvent(tx, identity.id, actor, "ACCESS_GRANTED", `${await tenantName(tx, actor.institutionId)} opened the record with the family's transfer code.`);
        granted = true;
      });
      if (!granted) {
        await logEvent(postgresService, identity.id, actor, "CODE_FAILED", "A wrong or expired transfer code was entered.");
        fail(400, "The transfer code is not right, was already used, or has expired. Ask the family or the previous institution for a new one.");
      }
      return { access: "GRANTED" };
    }
    const holder = (await postgresService.query(
      "SELECT institution_id FROM acad_students WHERE identity_id = $1 ORDER BY (status = ANY($2)) DESC, created_at DESC LIMIT 1",
      [identity.id, ENROLLED]
    )).rows[0];
    if (!holder) fail(409, "No institution holds this student's record to ask.");
    try {
      await postgresService.query(
        `INSERT INTO student_access_requests (id, identity_id, holder_institution_id, requester_institution_id, requested_by, note) VALUES ($1, $2, $3, $4, $5, $6)`,
        [newId(), identity.id, holder.institution_id, actor.institutionId, actor.email, note]
      );
    } catch (err: any) {
      if (err.code === "23505") return { access: "REQUESTED" };
      throw err;
    }
    await logEvent(postgresService, identity.id, actor, "ACCESS_REQUESTED", `${await tenantName(postgresService, actor.institutionId)} asked to see the record.${note ? ` ${note}` : ""}`);
    return { access: "REQUESTED" };
  },

  async decideRequest(actor: Actor, id: string, body: any) {
    const decision = oneOf(body?.decision, "Decision", ["APPROVE", "REJECT"] as const);
    const note = text(body?.note, "Reason", 500, decision === "REJECT");
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT * FROM student_access_requests WHERE id = $1 AND holder_institution_id = $2 FOR UPDATE", [id, actor.institutionId]);
      const request = rows[0];
      if (!request) fail(404, "Request not found.");
      if (request.status !== "PENDING") fail(409, "This request is already decided.");
      await tx.query("UPDATE student_access_requests SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1",
        [id, decision === "APPROVE" ? "APPROVED" : "REJECTED", actor.email, note]);
      const requester = await tenantName(tx, request.requester_institution_id);
      if (decision === "APPROVE") {
        await tx.query(
          "INSERT INTO student_access_grants (identity_id, institution_id, granted_via, granted_by) VALUES ($1, $2, 'APPROVAL', $3) ON CONFLICT DO NOTHING",
          [request.identity_id, request.requester_institution_id, actor.email]
        );
      }
      await logEvent(tx, request.identity_id, actor, decision === "APPROVE" ? "ACCESS_GRANTED" : "ACCESS_REFUSED",
        `${decision === "APPROVE" ? "Allowed" : "Refused"} ${requester} to see the record.${note ? ` ${note}` : ""}`);
      await audit(tx, actor, decision === "APPROVE" ? "Allowed" : "Refused", "Student record access", id, `${decision === "APPROVE" ? "Allowed" : "Refused"} ${requester} access to a student's record.`);
    });
    return this.list(actor);
  },

  async withdrawRequest(actor: Actor, id: string) {
    const { rowCount } = await postgresService.query(
      "UPDATE student_access_requests SET status = 'WITHDRAWN', decided_at = NOW() WHERE id = $1 AND requester_institution_id = $2 AND status = 'PENDING'",
      [id, actor.institutionId]
    );
    if (!rowCount) fail(404, "No waiting request to withdraw.");
    return this.list(actor);
  },

  // The record another institution may see: identity, every enrollment, class history and papers.
  async record(actor: Actor, permanentId: unknown) {
    const identity = await identityByUid(postgresService, permanentId);
    const access = await accessOf(postgresService, actor.institutionId, identity.id);
    if (!access.any) failWith(403, "You do not have access to this student's record. Enter the family's transfer code, or ask the institution that holds it.", { code: "NO_ACCESS" });
    const canSee = actor.permissions.includes("student.view_sensitive");
    const { rows: enrollments } = await postgresService.query(
      `SELECT st.student_no, st.status, st.status_reason, st.admission_date, t.name AS institution, p.name AS program, st.institution_id = $2 AS here
       FROM acad_students st JOIN erp_tenants t ON t.id = st.institution_id JOIN acad_programs p ON p.id = st.program_id
       WHERE st.identity_id = $1 ORDER BY st.admission_date`,
      [identity.id, actor.institutionId]
    );
    const history = await otherInstitutions(actor.institutionId, identity.id);
    const { rows: documents } = await postgresService.query(
      `SELECT d.id, d.document_type, d.title, d.file_name, d.mime_type, d.size_bytes, d.created_at, t.name AS institution
       FROM student_documents d JOIN erp_tenants t ON t.id = d.institution_id WHERE d.identity_id = $1 ORDER BY d.created_at`,
      [identity.id]
    );
    const sensitiveTypes = ["BIRTH_CERTIFICATE", "NID_COPY", "PREVIOUS_CERTIFICATE", "OTHER"];
    const { rows: viewed } = await postgresService.query(
      "SELECT 1 FROM student_identity_events WHERE identity_id = $1 AND institution_id = $2 AND action = 'VIEWED_RECORD' AND actor_id = $3 AND created_at > NOW() - INTERVAL '1 hour'",
      [identity.id, actor.institutionId, actor.userId || ""]
    );
    if (!viewed[0]) await logEvent(postgresService, identity.id, actor, "VIEWED_RECORD", `${await tenantName(postgresService, actor.institutionId)} viewed the record.`);
    const ready = !(await activeElsewhere(postgresService, actor.institutionId, identity.id)) && !access.enrolledHere;
    return {
      identity: identityView(identity, canSee),
      enrollments: enrollments.map((row: any) => ({ institution: row.institution, studentNo: row.student_no, program: row.program, admittedOn: row.admission_date, status: row.status, statusReason: row.status_reason, here: row.here })),
      terms: history?.terms || [],
      documents: documents.filter((row: any) => canSee || !sensitiveTypes.includes(row.document_type)).map((row: any) => ({
        id: row.id, type: row.document_type, title: row.title, fileName: row.file_name, mimeType: row.mime_type, sizeBytes: row.size_bytes, institution: row.institution, createdAt: toIso(row.created_at),
      })),
      canAdmit: ready,
      admitBlockedBy: ready ? null : access.enrolledHere ? "This student is, or was, a student here: re-admit them from their record." : "The student is still enrolled at another institution. It must release the student on transfer first.",
    };
  },

  async document(actor: Actor, permanentId: unknown, documentId: string) {
    const identity = await identityByUid(postgresService, permanentId);
    const access = await accessOf(postgresService, actor.institutionId, identity.id);
    if (!access.any) fail(403, "You do not have access to this student's record.");
    const { rows } = await postgresService.query("SELECT * FROM student_documents WHERE id = $1 AND identity_id = $2", [documentId, identity.id]);
    const row = rows[0];
    if (!row) fail(404, "Document not found.");
    if (["BIRTH_CERTIFICATE", "NID_COPY", "PREVIOUS_CERTIFICATE", "OTHER"].includes(row.document_type) && !actor.permissions.includes("student.view_sensitive")) {
      fail(403, "Opening this document needs permission to see sensitive details.");
    }
    await logEvent(postgresService, identity.id, actor, "VIEWED_DOCUMENT", `Opened ${row.title || row.file_name}.`);
    return { id: row.id, fileName: row.file_name, mimeType: row.mime_type, contentBase64: Buffer.from(row.content).toString("base64") };
  },

  // ---- Joining: called from admission when a permanent ID is given ----

  async identityForTransferIn(tx: PoolClient, actor: Actor, permanentId: unknown) {
    const identity = await identityByUid(tx, permanentId);
    const access = await accessOf(tx, actor.institutionId, identity.id);
    if (access.enrolledHere) fail(409, "This student is, or was, a student here: re-admit them from their record.");
    if (!access.granted) failWith(403, "Open the student's record first: enter the family's transfer code, or ask the institution that holds it.", { code: "NO_ACCESS" });
    if (await activeElsewhere(tx, actor.institutionId, identity.id)) {
      fail(409, "The student is still enrolled at another institution. It must release the student on transfer first.");
    }
    return (await tx.query("SELECT * FROM student_identities WHERE id = $1 FOR UPDATE", [identity.id])).rows[0];
  },

  async completeTransferIn(tx: PoolClient, actor: Actor, identity: any, from: string) {
    await tx.query(
      "UPDATE student_transfers SET status = 'COMPLETED', to_institution_id = $2, joined_at = NOW() WHERE identity_id = $1 AND status = 'RELEASED'",
      [identity.id, actor.institutionId]
    );
    await logEvent(tx, identity.id, actor, "TRANSFERRED_IN", `Joined ${await tenantName(tx, actor.institutionId)} by transfer${from ? ` from ${from}` : ""}.`);
  },

  async previousInstitution(tx: PoolClient, identityId: string, institutionId: string) {
    const { rows } = await tx.query(
      `SELECT t.name, st.guardian_name, st.guardian_phone, st.guardian_email, st.guardian_relationship FROM acad_students st JOIN erp_tenants t ON t.id = st.institution_id
       WHERE st.identity_id = $1 AND st.institution_id <> $2 ORDER BY st.created_at DESC LIMIT 1`,
      [identityId, institutionId]
    );
    return rows[0] || null;
  },
};
