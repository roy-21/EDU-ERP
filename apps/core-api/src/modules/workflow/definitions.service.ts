import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit, entitledModules } from "../identity/identity.service";
import { fail, inTx, oneOf, text } from "../academics/academics.common";
import { FormField, parseFields, validateAnswers } from "../forms/forms.service";
import { CUSTOM_PREFIX, createApplication, flowOf, registerCustomType, saveFlowRow } from "../applications/applications.service";
import { Fact, Facts } from "../applications/flow-conditions";
import { decisionOptionsOf, roleName, stepsOf, whoOf } from "../applications/flow-config";

// Workflows an institution designs itself: a form, who may send it, the steps it goes through and
// who decides. Each request is an ordinary application, so signing, deciding, the timeline and the
// notices are the ones everyone already knows from Application Management.

export const CATEGORIES = ["GENERAL", "ADMISSION", "LEAVE", "PAYMENT", "CERTIFICATE"] as const;
const STATUSES = ["DRAFT", "ACTIVE", "PAUSED"] as const;
export const DECIDE_PERMISSION = "workflow.approve";
export const VIEW_PERMISSION = "workflow.view_requests";
const PORTAL_ROLES = ["STUDENT", "GUARDIAN"];
const MAX_FIELDS = 40;
const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;
const DOCUMENT_TYPES: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

export const typeOfWorkflow = (id: string) => `${CUSTOM_PREFIX}${id}`;

// What a custom request's conditions may look at: every answer that can be compared.
export const factsOfFields = (fields: FormField[]): Fact[] => fields.filter((field) => !["date", "email", "phone"].includes(field.type)).map((field) => {
  if (field.type === "number") return { key: field.id, label: field.label, type: "number" };
  if (field.type === "checkbox") return { key: field.id, label: field.label, type: "choice", options: ["Yes", "No"] };
  if (["select", "radio", "multiselect"].includes(field.type)) return { key: field.id, label: field.label, type: "choice", options: field.options };
  return { key: field.id, label: field.label, type: "text" };
});
const factValues = (answers: Record<string, unknown>): Facts =>
  Object.fromEntries(Object.entries(answers).map(([key, value]) => [key, typeof value === "boolean" ? (value ? "Yes" : "No") : value as any]));
const shown = (value: unknown) => (typeof value === "boolean" ? (value ? "Yes" : "No") : Array.isArray(value) ? value.join(", ") : String(value));

registerCustomType({
  label: "Request",
  decisionPermission: DECIDE_PERMISSION,
  decisionLabel: "Decision",
  // Nothing else in the system changes with the decision; automation rules may act on it.
  async onDecide() {},
  async attachment(application) {
    const row = (await postgresService.query("SELECT document_name, document_type, document FROM wf_requests WHERE id = $1", [application.source_id])).rows[0];
    return row?.document ? { name: row.document_name, mimeType: row.document_type, contentBase64: row.document.toString("base64") } : null;
  },
});

const startersOf = async (institutionId: string, raw: unknown): Promise<string[]> => {
  if (!Array.isArray(raw) || raw.length === 0) fail(400, "Choose who may send this request.");
  const list = [...new Set((raw as unknown[]).map((item) => text(item, "Who may send it", 64, true)))];
  if (list.length > 40) fail(400, "Choose at most 40 roles.");
  for (const item of list) {
    if (item === "ALL_STAFF" || PORTAL_ROLES.includes(item)) continue;
    if (!(await roleName(postgresService, institutionId, item)) || item === "NOT_SYSTEM_USER") fail(400, "One of the chosen roles does not exist.");
  }
  return list;
};

const decisionOf = async (institutionId: string, raw: any) => {
  const label = text(raw?.label, "Name of the decision", 100) || "Decision";
  if (!raw?.targetType || raw.targetType === "PERMISSION") {
    return { label, targetType: "PERMISSION" as const, target: DECIDE_PERMISSION, targetName: "Anyone who may approve workflow requests" };
  }
  return { label, ...(await whoOf(postgresService, institutionId, raw.targetType, raw.target, "Who decides:")) };
};

const documentRule = (raw: any) => (raw?.enabled ? { label: text(raw.label, "Name of the attachment", 150) || "Attachment", required: raw.required === true } : null);

const SELECT = `SELECT d.*,
    (SELECT COUNT(*)::int FROM wf_requests r WHERE r.workflow_id = d.id) AS requests,
    (SELECT COUNT(*)::int FROM wf_requests r JOIN app_applications a ON a.id = r.application_id WHERE r.workflow_id = d.id AND a.status = 'IN_PROGRESS') AS open_requests
  FROM wf_definitions d`;
