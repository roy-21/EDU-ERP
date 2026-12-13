import { postgresService } from "../../database/postgres";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { fail, inTx, oneOf, text, todayBd, whole } from "../academics/academics.common";
import { CUSTOM_PREFIX, flowsService } from "../applications/applications.service";
import { deliverMessage, peopleFor, recipientsByUserIds } from "../applications/applications-notify.service";
import { Condition, Fact, Facts, OPERATORS, conditionHolds, conditionOf } from "../applications/flow-conditions";
import { whoOf } from "../applications/flow-config";
import { notificationService } from "../notifications/notifications.service";
import { factsOfFields, typeOfWorkflow, workflowsService } from "./definitions.service";

// Automation rules: "when this happens, and only if, do that". A rule sends notices or starts
// another workflow. It never signs, approves or rejects anything: that stays with people.
// Each event is read once, and the run list says what every rule did.

export const TRIGGERS = {
  SUBMITTED: "A request is sent",
  STEP_DONE: "A step is signed or approved",
  DECLINED: "A step is declined",
  OVERDUE: "A step is late",
  APPROVED: "A request is approved",
  REJECTED: "A request is rejected",
  CANCELLED: "A request is withdrawn",
  COMPLETED: "An approved request is marked done",
  INVOICE_OVERDUE: "A fee is overdue",
} as const;
type Trigger = keyof typeof TRIGGERS;
const TRIGGER_IDS = Object.keys(TRIGGERS) as Trigger[];
const EVENT_TRIGGERS: Record<string, Trigger> = {
  SUBMITTED: "SUBMITTED", SIGNED: "STEP_DONE", APPROVED_STEP: "STEP_DONE", DECLINED: "DECLINED", OVERDUE: "OVERDUE",
  APPROVED: "APPROVED", REJECTED: "REJECTED", CANCELLED: "CANCELLED", COMPLETED: "COMPLETED",
};
const RECIPIENTS = {
  APPLICANT: "The person who applied", WAITING: "Whoever it waits for now", STUDENT: "The student", GUARDIANS: "The student's guardians", ROLE: "Everyone with a role", USER: "One person",
} as const;
type Recipient = keyof typeof RECIPIENTS;
const FOR_REQUESTS: Recipient[] = ["APPLICANT", "WAITING", "STUDENT", "GUARDIANS", "ROLE", "USER"];
const FOR_INVOICES: Recipient[] = ["STUDENT", "GUARDIANS", "ROLE", "USER"];
const INVOICE_FACTS: Fact[] = [{ key: "amount", label: "Amount left to pay (Tk)", type: "number" }];
const REQUEST_WORDS = ["reference", "title", "type", "applicant", "status", "comment"];
const INVOICE_WORDS = ["student", "invoice", "amount", "dueDate", "daysLate"];
const MAX_PEOPLE = 50;
const MAX_ACTIONS = 5;

export type Action =
  | { kind: "NOTIFY"; to: Recipient; target: string; targetName: string; title: string; message: string; email: boolean }
  | { kind: "START_WORKFLOW"; workflowId: string; workflowName: string };

const factsFor = async (institutionId: string, type: string | null): Promise<{ label: string; facts: Fact[] }> => {
  if (!type) return { label: "Every kind of request", facts: [] };
  if (type.startsWith(CUSTOM_PREFIX)) {
    const workflow = await workflowsService.get(institutionId, type.slice(CUSTOM_PREFIX.length));
    return { label: workflow.name, facts: factsOfFields(workflow.fields) };
  }
  const found = flowsService.types().find((item) => item.id === type);
  if (!found) fail(400, "That kind of request does not exist.");
  return { label: found!.label, facts: found!.facts };
};

const wordsOf = (value: string, allowed: string[], where: string) => {
  for (const [, word] of value.matchAll(/\{(\w+)\}/g)) {
    if (!allowed.includes(word)) fail(400, `${where}: {${word}} is not known. Use ${allowed.map((item) => `{${item}}`).join(", ")}.`);
  }
  return value;
};

