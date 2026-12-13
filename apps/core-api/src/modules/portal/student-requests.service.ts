import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { amount, date, fail, inTx, oneOf, text, whole } from "../academics/academics.common";
import { FlowGroup, applicationsService, createApplication, registerApplicationType } from "../applications/applications.service";
import { Fact } from "../applications/flow-conditions";
import { AWARD_TYPES, awardOf, giveAward } from "../scholarship/awards.service";
import { programForApplication, programsService } from "../scholarship/scholarship.service";

// Student requests: transcript, certificate, ID card, hostel seat, scholarship and grievance.
// The student, or a guardian for their ward, applies in the portal. Each request is an
// application with the institution's signature flow; whoever holds the kind's permission
// decides, and after approval the office marks it done (issued, handed over, resolved).

type Field = {
  key: string; label: string; type: "text" | "textarea" | "select" | "number" | "date" | "amount";
  options?: string[]; required?: boolean; max?: number; min?: number; help?: string;
};
type Kind = {
  label: string; icon: string; decisionPermission: string; decisionLabel: string; doneLabel: string; doneHint: string;
  fields: Field[]; document?: { label: string; required?: boolean };
  title: (answers: Record<string, any>) => string;
  // Carries out an approval in the module it belongs to; returns lines for the application and,
  // when nothing is left for the office to do, the note that marks the request done.
  onApprove?: (tx: PoolClient, actor: Actor, request: any, application: any, body: any) => Promise<{ lines: [string, string][]; done?: string }>;
};