const fromRow = (row: any) => ({
  id: row.id, type: typeOfWorkflow(row.id), name: row.name, icon: row.icon, description: row.description, category: row.category, status: row.status,
  starters: row.starters, fields: row.fields as FormField[], document: row.document, decision: row.decision,
  requests: row.requests ?? 0, openRequests: row.open_requests ?? 0,
  createdBy: row.created_by, updatedBy: row.updated_by, createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
});

export type Subject = { role: "STUDENT" | "GUARDIAN"; studentNo: string; studentName: string };

const documentFrom = (rule: { label: string; required: boolean } | null, body: any) => {
  if (!body?.documentBase64) {
    if (rule?.required) fail(400, `${rule.label} is required.`);
    return null;
  }
  if (!rule) fail(400, "This request takes no attachment.");
  const name = text(body?.documentName, "Document name", 200, true);
  const type = DOCUMENT_TYPES[name.split(".").pop()?.toLowerCase() || ""];
  if (!type) fail(400, "Attach a PDF or a picture (PDF, JPG, PNG).");
  const base64 = String(body.documentBase64).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+=*$/.test(base64)) fail(400, "The document could not be read.");
  const content = Buffer.from(base64, "base64");
  if (content.length > MAX_DOCUMENT_BYTES) fail(400, "The document must be 3 MB or smaller.");
  return { name, type: type as string, content };
};

