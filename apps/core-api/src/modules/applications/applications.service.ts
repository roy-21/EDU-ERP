import { createHash } from "crypto";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit, usersWithPermission } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";
import { fail, inTx, oneOf, text } from "../academics/academics.common";
import { Condition, Fact, Facts, OPERATORS, conditionHolds } from "./flow-conditions";
import { FlowOptions, FlowStep, Gate, decisionOptionsOf, gateOf, stepsOf, whoOf } from "./flow-config";

// Application Management. Every application gets a reference number and a flow: signatures and
// approvals in order, then the decision. The module an application belongs to (for example a
// responsible person's leave in the Voice & Message Assistant) registers its type and carries
// out the decision; this module owns the flow, who may act, signatures and the timeline.

type Db = PoolClient | typeof postgresService;

export type Decision = "APPROVE" | "REJECT";
export type ApplicationType = {
  label: string;
  // Who takes the final decision.
  decisionPermission: string;
  decisionLabel: string;
  // Carries out the decision inside the same transaction; may return work to run after commit.
  onDecide: (tx: PoolClient, actor: Actor, actorName: string, application: any, decision: Decision, body: any) => Promise<(() => Promise<unknown>) | void>;
  onCancel?: (tx: PoolClient, application: any) => Promise<void>;
  attachment?: (application: any) => Promise<{ name: string; mimeType: string; contentBase64: string } | null>;
  // For the Dynamic Workflow Engine: where this kind is shown, what its conditions may look at,
  // and whether it is about a student (so a step can go to the student's class teacher).
  group?: FlowGroup;
  facts?: Fact[];
  aboutStudent?: boolean;
  // The action can also be done at once; with the gate on it must be asked for and approved first.
  gate?: { label: string; about: string; amount?: boolean };
};
export type FlowGroup = "ADMISSION" | "LEAVE" | "PAYMENT" | "CERTIFICATE" | "GENERAL";

const TYPES = new Map<string, ApplicationType>();
export const registerApplicationType = (type: string, definition: ApplicationType) => TYPES.set(type, definition);
// Kinds of request an institution designs itself all share one definition; what differs is on the application.
export const CUSTOM_PREFIX = "WF:";
let customType: ApplicationType | undefined;
export const registerCustomType = (definition: ApplicationType) => {
  customType = definition;
};
const typeOf = (type: string) => {
  const found = TYPES.get(type) || (type.startsWith(CUSTOM_PREFIX) ? customType : undefined);
  if (!found) fail(500, `Application type ${type} is not available.`);
  return found as ApplicationType;
};

const DECISION_POSITION = 1_000_000;
const DONE = new Set(["SIGNED", "APPROVED", "SKIPPED"]);
const MAX_SIGNATURE_CHARS = 400_000;

const nameOf = async (db: Db, institutionId: string, userId: string) => {
  const row = (await db.query("SELECT full_name, email FROM erp_users WHERE institution_id = $1 AND id = $2", [institutionId, userId])).rows[0];
  return row?.full_name || row?.email || "";
};

