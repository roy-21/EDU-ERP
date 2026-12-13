import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { nextNumber } from "../hostel/hostel-billing.service";
import { date, fail, inTx, oneOf, text, todayBd } from "../academics/academics.common";
import { audit, entitledModules, permissionsOfUser, usersWithPermission } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";
import { absenceAlerts } from "../notifications/absence-alerts.service";
import { realtime } from "../../realtime/realtime";
import { deliverMessage, recipientsByUserIds } from "../applications/applications-notify.service";
import { EDIT_WINDOW_DAYS } from "../academics/teaching.service";
import { ATTENDANCE_CLAIMS, challenges, openTwin, studentOf } from "./complaints.challenges";

// Grievances from guardians and students, tracked until they are decided (module "objection").
// A case is one of:
//   COMPLAINT   anything, in the person's own words;
//   RESULT      a released exam mark the person thinks is wrong;
//   ATTENDANCE  an absent or late mark the person thinks is wrong;
//   PAYMENT     money paid that does not show, or shows against the wrong invoice;
//   APPEAL      a second look at a decided case, by someone other than the person who decided it.
// Challenges are checked against the record when raised and keep a snapshot of it. Every case gets a
// due date from its priority; the office sees what is overdue. Deciding a challenge records the
// outcome (accepted, partly, rejected). An attendance challenge can be accepted by correcting the
// mark from the case itself. The voice assistant can also open cases (source VOICE_AI).
// The person who raised a case follows it in the portal: replies, status changes, reopen, close with
// a rating, withdraw, appeal. Both sides are told in the app, live over the WebSocket; the raiser
// also gets an email when it is resolved.

export const VIEW = "objection.read";
export const HANDLE = "objection.update";
export const CORRECT_ATTENDANCE = "attendance.update";
export const APPROVE_ATTENDANCE = "attendance.approve";

export const CATEGORIES = [
  { id: "ACADEMIC", label: "Teaching & classes" },
  { id: "EXAM", label: "Exams & results" },
  { id: "ATTENDANCE", label: "Attendance" },
  { id: "FEES", label: "Fees & payments" },
  { id: "BULLYING", label: "Bullying or harassment" },
  { id: "STAFF", label: "Behaviour of a teacher or staff member" },
  { id: "FACILITIES", label: "Facilities, safety & cleanliness" },
  { id: "TRANSPORT", label: "Transport" },
  { id: "HOSTEL", label: "Hostel" },
  { id: "OTHER", label: "Something else" },
] as const;
const CATEGORY_IDS = CATEGORIES.map((item) => item.id);
const categoryLabel = (id: string) => CATEGORIES.find((item) => item.id === id)?.label || id;
// Raised at high priority from the start: the office should look at these first.
const SERIOUS = ["BULLYING", "STAFF"];

export const KINDS = ["COMPLAINT", "RESULT", "ATTENDANCE", "PAYMENT", "APPEAL"] as const;
type Kind = (typeof KINDS)[number];
const RAISABLE: Kind[] = ["COMPLAINT", "RESULT", "ATTENDANCE", "PAYMENT"];
const KIND_INFO: Record<Kind, { prefix: string; label: string }> = {
  COMPLAINT: { prefix: "CMP", label: "Complaint" },
  RESULT: { prefix: "RCH", label: "Result challenge" },
  ATTENDANCE: { prefix: "ACH", label: "Attendance challenge" },
  PAYMENT: { prefix: "PAY", label: "Payment issue" },
  APPEAL: { prefix: "APL", label: "Appeal" },
};
const kindWord = (kind: string) => (kind === "COMPLAINT" ? "complaint" : KIND_INFO[kind as Kind]?.label.toLowerCase() || "case");

const SOURCES = ["PORTAL", "VOICE_AI"] as const;
const OUTCOMES = ["ACCEPTED", "PARTLY", "REJECTED"] as const;
type Outcome = (typeof OUTCOMES)[number];
const OUTCOME_LABEL: Record<Outcome, string> = { ACCEPTED: "Accepted", PARTLY: "Partly accepted", REJECTED: "Not accepted" };

const PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
const DUE_DAYS: Record<string, number> = { URGENT: 2, HIGH: 5, NORMAL: 10, LOW: 15 };
const STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"] as const;
type Status = (typeof STATUSES)[number];
const STATUS_LABEL: Record<Status, string> = { OPEN: "Open", IN_PROGRESS: "Being looked into", RESOLVED: "Resolved", CLOSED: "Closed" };
const ACTIVE: Status[] = ["OPEN", "IN_PROGRESS"];

const PER_DAY = 5;
const MAX_BODY = 4000;
const APPEAL_WINDOW_DAYS = 30;

export type Raiser = { institutionId: string; userId: string; role: string; name: string };
export type Staff = { institutionId: string; userId: string; email: string; name: string; permissions: string[]; role: string; linkedType: string | null; linkedId: string | null };

// What the raiser sees of the timeline: internal notes, assignment, priority and due dates stay with the office.
const RAISER_KINDS = ["CREATED", "REPLY", "STATUS", "RATING", "APPEALED", "CORRECTED"];