export const workflowsService = {
  async list(institutionId: string, category?: string) {
    const { rows } = await postgresService.query(`${SELECT} WHERE d.institution_id = $1 AND ($2 = '' OR d.category = $2) ORDER BY d.name`, [institutionId, category || ""]);
    return rows.map(fromRow);
  },

  async get(institutionId: string, id: string) {
    const row = (await postgresService.query(`${SELECT} WHERE d.institution_id = $1 AND d.id = $2`, [institutionId, id])).rows[0];
    if (!row) fail(404, "Workflow not found.");
    const workflow = fromRow(row);
    return { ...workflow, flow: await flowOf(postgresService, institutionId, workflow.type) };
  },

  async save(actor: Actor, id: string | null, body: any) {
    const name = text(body?.name, "Name", 100, true);
    const icon = text(body?.icon, "Icon", 16) || "📄";
    const description = text(body?.description, "Description", 500);
    const category = oneOf(body?.category, "Kind of workflow", CATEGORIES, "GENERAL");
    const status = oneOf(body?.status, "Status", STATUSES, "DRAFT");
    const starters = await startersOf(actor.institutionId, body?.starters);
    const fields = parseFields(body?.fields);
    if (fields.length > MAX_FIELDS) fail(400, `Use at most ${MAX_FIELDS} questions.`);
    const document = documentRule(body?.document);
    const decision = await decisionOf(actor.institutionId, body?.decision);
    const aboutStudent = starters.every((item) => PORTAL_ROLES.includes(item));
    const steps = await stepsOf(postgresService, actor.institutionId, body?.flow?.steps || [], factsOfFields(fields), aboutStudent);
    const options = await decisionOptionsOf(postgresService, actor.institutionId, body?.flow?.decision, decision.targetType !== "PERMISSION");
    const workflowId = id || newId();
    await inTx(async (tx) => {
      const clash = (await tx.query("SELECT id FROM wf_definitions WHERE institution_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3", [actor.institutionId, name, workflowId])).rows[0];
      if (clash) fail(409, `There is already a workflow named "${name}".`);
      const values = [workflowId, actor.institutionId, name, icon, description, category, status, JSON.stringify(starters), JSON.stringify(fields), document ? JSON.stringify(document) : null, JSON.stringify(decision), actor.email];
      if (id) {
        const { rowCount } = await tx.query(
          `UPDATE wf_definitions SET name = $3, icon = $4, description = $5, category = $6, status = $7, starters = $8, fields = $9, document = $10, decision = $11, updated_by = $12, updated_at = NOW()
           WHERE id = $1 AND institution_id = $2`, values);
        if (!rowCount) fail(404, "Workflow not found.");
      } else {
        await tx.query(
          `INSERT INTO wf_definitions (id, institution_id, name, icon, description, category, status, starters, fields, document, decision, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12)`, values);
      }
      await saveFlowRow(tx, actor, typeOfWorkflow(workflowId), steps, options);
      await audit(tx, actor, id ? "workflow.update" : "workflow.create", "workflow", workflowId,
        `${id ? "Changed" : "Made"} the workflow "${name}" (${status.toLowerCase()}): ${[...steps.map((step) => step.label), decision.label].join(" → ")}.`);
    });
    return this.get(actor.institutionId, workflowId);
  },

  async setStatus(actor: Actor, id: string, body: any) {
    const status = oneOf(body?.status, "Status", STATUSES);
    await inTx(async (tx) => {
      const row = (await tx.query("UPDATE wf_definitions SET status = $3, updated_by = $4, updated_at = NOW() WHERE institution_id = $1 AND id = $2 RETURNING name", [actor.institutionId, id, status, actor.email])).rows[0];
      if (!row) fail(404, "Workflow not found.");
      await audit(tx, actor, "workflow.update", "workflow", id, `"${row.name}" is now ${status.toLowerCase()}.`);
    });
    return this.get(actor.institutionId, id);
  },

  async remove(actor: Actor, id: string) {
    await inTx(async (tx) => {
      const row = (await tx.query("SELECT name FROM wf_definitions WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!row) fail(404, "Workflow not found.");
      if ((await tx.query("SELECT 1 FROM wf_requests WHERE workflow_id = $1 LIMIT 1", [id])).rows[0]) {
        fail(409, "Requests were made with this workflow, so it is kept for the record. Pause it instead: nobody can send new ones then.");
      }
      const rule = (await tx.query(
        "SELECT name FROM wf_rules WHERE institution_id = $1 AND (application_type = $2 OR actions @> $3::jsonb) LIMIT 1",
        [actor.institutionId, typeOfWorkflow(id), JSON.stringify([{ kind: "START_WORKFLOW", workflowId: id }])])).rows[0];
      if (rule) fail(409, `The automation rule "${rule.name}" uses this workflow. Change or delete that rule first.`);
      await tx.query("DELETE FROM app_flows WHERE institution_id = $1 AND application_type = $2", [actor.institutionId, typeOfWorkflow(id)]);
      await tx.query("DELETE FROM wf_definitions WHERE id = $1", [id]);
      await audit(tx, actor, "workflow.delete", "workflow", id, `Deleted the workflow "${row.name}".`);
    });
    return { deleted: true };
  },

  // ---- Sending a request ---------------------------------------------------------------------

  // The workflows this person may start. Students and guardians start theirs in the portal.
  async startable(institutionId: string, role: string) {
    if (!(await entitledModules(institutionId)).has("workflow")) return [];
    const asks = PORTAL_ROLES.includes(role) ? [role] : [role, "ALL_STAFF"];
    const { rows } = await postgresService.query(
      "SELECT * FROM wf_definitions WHERE institution_id = $1 AND status = 'ACTIVE' AND starters ?| $2 ORDER BY name", [institutionId, asks]);
    return rows.map(fromRow).map((item: ReturnType<typeof fromRow>) => ({
      id: item.id, name: item.name, icon: item.icon, description: item.description, category: item.category, fields: item.fields, document: item.document, decisionLabel: item.decision.label,
    }));
  },

  async start(actor: Actor & { fullName?: string }, id: string, body: any, subject: Subject | null) {
    const row = (await postgresService.query("SELECT * FROM wf_definitions WHERE institution_id = $1 AND id = $2 AND status = 'ACTIVE'", [actor.institutionId, id])).rows[0];
    const mine = subject ? [subject.role] : [actor.role, "ALL_STAFF"];
    if (!row || !(row.starters as string[]).some((item) => mine.includes(item)) || (!subject && PORTAL_ROLES.includes(actor.role))) fail(404, "This request is not open to you.");
    if (!(await entitledModules(actor.institutionId)).has("workflow")) fail(403, "Your institution's subscription does not include workflows.");
    const workflow = fromRow(row);
    const answers = validateAnswers(workflow.fields, body?.answers);
    const document = documentFrom(workflow.document, body);
    const name = actor.fullName || (await postgresService.query("SELECT full_name FROM erp_users WHERE id = $1", [actor.userId])).rows[0]?.full_name || actor.email;
    return inTx((tx) => openRequest(tx, { institutionId: actor.institutionId, workflow, answers, document, applicantUserId: actor.userId, applicantName: name, subject, parent: null }));
  },

  // The requests of one student, for the portal.
  async ofStudent(institutionId: string, studentNo: string) {
    const { rows } = await postgresService.query(
      `SELECT r.id, r.document_name, r.created_at, d.name, d.icon, a.id AS application_id, a.reference_no, a.title, a.status, a.applicant_user_id, a.applicant_name, a.decided_by, a.decision_note,
         (SELECT s.label FROM app_steps s WHERE s.application_id = a.id AND s.status = 'PENDING' LIMIT 1) AS current_step
       FROM wf_requests r JOIN wf_definitions d ON d.id = r.workflow_id JOIN app_applications a ON a.id = r.application_id
       WHERE r.institution_id = $1 AND LOWER(r.student_no) = LOWER($2) ORDER BY r.created_at DESC LIMIT 100`, [institutionId, studentNo]);
    return rows.map((row: any) => ({
      id: row.id, kindLabel: row.name, icon: row.icon, referenceNo: row.reference_no, applicationId: row.application_id, title: row.title, status: row.status,
      currentStep: row.current_step || "", appliedBy: row.applicant_name, appliedByUser: row.applicant_user_id, decidedBy: row.decided_by, decisionNote: row.decision_note,
      documentName: row.document_name, createdAt: toIso(row.created_at),
    }));
  },
  async applicationOf(institutionId: string, studentNo: string, requestId: string): Promise<string> {
    const row = (await postgresService.query("SELECT application_id FROM wf_requests WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND id = $3", [institutionId, studentNo, requestId])).rows[0];
    if (!row) fail(404, "Request not found.");
    return row.application_id;
  },

  // A rule starts a workflow for the person of another request, for example the ID card after an admission.
  async startByRule(application: any, workflowId: string) {
    const row = (await postgresService.query("SELECT * FROM wf_definitions WHERE institution_id = $1 AND id = $2", [application.institution_id, workflowId])).rows[0];
    if (!row || row.status !== "ACTIVE") throw new Error("The workflow to start is not active.");
    const workflow = fromRow(row);
    const problem = this.needsAPerson(workflow);
    if (problem) throw new Error(problem);
    const answers = validateAnswers(workflow.fields, {});
    return inTx((tx) => openRequest(tx, {
      institutionId: application.institution_id, workflow, answers, document: null, applicantUserId: application.applicant_user_id, applicantName: application.applicant_name,
      subject: application.student_no ? { role: "STUDENT", studentNo: application.student_no, studentName: "" } : null, parent: application,
    }));
  },
  // A workflow with required questions cannot be filled in by a rule.
  needsAPerson: (workflow: { name: string; fields: FormField[]; document: { required: boolean } | null }) =>
    workflow.fields.some((field) => field.required && !field.showIf) || workflow.document?.required ? `"${workflow.name}" has questions that must be answered, so only a person can start it.` : "",
};

const openRequest = async (tx: PoolClient, input: {
  institutionId: string; workflow: ReturnType<typeof fromRow>; answers: Record<string, unknown>; document: { name: string; type: string; content: Buffer } | null;
  applicantUserId: string; applicantName: string; subject: Subject | null; parent: any;
}) => {
  const { workflow, answers, document, subject, parent } = input;
  const id = newId();
  await tx.query(
    `INSERT INTO wf_requests (id, institution_id, workflow_id, parent_application_id, student_no, answers, document_name, document_type, document) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, input.institutionId, workflow.id, parent?.id || null, subject?.studentNo || null, JSON.stringify(answers), document?.name || "", document?.type || "", document?.content || null]);
  const lines = workflow.fields.filter((field) => answers[field.id] !== undefined && answers[field.id] !== "").map((field) => [field.label, shown(answers[field.id])] as [string, string]);
  const who = subject?.studentName ? `${subject.studentName} (${subject.studentNo})` : "";
  const application = await createApplication(tx, {
    institutionId: input.institutionId, type: typeOfWorkflow(workflow.id), typeLabel: workflow.name,
    title: who ? `${workflow.name}: ${subject?.studentName}` : workflow.name,
    applicantUserId: input.applicantUserId, applicantName: input.applicantName,
    summary: [who || input.applicantName, ...lines.map(([label, value]) => `${label}: ${value}`)].join("; "),
    details: [
      ...(who ? [["Student", who] as [string, string]] : []),
      ...(subject?.studentName ? [["Applied by", `${input.applicantName} (${subject.role === "GUARDIAN" ? "guardian" : "student"})`] as [string, string]] : []),
      ...(parent ? [["Started after", `${parent.reference_no}: ${parent.title}`] as [string, string]] : []),
      ...lines,
      ...(document ? [["Attachment", document.name] as [string, string]] : []),
    ],
    sourceModule: "workflow", sourceId: id, studentNo: subject?.studentNo, facts: factValues(answers),
    decision: { ...workflow.decision, viewPermission: workflow.decision.targetType === "PERMISSION" ? DECIDE_PERMISSION : VIEW_PERMISSION },
  });
  await tx.query("UPDATE wf_requests SET application_id = $2 WHERE id = $1", [id, application.id]);
  return { id, applicationId: application.id, referenceNo: application.referenceNo, name: workflow.name };
};