const KINDS: Record<string, Kind> = {
  TRANSCRIPT: {
    label: "Transcript", icon: "📑", decisionPermission: "application.process_documents", decisionLabel: "Registrar's decision",
    doneLabel: "Mark as issued", doneHint: "For example: ready for collection at the registrar's office, room 102.",
    fields: [
      { key: "purpose", label: "Purpose", type: "select", options: ["Higher studies", "Job application", "Scholarship", "Personal", "Other"], required: true },
      { key: "copies", label: "Copies", type: "number", min: 1, max: 10, required: true },
      { key: "delivery", label: "How to receive it", type: "select", options: ["Collect from the office", "By courier", "By email (PDF)"], required: true },
      { key: "address", label: "Courier address or email (if not collecting)", type: "textarea", max: 500 },
      { key: "notes", label: "Anything else", type: "textarea", max: 500 },
    ],
    title: (a) => `Transcript: ${a.copies} cop${Number(a.copies) === 1 ? "y" : "ies"} for ${String(a.purpose).toLowerCase()}`,
  },
  CERTIFICATE: {
    label: "Certificate", icon: "🎓", decisionPermission: "application.process_documents", decisionLabel: "Registrar's decision",
    doneLabel: "Mark as issued", doneHint: "For example: signed certificate ready for collection.",
    fields: [
      { key: "certificate", label: "Certificate", type: "select", options: ["Character certificate", "Studentship (bonafide) certificate", "Completion certificate", "Testimonial", "Other"], required: true },
      { key: "purpose", label: "Purpose", type: "text", max: 200, required: true },
      { key: "copies", label: "Copies", type: "number", min: 1, max: 5, required: true },
      { key: "notes", label: "Anything else", type: "textarea", max: 500 },
    ],
    title: (a) => `${a.certificate}`,
  },
  ID_CARD: {
    label: "ID card", icon: "🪪", decisionPermission: "application.process_documents", decisionLabel: "Office decision",
    doneLabel: "Mark as handed over", doneHint: "For example: new card handed over; old card returned.",
    fields: [
      { key: "reason", label: "Why", type: "select", options: ["First card", "Lost", "Damaged", "Details changed"], required: true },
      { key: "details", label: "Details", type: "textarea", max: 500, help: "If lost: when and where. If details changed: what changed." },
    ],
    document: { label: "Recent photo (optional — picture or PDF, up to 3 MB)" },
    title: (a) => `ID card: ${String(a.reason).toLowerCase()}`,
  },
  HOSTEL_SEAT: {
    label: "Hostel seat", icon: "🏠", decisionPermission: "hostel.manage_allocations", decisionLabel: "Hostel decision",
    doneLabel: "Mark as allotted", doneHint: "For example: room B-204, seat 2, from 1 July.",
    fields: [
      { key: "roomType", label: "Room wanted", type: "select", options: ["Any", "Single", "Shared"], required: true },
      { key: "fromDate", label: "Needed from", type: "date", required: true },
      { key: "reason", label: "Why you need a seat", type: "textarea", max: 1000, required: true, help: "For example: distance from home, travel time." },
    ],
    title: (a) => `Hostel seat from ${a.fromDate}`,
  },
  SCHOLARSHIP: {
    label: "Scholarship", icon: "🏅", decisionPermission: "application.process_scholarships", decisionLabel: "Scholarship committee",
    doneLabel: "Mark as awarded", doneHint: "For example: 50% tuition waiver for this term, applied to the fees.",
    fields: [
      { key: "scheme", label: "Scholarship or aid applied for", type: "text", max: 150, required: true, help: "For example: merit scholarship, need-based aid, tuition waiver." },
      { key: "income", label: "Family income per month (Tk)", type: "amount", required: true },
      { key: "result", label: "Last result (GPA or marks)", type: "text", max: 50 },
      { key: "reason", label: "Why you are applying", type: "textarea", max: 1500, required: true },
    ],
    document: { label: "Supporting document (marksheet, income proof — PDF or picture, up to 3 MB)" },
    title: (a) => `Scholarship: ${a.scheme}`,
  },
  GRIEVANCE: {
    label: "Grievance / objection", icon: "⚖️", decisionPermission: "application.handle_grievances", decisionLabel: "Grievance cell",
    doneLabel: "Mark as resolved", doneHint: "What was done about it.",
    fields: [
      { key: "category", label: "About", type: "select", options: ["Academic", "Exam result", "Fees", "Hostel", "Harassment or misconduct", "Facilities", "Other"], required: true },
      { key: "subject", label: "Subject", type: "text", max: 150, required: true },
      { key: "description", label: "What happened", type: "textarea", max: 3000, required: true },
    ],
    document: { label: "Evidence (optional — PDF or picture, up to 3 MB)" },
    title: (a) => `${a.category}: ${a.subject}`,
  },
};
export const REQUEST_KINDS = Object.keys(KINDS);

const studentRecord = async (db: PoolClient | typeof postgresService, institutionId: string, studentNo: string) =>
  (await db.query(
    `SELECT st.*, p.name AS program_name FROM acad_students st JOIN acad_programs p ON p.id = st.program_id
     WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2)`, [institutionId, studentNo])).rows[0] || null;

