import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { date, fail, inTx, oneOf, text } from "../academics/academics.common";
import { applicationsService, createApplication, registerApplicationType } from "../applications/applications.service";
import { deliverEscalation, restartDelivery } from "./assistant-escalation.service";
import { addEvent, assign, chooseResponsible, nameOfUser, OPEN_STATUSES, TODAY_SQL } from "./assistant-workflow.service";

// Leave of responsible persons. Approved leave makes a person unavailable for new questions
// from its first day to its last, for everything (FULL) or for some categories (CATEGORY).
// Availability is checked by date whenever a question is assigned, so it never depends on
// anyone signing in; the scheduler also records when each leave starts and ends and, by the
// institution's policy, moves the person's open questions to someone else.
//
// Every leave is also an application in Application Management (type AI_LEAVE): it gets a
// reference number and goes through the institution's signature and approval flow; the final
// decision there approves or rejects the leave here.

const TYPES = ["CASUAL", "SICK", "ANNUAL", "OFFICIAL", "OTHER"] as const;
const SCOPES = ["FULL", "CATEGORY"] as const;
const DOCUMENT_TYPES: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;

const leaveFromRow = (row: any) => ({
  id: row.id,
  userId: row.user_id,
  userName: row.user_name,
  title: row.title,
  reason: row.reason,
  leaveType: row.leave_type,
  scope: row.scope,
  categoryIds: row.category_ids || [],
  categoryNames: row.category_names || [],
  startDate: row.start_date || null,
  endDate: row.end_date || null,
  comments: row.comments,
  documentName: row.document_name,
  hasDocument: Boolean(row.has_document),
  status: row.status,
  approvedStart: row.approved_start || null,
  approvedEnd: row.approved_end || null,
  decidedBy: row.decided_by,
  decidedAt: toIso(row.decided_at),
  decisionNote: row.decision_note,
  activatedAt: toIso(row.activated_at),
  expiredAt: toIso(row.expired_at),
  isActiveToday: Boolean(row.is_active_today),
  createdAt: toIso(row.created_at),
  history: row.history || undefined,
  application: row.application_id ? {
    id: row.application_id,
    referenceNo: row.reference_no,
    status: row.application_status,
    currentStep: row.current_step || "",
    stepsDone: Number(row.steps_done || 0),
    stepCount: Number(row.step_count || 0),
    waitingForDecision: row.current_kind === "DECISION",
  } : null,
});

const LEAVE_SELECT = `SELECT l.id, l.institution_id, l.user_id, l.user_name, l.title, l.reason, l.leave_type, l.scope, l.category_ids,
    to_char(l.start_date, 'YYYY-MM-DD') AS start_date, to_char(l.end_date, 'YYYY-MM-DD') AS end_date, l.comments, l.document_name,
    (l.document_base64 IS NOT NULL) AS has_document, l.status, to_char(l.approved_start, 'YYYY-MM-DD') AS approved_start,
    to_char(l.approved_end, 'YYYY-MM-DD') AS approved_end, l.decided_by, l.decided_at, l.decision_note, l.activated_at, l.expired_at, l.created_at,
    (l.status = 'APPROVED' AND ${TODAY_SQL("l.institution_id")} BETWEEN l.approved_start AND l.approved_end) AS is_active_today,
    (SELECT COALESCE(ARRAY_AGG(k.name ORDER BY k.name), '{}') FROM ai_categories k WHERE k.id = ANY(l.category_ids)) AS category_names,
    l.application_id, a.reference_no, a.status AS application_status,
    (SELECT s.label FROM app_steps s WHERE s.application_id = a.id AND s.status = 'PENDING' LIMIT 1) AS current_step,
    (SELECT s.kind FROM app_steps s WHERE s.application_id = a.id AND s.status = 'PENDING' LIMIT 1) AS current_kind,
    (SELECT COUNT(*) FROM app_steps s WHERE s.application_id = a.id AND s.kind <> 'DECISION') AS step_count,
    (SELECT COUNT(*) FROM app_steps s WHERE s.application_id = a.id AND s.kind <> 'DECISION' AND s.status IN ('SIGNED', 'APPROVED', 'SKIPPED')) AS steps_done
  FROM ai_leaves l LEFT JOIN app_applications a ON a.id = l.application_id`;