export const logEvent = (db: Db, application: { id: string; institution_id: string }, action: string, actor: { userId?: string | null; name: string }, comment = "", stepId: string | null = null) =>
  db.query("INSERT INTO app_events (id, institution_id, application_id, action, actor_user_id, actor_name, step_id, comment) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    [newId(), application.institution_id, application.id, action, actor.userId || null, actor.name.slice(0, 255), stepId, comment.slice(0, 1000)]);

// Whether this person may act on a step: the named user, anyone with the role, or anyone
// holding the permission. Nobody acts on a step of their own application, except cancelling.
const canAct = (actor: Actor, step: any, application: any) => {
  if (application.applicant_user_id === actor.userId) return false;
  if (step.target_type === "USER") return step.target === actor.userId;
  if (step.target_type === "ROLE") return step.target === actor.role;
  return actor.permissions.includes(step.target);
};

// The final decision: whoever holds its permission, or the person or role the institution chose.
const decisionStep = async (db: Db, applicationId: string) =>
  (await db.query("SELECT * FROM app_steps WHERE application_id = $1 AND kind = 'DECISION'", [applicationId])).rows[0];
const mayDecide = async (db: Db, actor: Actor, application: any) => {
  const step = await decisionStep(db, application.id);
  return Boolean(step) && canAct(actor, step, application);
};
const mayMove = (actor: Actor) => actor.permissions.includes("workflow.reassign");

const seesAll = (actor: Actor, application: any) =>
  actor.permissions.includes("application.view_all") || actor.permissions.includes(application.decision_permission);

const canView = (actor: Actor, application: any, steps: any[]) =>
  application.applicant_user_id === actor.userId || seesAll(actor, application)
  || steps.some((step) => step.acted_by_user === actor.userId || (step.status !== "CANCELLED" && canAct(actor, step, application)));

// The step is done or with someone else now: its notice stops asking in everyone's bell.
const stepHandled = async (stepId: string | undefined) => {
  if (stepId) await notificationService.closeRef(stepRef(stepId)).catch((err: any) => console.error("[Applications] Notices:", err?.message));
};
export const stepRef = (stepId: string) => `app-step:${stepId}`;

// ---- Flow configuration -------------------------------------------------------------------

const flowType = (type: string) => {
  if (!TYPES.has(type)) fail(404, "That kind of application does not exist.");
  return TYPES.get(type) as ApplicationType;
};
const flowRow = async (db: Db, institutionId: string, type: string): Promise<{ steps: FlowStep[]; options: Partial<FlowOptions>; gate: Partial<Gate>; updated_by?: string; updated_at?: string }> =>
  (await db.query("SELECT * FROM app_flows WHERE institution_id = $1 AND application_type = $2", [institutionId, type])).rows[0] || { steps: [], options: {}, gate: {} };

export const saveFlowRow = (tx: PoolClient, actor: Actor, type: string, steps: FlowStep[], options: FlowOptions, gate?: Gate) =>
  tx.query(
    `INSERT INTO app_flows (id, institution_id, application_type, steps, options, gate, updated_by, updated_at) VALUES ($1, $2, $3, $4, $5, COALESCE($6::jsonb, '{}'), $7, NOW())
     ON CONFLICT (institution_id, application_type) DO UPDATE SET steps = $4, options = $5, gate = COALESCE($6::jsonb, app_flows.gate), updated_by = $7, updated_at = NOW()`,
    [newId(), actor.institutionId, type, JSON.stringify(steps), JSON.stringify(options), gate ? JSON.stringify(gate) : null, actor.email]);

// Whether an action must be asked for first, and above which amount.
export const gateFor = async (db: Db, institutionId: string, type: string): Promise<Gate> => {
  const { gate } = await flowRow(db, institutionId, type);
  return { enabled: gate?.enabled === true, above: Number(gate?.above) || 0 };
};

// A step as the screens and an older saved flow both understand it.
const stepOut = (step: Partial<FlowStep>) => ({
  kind: step.kind, label: step.label, targetType: step.targetType, target: step.target, targetName: step.targetName,
  when: step.when || null, dueHours: step.dueHours || null, onOverdue: step.onOverdue || "REMIND", overdueTo: step.overdueTo || null,
});
export const flowOut = (row: { steps: FlowStep[]; options: Partial<FlowOptions> }) => ({
  steps: (row.steps || []).map(stepOut),
  decision: { dueHours: row.options?.dueHours || null, onOverdue: row.options?.onOverdue || "REMIND", overdueTo: row.options?.overdueTo || null },
});
export const flowOf = async (db: Db, institutionId: string, type: string) => flowOut(await flowRow(db, institutionId, type));

export const flowsService = {
  types: () => [...TYPES.entries()].map(([id, type]) => ({
    id, label: type.label, decisionLabel: type.decisionLabel, decisionPermission: type.decisionPermission, group: type.group || "GENERAL",
    facts: type.facts || [], aboutStudent: Boolean(type.aboutStudent), gate: type.gate || null,
  })),

  canManage: (actor: Actor, type: string) => ["application.manage_flows", "workflow.update", flowType(type).decisionPermission].some((key) => actor.permissions.includes(key)),
  // Turning "ask first" off would let the people it watches go round it, so the decision makers alone cannot.
  canManageGate: (actor: Actor) => ["application.manage_flows", "workflow.update"].some((key) => actor.permissions.includes(key)),

  async get(institutionId: string, type: string) {
    const definition = flowType(type);
    const row = await flowRow(postgresService, institutionId, type);
    return {
      type, label: definition.label, decisionLabel: definition.decisionLabel, group: definition.group || "GENERAL",
      ...flowOut(row),
      facts: definition.facts || [], operators: OPERATORS, aboutStudent: Boolean(definition.aboutStudent),
      gate: definition.gate ? { ...definition.gate, enabled: row.gate?.enabled === true, above: Number(row.gate?.above) || 0 } : null,
      // Someone else must decide one's own request, so one decision maker is not enough for everyone.
      deciders: (await usersWithPermission(institutionId, definition.decisionPermission)).length,
      updatedBy: row.updated_by || "", updatedAt: toIso(row.updated_at || null),
    };
  },

  async save(actor: Actor, type: string, body: any) {
    const definition = flowType(type);
    if (!this.canManage(actor, type)) fail(403, "You cannot change this flow.");
    const steps = await stepsOf(postgresService, actor.institutionId, body?.steps, definition.facts || [], Boolean(definition.aboutStudent));
    // A screen that only sends the steps leaves the rest as it was.
    const current = await flowRow(postgresService, actor.institutionId, type);
    const options = body?.decision === undefined
      ? flowOut(current).decision as FlowOptions
      : await decisionOptionsOf(postgresService, actor.institutionId, body.decision, false);
    let gate: Gate | undefined;
    if (definition.gate && body?.gate !== undefined) {
      gate = gateOf(body.gate);
      if (!definition.gate.amount) gate.above = 0;
      const changed = gate.enabled !== (current.gate?.enabled === true) || gate.above !== (Number(current.gate?.above) || 0);
      if (changed && !this.canManageGate(actor)) fail(403, "Only someone who manages workflows can change whether approval is needed.");
    }
    await inTx(async (tx) => {
      await saveFlowRow(tx, actor, type, steps, options, gate);
      await audit(tx, actor, "application.flow.update", "app_flow", type,
        `Set the ${definition.label} flow: ${steps.map((step) => step.label).join(" → ") || "decision only"}${gate ? `; approval first: ${gate.enabled ? `on${gate.above ? ` above ${gate.above}` : ""}` : "off"}` : ""}.`);
    });
    return this.get(actor.institutionId, type);
  },
};

// ---- Creating and moving an application ----------------------------------------------------

// Opens the next step: the first one still waiting, or the decision when none is left. A
// declined signature stops the flow and hands it to the decision maker.
const OPEN_STEP = `UPDATE app_steps SET status = 'PENDING', requested_at = clock_timestamp(), notified_at = NULL, overdue_at = NULL, next_reminder_at = NULL, reminders = 0,
    due_at = CASE WHEN due_hours IS NULL THEN NULL ELSE clock_timestamp() + due_hours * INTERVAL '1 hour' END WHERE id = $1`;
export const advance = async (tx: PoolClient, applicationId: string) => {
  const steps = (await tx.query("SELECT * FROM app_steps WHERE application_id = $1 ORDER BY position FOR UPDATE", [applicationId])).rows;
  const others = steps.filter((step: any) => step.kind !== "DECISION");
  const decision = steps.find((step: any) => step.kind === "DECISION");
  if (others.some((step: any) => step.status === "PENDING")) return;
  const next = others.some((step: any) => step.status === "DECLINED") ? null : others.find((step: any) => step.status === "WAITING");
  if (next) {
    await tx.query(OPEN_STEP, [next.id]);
    if (decision?.status === "PENDING") await tx.query("UPDATE app_steps SET status = 'WAITING', requested_at = NULL, due_at = NULL, overdue_at = NULL, next_reminder_at = NULL WHERE id = $1", [decision.id]);
  } else if (decision?.status === "WAITING") {
    await tx.query(OPEN_STEP, [decision.id]);
  }
};

// The account of a student's class teacher, when the class has one who can sign in.
const classTeacherOf = async (db: Db, institutionId: string, studentNo: string | null | undefined) => studentNo
  ? (await db.query(
    `SELECT u.id, u.full_name FROM acad_students st JOIN acad_sections se ON se.id = st.section_id JOIN acad_teachers t ON t.id = se.class_teacher_id
       JOIN erp_users u ON u.institution_id = st.institution_id AND u.linked_type = 'TEACHER' AND LOWER(u.linked_id) = LOWER(t.employee_no) AND u.status = 'ACTIVE'
     WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2) LIMIT 1`, [institutionId, studentNo])).rows[0] || null
  : null;

// Made by the owning module inside its own transaction when someone applies.
export const createApplication = async (tx: PoolClient, input: {
  institutionId: string; type: string; title: string; summary: string; details: [string, string][]; applicantUserId: string; applicantName: string;
  sourceModule: string; sourceId: string;
  // What the flow's conditions look at, and the student it is about.
  facts?: Facts; studentNo?: string | null;
  // What the approval carries out; emptied when the application is closed.
  payload?: unknown;
  // Only for requests of an institution's own design: its name, and who decides.
  typeLabel?: string;
  decision?: { label: string; targetType: "USER" | "ROLE" | "PERMISSION"; target: string; targetName: string; viewPermission: string };
}) => {
  const definition = typeOf(input.type);
  const facts = input.facts || {};
  const label = input.typeLabel || definition.label;
  const decision = input.decision || {
    label: definition.decisionLabel, targetType: "PERMISSION" as const, target: definition.decisionPermission, targetName: definition.decisionLabel, viewPermission: definition.decisionPermission,
  };
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`app-ref:${input.institutionId}`]);
  const year = new Date().getFullYear();
  const count = Number((await tx.query("SELECT COUNT(*) AS n FROM app_applications WHERE institution_id = $1 AND reference_no LIKE $2",
    [input.institutionId, `APP-${year}-%`])).rows[0].n);
  const referenceNo = `APP-${year}-${String(count + 1).padStart(5, "0")}`;
  const id = newId();
  await tx.query(
    `INSERT INTO app_applications (id, institution_id, reference_no, application_type, title, summary, details, applicant_user_id, applicant_name,
       source_module, source_id, decision_permission, type_label, facts, payload, student_no) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [id, input.institutionId, referenceNo, input.type, input.title.slice(0, 200), input.summary.slice(0, 2000), JSON.stringify(input.details),
      input.applicantUserId, input.applicantName.slice(0, 150), input.sourceModule, input.sourceId, decision.viewPermission,
      label.slice(0, 150), JSON.stringify(facts), input.payload === undefined ? null : JSON.stringify(input.payload), input.studentNo || null]);
  await logEvent(tx, { id, institution_id: input.institutionId }, "SUBMITTED", { userId: input.applicantUserId, name: input.applicantName }, `${label}: ${input.title}`);
  // The institution's flow for this type, as it is today; later changes to the flow do not move running applications.
  const flow = await flowRow(tx, input.institutionId, input.type);
  let position = 10;
  for (const step of flow.steps || []) {
    if (!conditionHolds(step.when as Condition | null, facts)) {
      await logEvent(tx, { id, institution_id: input.institutionId }, "LEFT_OUT", { name: "Workflow" }, `${step.label}: only when ${step.when?.label}`);
      continue;
    }
    let who = { targetType: step.targetType as string, target: step.target, targetName: step.targetName };
    if (step.targetType === "CLASS_TEACHER") {
      const teacher = await classTeacherOf(tx, input.institutionId, input.studentNo);
      if (!teacher) {
        await logEvent(tx, { id, institution_id: input.institutionId }, "LEFT_OUT", { name: "Workflow" }, `${step.label}: this student's class has no class teacher with an account`);
        continue;
      }
      who = { targetType: "USER", target: teacher.id, targetName: teacher.full_name };
    }
    // The applicant does not sign their own application.
    if (who.targetType === "USER" && who.target === input.applicantUserId) continue;
    await tx.query(
      `INSERT INTO app_steps (id, institution_id, application_id, position, kind, label, target_type, target, target_name, added_by,
         due_hours, on_overdue, overdue_target_type, overdue_target, overdue_target_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'Flow', $10, $11, $12, $13, $14)`,
      [newId(), input.institutionId, id, position, step.kind, step.label, who.targetType, who.target, who.targetName,
        step.dueHours || null, step.onOverdue || "REMIND", step.overdueTo?.targetType || null, step.overdueTo?.target || null, step.overdueTo?.targetName || ""]);
    position += 10;
  }
  const late = flow.options || {};
  await tx.query(
    `INSERT INTO app_steps (id, institution_id, application_id, position, kind, label, target_type, target, target_name, added_by,
       due_hours, on_overdue, overdue_target_type, overdue_target, overdue_target_name)
     VALUES ($1, $2, $3, $4, 'DECISION', $5, $6, $7, $8, 'Flow', $9, $10, $11, $12, $13)`,
    [newId(), input.institutionId, id, DECISION_POSITION, decision.label, decision.targetType, decision.target, decision.targetName,
      late.dueHours || null, late.onOverdue || "REMIND", late.overdueTo?.targetType || null, late.overdueTo?.target || null, late.overdueTo?.targetName || ""]);
  await advance(tx, id);
  return { id, referenceNo };
};