const taka = (value: number) => `Tk ${value.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

// Hostel: approval opens a hostel application for the warden, filled in from the student's
// record. When the warden gives a seat in Hostel, the request is done by itself.
KINDS.HOSTEL_SEAT.onApprove = async (tx, actor, request, application) => {
  const existing = (await tx.query(
    "SELECT id, status, room_label, seat_number FROM hostel_allocations WHERE institution_id = $1 AND LOWER(student_id) = LOWER($2) AND status IN ('Pending', 'Allocated') FOR UPDATE",
    [actor.institutionId, request.student_no])).rows[0];
  if (existing?.status === "Allocated") fail(409, `${request.student_name} already has a hostel seat (seat ${existing.seat_number}, ${existing.room_label}). Reject this request instead.`);
  let allocationId = existing?.id;
  if (!allocationId) {
    const student = await studentRecord(tx, actor.institutionId, request.student_no);
    const answers = request.answers || {};
    allocationId = newId();
    await tx.query(
      `INSERT INTO hostel_allocations (id, institution_id, student_id, student_name, department, student_phone, student_email, guardian_name, guardian_phone,
         guardian_relationship, preferred_hostel, notes, start_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [allocationId, actor.institutionId, request.student_no, request.student_name.slice(0, 100), (student?.program_name || "").slice(0, 100),
        (student?.phone || "").slice(0, 20), (student?.email || "").slice(0, 255), (student?.guardian_name || "").slice(0, 100), (student?.guardian_phone || "").slice(0, 20),
        (student?.guardian_relationship || "").slice(0, 100), answers.roomType && answers.roomType !== "Any" ? `${answers.roomType} room` : "",
        `From application ${application.reference_no}: ${answers.reason || ""}`.slice(0, 500), answers.fromDate || null]);
  }
  await tx.query("UPDATE student_requests SET hostel_allocation_id = $2 WHERE id = $1", [request.id, allocationId]);
  return { lines: [["Hostel", existing ? "Linked to the student's waiting hostel application. Give a seat in Hostel → Allocations." : "A hostel application was opened. Give a seat in Hostel → Allocations."]] };
};

// Scholarship: a waiver on fees (a percentage, or one sum from the oldest invoice) or money paid to
// the student. "No fee waiver" leaves it for the office to mark done. What was applied for
// (a program of the scholarship module) fills in whatever the committee did not change.
KINDS.SCHOLARSHIP.onApprove = async (tx, actor, request, application, body) => {
  if (oneOf(body?.awardType, "Award", [...AWARD_TYPES, "NONE"] as const, "NONE") === "NONE") return { lines: [["Award", "No fee waiver (recorded separately)"]] };
  const program = request.scholarship_id ? (await tx.query("SELECT * FROM sch_programs WHERE id = $1", [request.scholarship_id])).rows[0] : null;
  const award = awardOf(body, program && program.award_type === body.awardType ? program : null);
  const student = await studentRecord(tx, actor.institutionId, request.student_no);
  if (!student) fail(409, "This student has no academic record, so nothing can be waived or paid. Choose No fee waiver.");
  const given = await giveAward(tx, actor, { program, name: program?.name || String(request.answers?.scheme || "Scholarship"), student, award, requestId: request.id, reference: application.reference_no });
  await tx.query("UPDATE student_requests SET award = $2 WHERE id = $1", [request.id, JSON.stringify({ type: award.type, value: award.value, total: given.total, invoices: given.invoices, awardId: given.awardId })]);
  return { lines: [["Award", given.note]], done: given.note };
};

const DOCUMENT_TYPES: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };
const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;
const STATUS_LABELS: Record<string, string> = { PENDING: "Waiting", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Withdrawn", COMPLETED: "Done" };

const kindOf = (kind: unknown) => {
  const found = KINDS[String(kind)];
  if (!found) fail(400, `Kind must be one of: ${REQUEST_KINDS.join(", ")}.`);
  return found as Kind;
};

const answersOf = (kind: Kind, body: any) => {
  const raw = body?.answers || {};
  const answers: Record<string, string | number> = {};
  for (const field of kind.fields) {
    const value = raw[field.key];
    const empty = value === undefined || value === null || value === "";
    if (empty) {
      if (field.required) fail(400, `${field.label} is required.`);
      continue;
    }
    if (field.type === "select") answers[field.key] = oneOf(value, field.label, field.options as string[]);
    else if (field.type === "number") answers[field.key] = whole(value, field.label, field.min ?? 0, field.max ?? 1000);
    else if (field.type === "amount") answers[field.key] = amount(value, field.label, 0, 100_000_000);
    else if (field.type === "date") answers[field.key] = date(value, field.label, true) as string;
    else answers[field.key] = text(value, field.label, field.max ?? 500, field.required);
  }
  return answers;
};

const documentOf = (kind: Kind, body: any) => {
  if (!body?.documentBase64) {
    if (kind.document?.required) fail(400, `${kind.document.label} is required.`);
    return null;
  }
  if (!kind.document) fail(400, "This request takes no attachment.");
  const name = text(body?.documentName, "Document name", 200, true);
  const type = DOCUMENT_TYPES[name.split(".").pop()?.toLowerCase() || ""];
  if (!type) fail(400, "Attach a PDF or a picture (PDF, JPG, PNG).");
  const base64 = String(body.documentBase64).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) fail(400, "The document could not be read.");
  if (Math.floor((base64.length * 3) / 4) > MAX_DOCUMENT_BYTES) fail(400, "The document must be 3 MB or smaller.");
  return { name, type: type as string, base64 };
};