const TYPE_LABELS: Record<string, string> = { CASUAL: "Casual", SICK: "Sick", ANNUAL: "Annual", OFFICIAL: "Official duty", OTHER: "Other" };

const scopeText = async (tx: PoolClient, scope: string, categoryIds: string[]) => {
  if (scope === "FULL") return "all responsibilities";
  const names = (await tx.query("SELECT name FROM ai_categories WHERE id = ANY($1) ORDER BY name", [categoryIds])).rows.map((item: any) => item.name);
  return `only ${names.join(", ")}`;
};

// Carries out the decision. The approver sets the dates (the leave starts on the first and the
// person is available again the day after the last, by itself) and whether the leave covers
// every responsibility or only some categories; what the approver sets is what counts.
const approveTx = async (tx: PoolClient, actor: Actor, name: string, row: any, body: any) => {
  if (row.status !== "PENDING") fail(409, "This application is already decided.");
  if (row.user_id === actor.userId) fail(403, "Someone else must approve your own leave.");
  const start = (date(body?.startDate, "Leave start date") || row.start_text) as string;
  const end = (date(body?.endDate, "Leave end date") || row.end_text) as string;
  if (end < start) fail(400, "The end date must be on or after the start date.");
  const note = text(body?.note, "Comment", 1000);
  const scope = body?.scope === undefined || body?.scope === null || body?.scope === "" ? row.scope : oneOf(body.scope, "Leave scope", SCOPES);
  let categoryIds: string[] = row.category_ids || [];
  if (Array.isArray(body?.categoryIds)) categoryIds = [...new Set(body.categoryIds.map((item: unknown) => String(item)))] as string[];
  if (scope === "FULL") categoryIds = [];
  if (scope === "CATEGORY") {
    if (categoryIds.length === 0) fail(400, "Pick the categories the leave covers, or approve it for all responsibilities.");
    const found = (await tx.query("SELECT COUNT(*)::int AS n FROM ai_categories WHERE institution_id = $1 AND id = ANY($2)", [actor.institutionId, categoryIds])).rows[0].n;
    if (found !== categoryIds.length) fail(400, "Pick categories of this institution.");
  }
  const asked = await scopeText(tx, row.scope, row.category_ids || []);
  const granted = await scopeText(tx, scope, categoryIds);
  await tx.query(
    `UPDATE ai_leaves SET status = 'APPROVED', approved_start = $2, approved_end = $3, decided_by = $4, decided_by_user = $5, decided_at = NOW(),
       decision_note = $6, scope = $7, category_ids = $8 WHERE id = $1`, [row.id, start, end, name, actor.userId, note, scope, categoryIds]);
  const changes = [
    start !== row.start_text || end !== row.end_text ? `dates changed from ${row.start_text} – ${row.end_text}` : "",
    granted !== asked ? `asked for ${asked}` : "",
  ].filter(Boolean).join("; ");
  await event(tx, row, "APPROVED", name, `${start} to ${end}, ${granted}${changes ? ` (${changes})` : ""}${note ? `. ${note}` : ""}`);
  // What was granted is part of the application record too.
  if (row.application_id) {
    await tx.query(`UPDATE app_applications SET details = details || $2::jsonb WHERE id = $1`,
      [row.application_id, JSON.stringify([["Approved dates", `${start} to ${end}`], ["Approved for", granted.charAt(0).toUpperCase() + granted.slice(1)]])]);
  }
  await audit(tx, actor, "assistant.leave.approve", "ai_leave", row.id, `Approved leave of ${row.user_name} from ${start} to ${end}, ${granted}.`);
  return (await tx.query(`SELECT $1::date <= ${TODAY_SQL("$2")} AS starts`, [start, actor.institutionId])).rows[0].starts as boolean;
};