const actionsOf = async (institutionId: string, raw: unknown, trigger: Trigger, type: string | null): Promise<Action[]> => {
  if (!Array.isArray(raw) || raw.length === 0) fail(400, "Say what the rule does.");
  const list = raw as any[];
  if (list.length > MAX_ACTIONS) fail(400, `A rule can do at most ${MAX_ACTIONS} things.`);
  const invoice = trigger === "INVOICE_OVERDUE";
  const actions: Action[] = [];
  for (const [index, item] of list.entries()) {
    const where = `Action ${index + 1}`;
    const kind = oneOf(item?.kind, `${where}`, ["NOTIFY", "START_WORKFLOW"] as const);
    if (kind === "START_WORKFLOW") {
      if (invoice) fail(400, `${where}: an overdue fee cannot start a workflow.`);
      const workflow = await workflowsService.get(institutionId, text(item?.workflowId, `${where}: workflow`, 64, true));
      if (type === typeOfWorkflow(workflow.id)) fail(400, `${where}: a workflow cannot start itself.`);
      const problem = workflowsService.needsAPerson(workflow);
      if (problem) fail(400, `${where}: ${problem}`);
      actions.push({ kind, workflowId: workflow.id, workflowName: workflow.name });
      continue;
    }
    const to = oneOf(item?.to, `${where}: who is told`, invoice ? FOR_INVOICES : FOR_REQUESTS);
    const who = to === "ROLE" || to === "USER" ? await whoOf(postgresService, institutionId, to, item?.target, `${where}:`) : null;
    const words = invoice ? INVOICE_WORDS : REQUEST_WORDS;
    actions.push({
      kind, to, target: who?.target || "", targetName: who?.targetName || RECIPIENTS[to],
      title: wordsOf(text(item?.title, `${where}: title`, 150, true), words, where),
      message: wordsOf(text(item?.message, `${where}: message`, 500, true), words, where),
      email: item?.email === true,
    });
  }
  return actions;
};

const SELECT = `SELECT r.*,
    (SELECT COUNT(*)::int FROM wf_rule_runs x WHERE x.rule_id = r.id) AS runs,
    (SELECT COUNT(*)::int FROM wf_rule_runs x WHERE x.rule_id = r.id AND x.status = 'FAILED') AS failures,
    (SELECT MAX(x.ran_at) FROM wf_rule_runs x WHERE x.rule_id = r.id) AS last_run
  FROM wf_rules r`;
const fromRow = (row: any, typeLabel: string) => ({
  id: row.id, name: row.name, trigger: row.trigger as Trigger, triggerLabel: TRIGGERS[row.trigger as Trigger], applicationType: row.application_type, typeLabel,
  condition: row.condition, daysLate: row.days_late, actions: row.actions as Action[], isActive: row.is_active,
  runs: row.runs, failures: row.failures, lastRunAt: toIso(row.last_run), updatedBy: row.updated_by, updatedAt: toIso(row.updated_at),
});