const shown = (field: Field, value: unknown) => (field.type === "amount" ? `Tk ${Number(value).toLocaleString("en-US")}` : String(value));

const SELECT = `SELECT r.id, r.institution_id, r.kind, r.student_no, r.student_name, r.applied_by_user, r.applied_by_name, r.applied_by_role, r.title, r.answers,
    r.document_name, r.status, r.decided_by, r.decided_at, r.decision_note, r.completed_by, r.completed_at, r.completion_note, r.created_at,
    r.application_id, r.hostel_allocation_id, r.award, r.scholarship_id, a.reference_no, a.status AS application_status,
    (SELECT s.label FROM app_steps s WHERE s.application_id = a.id AND s.status = 'PENDING' LIMIT 1) AS current_step
  FROM student_requests r LEFT JOIN app_applications a ON a.id = r.application_id`;

const fromRow = (row: any) => {
  const kind = KINDS[row.kind];
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: kind?.label || row.kind,
    icon: kind?.icon || "📄",
    studentNo: row.student_no,
    studentName: row.student_name,
    appliedBy: row.applied_by_name,
    appliedByRole: row.applied_by_role,
    title: row.title,
    answers: (kind?.fields || []).filter((field) => row.answers?.[field.key] !== undefined).map((field) => ({ label: field.label, value: shown(field, row.answers[field.key]) })),
    documentName: row.document_name,
    status: row.status,
    statusLabel: STATUS_LABELS[row.status] || row.status,
    decidedBy: row.decided_by,
    decidedAt: toIso(row.decided_at),
    decisionNote: row.decision_note,
    completedBy: row.completed_by,
    completedAt: toIso(row.completed_at),
    completionNote: row.completion_note,
    doneLabel: kind?.doneLabel || "Mark as done",
    doneHint: kind?.doneHint || "",
    createdAt: toIso(row.created_at),
    application: row.application_id ? { id: row.application_id, referenceNo: row.reference_no, status: row.application_status, currentStep: row.current_step || "" } : null,
  };
};

// Where each kind is shown in the workflow engine, and what its conditions may look at.
const GROUPS: Record<string, FlowGroup> = { TRANSCRIPT: "CERTIFICATE", CERTIFICATE: "CERTIFICATE", ID_CARD: "CERTIFICATE", SCHOLARSHIP: "PAYMENT" };
const factsOf = (kind: Kind): Fact[] => kind.fields.filter((field) => field.type !== "date").map((field) => ({
  key: field.key, label: field.label, type: field.type === "select" ? "choice" : ["number", "amount"].includes(field.type) ? "number" : "text",
  ...(field.options ? { options: field.options } : {}),
}));