const rejectTx = async (tx: PoolClient, actor: Actor, name: string, row: any, note: string) => {
  if (row.status !== "PENDING") fail(409, "This application is already decided.");
  await tx.query("UPDATE ai_leaves SET status = 'REJECTED', decided_by = $2, decided_by_user = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1",
    [row.id, name, actor.userId, note]);
  await event(tx, row, "REJECTED", name, note);
  await audit(tx, actor, "assistant.leave.reject", "ai_leave", row.id, `Rejected leave of ${row.user_name}. ${note}`);
};

const lockLeave = async (tx: PoolClient, institutionId: string, id: string) =>
  (await tx.query(`SELECT *, to_char(start_date, 'YYYY-MM-DD') AS start_text, to_char(end_date, 'YYYY-MM-DD') AS end_text
    FROM ai_leaves WHERE institution_id = $1 AND id = $2 FOR UPDATE`, [institutionId, id])).rows[0];

registerApplicationType("AI_LEAVE", {
  group: "LEAVE",
  facts: [{ key: "days", label: "Days", type: "number" }, { key: "leaveType", label: "Leave type", type: "choice", options: Object.values(TYPE_LABELS) }],
  label: "Leave of a responsible person (AI Assistant)",
  decisionPermission: "voice-ai.manage_leave",
  decisionLabel: "Leave decision",
  async onDecide(tx, actor, name, application, decision, body) {
    const row = await lockLeave(tx, application.institution_id, application.source_id);
    if (!row) fail(404, "The leave of this application no longer exists.");
    if (decision === "REJECT") {
      await rejectTx(tx, actor, name, row, text(body?.note, "Reason", 1000, true));
      return;
    }
    const startsNow = await approveTx(tx, actor, name, row, body);
    // Leave starting today takes effect at once.
    if (startsNow) return () => applyLeaves();
  },
  async onCancel(tx, application) {
    const row = await lockLeave(tx, application.institution_id, application.source_id);
    if (!row || row.status !== "PENDING") return;
    await tx.query("UPDATE ai_leaves SET status = 'CANCELLED' WHERE id = $1", [row.id]);
    await event(tx, row, "CANCELLED", row.user_name);
  },
  async attachment(application) {
    const row = (await postgresService.query("SELECT document_name, document_type, document_base64 FROM ai_leaves WHERE id = $1", [application.source_id])).rows[0];
    return row?.document_base64 ? { name: row.document_name, mimeType: row.document_type, contentBase64: row.document_base64 } : null;
  },
});

const event = (db: PoolClient | typeof postgresService, leave: { id: string; institution_id: string }, action: string, actor: string, note = "") =>
  db.query("INSERT INTO ai_leave_events (id, institution_id, leave_id, action, actor, note) VALUES ($1, $2, $3, $4, $5, $6)",
    [newId(), leave.institution_id, leave.id, action, actor.slice(0, 255), note.slice(0, 1000)]);

const historyOf = async (leaveId: string) =>
  (await postgresService.query("SELECT action, actor, note, created_at FROM ai_leave_events WHERE leave_id = $1 ORDER BY created_at", [leaveId]))
    .rows.map((row: any) => ({ action: row.action, actor: row.actor, note: row.note, at: toIso(row.created_at) }));

const documentOf = (body: any) => {
  if (!body?.documentBase64) return null;
  const name = text(body?.documentName, "Document name", 200, true);
  const extension = name.split(".").pop()?.toLowerCase() || "";
  const type = DOCUMENT_TYPES[extension];
  if (!type) fail(400, "Attach a PDF, Word document or picture (PDF, DOC, DOCX, JPG, PNG).");
  const base64 = String(body.documentBase64).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) fail(400, "The document could not be read.");
  if (Math.floor((base64.length * 3) / 4) > MAX_DOCUMENT_BYTES) fail(400, "The document must be 3 MB or smaller.");
  return { name, type, base64 };
};