export const rulesService = {
  // Everything the rule screen offers: kinds of request with what their conditions may look at.
  async options(institutionId: string) {
    const custom = await workflowsService.list(institutionId);
    return {
      triggers: TRIGGER_IDS.map((id) => ({ id, label: TRIGGERS[id] })),
      recipients: (Object.keys(RECIPIENTS) as Recipient[]).map((id) => ({ id, label: RECIPIENTS[id], invoice: FOR_INVOICES.includes(id) })),
      types: [...flowsService.types().map((type) => ({ id: type.id, label: type.label, facts: type.facts })), ...custom.map((item: any) => ({ id: item.type, label: item.name, facts: factsOfFields(item.fields) }))],
      invoiceFacts: INVOICE_FACTS, operators: OPERATORS, words: { request: REQUEST_WORDS, invoice: INVOICE_WORDS },
      workflows: custom.filter((item: any) => item.status === "ACTIVE" && !workflowsService.needsAPerson(item)).map((item: any) => ({ id: item.id, name: item.name })),
    };
  },

  async list(institutionId: string) {
    const { rows } = await postgresService.query(`${SELECT} WHERE r.institution_id = $1 ORDER BY r.created_at DESC`, [institutionId]);
    const names = new Map<string, string>((await workflowsService.list(institutionId)).map((item: any) => [item.type, item.name] as [string, string]));
    const builtIn = new Map(flowsService.types().map((type) => [type.id, type.label]));
    return rows.map((row: any) => fromRow(row, row.trigger === "INVOICE_OVERDUE" ? "Tuition and other student fees"
      : row.application_type ? builtIn.get(row.application_type) || names.get(row.application_type) || "Removed" : "Every kind of request"));
  },

  async save(actor: Actor, id: string | null, body: any) {
    const name = text(body?.name, "Name", 120, true);
    const trigger = oneOf(body?.trigger, "When", TRIGGER_IDS);
    const invoice = trigger === "INVOICE_OVERDUE";
    const type = !invoice && body?.applicationType ? text(body.applicationType, "Kind of request", 40) : null;
    const { facts } = invoice ? { facts: INVOICE_FACTS } : await factsFor(actor.institutionId, type);
    if (body?.condition?.field && !invoice && !type) fail(400, "Choose one kind of request to use a condition.");
    const condition = conditionOf(body?.condition, facts, "Only if");
    const daysLate = invoice ? whole(body?.daysLate, "Days after the due date", 1, 365) : null;
    const actions = await actionsOf(actor.institutionId, body?.actions, trigger, type);
    const isActive = body?.isActive !== false;
    const ruleId = id || newId();
    await inTx(async (tx) => {
      const values = [ruleId, actor.institutionId, name, trigger, type, condition ? JSON.stringify(condition) : null, daysLate, JSON.stringify(actions), isActive, actor.email];
      if (id) {
        // A rule that is turned on, or now waits for something else, starts from now and not from the past.
        const { rowCount } = await tx.query(
          `UPDATE wf_rules SET name = $3, active_since = CASE WHEN (NOT is_active AND $9) OR trigger <> $4 OR application_type IS DISTINCT FROM $5 OR days_late IS DISTINCT FROM $7 THEN NOW() ELSE active_since END,
             trigger = $4, application_type = $5, condition = $6, days_late = $7, actions = $8, is_active = $9, updated_by = $10, updated_at = NOW()
           WHERE id = $1 AND institution_id = $2`, values);
        if (!rowCount) fail(404, "Rule not found.");
      } else {
        await tx.query(
          `INSERT INTO wf_rules (id, institution_id, name, trigger, application_type, condition, days_late, actions, is_active, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`, values);
      }
      await audit(tx, actor, id ? "workflow.rule.update" : "workflow.rule.create", "workflow_rule", ruleId, `${id ? "Changed" : "Made"} the rule "${name}" (${isActive ? "on" : "off"}): ${TRIGGERS[trigger].toLowerCase()}.`);
    });
    return (await this.list(actor.institutionId)).find((item: any) => item.id === ruleId);
  },

  async remove(actor: Actor, id: string) {
    await inTx(async (tx) => {
      const row = (await tx.query("DELETE FROM wf_rules WHERE institution_id = $1 AND id = $2 RETURNING name", [actor.institutionId, id])).rows[0];
      if (!row) fail(404, "Rule not found.");
      await audit(tx, actor, "workflow.rule.delete", "workflow_rule", id, `Deleted the rule "${row.name}" and its run list.`);
    });
    return { deleted: true };
  },

  async runs(institutionId: string, ruleId = "") {
    const { rows } = await postgresService.query(
      `SELECT x.*, r.name FROM wf_rule_runs x JOIN wf_rules r ON r.id = x.rule_id WHERE x.institution_id = $1 AND ($2 = '' OR x.rule_id = $2) ORDER BY x.ran_at DESC LIMIT 100`, [institutionId, ruleId]);
    return rows.map((row: any) => ({ id: row.id, ruleId: row.rule_id, ruleName: row.name, subject: row.subject, applicationId: row.application_id, status: row.status, detail: row.detail, ranAt: toIso(row.ran_at) }));
  },
};

// ---- Running -----------------------------------------------------------------------------------

const fill = (template: string, words: Record<string, string>) => template.replace(/\{(\w+)\}/g, (_all, word) => words[word] ?? "");

const studentAccount = async (institutionId: string, studentNo: string | null): Promise<string[]> => studentNo
  ? (await postgresService.query("SELECT id FROM erp_users WHERE institution_id = $1 AND linked_type = 'STUDENT' AND LOWER(linked_id) = LOWER($2) AND status = 'ACTIVE'", [institutionId, studentNo])).rows.map((row: any) => row.id) : [];
const guardianAccounts = async (institutionId: string, studentNo: string | null): Promise<string[]> => studentNo
  ? (await postgresService.query(
    `SELECT u.id FROM erp_guardian_links l JOIN erp_users u ON u.id = l.guardian_user_id WHERE l.institution_id = $1 AND LOWER(l.student_id) = LOWER($2) AND u.status = 'ACTIVE' AND u.role = 'GUARDIAN'`,
    [institutionId, studentNo])).rows.map((row: any) => row.id) : [];

type Subject = { institutionId: string; brand: string; application: any | null; studentNo: string | null; words: Record<string, string> };