for (const [type, kind] of Object.entries(KINDS)) {
  registerApplicationType(type, {
    group: GROUPS[type] || "GENERAL",
    facts: factsOf(kind),
    // A grievance may be about the class teacher, so it is never sent to them by itself.
    aboutStudent: type !== "GRIEVANCE",
    label: `${kind.label} request`,
    decisionPermission: kind.decisionPermission,
    decisionLabel: kind.decisionLabel,
    async onDecide(tx, actor, name, application, decision, body) {
      const row = (await tx.query("SELECT * FROM student_requests WHERE id = $1 FOR UPDATE", [application.source_id])).rows[0];
      if (!row) fail(404, "The request of this application no longer exists.");
      if (row.status !== "PENDING") fail(409, "This request is already decided.");
      const note = text(body?.note, decision === "REJECT" ? "Reason" : "Comment", 1000, decision === "REJECT");
      const status = decision === "APPROVE" ? "APPROVED" : "REJECTED";
      await tx.query("UPDATE student_requests SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1", [row.id, status, name, note]);
      if (decision === "APPROVE" && kind.onApprove) {
        const result = await kind.onApprove(tx, actor, row, application, body);
        await tx.query("UPDATE app_applications SET details = details || $2::jsonb WHERE id = $1", [application.id, JSON.stringify(result.lines)]);
        if (result.done) {
          await tx.query("UPDATE student_requests SET status = 'COMPLETED', completed_by = $2, completed_at = NOW(), completion_note = $3 WHERE id = $1",
            [row.id, name, result.done.slice(0, 1000)]);
        }
      }
      await audit(tx, actor, `student.request.${decision.toLowerCase()}`, "student_request", row.id, `${status === "APPROVED" ? "Approved" : "Rejected"} ${kind.label.toLowerCase()} request of ${row.student_no}.`);
    },
    async onCancel(tx, application) {
      await tx.query("UPDATE student_requests SET status = 'CANCELLED' WHERE id = $1 AND status = 'PENDING'", [application.source_id]);
    },
    async attachment(application) {
      const row = (await postgresService.query("SELECT document_name, document_type, document_base64 FROM student_requests WHERE id = $1", [application.source_id])).rows[0];
      return row?.document_base64 ? { name: row.document_name, mimeType: row.document_type, contentBase64: row.document_base64 } : null;
    },
  });
}

// A hostel seat request is done once the warden has given the seat in Hostel.
const syncHostel = async (institutionId: string) => {
  const { rows } = await postgresService.query(
    `UPDATE student_requests r SET status = 'COMPLETED', completed_by = 'Hostel', completed_at = COALESCE(h.allocated_at, NOW()),
       completion_note = 'Seat ' || h.seat_number || ', ' || h.room_label
     FROM hostel_allocations h
     WHERE r.institution_id = $1 AND r.kind = 'HOSTEL_SEAT' AND r.status = 'APPROVED' AND h.id = r.hostel_allocation_id AND h.status = 'Allocated'
     RETURNING r.application_id, r.completion_note`, [institutionId]);
  for (const row of rows) {
    if (!row.application_id) continue;
    await postgresService.query(
      "INSERT INTO app_events (id, institution_id, application_id, action, actor_name, comment) VALUES ($1, $2, $3, 'COMPLETED', 'Hostel', $4)",
      [newId(), institutionId, row.application_id, row.completion_note]);
    await postgresService.query("UPDATE app_applications SET details = details || $2::jsonb WHERE id = $1",
      [row.application_id, JSON.stringify([["Done", row.completion_note]])]);
  }
};

const mayProcess = (actor: Actor, kind: string) => actor.permissions.includes(KINDS[kind].decisionPermission) || actor.permissions.includes("application.view_all");

// A kind is offered only when the institution has the module of whoever decides it: a hostel on its
// own offers a hostel seat, not a transcript.
const moduleOfKind = (kind: Kind) => kind.decisionPermission.split(".")[0];
// An unknown kind is not refused here: apply() answers it with a 400.
export const offeredKind = (kindId: string, modules: string[]) => !KINDS[kindId] || modules.includes(moduleOfKind(KINDS[kindId]));