// ---- Reading -----------------------------------------------------------------------------------

const LIST_SELECT = `SELECT a.*, s.id AS current_step_id, s.kind AS current_kind, s.label AS current_label, s.target_name AS current_target,
    s.requested_at AS current_since, s.due_at AS current_due_at, s.overdue_at AS current_overdue_at,
    (SELECT COUNT(*) FROM app_steps x WHERE x.application_id = a.id AND x.kind <> 'DECISION')::int AS step_count,
    (SELECT COUNT(*) FROM app_steps x WHERE x.application_id = a.id AND x.kind <> 'DECISION' AND x.status IN ('SIGNED', 'APPROVED', 'SKIPPED'))::int AS steps_done
  FROM app_applications a LEFT JOIN app_steps s ON s.application_id = a.id AND s.status = 'PENDING'`;

const summaryOf = (row: any) => ({
  id: row.id,
  referenceNo: row.reference_no,
  type: row.application_type,
  typeLabel: TYPES.get(row.application_type)?.label || row.type_label || "Request",
  title: row.title,
  summary: row.summary,
  applicantName: row.applicant_name,
  applicantUserId: row.applicant_user_id,
  status: row.status,
  currentStep: row.current_step_id ? { id: row.current_step_id, kind: row.current_kind, label: row.current_label, target: row.current_target, since: toIso(row.current_since),
    dueAt: toIso(row.current_due_at), overdue: Boolean(row.current_due_at && new Date(row.current_due_at).getTime() <= Date.now()) } : null,
  stepCount: row.step_count,
  stepsDone: row.steps_done,
  decidedBy: row.decided_by,
  decidedAt: toIso(row.decided_at),
  createdAt: toIso(row.created_at),
});