export const leaveService = {
  // A responsible person applies for leave from everything or from some categories.
  async apply(actor: Actor, body: any) {
    const title = text(body?.title, "Title", 150, true);
    const reason = text(body?.reason, "Reason", 1000, true);
    const leaveType = oneOf(body?.leaveType, "Leave type", TYPES);
    const scope = oneOf(body?.scope, "Leave scope", SCOPES);
    const startDate = date(body?.startDate, "Start date", true) as string;
    const endDate = date(body?.endDate, "End date", true) as string;
    if (endDate < startDate) fail(400, "The end date must be on or after the start date.");
    const categoryIds = [...new Set((Array.isArray(body?.categoryIds) ? body.categoryIds : []).map((item: unknown) => String(item)))] as string[];
    if (scope === "CATEGORY") {
      if (categoryIds.length === 0) fail(400, "Pick the categories you need leave from.");
      const found = (await postgresService.query("SELECT COUNT(*)::int AS n FROM ai_categories WHERE institution_id = $1 AND id = ANY($2)", [actor.institutionId, categoryIds])).rows[0].n;
      if (found !== categoryIds.length) fail(400, "Pick categories of this institution.");
    }
    const document = documentOf(body);
    const id = newId();
    await inTx(async (tx) => {
      const overlap = (await tx.query(
        `SELECT 1 FROM ai_leaves WHERE institution_id = $1 AND user_id = $2 AND status IN ('PENDING', 'APPROVED')
           AND COALESCE(approved_start, start_date) <= $4 AND COALESCE(approved_end, end_date) >= $3
           AND (scope = 'FULL' OR $5 = 'FULL' OR category_ids && $6::text[])`,
        [actor.institutionId, actor.userId, startDate, endDate, scope, categoryIds])).rows[0];
      if (overlap) fail(409, "You already have a leave application for some of these days.");
      const name = await nameOfUser(tx, actor.institutionId, actor.userId) || actor.email;
      await tx.query(
        `INSERT INTO ai_leaves (id, institution_id, user_id, user_name, title, reason, leave_type, scope, category_ids, start_date, end_date, comments,
           document_name, document_type, document_base64)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [id, actor.institutionId, actor.userId, name, title, reason, leaveType, scope, scope === "CATEGORY" ? categoryIds : [], startDate, endDate,
          text(body?.comments, "Comments", 1000), document?.name || "", document?.type || "", document?.base64 || null]
      );
      await event(tx, { id, institution_id: actor.institutionId }, "SUBMITTED", name, `${startDate} to ${endDate}`);
      // The same leave as an application, which goes through the institution's flow.
      const categoryNames = scope === "CATEGORY"
        ? (await tx.query("SELECT name FROM ai_categories WHERE id = ANY($1) ORDER BY name", [categoryIds])).rows.map((row: any) => row.name).join(", ")
        : "";
      const application = await createApplication(tx, {
        institutionId: actor.institutionId, type: "AI_LEAVE", title, applicantUserId: actor.userId, applicantName: name,
        summary: `${name} asks for ${TYPE_LABELS[leaveType].toLowerCase()} leave from ${startDate} to ${endDate}: ${reason}`,
        details: [
          ["Applicant", name], ["Leave type", TYPE_LABELS[leaveType]], ["Leave from", scope === "FULL" ? "All responsibilities" : `Only: ${categoryNames}`],
          ["From", startDate], ["To", endDate], ["Reason", reason], ...(body?.comments ? [["Comments", String(body.comments).slice(0, 1000)] as [string, string]] : []),
          ...(document ? [["Attachment", document.name] as [string, string]] : []),
        ],
        sourceModule: "voice-ai", sourceId: id,
        facts: { days: Math.round((Date.parse(endDate) - Date.parse(startDate)) / 86_400_000) + 1, leaveType: TYPE_LABELS[leaveType] },
      });
      await tx.query("UPDATE ai_leaves SET application_id = $2 WHERE id = $1", [id, application.id]);
      await event(tx, { id, institution_id: actor.institutionId }, "APPLICATION", name, `Application ${application.referenceNo}`);
      await audit(tx, actor, "assistant.leave.apply", "ai_leave", id, `Applied for ${scope === "FULL" ? "full" : "category"} leave from ${startDate} to ${endDate} (${application.referenceNo}).`);
    });
    return this.get(actor.institutionId, id);
  },

  async get(institutionId: string, id: string) {
    const row = (await postgresService.query(`${LEAVE_SELECT} WHERE l.institution_id = $1 AND l.id = $2`, [institutionId, id])).rows[0];
    if (!row) fail(404, "Leave application not found.");
    return leaveFromRow({ ...row, history: await historyOf(id) });
  },

  async mine(actor: Actor) {
    const { rows } = await postgresService.query(`${LEAVE_SELECT} WHERE l.institution_id = $1 AND l.user_id = $2 ORDER BY l.created_at DESC LIMIT 100`,
      [actor.institutionId, actor.userId]);
    return rows.map(leaveFromRow);
  },

  // For whoever manages leave: every application, newest first.
  async list(institutionId: string, filters: { status?: string; userId?: string } = {}) {
    const { rows } = await postgresService.query(
      `${LEAVE_SELECT} WHERE l.institution_id = $1 AND ($2::text IS NULL OR l.status = $2) AND ($3::text IS NULL OR l.user_id = $3)
       ORDER BY (l.status = 'PENDING') DESC, l.created_at DESC LIMIT 300`,
      [institutionId, filters.status && filters.status !== "ALL" ? filters.status : null, filters.userId || null]);
    return rows.map(leaveFromRow);
  },

  // The applicant, or a leave manager, opens the supporting document.
  async document(actor: Actor, id: string, canManage: boolean) {
    const row = (await postgresService.query("SELECT user_id, document_name, document_type, document_base64 FROM ai_leaves WHERE institution_id = $1 AND id = $2",
      [actor.institutionId, id])).rows[0];
    if (!row || (!canManage && row.user_id !== actor.userId)) fail(404, "Leave application not found.");
    if (!row.document_base64) fail(404, "No document is attached.");
    return { name: row.document_name, mimeType: row.document_type, contentBase64: row.document_base64 };
  },

  async cancel(actor: Actor, id: string) {
    const linked = (await postgresService.query("SELECT user_id, application_id FROM ai_leaves WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
    if (linked?.application_id && linked.user_id === actor.userId) {
      await applicationsService.cancel(actor, linked.application_id);
      return this.get(actor.institutionId, id);
    }
    await inTx(async (tx) => {
      const row = (await tx.query("SELECT * FROM ai_leaves WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!row || row.user_id !== actor.userId) fail(404, "Leave application not found.");
      if (row.status !== "PENDING") fail(409, "Only a leave application that is still waiting can be cancelled.");
      await tx.query("UPDATE ai_leaves SET status = 'CANCELLED' WHERE id = $1", [id]);
      await event(tx, row, "CANCELLED", row.user_name);
    });
    return this.get(actor.institutionId, id);
  },

  // The decision on a leave is the last step of its application: it opens only after every
  // signature and approval of the flow. Leave made before applications existed is decided directly.
  async approve(actor: Actor, id: string, body: any) {
    return this.decide(actor, id, "APPROVE", body);
  },

  async reject(actor: Actor, id: string, body: any) {
    text(body?.note, "Reason", 1000, true);
    return this.decide(actor, id, "REJECT", body);
  },

  async decide(actor: Actor, id: string, decision: "APPROVE" | "REJECT", body: any) {
    const linked = (await postgresService.query("SELECT application_id FROM ai_leaves WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
    if (!linked) fail(404, "Leave application not found.");
    if (linked.application_id) {
      await applicationsService.decide(actor, linked.application_id, { ...body, decision });
      return this.get(actor.institutionId, id);
    }
    let startsNow = false;
    await inTx(async (tx) => {
      const row = await lockLeave(tx, actor.institutionId, id);
      const name = await nameOfUser(tx, actor.institutionId, actor.userId) || actor.email;
      if (decision === "APPROVE") startsNow = await approveTx(tx, actor, name, row, body);
      else await rejectTx(tx, actor, name, row, text(body?.note, "Reason", 1000, true));
    });
    if (startsNow) await applyLeaves();
    return this.get(actor.institutionId, id);
  },
};

// Starts and ends leave on its dates. Starting leave moves the person's open questions in the
// affected categories to the least-loaded other person (policy REASSIGN), or leaves them with
// the person (policy KEEP). Rows are claimed with SKIP LOCKED, so several servers can run this.
export const applyLeaves = async () => {
  let changed = 0;
  const due = (await postgresService.query(
    `SELECT l.id FROM ai_leaves l WHERE l.status = 'APPROVED' AND l.activated_at IS NULL AND l.approved_start <= ${TODAY_SQL("l.institution_id")} LIMIT 50`)).rows;
  for (const { id } of due) {
    const moved: string[] = [];
    await inTx(async (tx) => {
      const leave = (await tx.query(
        `SELECT l.*, to_char(l.approved_end, 'YYYY-MM-DD') AS end_text, (l.approved_end < ${TODAY_SQL("l.institution_id")}) AS already_over,
           COALESCE((SELECT leave_policy FROM ai_settings s WHERE s.institution_id = l.institution_id), 'REASSIGN') AS policy
         FROM ai_leaves l WHERE l.id = $1 AND l.status = 'APPROVED' AND l.activated_at IS NULL FOR UPDATE SKIP LOCKED`, [id])).rows[0];
      if (!leave) return;
      await tx.query("UPDATE ai_leaves SET activated_at = NOW() WHERE id = $1", [id]);
      await event(tx, leave, "ACTIVATED", "System", leave.scope === "FULL" ? "Unavailable for every category." : "Unavailable for the chosen categories.");
      if (leave.already_over) return;
      // Open questions of this person that the leave covers.
      const open = (await tx.query(
        `SELECT e.*, q.question FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id JOIN ai_contacts c ON c.id = e.contact_id
         WHERE e.institution_id = $1 AND c.user_id = $2 AND e.status = ANY($3) AND ($4 = 'FULL' OR e.category_id = ANY($5))
         FOR UPDATE OF e`,
        [leave.institution_id, leave.user_id, OPEN_STATUSES, leave.scope, leave.category_ids])).rows;
      for (const escalation of open) {
        if (leave.policy !== "REASSIGN") {
          await addEvent(tx, { escalationId: escalation.id, questionId: escalation.question_id, institutionId: escalation.institution_id, action: "ASSIGNEE_ON_LEAVE",
            actorName: "System", comment: `${leave.user_name} is on leave until ${leave.end_text}; the question stays with them (leave policy).` });
          continue;
        }
        const contact = await chooseResponsible(tx, leave.institution_id, { categoryId: escalation.category_id, question: escalation.question,
          exclude: [escalation.contact_id] });
        if (contact) {
          await assign(tx, escalation, contact, { method: "LEAVE", byName: "System (leave)", reason: `${leave.user_name} is on leave`, endReason: "LEAVE" });
          await restartDelivery(tx, escalation.id);
          moved.push(escalation.id);
        } else {
          await tx.query("UPDATE ai_assignments SET ended_at = clock_timestamp(), end_reason = 'LEAVE' WHERE escalation_id = $1 AND ended_at IS NULL", [escalation.id]);
          await tx.query(
            `UPDATE ai_escalations SET status = 'WAITING_ADMIN', contact_id = NULL, contact_name = '', next_attempt_at = NULL, updated_at = NOW(),
               last_error = $2 WHERE id = $1`, [escalation.id, `${leave.user_name} is on leave and nobody else can take this question now.`]);
          await addEvent(tx, { escalationId: escalation.id, questionId: escalation.question_id, institutionId: escalation.institution_id, action: "WAITING_FOR_ASSIGNMENT",
            actorName: "System (leave)", fromUserId: leave.user_id, fromName: leave.user_name, comment: `${leave.user_name} is on leave and nobody else can take it now.`, stage: "UNASSIGNED" });
        }
      }
      changed += 1;
    });
    for (const escalationId of moved) await deliverEscalation(escalationId).catch((err) => console.error("[Assistant] Delivery failed:", err.message));
  }
  const ended = await postgresService.query(
    `UPDATE ai_leaves l SET expired_at = NOW() WHERE l.status = 'APPROVED' AND l.activated_at IS NOT NULL AND l.expired_at IS NULL
       AND l.approved_end < ${TODAY_SQL("l.institution_id")} RETURNING l.id, l.institution_id`);
  for (const row of ended.rows) await event(postgresService, row, "EXPIRED", "System", "Available again for new questions.");
  return changed + ended.rows.length;
};