const recipientsOf = async (action: Extract<Action, { kind: "NOTIFY" }>, subject: Subject): Promise<string[]> => {
  const { institutionId, application, studentNo } = subject;
  switch (action.to) {
    case "APPLICANT": return application ? [application.applicant_user_id] : [];
    case "STUDENT": return studentAccount(institutionId, studentNo);
    case "GUARDIANS": return guardianAccounts(institutionId, studentNo);
    case "USER": return [action.target];
    case "ROLE": return (await postgresService.query("SELECT id FROM erp_users WHERE institution_id = $1 AND role = $2 AND status = 'ACTIVE' ORDER BY full_name LIMIT $3", [institutionId, action.target, MAX_PEOPLE])).rows.map((row: any) => row.id);
    case "WAITING": {
      const step = application ? (await postgresService.query("SELECT * FROM app_steps WHERE application_id = $1 AND status = 'PENDING'", [application.id])).rows[0] : null;
      return step ? (await peopleFor({ ...step, applicant_user_id: application.applicant_user_id })).map((person) => person.id) : [];
    }
    default: return [];
  }
};

const perform = async (runId: string, action: Action, index: number, subject: Subject): Promise<string> => {
  if (action.kind === "START_WORKFLOW") {
    // A request that a rule started does not start another, so two rules can never chase each other.
    const started = (await postgresService.query("SELECT parent_application_id FROM wf_requests WHERE application_id = $1", [subject.application?.id])).rows[0];
    if (started?.parent_application_id) return `"${action.workflowName}" was not started: this request was itself started by a rule`;
    const request = await workflowsService.startByRule(subject.application, action.workflowId);
    return `Started "${action.workflowName}" as ${request.referenceNo}`;
  }
  const ids = [...new Set(await recipientsOf(action, subject))].slice(0, MAX_PEOPLE);
  const people = await recipientsByUserIds(subject.institutionId, ids);
  if (!people.length) return `Nobody to tell (${action.targetName.toLowerCase()})`;
  const title = fill(action.title, subject.words);
  const body = fill(action.message, subject.words);
  const portal = new Set((await postgresService.query("SELECT id FROM erp_users WHERE id = ANY($1) AND role IN ('STUDENT', 'GUARDIAN')", [ids])).rows.map((row: any) => row.id));
  const path = (id: string) => (portal.has(id) ? "/portal" : subject.application ? `/admin/application/${subject.application.id}` : "/admin/finance");
  await notificationService.send(people.map((person) => ({
    institutionId: subject.institutionId, userId: person.id, kind: "WORKFLOW", title, body, link: path(person.id), refKey: `rule:${runId}:${index}`,
  })));
  if (action.email) {
    for (const person of people) {
      await deliverMessage(subject.institutionId, person, { kind: "WORKFLOW_RULE", sentBy: "Automation rule", subject: title, brand: subject.brand, title, body, path: path(person.id) });
    }
  }
  return `Told ${people.length} ${people.length === 1 ? "person" : "people"} (${action.targetName.toLowerCase()})${action.email ? ", and by email where possible" : ""}`;
};

const run = async (rule: any, subjectKey: string, label: string, subject: Subject) => {
  const id = newId();
  // The unique key makes sure one rule acts on one thing only once, whatever happens.
  const { rowCount } = await postgresService.query(
    `INSERT INTO wf_rule_runs (id, institution_id, rule_id, subject_key, application_id, subject, status) VALUES ($1, $2, $3, $4, $5, $6, 'RUNNING') ON CONFLICT (rule_id, subject_key) DO NOTHING`,
    [id, rule.institution_id, rule.id, subjectKey, subject.application?.id || null, label.slice(0, 200)]);
  if (!rowCount) return false;
  const notes: string[] = [];
  let failed = false;
  for (const [index, action] of (rule.actions as Action[]).entries()) {
    try {
      notes.push(await perform(id, action, index, subject));
    } catch (err: any) {
      failed = true;
      notes.push(`Failed: ${String(err?.message || err).slice(0, 300)}`);
    }
  }
  await postgresService.query("UPDATE wf_rule_runs SET status = $2, detail = $3 WHERE id = $1", [id, failed ? "FAILED" : "DONE", notes.join(". ").slice(0, 1000)]);
  return true;
};

const STATUS_WORDS: Record<string, string> = { IN_PROGRESS: "in progress", APPROVED: "approved", REJECTED: "rejected", CANCELLED: "withdrawn" };
const ONLY = (column: string) => `CASE WHEN $1::text IS NULL THEN ${column} NOT LIKE 'test-%' ELSE ${column} = $1 END`;