const stepFromRow = (row: any, withSignature: boolean) => ({
  id: row.id,
  position: Number(row.position),
  kind: row.kind,
  label: row.label,
  targetType: row.target_type,
  targetName: row.target_name,
  status: row.status,
  addedBy: row.added_by,
  note: row.note,
  requestedAt: toIso(row.requested_at),
  notifiedAt: toIso(row.notified_at || null),
  dueAt: toIso(row.due_at || null),
  overdue: Boolean(row.status === "PENDING" && row.due_at && new Date(row.due_at).getTime() <= Date.now()),
  reminders: row.reminders || 0,
  actedBy: row.acted_by_name,
  actedAt: toIso(row.acted_at),
  comment: row.comment,
  signatureKind: row.signature_kind,
  signature: withSignature ? row.signature_data : undefined,
  signatureHash: row.signature_hash,
});

export const applicationsService = {
  // mine: applied by me. inbox: a step waiting for me. all: everything I may see in full.
  async list(actor: Actor, scope: string, filters: { status?: string; type?: string; search?: string }) {
    // type may name several types, comma separated (for example every kind of leave).
    const types = (filters.type || "").split(",").map((item) => item.trim()).filter(Boolean);
    const params: any[] = [actor.institutionId, filters.status || null, types, filters.search || ""];
    let where = `a.institution_id = $1 AND ($2::text IS NULL OR a.status = $2) AND (cardinality($3::text[]) = 0 OR a.application_type = ANY($3))
      AND ($4 = '' OR a.title ILIKE '%' || $4 || '%' OR a.reference_no ILIKE '%' || $4 || '%' OR a.applicant_name ILIKE '%' || $4 || '%')`;
    if (scope === "inbox") {
      params.push(actor.userId, actor.role, actor.permissions);
      where += ` AND a.status = 'IN_PROGRESS' AND a.applicant_user_id <> $5 AND ((s.target_type = 'USER' AND s.target = $5)
        OR (s.target_type = 'ROLE' AND s.target = $6) OR (s.target_type = 'PERMISSION' AND s.target = ANY($7)))`;
    } else if (scope === "all") {
      if (!this.canSeeAll(actor)) fail(403, "You cannot see every application.");
      if (!actor.permissions.includes("application.view_all")) {
        params.push(actor.permissions);
        where += " AND a.decision_permission = ANY($5)";
      }
    } else {
      params.push(actor.userId);
      where += " AND a.applicant_user_id = $5";
    }
    const { rows } = await postgresService.query(`${LIST_SELECT} WHERE ${where} ORDER BY a.created_at DESC LIMIT 300`, params);
    return rows.map(summaryOf);
  },

  canSeeAll: (actor: Actor) => ["application.view_all", "workflow.approve", "workflow.view_requests", ...[...TYPES.values()].map((type) => type.decisionPermission)]
    .some((key) => actor.permissions.includes(key)),

  async counts(actor: Actor) {
    const [inbox, mine] = await Promise.all([this.list(actor, "inbox", {}), this.list(actor, "mine", {})]);
    return {
      waitingForMe: inbox.length,
      mine: mine.length,
      mineInProgress: mine.filter((item: any) => item.status === "IN_PROGRESS").length,
      canSeeAll: this.canSeeAll(actor),
      types: flowsService.types().map((type) => ({ ...type, canManageFlow: flowsService.canManage(actor, type.id) })),
    };
  },

  async get(actor: Actor, id: string) {
    const application = (await postgresService.query(`${LIST_SELECT} WHERE a.institution_id = $1 AND a.id = $2`, [actor.institutionId, id])).rows[0];
    if (!application) fail(404, "Application not found.");
    const steps = (await postgresService.query("SELECT * FROM app_steps WHERE application_id = $1 ORDER BY position", [id])).rows;
    if (!canView(actor, application, steps)) fail(404, "Application not found.");
    const events = (await postgresService.query("SELECT * FROM app_events WHERE application_id = $1 ORDER BY created_at, id", [id])).rows;
    const pending = steps.find((step: any) => step.status === "PENDING");
    const open = application.status === "IN_PROGRESS";
    const last = steps.find((step: any) => step.kind === "DECISION");
    const decider = Boolean(last) && canAct(actor, last, application);
    const own = application.applicant_user_id === actor.userId;
    const others = steps.filter((step: any) => step.kind !== "DECISION");
    return {
      ...summaryOf(application),
      details: application.details || [],
      decisionNote: application.decision_note,
      hasAttachment: Boolean(typeOf(application.application_type).attachment) && (application.details || []).some((item: any) => item[0] === "Attachment"),
      steps: steps.map((step: any) => stepFromRow(step, true)),
      events: events.map((row: any) => ({ id: row.id, action: row.action, actorName: row.actor_name, comment: row.comment, at: toIso(row.created_at) })),
      can: {
        act: Boolean(open && pending && pending.kind !== "DECISION" && canAct(actor, pending, application)),
        decide: Boolean(open && pending?.kind === "DECISION" && decider),
        approveDecision: Boolean(open && pending?.kind === "DECISION" && decider && others.every((step: any) => DONE.has(step.status))),
        requestSignature: open && (decider || actor.permissions.includes("application.view_all") || Boolean(pending && canAct(actor, pending, application))),
        skip: open && decider,
        // A step whose person is away or has left can be given to someone else; the decision only where the institution chose who decides.
        move: open && !own && (decider || mayMove(actor)),
        moveDecision: open && !own && mayMove(actor) && last?.target_type !== "PERMISSION",
        cancel: open && application.applicant_user_id === actor.userId,
      },
    };
  },

  async attachment(actor: Actor, id: string) {
    const detail = await this.get(actor, id);
    const type = typeOf(detail.type);
    const application = (await postgresService.query("SELECT * FROM app_applications WHERE id = $1", [id])).rows[0];
    const file = type.attachment ? await type.attachment(application) : null;
    if (!file) fail(404, "No document is attached.");
    return file;
  },

  // ---- Acting on steps ------------------------------------------------------------------------

  // Signs (a SIGNATURE step) or approves (an APPROVAL step) the step now waiting for this person.
  async sign(actor: Actor, id: string, body: any) {
    const comment = text(body?.comment, "Comment", 1000);
    const acted = { step: "" };
    await inTx(async (tx) => {
      const { application, step } = await this.lockPending(tx, actor, id);
      if (step.kind === "DECISION" || !canAct(actor, step, application)) fail(403, "This step is not waiting for you.");
      const name = await nameOf(tx, actor.institutionId, actor.userId) || actor.email;
      const actedAt = new Date().toISOString();
      let kind: string | null = null;
      let data: string | null = null;
      if (step.kind === "SIGNATURE") {
        kind = oneOf(body?.signatureKind, "Signature", ["DRAWN", "TYPED"] as const);
        data = String(body?.signature || "");
        if (kind === "DRAWN" && (!/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(data) || data.length > MAX_SIGNATURE_CHARS)) fail(400, "Draw your signature again.");
        if (kind === "TYPED" && (data.trim().length < 2 || data.length > 100)) fail(400, "Type your full name as your signature.");
      }
      // The hash ties the signature to this application's reference, content, signer and time.
      const hash = createHash("sha256").update([application.id, application.reference_no, application.summary, step.id, actor.userId, actedAt, data || "approved"].join("|")).digest("hex");
      await tx.query(
        `UPDATE app_steps SET status = $2, acted_by_user = $3, acted_by_name = $4, acted_at = $5, comment = $6, signature_kind = $7, signature_data = $8,
           signature_hash = $9 WHERE id = $1`,
        [step.id, step.kind === "SIGNATURE" ? "SIGNED" : "APPROVED", actor.userId, name, actedAt, comment, kind, data, hash]);
      await logEvent(tx, application, step.kind === "SIGNATURE" ? "SIGNED" : "APPROVED_STEP", { userId: actor.userId, name }, comment || step.label, step.id);
      await advance(tx, id);
      await tx.query("UPDATE app_applications SET updated_at = NOW() WHERE id = $1", [id]);
      acted.step = step.id;
    });
    await stepHandled(acted.step);
    return this.get(actor, id);
  },

  // Refuses to sign or approve. The decision maker then rejects, asks someone else, or skips it.
  async decline(actor: Actor, id: string, body: any) {
    const comment = text(body?.comment, "Reason", 1000, true);
    const acted = { step: "" };
    await inTx(async (tx) => {
      const { application, step } = await this.lockPending(tx, actor, id);
      if (step.kind === "DECISION" || !canAct(actor, step, application)) fail(403, "This step is not waiting for you.");
      const name = await nameOf(tx, actor.institutionId, actor.userId) || actor.email;
      await tx.query("UPDATE app_steps SET status = 'DECLINED', acted_by_user = $2, acted_by_name = $3, acted_at = clock_timestamp(), comment = $4 WHERE id = $1",
        [step.id, actor.userId, name, comment]);
      await logEvent(tx, application, "DECLINED", { userId: actor.userId, name }, comment, step.id);
      await advance(tx, id);
      acted.step = step.id;
    });
    await stepHandled(acted.step);
    return this.get(actor, id);
  },

  // Sends the application to someone for their signature (or approval), before the decision.
  async requestSignature(actor: Actor, id: string, body: any) {
    const userId = text(body?.userId, "Person", 64, true);
    const kind = oneOf(body?.kind, "Kind", ["SIGNATURE", "APPROVAL"] as const, "SIGNATURE");
    const note = text(body?.note, "Message", 1000);
    await inTx(async (tx) => {
      const application = (await tx.query("SELECT * FROM app_applications WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!application) fail(404, "Application not found.");
      const detail = await this.get(actor, id);
      if (!detail.can.requestSignature) fail(403, "You cannot send this application for a signature.");
      if (userId === application.applicant_user_id) fail(400, "The applicant cannot sign their own application.");
      const user = (await tx.query("SELECT full_name, status FROM erp_users WHERE institution_id = $1 AND id = $2", [actor.institutionId, userId])).rows[0];
      if (!user || user.status !== "ACTIVE") fail(400, "Pick an active user of this institution.");
      const steps = (await tx.query("SELECT position, kind, status, target_type, target FROM app_steps WHERE application_id = $1 ORDER BY position", [id])).rows;
      if (steps.some((step: any) => step.target_type === "USER" && step.target === userId && ["WAITING", "PENDING"].includes(step.status))) {
        fail(409, `${user.full_name} is already in this flow.`);
      }
      // Goes last before the decision.
      const before = steps.filter((step: any) => step.kind !== "DECISION").map((step: any) => Number(step.position));
      const position = (before.length ? Math.max(...before) : 0) + 10;
      const name = await nameOf(tx, actor.institutionId, actor.userId) || actor.email;
      const stepId = newId();
      await tx.query(
        `INSERT INTO app_steps (id, institution_id, application_id, position, kind, label, target_type, target, target_name, added_by, note)
         VALUES ($1, $2, $3, $4, $5, $6, 'USER', $7, $8, $9, $10)`,
        [stepId, actor.institutionId, id, position, kind, `${kind === "SIGNATURE" ? "Signature" : "Approval"}: ${user.full_name}`, userId, user.full_name, name, note]);
      await logEvent(tx, application, "SENT_FOR_SIGNATURE", { userId: actor.userId, name }, `To ${user.full_name}${note ? `: ${note}` : ""}`, stepId);
      await advance(tx, id);
    });
    return this.get(actor, id);
  },

  // The decision maker lets the flow go on without a step (for example a declined signature).
  async skip(actor: Actor, id: string, stepId: string, body: any) {
    const reason = text(body?.reason, "Reason", 1000, true);
    await inTx(async (tx) => {
      const application = (await tx.query("SELECT * FROM app_applications WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!application || application.status !== "IN_PROGRESS") fail(409, "This application is not in progress.");
      if (!(await mayDecide(tx, actor, application))) fail(403, "Only the decision maker can skip a step.");
      const step = (await tx.query("SELECT * FROM app_steps WHERE application_id = $1 AND id = $2 FOR UPDATE", [id, stepId])).rows[0];
      if (!step || step.kind === "DECISION" || !["WAITING", "PENDING", "DECLINED"].includes(step.status)) fail(409, "This step cannot be skipped.");
      const name = await nameOf(tx, actor.institutionId, actor.userId) || actor.email;
      await tx.query("UPDATE app_steps SET status = 'SKIPPED', acted_by_user = $2, acted_by_name = $3, acted_at = clock_timestamp(), comment = $4 WHERE id = $1",
        [stepId, actor.userId, name, reason]);
      await logEvent(tx, application, "SKIPPED", { userId: actor.userId, name }, `${step.label}: ${reason}`, stepId);
      await advance(tx, id);
    });
    await stepHandled(stepId);
    return this.get(actor, id);
  },

  // Gives a step to someone else, for example when its person is away or has left. It keeps its
  // place and its time limit starts again.
  async move(actor: Actor, id: string, stepId: string, body: any) {
    const reason = text(body?.reason, "Reason", 1000, true);
    await inTx(async (tx) => {
      const application = (await tx.query("SELECT * FROM app_applications WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!application) fail(404, "Application not found.");
      if (application.status !== "IN_PROGRESS") fail(409, "This application is not in progress.");
      if (application.applicant_user_id === actor.userId) fail(403, "Someone else must move a step of your own application.");
      const step = (await tx.query("SELECT * FROM app_steps WHERE application_id = $1 AND id = $2 FOR UPDATE", [id, stepId])).rows[0];
      if (!step || !["WAITING", "PENDING"].includes(step.status)) fail(409, "This step is already done.");
      if (step.kind === "DECISION") {
        if (step.target_type === "PERMISSION") fail(409, "Everyone who holds the permission can decide this, so it cannot be given to one person.");
        if (!mayMove(actor)) fail(403, "You cannot move the decision to someone else.");
      } else if (!mayMove(actor) && !(await mayDecide(tx, actor, application))) fail(403, "You cannot move this step to someone else.");
      const who = await whoOf(tx, actor.institutionId, body?.targetType || "USER", body?.target, "Move to:");
      if (who.targetType === "USER" && who.target === application.applicant_user_id) fail(400, "The applicant cannot act on their own application.");
      if (who.targetType === step.target_type && who.target === step.target) fail(409, `It is already with ${who.targetName}.`);
      const name = await nameOf(tx, actor.institutionId, actor.userId) || actor.email;
      await tx.query("UPDATE app_steps SET target_type = $2, target = $3, target_name = $4 WHERE id = $1", [stepId, who.targetType, who.target, who.targetName]);
      if (step.status === "PENDING") await tx.query(OPEN_STEP, [stepId]);
      await tx.query("UPDATE app_applications SET updated_at = NOW() WHERE id = $1", [id]);
      await logEvent(tx, application, "MOVED", { userId: actor.userId, name }, `${step.label}: from ${step.target_name} to ${who.targetName}. ${reason}`, stepId);
      await audit(tx, actor, "application.step.move", "app_application", id, `${application.reference_no}: "${step.label}" moved from ${step.target_name} to ${who.targetName}. ${reason}`);
    });
    await stepHandled(stepId);
    // Whoever moved it may no longer see it, and that is right; say only that it is done.
    return { moved: true };
  },

  // The final decision, carried out by the module the application belongs to.
  async decide(actor: Actor, id: string, body: any) {
    const decision = oneOf(body?.decision, "Decision", ["APPROVE", "REJECT"] as const);
    const note = text(body?.note, "Comment", 1000, decision === "REJECT");
    const hook: { run?: () => Promise<unknown>; step?: string } = {};
    await inTx(async (tx) => {
      const { application, step } = await this.lockPending(tx, actor, id);
      if (step.kind !== "DECISION") {
        fail(409, `Waiting for: ${step.label}. The decision opens when every signature and approval is done.`);
      }
      if (application.applicant_user_id === actor.userId) fail(403, "Someone else must decide your own application.");
      if (!canAct(actor, step, application)) fail(403, "You cannot decide this application.");
      const others = (await tx.query("SELECT label, status FROM app_steps WHERE application_id = $1 AND kind <> 'DECISION'", [id])).rows;
      const open = others.filter((item: any) => !DONE.has(item.status));
      if (decision === "APPROVE" && open.length) fail(409, `Not every step is done: ${open.map((item: any) => `${item.label} (${item.status.toLowerCase()})`).join(", ")}. Skip it or reject.`);
      const name = await nameOf(tx, actor.institutionId, actor.userId) || actor.email;
      hook.run = (await typeOf(application.application_type).onDecide(tx, actor, name, application, decision, body)) || undefined;
      const status = decision === "APPROVE" ? "APPROVED" : "REJECTED";
      await tx.query("UPDATE app_steps SET status = $2, acted_by_user = $3, acted_by_name = $4, acted_at = clock_timestamp(), comment = $5 WHERE id = $1",
        [step.id, status, actor.userId, name, note]);
      await tx.query("UPDATE app_steps SET status = 'CANCELLED' WHERE application_id = $1 AND status IN ('WAITING', 'PENDING')", [id]);
      await tx.query("UPDATE app_applications SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4, updated_at = NOW(), payload = NULL WHERE id = $1",
        [id, status, name, note]);
      await logEvent(tx, application, status, { userId: actor.userId, name }, note, step.id);
      await audit(tx, actor, `application.${decision.toLowerCase()}`, "app_application", id, `${status === "APPROVED" ? "Approved" : "Rejected"} ${application.reference_no}.`);
      hook.step = step.id;
    });
    await stepHandled(hook.step);
    if (hook.run) await hook.run();
    return this.get(actor, id);
  },

  // The applicant withdraws an application still in progress.
  async cancel(actor: Actor, id: string, tx?: PoolClient) {
    const work = async (db: PoolClient) => {
      const application = (await db.query("SELECT * FROM app_applications WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!application || application.applicant_user_id !== actor.userId) fail(404, "Application not found.");
      if (application.status !== "IN_PROGRESS") fail(409, "Only an application in progress can be cancelled.");
      await db.query("UPDATE app_steps SET status = 'CANCELLED' WHERE application_id = $1 AND status IN ('WAITING', 'PENDING')", [id]);
      await db.query("UPDATE app_applications SET status = 'CANCELLED', updated_at = NOW(), payload = NULL WHERE id = $1", [id]);
      await logEvent(db, application, "CANCELLED", { userId: actor.userId, name: application.applicant_name });
      await typeOf(application.application_type).onCancel?.(db, application);
    };
    if (tx) await work(tx);
    else await inTx(work);
    return tx ? null : this.get(actor, id);
  },

  // The record an application is about was cancelled in its own module (for example HR cancels
  // leave): the application closes too, whatever step it was at.
  async closeFromSource(tx: PoolClient, sourceModule: string, sourceId: string, actorName: string, note: string) {
    const application = (await tx.query("SELECT * FROM app_applications WHERE source_module = $1 AND source_id = $2 FOR UPDATE", [sourceModule, sourceId])).rows[0];
    if (!application || application.status === "CANCELLED") return;
    await tx.query("UPDATE app_steps SET status = 'CANCELLED' WHERE application_id = $1 AND status IN ('WAITING', 'PENDING')", [application.id]);
    await tx.query("UPDATE app_applications SET status = 'CANCELLED', updated_at = NOW(), payload = NULL WHERE id = $1", [application.id]);
    await logEvent(tx, application, "CANCELLED", { name: actorName }, note);
  },

  async lockPending(tx: PoolClient, actor: Actor, id: string) {
    const application = (await tx.query("SELECT * FROM app_applications WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
    if (!application) fail(404, "Application not found.");
    if (application.status !== "IN_PROGRESS") fail(409, "This application is already decided or cancelled.");
    const step = (await tx.query("SELECT * FROM app_steps WHERE application_id = $1 AND status = 'PENDING' FOR UPDATE", [id])).rows[0];
    if (!step) fail(409, "No step is waiting in this application.");
    return { application, step };
  },
};