// Marks an approved request done, with what was done. The caller has checked who asks.
export const finishRequest = async (tx: PoolClient, actor: Actor, id: string, note: string) => {
  const row = (await tx.query("SELECT * FROM student_requests WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
  if (!row) fail(404, "Request not found.");
  if (row.status !== "APPROVED") fail(409, "Only an approved request can be marked done.");
  const name = (await tx.query("SELECT full_name FROM erp_users WHERE id = $1", [actor.userId])).rows[0]?.full_name || actor.email;
  await tx.query("UPDATE student_requests SET status = 'COMPLETED', completed_by = $2, completed_at = NOW(), completion_note = $3 WHERE id = $1", [id, name, note]);
  if (row.application_id) {
    await tx.query("UPDATE app_applications SET details = details || $2::jsonb, updated_at = NOW() WHERE id = $1",
      [row.application_id, JSON.stringify([["Done", `${note} (${name})`]])]);
    await tx.query(
      "INSERT INTO app_events (id, institution_id, application_id, action, actor_user_id, actor_name, comment) VALUES ($1, $2, $3, 'COMPLETED', $4, $5, $6)",
      [newId(), actor.institutionId, row.application_id, actor.userId, name.slice(0, 255), note]);
  }
  await audit(tx, actor, "student.request.complete", "student_request", id, `${KINDS[row.kind].label} request of ${row.student_no} done: ${note}`);
};

export const studentRequestsService = {
  kinds: (modules: string[]) => Object.entries(KINDS).filter(([, kind]) => modules.includes(moduleOfKind(kind))).map(([id, kind]) => ({
    id, label: kind.label, icon: kind.icon, fields: kind.fields, document: kind.document || null, decisionLabel: kind.decisionLabel, doneLabel: kind.doneLabel,
  })),

  // studentNo is the portal's subject: the student themself, or a ward of the guardian.
  async apply(actor: Actor & { fullName: string }, role: "STUDENT" | "GUARDIAN", studentNo: string, studentName: string, body: any) {
    const kindId = oneOf(body?.kind, "Kind", REQUEST_KINDS);
    const kind = kindOf(kindId);
    const programId = kindId === "SCHOLARSHIP" ? text(body?.programId, "Scholarship", 64) : "";
    const name = programId ? (await programsService.row(actor.institutionId, programId)).name : "";
    const answers = answersOf(kind, programId ? { ...body, answers: { ...body?.answers, scheme: name } } : body);
    const program = programId ? await programForApplication(actor.institutionId, programId, studentNo, Number(answers.income)) : null;
    const document = documentOf(kind, body);
    const title = kind.title(answers).slice(0, 200);
    const id = newId();
    await inTx(async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`student-request:${actor.institutionId}:${studentNo.toLowerCase()}`]);
      // One open request of a kind at a time (a grievance may be filed as often as needed).
      if (kindId !== "GRIEVANCE") {
        // Two scholarships may be asked for at the same time, but not the same one twice.
        const open = (await tx.query("SELECT 1 FROM student_requests WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND kind = $3 AND status = 'PENDING' AND scholarship_id IS NOT DISTINCT FROM $4",
          [actor.institutionId, studentNo, kindId, programId || null])).rows[0];
        if (open) fail(409, `There is already a ${kind.label.toLowerCase()} request waiting. Withdraw it or wait for the decision.`);
      }
      if (kindId === "HOSTEL_SEAT") {
        const seat = (await tx.query("SELECT room_label, seat_number FROM hostel_allocations WHERE institution_id = $1 AND LOWER(student_id) = LOWER($2) AND status = 'Allocated'",
          [actor.institutionId, studentNo])).rows[0];
        if (seat) fail(409, `${studentName} already has a hostel seat (seat ${seat.seat_number}, ${seat.room_label}).`);
      }
      const student = (await tx.query(
        `SELECT p.name AS program, s.name AS section FROM acad_students st JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections s ON s.id = st.section_id
         WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2)`, [actor.institutionId, studentNo])).rows[0];
      await tx.query(
        `INSERT INTO student_requests (id, institution_id, kind, student_no, student_name, applied_by_user, applied_by_name, applied_by_role, title, answers,
           document_name, document_type, document_base64, scholarship_id, eligibility) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [id, actor.institutionId, kindId, studentNo, studentName, actor.userId, actor.fullName, role, title, JSON.stringify(answers),
          document?.name || "", document?.type || "", document?.base64 || null, programId || null, program ? JSON.stringify(program.rules) : null]);
      const lines = kind.fields.filter((field) => answers[field.key] !== undefined).map((field) => [field.label, shown(field, answers[field.key])] as [string, string]);
      const application = await createApplication(tx, {
        institutionId: actor.institutionId, type: kindId, title,
        applicantUserId: actor.userId, applicantName: actor.fullName,
        summary: `${studentName} (${studentNo}): ${lines.map(([label, value]) => `${label}: ${value}`).join("; ")}`,
        details: [
          ["Student", `${studentName} (${studentNo})`],
          ...(student ? [["Program", `${student.program}${student.section ? `, ${student.section}` : ""}`] as [string, string]] : []),
          ["Applied by", `${actor.fullName} (${role === "GUARDIAN" ? "guardian" : "student"})`],
          ...lines,
          ...(program?.rules || []).map((rule) => [rule.rule, `${rule.has} (needs: ${rule.needs})`] as [string, string]),
          ...(document ? [["Attachment", document.name] as [string, string]] : []),
        ],
        sourceModule: "student-request", sourceId: id, studentNo, facts: answers,
      });
      await tx.query("UPDATE student_requests SET application_id = $2 WHERE id = $1", [id, application.id]);
      await audit(tx, actor, "student.request.apply", "student_request", id, `${kind.label} request for ${studentNo} (${application.referenceNo}).`);
    });
    return this.get(actor.institutionId, id);
  },

  async get(institutionId: string, id: string) {
    await syncHostel(institutionId);
    const row = (await postgresService.query(`${SELECT} WHERE r.institution_id = $1 AND r.id = $2`, [institutionId, id])).rows[0];
    if (!row) fail(404, "Request not found.");
    return fromRow(row);
  },

  async ofStudent(institutionId: string, studentNo: string) {
    await syncHostel(institutionId);
    const { rows } = await postgresService.query(`${SELECT} WHERE r.institution_id = $1 AND LOWER(r.student_no) = LOWER($2) ORDER BY r.created_at DESC LIMIT 100`,
      [institutionId, studentNo]);
    return rows.map(fromRow);
  },

  // Whoever applied may withdraw it while it is waiting.
  async cancel(actor: Actor, studentNo: string, id: string) {
    const row = (await postgresService.query("SELECT * FROM student_requests WHERE institution_id = $1 AND id = $2 AND LOWER(student_no) = LOWER($3)",
      [actor.institutionId, id, studentNo])).rows[0];
    if (!row) fail(404, "Request not found.");
    if (row.applied_by_user !== actor.userId) fail(403, "Only the person who applied can withdraw it.");
    if (row.status !== "PENDING") fail(409, "Only a request that is still waiting can be withdrawn.");
    await applicationsService.cancel(actor, row.application_id);
    return this.get(actor.institutionId, id);
  },

  // The office's list of one kind: everything, with what still has to be issued or done.
  async list(actor: Actor, kindId: string, filters: { status?: string; search?: string }) {
    kindOf(kindId);
    if (!mayProcess(actor, kindId)) fail(403, `Only people who handle ${KINDS[kindId].label.toLowerCase()} requests can see them all.`);
    if (kindId === "HOSTEL_SEAT") await syncHostel(actor.institutionId);
    const { rows } = await postgresService.query(
      `${SELECT} WHERE r.institution_id = $1 AND r.kind = $2 AND ($3::text IS NULL OR r.status = $3)
         AND ($4 = '' OR r.student_name ILIKE '%' || $4 || '%' OR r.student_no ILIKE '%' || $4 || '%' OR r.title ILIKE '%' || $4 || '%' OR a.reference_no ILIKE '%' || $4 || '%')
       ORDER BY (r.status = 'APPROVED') DESC, r.created_at DESC LIMIT 300`,
      [actor.institutionId, kindId, filters.status || null, filters.search || ""]);
    const counts = (await postgresService.query("SELECT status, COUNT(*)::int AS n FROM student_requests WHERE institution_id = $1 AND kind = $2 GROUP BY status",
      [actor.institutionId, kindId])).rows;
    const kind = KINDS[kindId];
    return {
      kind: { id: kindId, label: kind.label, icon: kind.icon, decisionLabel: kind.decisionLabel, doneLabel: kind.doneLabel, doneHint: kind.doneHint },
      counts: Object.fromEntries(counts.map((row: any) => [row.status, row.n])),
      requests: rows.map(fromRow),
    };
  },

  // After approval: issued, handed over, allotted, awarded or resolved.
  async complete(actor: Actor & { fullName?: string }, id: string, body: any) {
    const note = text(body?.note, "Note", 1000, true);
    await inTx(async (tx) => {
      const row = (await tx.query("SELECT * FROM student_requests WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!row) fail(404, "Request not found.");
      if (!actor.permissions.includes(KINDS[row.kind].decisionPermission)) fail(403, `Only people who handle ${KINDS[row.kind].label.toLowerCase()} requests can do this.`);
      await finishRequest(tx, actor, id, note);
    });
    return this.get(actor.institutionId, id);
  },

  // For the application page: the request behind an application, if any.
  async ofApplication(actor: Actor, applicationId: string) {
    await syncHostel(actor.institutionId);
    const row = (await postgresService.query(`${SELECT} WHERE r.institution_id = $1 AND r.application_id = $2`, [actor.institutionId, applicationId])).rows[0];
    if (!row) return null;
    const request = fromRow(row);
    const handles = actor.permissions.includes(KINDS[row.kind].decisionPermission);
    // What the decider needs to see: the hostel seat waiting in Hostel, or the invoices a scholarship can waive.
    let hostel = null;
    let openInvoices = null;
    let program = null;
    if (row.kind === "HOSTEL_SEAT" && handles) {
      const h = (await postgresService.query(
        `SELECT id, status, room_label, seat_number FROM hostel_allocations WHERE institution_id = $1
         AND (id = $2 OR (LOWER(student_id) = LOWER($3) AND status IN ('Pending', 'Allocated'))) ORDER BY (id = $2) DESC LIMIT 1`,
        [actor.institutionId, row.hostel_allocation_id || "", row.student_no])).rows[0];
      hostel = h ? { allocationId: h.id, status: h.status, room: h.room_label, seatNumber: h.seat_number, fromThisRequest: h.id === row.hostel_allocation_id } : null;
    }
    if (row.kind === "SCHOLARSHIP" && handles) {
      const student = await studentRecord(postgresService, actor.institutionId, row.student_no);
      openInvoices = student ? (await postgresService.query(
        `SELECT invoice_number, title, amount_due, outstanding_amount FROM fin_invoice_balances WHERE institution_id = $1 AND student_id = $2 AND status = 'ISSUED'
           AND outstanding_amount > 0 ORDER BY due_date, created_at`, [actor.institutionId, student.id])).rows.map((item: any) => ({
        invoiceNumber: item.invoice_number, title: item.title, amountDue: Number(item.amount_due), outstanding: Number(item.outstanding_amount),
      })) : [];
      const programRow = row.scholarship_id ? await programsService.row(actor.institutionId, row.scholarship_id).catch(() => null) : null;
      if (programRow) {
        program = { ...(await programsService.get(actor.institutionId, row.scholarship_id)), rules: (await programsService.check(actor.institutionId, programRow, row.student_no, Number(row.answers?.income) || null)).rules };
      }
    }
    return { ...request, award: row.award || null, hostel, openInvoices, program, canComplete: request.status === "APPROVED" && handles };
  },
};