// Reads the events of applications that no rule has looked at yet.
export const runEventRules = async (institutionId: string | null = null): Promise<number> => {
  const { rows } = await postgresService.query(
    `UPDATE app_events e SET rules_at = NOW()
     WHERE e.id IN (SELECT x.id FROM app_events x WHERE x.rules_at IS NULL AND ${ONLY("x.institution_id")} ORDER BY x.created_at LIMIT 200 FOR UPDATE SKIP LOCKED)
     RETURNING e.*`, [institutionId]);
  const events = rows.filter((event: any) => EVENT_TRIGGERS[event.action]).sort((a: any, b: any) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
  if (!events.length) return rows.length;
  const tenants = [...new Set(events.map((event: any) => event.institution_id))];
  const rules = (await postgresService.query("SELECT * FROM wf_rules WHERE is_active AND trigger <> 'INVOICE_OVERDUE' AND institution_id = ANY($1) ORDER BY created_at", [tenants])).rows;
  if (!rules.length) return rows.length;
  const applications = new Map((await postgresService.query(
    "SELECT a.*, t.name AS brand FROM app_applications a JOIN erp_tenants t ON t.id = a.institution_id WHERE a.id = ANY($1)", [[...new Set(events.map((event: any) => event.application_id))]])).rows.map((row: any) => [row.id, row]));
  const labels = new Map(flowsService.types().map((type) => [type.id, type.label]));
  for (const event of events) {
    const application: any = applications.get(event.application_id);
    if (!application) continue;
    for (const rule of rules) {
      if (rule.institution_id !== event.institution_id || rule.trigger !== EVENT_TRIGGERS[event.action]) continue;
      if (rule.application_type && rule.application_type !== application.application_type) continue;
      if (new Date(rule.active_since).getTime() > new Date(event.created_at).getTime()) continue;
      if (!conditionHolds(rule.condition as Condition | null, (application.facts || {}) as Facts)) continue;
      await run(rule, `event:${event.id}`, `${application.reference_no}: ${application.title}`, {
        institutionId: application.institution_id, brand: application.brand || "CERIMS", application, studentNo: application.student_no,
        words: {
          reference: application.reference_no, title: application.title, type: labels.get(application.application_type) || application.type_label || "Request",
          applicant: application.applicant_name, status: STATUS_WORDS[application.status] || "", comment: event.comment || "",
        },
      });
    }
  }
  return rows.length;
};

// Fees that passed their due date by the number of days a rule waits for. Each invoice once for
// each rule; one that was already that late before the rule was turned on is left alone.
export const runInvoiceRules = async (institutionId: string | null = null): Promise<number> => {
  const rules = (await postgresService.query(
    `SELECT r.*, t.name AS brand FROM wf_rules r JOIN erp_tenants t ON t.id = r.institution_id WHERE r.is_active AND r.trigger = 'INVOICE_OVERDUE' AND ${ONLY("r.institution_id")}`, [institutionId])).rows;
  let ran = 0;
  for (const rule of rules) {
    const { rows } = await postgresService.query(
      `SELECT i.id, i.invoice_number, i.title, i.student_no, i.student_name, i.outstanding_amount, i.due_date::text AS due_date, ($2::date - i.due_date) AS days_late FROM fin_invoice_balances i
       WHERE i.institution_id = $1 AND i.status = 'ISSUED' AND i.outstanding_amount > 0 AND i.due_date + $3::int <= $2::date
         AND i.due_date + $3::int >= ($4::timestamptz AT TIME ZONE 'Asia/Dhaka')::date
         AND NOT EXISTS (SELECT 1 FROM wf_rule_runs x WHERE x.rule_id = $5 AND x.subject_key = 'invoice:' || i.id)
       ORDER BY i.due_date LIMIT 2000`, [rule.institution_id, todayBd(), rule.days_late, rule.active_since, rule.id]);
    let here = 0;
    for (const invoice of rows) {
      if (here >= 200) break; // the rest in the next turn
      const amount = toMoney(invoice.outstanding_amount);
      if (!conditionHolds(rule.condition as Condition | null, { amount })) continue;
      const done = await run(rule, `invoice:${invoice.id}`, `${invoice.invoice_number}: ${invoice.student_name}`, {
        institutionId: rule.institution_id, brand: rule.brand || "CERIMS", application: null, studentNo: invoice.student_no,
        words: { student: invoice.student_name, invoice: `${invoice.invoice_number} (${invoice.title})`, amount: `Tk ${amount.toLocaleString("en-US")}`, dueDate: invoice.due_date, daysLate: String(invoice.days_late) },
      });
      if (done) here += 1;
    }
    ran += here;
  }
  return ran;
};