const addDays = (day: string, days: number) => {
  const value = new Date(`${day}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};
const dueFor = (priority: string) => addDays(todayBd(), DUE_DAYS[priority] ?? 10);

const complaintOut = (row: any, forStaff: boolean) => {
  const overdue = ACTIVE.includes(row.status) && Boolean(row.due_on) && row.due_on < todayBd();
  return {
    id: row.id,
    referenceNo: row.reference_no,
    kind: row.kind,
    kindLabel: KIND_INFO[row.kind as Kind]?.label || row.kind,
    source: row.source,
    studentNo: row.student_no,
    studentName: row.student_name,
    raisedBy: { role: row.raised_by_role, name: row.raised_by_name },
    category: row.category,
    categoryLabel: categoryLabel(row.category),
    subject: row.subject,
    description: row.description,
    details: row.details || {},
    parentId: row.parent_id,
    priority: row.priority,
    status: row.status as Status,
    statusLabel: STATUS_LABEL[row.status as Status],
    outcome: row.outcome,
    outcomeLabel: row.outcome ? OUTCOME_LABEL[row.outcome as Outcome] : null,
    resolution: row.resolution,
    rating: row.rating,
    ...(forStaff ? {
      assignedTo: row.assigned_user_id ? { userId: row.assigned_user_id, name: row.assigned_name } : null,
      dueOn: row.due_on,
      overdue,
      callSessionId: row.call_session_id || null,
    } : {}),
    firstResponseAt: toIso(row.first_response_at),
    resolvedAt: toIso(row.resolved_at),
    closedAt: toIso(row.closed_at),
    lastActivityAt: toIso(row.last_activity_at),
    createdAt: toIso(row.created_at),
  };
};

const eventOut = (row: any) => ({
  id: row.id, kind: row.kind, side: row.author_side, authorName: row.author_name, body: row.body,
  from: row.from_value, to: row.to_value, createdAt: toIso(row.created_at),
});

const bodyOf = (value: unknown, label: string, min = 1) => {
  const body = text(value, label, MAX_BODY, true);
  if (body.length < min) fail(400, `${label} needs at least ${min} characters.`);
  return body;
};

type Side = "RAISER" | "STAFF" | "SYSTEM";
const addEvent = (tx: PoolClient, complaintId: string, e: { kind: string; side: Side; userId: string | null; name: string; body?: string; from?: string | null; to?: string | null }) =>
  tx.query(
    `INSERT INTO cmp_complaint_events (id, complaint_id, kind, author_user_id, author_side, author_name, body, from_value, to_value, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, clock_timestamp())`,
    [newId(), complaintId, e.kind, e.userId, e.side, e.name.slice(0, 255), e.body || "", e.from ?? null, e.to ?? null]);

const touch = (tx: PoolClient, id: string) => tx.query("UPDATE cmp_complaints SET last_activity_at = NOW(), updated_at = NOW() WHERE id = $1", [id]);

const lockOf = async (tx: PoolClient, institutionId: string, id: string) => {
  const row = (await tx.query("SELECT * FROM cmp_complaints WHERE institution_id = $1 AND id = $2 FOR UPDATE", [institutionId, id])).rows[0];
  if (!row) fail(404, "Case not found.");
  return row;
};

// The raiser's own case about this student; anything else is "not found".
const lockMine = async (tx: PoolClient, raiser: Raiser, studentNo: string, id: string) => {
  const row = (await tx.query(
    `SELECT * FROM cmp_complaints WHERE institution_id = $1 AND id = $2 AND raised_by_user_id = $3 AND LOWER(student_no) = LOWER($4) FOR UPDATE`,
    [raiser.institutionId, id, raiser.userId, studentNo])).rows[0];
  if (!row) fail(404, "Case not found.");
  return row;
};

const insertCase = (tx: PoolClient, c: {
  institutionId: string; kind: Kind; source: string; studentNo: string; studentName: string; userId: string | null; role: string; name: string;
  category: string; subject: string; description: string; priority: string; details: object; parentId?: string | null; callSessionId?: string;
}) => nextNumber(tx, KIND_INFO[c.kind].prefix, "cmp_complaint_seq", todayBd()).then(async (referenceNo) => (await tx.query(
  `INSERT INTO cmp_complaints (id, institution_id, reference_no, kind, source, student_no, student_name, raised_by_user_id, raised_by_role, raised_by_name,
     category, subject, description, priority, details, parent_id, due_on, call_session_id)
   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING *`,
  [newId(), c.institutionId, referenceNo, c.kind, c.source, c.studentNo, c.studentName.slice(0, 150), c.userId, c.role, c.name.slice(0, 255),
    c.category, c.subject.slice(0, 200), c.description, c.priority, JSON.stringify(c.details), c.parentId || null, dueFor(c.priority), c.callSessionId || ""])).rows[0]);

// ---- Telling people -------------------------------------------------------

const portalLink = (row: any) => `/portal?student=${encodeURIComponent(row.student_no)}&tab=complaints&complaint=${encodeURIComponent(row.id)}`;
const OFFICE_PAGE: Record<string, string> = {
  COMPLAINT: "complaint", RESULT: "result-challenge", ATTENDANCE: "attendance-challenge", PAYMENT: "payment-issue", APPEAL: "appeal",
};
const officeLink = (row: any) =>
  `/admin/objection/${row.source === "VOICE_AI" ? "ai-notices" : OFFICE_PAGE[row.kind] || "complaint"}?open=${encodeURIComponent(row.id)}`;

// Who on the staff hears about the raiser's side: the assigned person, or everyone who handles cases.
const staffAudience = async (row: any): Promise<string[]> =>
  row.assigned_user_id ? [row.assigned_user_id] : (await usersWithPermission(row.institution_id, HANDLE)).map((item) => item.userId);

const tellStaff = async (row: any, title: string, body: string, exceptUserId: string | null) => {
  const users = (await staffAudience(row)).filter((id) => id !== exceptUserId);
  await notificationService.send(users.map((userId) => ({
    institutionId: row.institution_id, userId, kind: "COMPLAINT", refKey: `complaint:${row.id}`, studentNo: row.student_no || undefined,
    title, body, link: officeLink(row), data: { complaintId: row.id, referenceNo: row.reference_no },
  })));
  realtime.toUsers(users, "complaint", { complaintId: row.id, status: row.status });
};

const tellRaiser = async (row: any, title: string, body: string) => {
  if (!row.raised_by_user_id) return;
  await notificationService.send([{
    institutionId: row.institution_id, userId: row.raised_by_user_id, kind: "COMPLAINT", refKey: `complaint:${row.id}`, studentNo: row.student_no,
    title, body, link: portalLink(row), data: { complaintId: row.id, referenceNo: row.reference_no },
  }]);
  realtime.toUser(row.raised_by_user_id, "complaint", { complaintId: row.id, status: row.status });
};

// A message that fails never undoes the change it is about.
const safely = async (what: string, work: () => Promise<unknown>) => {
  try {
    await work();
  } catch (err: any) {
    console.warn(`[Complaints] ${what}:`, err.message);
  }
};

const emailDecision = async (row: any, reason: string) => {
  if (!row.raised_by_user_id) return;
  const [person] = await recipientsByUserIds(row.institution_id, [row.raised_by_user_id]);
  if (!person) return;
  const brand = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [row.institution_id])).rows[0]?.name || "CERIMS";
  const word = kindWord(row.kind);
  const resolved = row.status === "RESOLVED";
  const decision = row.outcome ? `Decision: ${OUTCOME_LABEL[row.outcome as Outcome]}.\n\n` : "";
  const next = row.kind === "APPEAL" ? "The decision on an appeal is final. You can close it in the portal and tell us how it was handled."
    : `${resolved ? "If the problem is not solved, open it in the portal and reopen it. Otherwise you can close it and tell us how it was handled. " : ""}If you disagree with the decision you can appeal it from the portal within ${APPEAL_WINDOW_DAYS} days.`;
  await deliverMessage(row.institution_id, person, {
    kind: "COMPLAINT", sentBy: "Grievance cell", brand, subject: `${row.reference_no}: your ${word} is ${resolved ? "resolved" : "closed"}`,
    title: resolved ? `Your ${word} is marked resolved` : `Your ${word} is closed`,
    body: `Hello ${person.name || ""},\n\nThe office has ${resolved ? `marked your ${word} "${row.subject}" as resolved` : `closed your ${word} "${row.subject}" without a resolution`}.\n\n${decision}${reason}\n\n${next}`,
    rows: [["Reference", row.reference_no], ["Student", `${row.student_name} (${row.student_no})`], [KIND_INFO[row.kind as Kind]?.label || "Case", row.subject]],
    path: portalLink(row),
  });
};

// ---- Shared reads ---------------------------------------------------------

const timeline = async (complaintId: string, kinds: string[] | null) =>
  (await postgresService.query(
    `SELECT * FROM cmp_complaint_events WHERE complaint_id = $1 ${kinds ? "AND kind = ANY($2)" : ""} ORDER BY created_at, id`,
    kinds ? [complaintId, kinds] : [complaintId])).rows.map(eventOut);

const brief = (row: any) => row ? ({
  id: row.id, referenceNo: row.reference_no, kind: row.kind, kindLabel: KIND_INFO[row.kind as Kind]?.label || row.kind, subject: row.subject,
  status: row.status, statusLabel: STATUS_LABEL[row.status as Status], outcome: row.outcome, outcomeLabel: row.outcome ? OUTCOME_LABEL[row.outcome as Outcome] : null,
  resolution: row.resolution, resolvedAt: toIso(row.resolved_at), closedAt: toIso(row.closed_at),
}) : null;

const appealOf = async (id: string) => (await postgresService.query("SELECT * FROM cmp_complaints WHERE parent_id = $1", [id])).rows[0] || null;
const parentOf = async (row: any) => row.parent_id ? (await postgresService.query("SELECT * FROM cmp_complaints WHERE id = $1", [row.parent_id])).rows[0] || null : null;

// The office decided it: resolved, or closed by the office (not withdrawn by the raiser).
const decidedAt = async (row: any): Promise<Date | null> => {
  if (row.resolved_at) return new Date(row.resolved_at);
  if (row.status !== "CLOSED") return null;
  const last = (await postgresService.query(
    "SELECT author_side FROM cmp_complaint_events WHERE complaint_id = $1 AND kind = 'STATUS' AND to_value = 'CLOSED' ORDER BY created_at DESC, id DESC LIMIT 1",
    [row.id])).rows[0];
  return last?.author_side === "STAFF" ? new Date(row.closed_at) : null;
};

// Who on the staff decided a case: the person who resolved it, or who closed it without a resolution.
const deciderOf = async (db: PoolClient | typeof postgresService, row: any): Promise<string | null> => {
  if (!row) return null;
  if (row.resolved_by_user_id) return row.resolved_by_user_id;
  if (row.status !== "CLOSED") return null;
  const last = (await db.query(
    "SELECT author_user_id, author_side FROM cmp_complaint_events WHERE complaint_id = $1 AND kind = 'STATUS' AND to_value = 'CLOSED' ORDER BY created_at DESC, id DESC LIMIT 1",
    [row.id])).rows[0];
  return last?.author_side === "STAFF" ? last.author_user_id : null;
};

const firstDeciderOf = async (db: PoolClient | typeof postgresService, appeal: any): Promise<string | null> =>
  appeal.parent_id ? deciderOf(db, (await db.query("SELECT * FROM cmp_complaints WHERE id = $1", [appeal.parent_id])).rows[0]) : null;

// Back to being handled: not while the decision is under appeal (the appeal would lose what it is
// about), and not next to a newer open case about the same thing.
const assertCanReopen = async (tx: PoolClient, row: any) => {
  const appeal = (await tx.query("SELECT reference_no FROM cmp_complaints WHERE parent_id = $1", [row.id])).rows[0];
  if (appeal) fail(409, `This decision was appealed in ${appeal.reference_no}. Continue there.`);
  const twin = await openTwin(tx, { institutionId: row.institution_id, kind: row.kind, studentNo: row.student_no, details: row.details, exceptId: row.id });
  if (twin) fail(409, `The same thing is already being looked at in ${twin}. Continue there.`);
};

// Changing the register from a case follows the register's own rules: the class's own teacher for a
// week, and anyone with approve rights at any time. Returns why not, or null.
const cannotCorrect = async (staff: Staff, row: any): Promise<string | null> => {
  if (staff.permissions.includes(APPROVE_ATTENDANCE)) return null;
  if (!staff.permissions.includes(CORRECT_ATTENDANCE)) return "You need permission to change attendance to correct it from here.";
  const session = (await postgresService.query(
    `SELECT s.held_on, t.employee_no FROM acad_attendance_sessions s JOIN acad_classes k ON k.id = s.class_id LEFT JOIN acad_teachers t ON t.id = k.teacher_id
     WHERE s.institution_id = $1 AND s.id = $2`, [row.institution_id, row.details?.sessionId || ""])).rows[0];
  if (!session) return "The class day is no longer there.";
  const own = staff.linkedType === "TEACHER" && Boolean(staff.linkedId) && String(session.employee_no || "").toLowerCase() === String(staff.linkedId).toLowerCase();
  if (!own && staff.role !== "ADMIN" && staff.role !== "SUPER_ADMIN") return "Only this class's teacher, or someone with attendance approve rights, can correct its register.";
  if (session.held_on < addDays(todayBd(), -EDIT_WINDOW_DAYS)) return `Attendance older than ${EDIT_WINDOW_DAYS} days can only be corrected by someone with approve rights.`;
  return null;
};

const appealState = async (row: any, appeal: any) => {
  if (row.kind === "APPEAL" || !["RESOLVED", "CLOSED"].includes(row.status) || appeal) return { canAppeal: false, appealUntil: null };
  const at = await decidedAt(row);
  if (!at) return { canAppeal: false, appealUntil: null };
  const until = new Date(at.getTime() + APPEAL_WINDOW_DAYS * 86_400_000);
  return { canAppeal: until.getTime() > Date.now(), appealUntil: until.toISOString() };
};

const raiserView = async (row: any) => {
  const [appeal, parent] = await Promise.all([appealOf(row.id), parentOf(row)]);
  const { canAppeal, appealUntil } = await appealState(row, appeal);
  return {
    complaint: {
      ...complaintOut(row, false),
      canReply: ACTIVE.includes(row.status),
      canReopen: row.status === "RESOLVED" && row.kind !== "APPEAL" && !appeal,
      canClose: row.status !== "CLOSED",
      canAppeal,
      appealUntil,
      appeal: brief(appeal),
      appealOf: brief(parent),
    },
    events: await timeline(row.id, RAISER_KINDS),
  };
};

const listFilters = (staff: Staff, query: any, alias = "c") => {
  const params: unknown[] = [staff.institutionId];
  const where = [`${alias}.institution_id = $1`];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replaceAll("$?", `$${params.length}`));
  };
  if (query.kind) add(`${alias}.kind = $?`, oneOf(query.kind, "Type", KINDS));
  if (query.source) add(`${alias}.source = $?`, oneOf(query.source, "Source", SOURCES));
  return { params, where, add };
};

export const complaintsService = {
  categories: () => CATEGORIES.map((item) => ({ ...item, serious: SERIOUS.includes(item.id) })),
  kinds: () => KINDS.map((id) => ({ id, label: KIND_INFO[id].label, raisable: RAISABLE.includes(id) })),

  // ---- Raiser (portal) ----------------------------------------------------

  options: (raiser: Raiser, studentNo: string, kind: unknown) =>
    challenges.options(raiser.institutionId, studentNo, oneOf(kind, "Type", ["RESULT", "ATTENDANCE", "PAYMENT"] as const)),

  async raise(raiser: Raiser, studentNo: string, input: any) {
    const kind = oneOf(input?.kind, "Type", RAISABLE, "COMPLAINT");
    const description = bodyOf(input?.description, kind === "COMPLAINT" ? "Description" : "What is wrong", 20);
    const recent = (await postgresService.query(
      "SELECT COUNT(*)::int AS n FROM cmp_complaints WHERE raised_by_user_id = $1 AND created_at > NOW() - INTERVAL '1 day'", [raiser.userId])).rows[0].n;
    if (recent >= PER_DAY) fail(429, `You can raise at most ${PER_DAY} cases a day. Add to an open one instead.`);
    const student = await studentOf(raiser.institutionId, studentNo);

    let category: string;
    let subject: string;
    let details: any = {};
    if (kind === "COMPLAINT") {
      category = oneOf(input?.category, "Category", CATEGORY_IDS as unknown as string[]);
      subject = bodyOf(input?.subject, "Subject", 5);
      if (subject.length > 200) fail(400, "Subject must be 200 characters or fewer.");
    } else {
      if (!student) fail(404, "This student is not enrolled here, so there is nothing to challenge.");
      const built = await challenges.build(kind, raiser.institutionId, student!, input);
      category = built.category;
      subject = built.subject;
      details = { key: built.key, ...built.details };
    }
    const priority = SERIOUS.includes(category) ? "HIGH" : "NORMAL";

    const row = await inTx(async (tx) => {
      if (details.key) {
        // One challenge at a time about the same mark, day or payment.
        const open = await openTwin(tx, { institutionId: raiser.institutionId, kind, studentNo, details });
        if (open) fail(409, `This is already being looked at in ${open}. Add to that case instead.`);
      }
      const created = await insertCase(tx, {
        institutionId: raiser.institutionId, kind, source: "PORTAL", studentNo, studentName: student?.full_name || studentNo,
        userId: raiser.userId, role: raiser.role, name: raiser.name, category, subject, description, priority, details,
      });
      await addEvent(tx, created.id, { kind: "CREATED", side: "RAISER", userId: raiser.userId, name: raiser.name });
      return created;
    });
    const who = raiser.role === "GUARDIAN" ? `${raiser.name}, guardian of ${row.student_name}` : row.student_name;
    const label = KIND_INFO[kind].label;
    await safely("new case notice", () => tellStaff(row, `New ${label.toLowerCase()} ${row.reference_no}: ${row.subject}`, `${categoryLabel(category)} · from ${who}`, null));
    return raiserView(row);
  },

  async mine(raiser: Raiser, studentNo: string) {
    const { rows } = await postgresService.query(
      `SELECT c.*, (SELECT COUNT(*)::int FROM cmp_complaint_events e WHERE e.complaint_id = c.id AND e.kind = 'REPLY' AND e.author_side = 'STAFF') AS replies
       FROM cmp_complaints c WHERE c.institution_id = $1 AND c.raised_by_user_id = $2 AND LOWER(c.student_no) = LOWER($3)
       ORDER BY (c.status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED')) DESC, c.last_activity_at DESC LIMIT 100`,
      [raiser.institutionId, raiser.userId, studentNo]);
    return {
      categories: this.categories(),
      kinds: this.kinds().filter((item) => item.raisable),
      complaints: rows.map((row: any) => ({ ...complaintOut(row, false), replies: row.replies })),
    };
  },

  async mineOne(raiser: Raiser, studentNo: string, id: string) {
    const row = (await postgresService.query(
      "SELECT * FROM cmp_complaints WHERE institution_id = $1 AND id = $2 AND raised_by_user_id = $3 AND LOWER(student_no) = LOWER($4)",
      [raiser.institutionId, id, raiser.userId, studentNo])).rows[0];
    if (!row) fail(404, "Case not found.");
    await safely("mark read", () => notificationService.markReadByRef(raiser.userId, `complaint:${id}`));
    return raiserView(row);
  },

  async raiserReply(raiser: Raiser, studentNo: string, id: string, value: unknown) {
    const body = bodyOf(value, "Message");
    const row = await inTx(async (tx) => {
      const current = await lockMine(tx, raiser, studentNo, id);
      if (current.status === "RESOLVED") fail(409, "This is marked resolved. Reopen it if the problem is not solved.");
      if (current.status === "CLOSED") fail(409, "This is closed. Raise a new one if you need to.");
      await addEvent(tx, id, { kind: "REPLY", side: "RAISER", userId: raiser.userId, name: raiser.name, body });
      await touch(tx, id);
      return current;
    });
    await safely("reply notice", () => tellStaff(row, `${row.reference_no}: new message from ${raiser.name}`, body.slice(0, 200), null));
    return this.mineOne(raiser, studentNo, id);
  },

  async reopen(raiser: Raiser, studentNo: string, id: string, value: unknown) {
    const reason = bodyOf(value, "Why it is not solved", 5);
    const row = await inTx(async (tx) => {
      const current = await lockMine(tx, raiser, studentNo, id);
      if (current.kind === "APPEAL") fail(409, "The decision on an appeal is final.");
      if (current.status !== "RESOLVED") fail(409, "Only a case marked resolved can be reopened.");
      await assertCanReopen(tx, current);
      await addEvent(tx, id, { kind: "STATUS", side: "RAISER", userId: raiser.userId, name: raiser.name, body: reason, from: "RESOLVED", to: "IN_PROGRESS" });
      return (await tx.query(
        `UPDATE cmp_complaints SET status = 'IN_PROGRESS', resolved_at = NULL, outcome = NULL, resolved_by_user_id = NULL,
           due_on = GREATEST(COALESCE(due_on, $2::date), $2::date), last_activity_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id, dueFor(current.priority)])).rows[0];
    });
    await safely("reopen notice", () => tellStaff(row, `${row.reference_no} reopened by ${raiser.name}`, reason.slice(0, 200), null));
    return this.mineOne(raiser, studentNo, id);
  },

  // Closing a resolved case, optionally with a rating, or withdrawing one still being handled.
  async raiserClose(raiser: Raiser, studentNo: string, id: string, input: any) {
    const note = text(input?.note, "Note", 1000);
    const rating = input?.rating === undefined || input?.rating === null || input?.rating === "" ? null : Number(input.rating);
    if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) fail(400, "Rating must be a whole number from 1 to 5.");
    const { row, withdrawn } = await inTx(async (tx) => {
      const current = await lockMine(tx, raiser, studentNo, id);
      if (current.status === "CLOSED") fail(409, "This is already closed.");
      const withdrawn = current.status !== "RESOLVED";
      if (withdrawn && rating !== null) fail(400, "You can rate the handling once it is resolved.");
      await addEvent(tx, id, { kind: "STATUS", side: "RAISER", userId: raiser.userId, name: raiser.name,
        body: note || (withdrawn ? "Withdrawn." : ""), from: current.status, to: "CLOSED" });
      if (rating !== null) await addEvent(tx, id, { kind: "RATING", side: "RAISER", userId: raiser.userId, name: raiser.name, to: String(rating) });
      const row = (await tx.query(
        "UPDATE cmp_complaints SET status = 'CLOSED', rating = $2, closed_at = NOW(), last_activity_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *",
        [id, rating])).rows[0];
      return { row, withdrawn };
    });
    const title = withdrawn ? `${row.reference_no} withdrawn by ${raiser.name}` : `${row.reference_no} closed by ${raiser.name}${rating ? ` · rated ${rating}/5` : ""}`;
    await safely("close notice", () => tellStaff(row, title, note.slice(0, 200) || row.subject, null));
    return this.mineOne(raiser, studentNo, id);
  },

  // A second look at a decided case. Once per case, within 30 days of the decision, and decided by
  // someone other than the person who decided the original.
  async appeal(raiser: Raiser, studentNo: string, id: string, value: unknown) {
    const reason = bodyOf(value, "Why you disagree with the decision", 20);
    const { appeal, parent } = await inTx(async (tx) => {
      const parent = await lockMine(tx, raiser, studentNo, id);
      if (parent.kind === "APPEAL") fail(409, "The decision on an appeal is final.");
      if (!["RESOLVED", "CLOSED"].includes(parent.status)) fail(409, "You can appeal once the office has made a decision.");
      const existing = (await tx.query("SELECT reference_no FROM cmp_complaints WHERE parent_id = $1", [id])).rows[0];
      if (existing) fail(409, `This decision is already under appeal in ${existing.reference_no}.`);
      const { canAppeal, appealUntil } = await appealState(parent, null);
      if (!canAppeal) {
        fail(409, appealUntil
          ? `Decisions can be appealed for ${APPEAL_WINDOW_DAYS} days. The time to appeal this one ended on ${appealUntil.slice(0, 10)}.`
          : "Only a decision made by the office can be appealed.");
      }
      const appeal = await insertCase(tx, {
        institutionId: raiser.institutionId, kind: "APPEAL", source: "PORTAL", studentNo: parent.student_no, studentName: parent.student_name,
        userId: raiser.userId, role: raiser.role, name: raiser.name, category: parent.category, subject: `Appeal: ${parent.subject}`, description: reason,
        priority: "HIGH", parentId: parent.id,
        details: { key: `appeal:${parent.id}`, parentReference: parent.reference_no, parentKind: parent.kind, parentOutcome: parent.outcome, parentResolution: parent.resolution },
      });
      await addEvent(tx, appeal.id, { kind: "CREATED", side: "RAISER", userId: raiser.userId, name: raiser.name });
      await addEvent(tx, parent.id, { kind: "APPEALED", side: "RAISER", userId: raiser.userId, name: raiser.name, body: reason, to: appeal.reference_no });
      await touch(tx, parent.id);
      return { appeal, parent };
    });
    await safely("appeal notice", async () => {
      const decider = await deciderOf(postgresService, parent);
      const title = `Appeal ${appeal.reference_no} against ${parent.reference_no}`;
      const others = (await staffAudience(appeal)).filter((userId) => userId !== decider);
      // With nobody else to decide it, the first decider is told, so the appeal does not wait unseen.
      if (others.length > 0) await tellStaff(appeal, title, `${parent.subject} · from ${raiser.name}`, decider);
      else await tellStaff(appeal, title, `${parent.subject} · from ${raiser.name}. You decided the original, so someone else has to decide this: give another person permission to handle cases.`, null);
    });
    await safely("audit", () => audit(postgresService, { institutionId: raiser.institutionId, userId: raiser.userId, email: "" },
      "objection.appeal", "complaint", appeal.id, `${raiser.name} appealed ${parent.reference_no} (${appeal.reference_no}).`));
    return raiserView(appeal);
  },

  // ---- Voice assistant ----------------------------------------------------

  // A case opened during a voice call. The caller is not signed in, so nothing is checked against the
  // record; the office reads it under "AI notices".
  async fromVoice(institutionId: string, input: any) {
    const title = text(input?.title, "Title", 200, true);
    const description = text(input?.description, "Description", MAX_BODY, true);
    const callSessionId = text(input?.callSessionId, "Call session", 100);
    const studentNo = text(input?.studentId ?? input?.studentNo, "Student", 40);
    const rawCategory = String(input?.category || "").toUpperCase();
    if (!(await postgresService.query("SELECT 1 FROM erp_tenants WHERE id = $1", [institutionId])).rows[0]) fail(404, "Institution not found.");
    if (!(await entitledModules(institutionId)).has("objection")) fail(409, "This institution does not handle grievances here.");
    const serious = /HARASS|BULL|RAGGING|THREAT/.test(rawCategory);
    const kind: Kind = serious ? "COMPLAINT" : /GRADE|RESULT|MARK|EXAM/.test(rawCategory) ? "RESULT"
      : /ATTEND/.test(rawCategory) ? "ATTENDANCE"
        : /FEE|PAY/.test(rawCategory) ? "PAYMENT" : "COMPLAINT";
    const category = kind === "RESULT" ? "EXAM" : kind === "ATTENDANCE" ? "ATTENDANCE" : kind === "PAYMENT" ? "FEES" : serious ? "BULLYING"
      : (CATEGORY_IDS as readonly string[]).includes(rawCategory) ? rawCategory : "OTHER";
    const severity = String(input?.severity || "MEDIUM").toUpperCase();
    const priority = severity === "CRITICAL" || severity === "URGENT" ? "URGENT" : severity === "HIGH" || SERIOUS.includes(category) ? "HIGH" : severity === "LOW" ? "LOW" : "NORMAL";
    const student = studentNo ? await studentOf(institutionId, studentNo) : null;
    const row = await inTx(async (tx) => {
      const created = await insertCase(tx, {
        institutionId, kind, source: "VOICE_AI", studentNo: student?.student_no || studentNo, studentName: student?.full_name || (studentNo ? studentNo : "Caller"),
        userId: null, role: "SERVICE", name: "Voice assistant", category, subject: title, description, priority,
        details: { voice: true, originalCategory: rawCategory || null, severity }, callSessionId,
      });
      await addEvent(tx, created.id, { kind: "CREATED", side: "SYSTEM", userId: null, name: "Voice assistant" });
      return created;
    });
    await safely("voice case notice", () => tellStaff(row, `Voice call case ${row.reference_no}: ${title}`, `${KIND_INFO[kind].label} · ${priority.toLowerCase()} priority`, null));
    return {
      id: row.id, referenceNo: row.reference_no, institutionId, studentId: studentNo || null, source: "AI_VOICE_CALL",
      kind, category: rawCategory || "GENERAL_COMPLAINT", severity, priority, title, description, status: "OPEN",
      callSessionId: callSessionId || null, createdAt: toIso(row.created_at),
    };
  },

  // ---- Office -------------------------------------------------------------

  async list(staff: Staff, query: any) {
    const { params, where, add } = listFilters(staff, query);
    const countWhere = [...where];
    const countParams = [...params];
    if (query.status === "ACTIVE") where.push("c.status IN ('OPEN', 'IN_PROGRESS')");
    else if (query.status) add("c.status = $?", oneOf(query.status, "Status", STATUSES as unknown as string[]));
    if (query.category) add("c.category = $?", oneOf(query.category, "Category", CATEGORY_IDS as unknown as string[]));
    if (query.priority) add("c.priority = $?", oneOf(query.priority, "Priority", PRIORITIES as unknown as string[]));
    if (query.outcome) add("c.outcome = $?", oneOf(query.outcome, "Outcome", OUTCOMES));
    if (query.overdue === "1" || query.overdue === "true") add("c.status IN ('OPEN', 'IN_PROGRESS') AND c.due_on < $?::date", todayBd());
    if (query.assigned === "me") add("c.assigned_user_id = $?", staff.userId);
    else if (query.assigned === "none") where.push("c.assigned_user_id IS NULL");
    const search = typeof query.search === "string" ? query.search.trim().slice(0, 100) : "";
    if (search) add(`POSITION(LOWER($?) IN LOWER(c.reference_no || ' ' || c.student_no || ' ' || c.student_name || ' ' || c.subject || ' ' || c.raised_by_name)) > 0`, search);
    const order = query.sort === "due"
      ? "(c.status IN ('OPEN', 'IN_PROGRESS')) DESC, c.due_on NULLS LAST, CASE c.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END"
      : "(c.status IN ('OPEN', 'IN_PROGRESS')) DESC, CASE c.priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END, c.last_activity_at DESC";
    countParams.push(staff.userId, todayBd());
    const [list, counts] = await Promise.all([
      postgresService.query(
        `SELECT c.*,
           (SELECT e.author_side FROM cmp_complaint_events e WHERE e.complaint_id = c.id AND e.kind IN ('CREATED', 'REPLY') ORDER BY e.created_at DESC, e.id DESC LIMIT 1) AS last_side
         FROM cmp_complaints c WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT 300`, params),
      postgresService.query(
        `SELECT c.status, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE c.priority IN ('HIGH', 'URGENT'))::int AS serious,
           COUNT(*) FILTER (WHERE c.assigned_user_id = $${countParams.length - 1})::int AS mine,
           COUNT(*) FILTER (WHERE c.due_on < $${countParams.length}::date)::int AS overdue
         FROM cmp_complaints c WHERE ${countWhere.join(" AND ")} GROUP BY c.status`, countParams),
    ]);
    const byStatus: Record<string, number> = { OPEN: 0, IN_PROGRESS: 0, RESOLVED: 0, CLOSED: 0 };
    let seriousActive = 0;
    let mineActive = 0;
    let overdue = 0;
    for (const row of counts.rows) {
      byStatus[row.status] = row.n;
      if (ACTIVE.includes(row.status)) {
        seriousActive += row.serious;
        mineActive += row.mine;
        overdue += row.overdue;
      }
    }
    return {
      categories: this.categories(),
      kinds: this.kinds(),
      canHandle: staff.permissions.includes(HANDLE),
      counts: { ...byStatus, seriousActive, mineActive, overdue },
      complaints: list.rows.map((row: any) => ({ ...complaintOut(row, true), waitingForOffice: ACTIVE.includes(row.status) && row.last_side === "RAISER" })),
    };
  },

  // Everything the grievance cell needs on one screen.
  async summary(staff: Staff) {
    const inst = staff.institutionId;
    const today = todayBd();
    const [byKind, speed, outcomes, dueSoon, recent, categories] = await Promise.all([
      postgresService.query(
        `SELECT kind, status, source, COUNT(*)::int AS n, COUNT(*) FILTER (WHERE due_on < $2::date)::int AS overdue
         FROM cmp_complaints WHERE institution_id = $1 GROUP BY kind, status, source`, [inst, today]),
      postgresService.query(
        `SELECT AVG(EXTRACT(EPOCH FROM (first_response_at - created_at)) / 3600) FILTER (WHERE first_response_at IS NOT NULL) AS response_hours,
           AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 86400) FILTER (WHERE resolved_at IS NOT NULL) AS resolve_days,
           AVG(rating) AS rating, COUNT(rating)::int AS rated, COUNT(*)::int AS raised,
           COUNT(*) FILTER (WHERE resolved_at IS NOT NULL AND due_on IS NOT NULL AND (resolved_at AT TIME ZONE 'Asia/Dhaka')::date <= due_on)::int AS on_time,
           COUNT(*) FILTER (WHERE resolved_at IS NOT NULL)::int AS resolved
         FROM cmp_complaints WHERE institution_id = $1 AND created_at > NOW() - INTERVAL '90 days'`, [inst]),
      postgresService.query(
        `SELECT kind, outcome, COUNT(*)::int AS n FROM cmp_complaints
         WHERE institution_id = $1 AND outcome IS NOT NULL AND resolved_at > NOW() - INTERVAL '90 days' GROUP BY kind, outcome`, [inst]),
      postgresService.query(
        `SELECT * FROM cmp_complaints WHERE institution_id = $1 AND status IN ('OPEN', 'IN_PROGRESS')
         ORDER BY due_on NULLS LAST, CASE priority WHEN 'URGENT' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END LIMIT 8`, [inst]),
      postgresService.query(
        `SELECT e.kind, e.author_side, e.author_name, e.from_value, e.to_value, e.created_at, c.id, c.reference_no, c.subject, c.kind AS case_kind, c.source
         FROM cmp_complaint_events e JOIN cmp_complaints c ON c.id = e.complaint_id
         WHERE c.institution_id = $1 AND e.kind IN ('CREATED', 'STATUS', 'APPEALED', 'CORRECTED')
         ORDER BY e.created_at DESC LIMIT 12`, [inst]),
      postgresService.query(
        `SELECT category, COUNT(*)::int AS n FROM cmp_complaints WHERE institution_id = $1 AND status IN ('OPEN', 'IN_PROGRESS') GROUP BY category ORDER BY n DESC`, [inst]),
    ]);
    const kinds = KINDS.map((kind) => {
      const rows = byKind.rows.filter((row: any) => row.kind === kind);
      const count = (status: string) => rows.filter((row: any) => row.status === status).reduce((sum: number, row: any) => sum + row.n, 0);
      return {
        kind, label: KIND_INFO[kind].label,
        open: count("OPEN"), inProgress: count("IN_PROGRESS"), resolved: count("RESOLVED"), closed: count("CLOSED"),
        overdue: rows.filter((row: any) => ACTIVE.includes(row.status)).reduce((sum: number, row: any) => sum + row.overdue, 0),
      };
    });
    const voiceRows = byKind.rows.filter((row: any) => row.source === "VOICE_AI");
    const s = speed.rows[0] || {};
    const round = (value: unknown, places = 1) => (value === null || value === undefined ? null : Number(Number(value).toFixed(places)));
    return {
      kinds,
      totals: {
        active: kinds.reduce((sum, k) => sum + k.open + k.inProgress, 0),
        open: kinds.reduce((sum, k) => sum + k.open, 0),
        overdue: kinds.reduce((sum, k) => sum + k.overdue, 0),
        voiceActive: voiceRows.filter((row: any) => ACTIVE.includes(row.status)).reduce((sum: number, row: any) => sum + row.n, 0),
      },
      last90Days: {
        raised: s.raised || 0, resolved: s.resolved || 0, resolvedOnTime: s.on_time || 0,
        avgFirstResponseHours: round(s.response_hours), avgResolveDays: round(s.resolve_days), avgRating: round(s.rating), rated: s.rated || 0,
        outcomes: outcomes.rows.map((row: any) => ({ kind: row.kind, outcome: row.outcome, label: OUTCOME_LABEL[row.outcome as Outcome], count: row.n })),
      },
      activeByCategory: categories.rows.map((row: any) => ({ category: row.category, label: categoryLabel(row.category), count: row.n })),
      dueSoon: dueSoon.rows.map((row: any) => ({ ...complaintOut(row, true), link: officeLink(row) })),
      recent: recent.rows.map((row: any) => ({
        kind: row.kind, side: row.author_side, authorName: row.author_name, from: row.from_value, to: row.to_value, createdAt: toIso(row.created_at),
        case: { id: row.id, referenceNo: row.reference_no, subject: row.subject, kind: row.case_kind, kindLabel: KIND_INFO[row.case_kind as Kind]?.label, link: officeLink({ id: row.id, kind: row.case_kind, source: row.source }) },
      })),
    };
  },

  async detail(staff: Staff, id: string) {
    const row = (await postgresService.query("SELECT * FROM cmp_complaints WHERE institution_id = $1 AND id = $2", [staff.institutionId, id])).rows[0];
    if (!row) fail(404, "Case not found.");
    await safely("mark read", () => notificationService.markReadByRef(staff.userId, `complaint:${id}`));
    const [earlier, appeal, parent, context] = await Promise.all([
      row.student_no ? postgresService.query(
        `SELECT id, reference_no, kind, subject, status, created_at FROM cmp_complaints
         WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND id <> $3 ORDER BY created_at DESC LIMIT 10`,
        [staff.institutionId, row.student_no, id]).then((r) => r.rows) : Promise.resolve([]),
      appealOf(id),
      parentOf(row),
      challenges.context(row),
    ]);
    const decider = await deciderOf(postgresService, parent);
    const canHandle = staff.permissions.includes(HANDLE);
    const correctable = canHandle && row.kind === "ATTENDANCE" && ACTIVE.includes(row.status) && Boolean(row.details?.sessionId);
    const correctBlocked = correctable ? await cannotCorrect(staff, row) : null;
    return {
      complaint: complaintOut(row, true),
      events: await timeline(id, null),
      canHandle,
      // The person who decided the original case does not decide its appeal.
      canDecide: canHandle && !(row.kind === "APPEAL" && decider === staff.userId),
      canCorrectAttendance: correctable && !correctBlocked,
      correctBlocked,
      context,
      appeal: brief(appeal),
      appealOf: parent ? { ...brief(parent), decidedBy: decider === staff.userId ? "you" : decider ? "another staff member" : null } : null,
      sameStudent: earlier.map((item: any) => ({
        id: item.id, referenceNo: item.reference_no, kind: item.kind, subject: item.subject, status: item.status, createdAt: toIso(item.created_at),
        link: officeLink(item),
      })),
    };
  },

  async handlers(institutionId: string) {
    return { handlers: await usersWithPermission(institutionId, HANDLE) };
  },

  // A reply the raiser sees, or an internal note only the office sees. The first reply to an open
  // case moves it to "being looked into".
  async reply(staff: Staff, id: string, input: any) {
    const body = bodyOf(input?.body, "Message");
    const internal = input?.internal === true;
    const { row, started } = await inTx(async (tx) => {
      const current = await lockOf(tx, staff.institutionId, id);
      if (current.status === "CLOSED" && !internal) fail(409, "This case is closed. Reopen it first to reply.");
      if (!internal && !current.raised_by_user_id) fail(409, "This case came from a voice call, so there is nobody in the portal to reply to. Add an internal note instead.");
      await addEvent(tx, id, { kind: internal ? "NOTE" : "REPLY", side: "STAFF", userId: staff.userId, name: staff.name, body });
      const started = !internal && current.status === "OPEN";
      if (started) await addEvent(tx, id, { kind: "STATUS", side: "STAFF", userId: staff.userId, name: staff.name, from: "OPEN", to: "IN_PROGRESS" });
      const row = (await tx.query(
        `UPDATE cmp_complaints SET status = CASE WHEN $2 THEN 'IN_PROGRESS' ELSE status END,
           first_response_at = CASE WHEN $3 THEN COALESCE(first_response_at, NOW()) ELSE first_response_at END,
           last_activity_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`, [id, started, !internal])).rows[0];
      return { row, started };
    });
    if (internal) {
      if (row.assigned_user_id && row.assigned_user_id !== staff.userId) {
        await safely("note notice", () => tellStaff(row, `${row.reference_no}: internal note from ${staff.name}`, body.slice(0, 200), staff.userId));
      }
    } else {
      await safely("reply notice", () => tellRaiser(row, `Reply on your ${kindWord(row.kind)} ${row.reference_no}`, `${staff.name}: ${body.slice(0, 200)}`));
      if (started) await safely("audit", () => audit(postgresService, staff, "objection.complaint.reply", "complaint", id, `${staff.name} answered ${row.reference_no}.`));
    }
    return this.detail(staff, id);
  },

  async setStatus(staff: Staff, id: string, input: any) {
    const status = oneOf(input?.status, "Status", STATUSES as unknown as string[]) as Status;
    const note = text(input?.note, "Note", MAX_BODY);
    if (status === "RESOLVED" && note.length < 5) fail(400, "Write what was done to resolve it (at least 5 characters). The person who raised it will see this.");
    const { row, before } = await inTx(async (tx) => {
      const current = await lockOf(tx, staff.institutionId, id);
      if (current.status === status) fail(409, `This case is already ${STATUS_LABEL[status].toLowerCase()}.`);
      if (status === "CLOSED" && current.status !== "RESOLVED" && note.length < 5) fail(400, "Say why it is being closed without a resolution (at least 5 characters).");
      let outcome: Outcome | null = null;
      if (status === "RESOLVED" && current.kind !== "COMPLAINT") outcome = oneOf(input?.outcome, "Decision", OUTCOMES);
      else if (status === "RESOLVED" && input?.outcome) outcome = oneOf(input.outcome, "Decision", OUTCOMES);
      const reopening = !ACTIVE.includes(current.status) && ACTIVE.includes(status);
      // Neither deciding an appeal nor undoing its decision is for the first decider.
      if (current.kind === "APPEAL" && (!ACTIVE.includes(status) || reopening)) await this.checkNotDecider(tx, current, staff);
      if (reopening) await assertCanReopen(tx, current);
      await addEvent(tx, id, {
        kind: "STATUS", side: "STAFF", userId: staff.userId, name: staff.name,
        body: outcome ? `${OUTCOME_LABEL[outcome]}. ${note}` : note, from: current.status, to: status,
      });
      const row = (await tx.query(
        `UPDATE cmp_complaints SET status = $2::varchar,
           resolution = CASE WHEN $2::varchar = 'RESOLVED' THEN $3::text ELSE resolution END,
           outcome = CASE WHEN $2::varchar = 'RESOLVED' THEN $4::varchar WHEN $2::varchar = 'CLOSED' THEN outcome ELSE NULL END,
           resolved_by_user_id = CASE WHEN $2::varchar = 'RESOLVED' THEN $5::varchar WHEN $2::varchar = 'CLOSED' THEN resolved_by_user_id ELSE NULL END,
           resolved_at = CASE WHEN $2::varchar = 'RESOLVED' THEN NOW() WHEN $2::varchar = 'CLOSED' THEN resolved_at ELSE NULL END,
           closed_at = CASE WHEN $2::varchar = 'CLOSED' THEN NOW() ELSE NULL END,
           due_on = CASE WHEN $6::date IS NULL THEN due_on ELSE GREATEST(COALESCE(due_on, $6::date), $6::date) END,
           first_response_at = COALESCE(first_response_at, NOW()),
           last_activity_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`, [id, status, note, outcome, staff.userId, reopening ? dueFor(current.priority) : null])).rows[0];
      return { row, before: current.status as Status };
    });
    await this.afterDecision(staff, row, status, note, before);
    return this.detail(staff, id);
  },

  async checkNotDecider(tx: PoolClient, appeal: any, staff: Staff) {
    if ((await firstDeciderOf(tx, appeal)) === staff.userId) {
      fail(403, "You decided the original case, so someone else has to decide the appeal.");
    }
  },

  async afterDecision(staff: Staff, row: any, status: Status, note: string, before: Status) {
    await safely("audit", () => audit(postgresService, staff, "objection.complaint.status", "complaint", row.id,
      `${staff.name} set ${row.reference_no} to ${STATUS_LABEL[status]}${row.outcome && status === "RESOLVED" ? ` (${OUTCOME_LABEL[row.outcome as Outcome]})` : ""}${note ? `: ${note}` : ""}.`));
    const word = kindWord(row.kind);
    const title = status === "RESOLVED" ? `Your ${word} ${row.reference_no} is resolved` : `Your ${word} ${row.reference_no}: ${STATUS_LABEL[status].toLowerCase()}`;
    const decision = status === "RESOLVED" && row.outcome ? `${OUTCOME_LABEL[row.outcome as Outcome]}. ` : "";
    await safely("status notice", () => tellRaiser(row, title, `${decision}${note}`.slice(0, 200) || row.subject));
    if (status === "RESOLVED") await safely("decision email", () => emailDecision(row, row.resolution));
    // Closed without a resolution is a decision too: it can be appealed, so the person has to know.
    else if (status === "CLOSED" && before !== "RESOLVED") await safely("decision email", () => emailDecision(row, note));
    if (row.assigned_user_id && row.assigned_user_id !== staff.userId) {
      await safely("status notice", () => tellStaff(row, `${row.reference_no} set to ${STATUS_LABEL[status].toLowerCase()} by ${staff.name}`, row.subject, staff.userId));
    }
  },

  // Accepting an attendance challenge by fixing the mark itself. The guardian's absence notice turns
  // into a correction (absenceAlerts), and the case is resolved.
  async correctAttendance(staff: Staff, id: string, input: any) {
    const note = text(input?.note, "Note", 1000);
    const { row, sessionId, studentId, before } = await inTx(async (tx) => {
      const current = await lockOf(tx, staff.institutionId, id);
      if (current.kind !== "ATTENDANCE") fail(409, "Only an attendance challenge can correct attendance.");
      if (!ACTIVE.includes(current.status)) fail(409, "This case is already decided. Reopen it first.");
      const details = current.details || {};
      if (!details.sessionId) fail(409, "This case does not point at a class day. Correct it in the attendance register.");
      const blocked = await cannotCorrect(staff, current);
      if (blocked) fail(403, blocked);
      const status = oneOf(input?.status, "Correct mark", ATTENDANCE_CLAIMS, details.claimedStatus || "PRESENT");
      const mark = (await tx.query(
        `SELECT m.student_id, m.status, m.note FROM acad_attendance_marks m JOIN acad_attendance_sessions s ON s.id = m.session_id
         JOIN acad_students st ON st.id = m.student_id
         WHERE s.institution_id = $1 AND s.id = $2 AND LOWER(st.student_no) = LOWER($3) FOR UPDATE OF m`,
        [staff.institutionId, details.sessionId, current.student_no])).rows[0];
      if (!mark) fail(404, "The attendance mark is no longer there.");
      if (mark.status === status) fail(409, `It is already marked ${status.toLowerCase()}.`);
      await tx.query("UPDATE acad_attendance_marks SET status = $3, note = $4 WHERE session_id = $1 AND student_id = $2",
        [details.sessionId, mark.student_id, status, [`Corrected on ${current.reference_no}`, mark.note].filter(Boolean).join(" · ").slice(0, 200)]);
      await tx.query("UPDATE acad_attendance_sessions SET updated_at = NOW() WHERE id = $1", [details.sessionId]);
      await audit(tx, staff, "Updated", "Attendance", details.sessionId,
        `${details.courseCode} on ${details.heldOn} (period ${details.slot}): ${current.student_name} (${current.student_no}) changed from ${mark.status.toLowerCase()} to ${status.toLowerCase()} on ${current.reference_no}.`);
      const outcome: Outcome = !details.claimedStatus || details.claimedStatus === status ? "ACCEPTED" : "PARTLY";
      const resolution = note || `The attendance for ${details.courseCode} on ${details.heldOn} is changed from ${mark.status.toLowerCase()} to ${status.toLowerCase()}.`;
      await addEvent(tx, id, { kind: "CORRECTED", side: "STAFF", userId: staff.userId, name: staff.name, body: resolution, from: mark.status, to: status });
      await addEvent(tx, id, { kind: "STATUS", side: "STAFF", userId: staff.userId, name: staff.name, body: `${OUTCOME_LABEL[outcome]}. ${resolution}`, from: current.status, to: "RESOLVED" });
      const row = (await tx.query(
        `UPDATE cmp_complaints SET status = 'RESOLVED', outcome = $2, resolution = $3, resolved_by_user_id = $4, resolved_at = NOW(),
           first_response_at = COALESCE(first_response_at, NOW()), last_activity_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id, outcome, resolution, staff.userId])).rows[0];
      return { row, sessionId: details.sessionId as string, studentId: mark.student_id as string, before: current.status as Status };
    });
    await safely("absence correction", () => absenceAlerts.afterSave(staff.institutionId, sessionId, studentId));
    await this.afterDecision(staff, row, "RESOLVED", row.resolution, before);
    return this.detail(staff, id);
  },

  async setDue(staff: Staff, id: string, value: unknown) {
    const dueOn = date(value, "Due date", true) as string;
    if (dueOn < todayBd()) fail(400, "The due date cannot be in the past.");
    await inTx(async (tx) => {
      const current = await lockOf(tx, staff.institutionId, id);
      if (!ACTIVE.includes(current.status)) fail(409, "Only a case still being handled has a due date.");
      if (current.due_on === dueOn) return;
      await addEvent(tx, id, { kind: "DUE", side: "STAFF", userId: staff.userId, name: staff.name, from: current.due_on, to: dueOn });
      await tx.query("UPDATE cmp_complaints SET due_on = $2, updated_at = NOW() WHERE id = $1", [id, dueOn]);
    });
    return this.detail(staff, id);
  },

  async assign(staff: Staff, id: string, value: unknown) {
    const userId = typeof value === "string" && value ? value : null;
    let name = "";
    if (userId) {
      const permissions = await permissionsOfUser(staff.institutionId, userId);
      if (!permissions?.includes(HANDLE)) fail(400, "That person cannot handle grievances. Give them the permission first.");
      const person = (await postgresService.query("SELECT full_name, username FROM erp_users WHERE id = $1", [userId])).rows[0];
      name = person?.full_name || person?.username || "";
    }
    const row = await inTx(async (tx) => {
      const current = await lockOf(tx, staff.institutionId, id);
      if ((current.assigned_user_id || null) === userId) return current;
      if (userId && current.kind === "APPEAL") {
        if ((await firstDeciderOf(tx, current)) === userId) fail(400, "That person decided the original case. Give the appeal to someone else.");
      }
      await addEvent(tx, id, { kind: "ASSIGN", side: "STAFF", userId: staff.userId, name: staff.name, from: current.assigned_name || null, to: name || null });
      return (await tx.query(
        "UPDATE cmp_complaints SET assigned_user_id = $2, assigned_name = $3, last_activity_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *",
        [id, userId, name])).rows[0];
    });
    if (userId && userId !== staff.userId) {
      await safely("assign notice", () => tellStaff(row, `${row.reference_no} is assigned to you`, `${row.subject} · by ${staff.name}`, staff.userId));
    }
    return this.detail(staff, id);
  },

  async setPriority(staff: Staff, id: string, value: unknown) {
    const priority = oneOf(value, "Priority", PRIORITIES as unknown as string[]);
    await inTx(async (tx) => {
      const current = await lockOf(tx, staff.institutionId, id);
      if (current.priority === priority) return;
      await addEvent(tx, id, { kind: "PRIORITY", side: "STAFF", userId: staff.userId, name: staff.name, from: current.priority, to: priority });
      await tx.query("UPDATE cmp_complaints SET priority = $2, updated_at = NOW() WHERE id = $1", [id, priority]);
      if (!ACTIVE.includes(current.status)) return;
      // The due date follows the priority, counted from when the case was raised or last reopened,
      // unless someone has set a date by hand since.
      const { started_on: startedOn, by_hand: byHand } = (await tx.query(
        `WITH start AS (SELECT GREATEST(c.created_at, (SELECT MAX(e.created_at) FROM cmp_complaint_events e
             WHERE e.complaint_id = c.id AND e.kind = 'STATUS' AND e.from_value IN ('RESOLVED', 'CLOSED') AND e.to_value IN ('OPEN', 'IN_PROGRESS'))) AS at
           FROM cmp_complaints c WHERE c.id = $1)
         SELECT (start.at AT TIME ZONE 'Asia/Dhaka')::date AS started_on,
           EXISTS (SELECT 1 FROM cmp_complaint_events e WHERE e.complaint_id = $1 AND e.kind = 'DUE' AND e.author_side = 'STAFF' AND e.created_at >= start.at) AS by_hand
         FROM start`, [id])).rows[0];
      if (byHand) return;
      const counted = addDays(startedOn, DUE_DAYS[priority]);
      const dueOn = counted < todayBd() ? todayBd() : counted;
      if (dueOn === current.due_on) return;
      await addEvent(tx, id, { kind: "DUE", side: "SYSTEM", userId: null, name: "System", from: current.due_on, to: dueOn });
      await tx.query("UPDATE cmp_complaints SET due_on = $2 WHERE id = $1", [id, dueOn]);
    });
    return this.detail(staff, id);
  },
};
