import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { date, fail, inTx, oneOf, text } from "../academics/academics.common";
import { assistantEngine } from "./assistant-engine.client";
import { createEscalation, deliverEscalation, escalationsService } from "./assistant-escalation.service";
import { OPERATIONS } from "./assistant-usage";
import { nameOfUser, OPEN_STATUSES, stageOf, versionsOf } from "./assistant-workflow.service";

// What people see about the forwarding work: a responsible person's own workspace, the private
// timeline of one question, the team's performance, token usage, the platform view, and the
// internal Yes/No check of AI answers.

const MINUTE = 60_000;
const minutes = (ms: number | null) => (ms === null || !Number.isFinite(ms) ? null : Math.round(ms / MINUTE));
const average = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

// Time spent in each stage of one question, from its timeline. Events that carry a stage mark
// the moment the question entered it; the open stage runs until now.
const TERMINAL = new Set(["APPROVED", "REJECTED", "CLOSED"]);
export const stageDurations = (events: { stage: string; created_at: Date | string }[], now = Date.now()) => {
  const spans: Record<string, number> = {};
  const marks = events.filter((event) => event.stage);
  for (let index = 0; index < marks.length; index += 1) {
    const stage = marks[index].stage;
    if (TERMINAL.has(stage)) continue;
    const from = new Date(marks[index].created_at).getTime();
    const to = index + 1 < marks.length ? new Date(marks[index + 1].created_at).getTime() : now;
    spans[stage] = (spans[stage] || 0) + Math.max(0, to - from);
  }
  return spans;
};

// The default range ends today in the institution's time zone (rows are compared by local date),
// so between midnight and 6 am in Dhaka today's questions are not left out.
const range = async (filters: { from?: string; to?: string }, days = 30, institutionId: string | null = null) => {
  const today = (await postgresService.query(
    `SELECT to_char((NOW() AT TIME ZONE COALESCE((SELECT timezone FROM ai_settings WHERE institution_id = $1), 'Asia/Dhaka'))::date, 'YYYY-MM-DD') AS today`,
    [institutionId])).rows[0].today as string;
  const to = date(filters.to, "To") || today;
  const from = date(filters.from, "From") || new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10);
  if (from > to) fail(400, "The start date must be before the end date.");
  return { from, to };
};

const TZ = (param: string) => `COALESCE((SELECT timezone FROM ai_settings WHERE institution_id = ${param}), 'Asia/Dhaka')`;

const eventFromRow = (row: any) => ({
  id: row.id,
  escalationId: row.escalation_id,
  question: row.question,
  action: row.action,
  actorName: row.actor_name,
  fromName: row.from_name,
  toName: row.to_name,
  version: row.version === null ? null : Number(row.version),
  comment: row.comment,
  stage: row.stage,
  at: toIso(row.created_at),
});

// ---- My workspace ----------------------------------------------------------------------------

export const workspaceService = {
  async overview(actor: Actor) {
    const institutionId = actor.institutionId;
    const me = actor.userId;
    const current = await escalationsService.assignedTo(institutionId, me);
    const [assignments, versions, involved, recent] = await Promise.all([
      postgresService.query(
        `SELECT COUNT(DISTINCT escalation_id)::int AS questions, COUNT(*)::int AS assignments,
           AVG(EXTRACT(EPOCH FROM (submitted_at - assigned_at)) * 1000) FILTER (WHERE submitted_at IS NOT NULL) AS avg_response_ms,
           SUM(EXTRACT(EPOCH FROM (submitted_at - COALESCE(started_at, assigned_at))) * 1000) FILTER (WHERE submitted_at IS NOT NULL) AS work_ms
         FROM ai_assignments WHERE institution_id = $1 AND user_id = $2`, [institutionId, me]),
      postgresService.query(
        `SELECT COUNT(*)::int AS submitted, COUNT(*) FILTER (WHERE decision = 'APPROVED')::int AS approved,
           COUNT(*) FILTER (WHERE decision = 'REJECTED')::int AS rejected, COUNT(*) FILTER (WHERE decision = 'CORRECTION')::int AS corrections
         FROM ai_answer_versions WHERE institution_id = $1 AND submitted_by_user = $2`, [institutionId, me]),
      // Every question this person has held, newest first, with how it ended.
      postgresService.query(
        `SELECT e.id, e.status, e.contact_id, e.correction_round, e.due_at, q.question, k.name AS category_name, r.status AS review_status,
           a.started_at AS assignment_started_at, a.ended_at AS assignment_ended_at, c.user_id AS contact_user_id,
           MAX(m.assigned_at) AS last_assigned_at, BOOL_OR(m.submitted_at IS NOT NULL) AS submitted_by_me
         FROM ai_assignments m JOIN ai_escalations e ON e.id = m.escalation_id JOIN ai_questions q ON q.id = e.question_id
         LEFT JOIN ai_categories k ON k.id = e.category_id LEFT JOIN ai_reviews r ON r.escalation_id = e.id
         LEFT JOIN ai_assignments a ON a.id = e.assignment_id LEFT JOIN ai_contacts c ON c.id = e.contact_id
         WHERE m.institution_id = $1 AND m.user_id = $2
         GROUP BY e.id, q.question, k.name, r.status, a.started_at, a.ended_at, c.user_id ORDER BY MAX(m.assigned_at) DESC LIMIT 200`, [institutionId, me]),
      postgresService.query(
        `SELECT w.*, q.question FROM ai_workflow_events w JOIN ai_questions q ON q.id = w.question_id
         WHERE w.institution_id = $1 AND (w.actor_user_id = $2 OR w.to_user_id = $2 OR w.from_user_id = $2) ORDER BY w.created_at DESC LIMIT 25`,
        [institutionId, me]),
    ]);
    const a = assignments.rows[0];
    const v = versions.rows[0];
    const history = involved.rows.map((row: any) => ({
      id: row.id, question: row.question, categoryName: row.category_name || "", stage: stageOf(row), withMe: row.contact_user_id === me,
      lastAssignedAt: toIso(row.last_assigned_at), submittedByMe: row.submitted_by_me,
    }));
    const mine = current.filter((item: any) => item.assigneeUserId === me);
    return {
      counts: {
        totalAssigned: a.questions,
        pending: mine.filter((item: any) => item.stage === "PENDING").length,
        inProgress: mine.filter((item: any) => item.stage === "IN_PROGRESS").length,
        waitingCorrection: mine.filter((item: any) => item.stage === "CORRECTION").length,
        submitted: mine.filter((item: any) => item.stage === "SUBMITTED").length,
        approved: v.approved,
        rejected: v.rejected,
        overdue: mine.filter((item: any) => item.overdue).length,
        completed: history.filter((item: any) => item.submittedByMe && ["APPROVED", "REJECTED"].includes(item.stage)).length,
        answersSubmitted: v.submitted,
        correctionsReceived: v.corrections,
        avgResponseMinutes: minutes(a.avg_response_ms === null ? null : Number(a.avg_response_ms)),
        totalWorkMinutes: minutes(a.work_ms === null ? null : Number(a.work_ms)) ?? 0,
      },
      current,
      history,
      recent: recent.rows.map(eventFromRow),
    };
  },
};

// ---- The private timeline of one question ----------------------------------------------------

export const TIMELINE_ROLES = ["voice-ai.view_history", "voice-ai.review_knowledge", "voice-ai.manage_escalations", "voice-ai.reassign_questions"];

export const timelineService = {
  // Only people connected to the question see it: whoever held it, and those allowed to see all.
  async get(actor: Actor, id: string) {
    const seesAll = TIMELINE_ROLES.some((key) => actor.permissions.includes(key));
    if (!seesAll) {
      const involved = (await postgresService.query(
        "SELECT 1 FROM ai_assignments WHERE institution_id = $1 AND escalation_id = $2 AND user_id = $3 LIMIT 1", [actor.institutionId, id, actor.userId])).rows[0];
      if (!involved) fail(404, "Forwarded question not found.");
    }
    const escalation = await escalationsService.get(actor.institutionId, id);
    const [events, assignments, versions] = await Promise.all([
      postgresService.query("SELECT * FROM ai_workflow_events WHERE escalation_id = $1 ORDER BY created_at, id", [id]),
      postgresService.query("SELECT * FROM ai_assignments WHERE escalation_id = $1 ORDER BY assigned_at", [id]),
      versionsOf(postgresService, id),
    ]);
    const list = events.rows.map((row: any, index: number) => ({
      ...eventFromRow(row),
      sincePreviousMinutes: index ? minutes(new Date(row.created_at).getTime() - new Date(events.rows[index - 1].created_at).getTime()) : null,
    }));
    const spans = stageDurations(events.rows);
    return {
      escalation,
      events: list,
      assignments: assignments.rows.map((row: any) => ({
        id: row.id, contactName: row.contact_name, userId: row.user_id, method: row.method, assignedBy: row.assigned_by, reason: row.reason,
        assignedAt: toIso(row.assigned_at), startedAt: toIso(row.started_at), submittedAt: toIso(row.submitted_at), endedAt: toIso(row.ended_at),
        endReason: row.end_reason,
      })),
      versions,
      stageMinutes: Object.fromEntries(Object.entries(spans).map(([stage, ms]) => [stage, minutes(ms)])),
    };
  },
};

// ---- Team performance and where questions get stuck -----------------------------------------

export const performanceService = {
  async summary(institutionId: string, filters: { from?: string; to?: string; role?: string; userId?: string; categoryId?: string; stage?: string }) {
    const { from, to } = await range(filters, 30, institutionId);
    const { rows: escalations } = await postgresService.query(
      `SELECT e.*, q.question, r.status AS review_status, a.started_at AS assignment_started_at, a.ended_at AS assignment_ended_at, c.user_id AS contact_user_id,
         k.name AS category_name
       FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id LEFT JOIN ai_reviews r ON r.escalation_id = e.id
       LEFT JOIN ai_assignments a ON a.id = e.assignment_id LEFT JOIN ai_contacts c ON c.id = e.contact_id LEFT JOIN ai_categories k ON k.id = e.category_id
       WHERE e.institution_id = $1 AND (e.created_at AT TIME ZONE ${TZ("$1")})::date BETWEEN $2 AND $3 AND ($4::text IS NULL OR e.category_id = $4)
       ORDER BY e.created_at DESC LIMIT 3000`,
      [institutionId, from, to, filters.categoryId || null]);
    const ids = escalations.map((row: any) => row.id);
    const [events, assignments, versions, users] = await Promise.all([
      postgresService.query("SELECT escalation_id, stage, created_at FROM ai_workflow_events WHERE escalation_id = ANY($1) ORDER BY created_at, id", [ids]),
      postgresService.query("SELECT * FROM ai_assignments WHERE escalation_id = ANY($1)", [ids]),
      postgresService.query("SELECT submitted_by_user, decision FROM ai_answer_versions WHERE escalation_id = ANY($1)", [ids]),
      postgresService.query("SELECT u.id, u.full_name, u.role, COALESCE(r.name, u.role) AS role_name FROM erp_users u LEFT JOIN erp_roles r ON r.id = u.role AND r.institution_id = u.institution_id WHERE u.institution_id = $1", [institutionId]),
    ]);
    const userById = new Map<string, any>(users.rows.map((row: any) => [row.id, row]));
    const keepUser = (userId: string | null) => {
      if (!userId) return !filters.userId && !filters.role;
      const user = userById.get(userId);
      return (!filters.userId || filters.userId === userId) && (!filters.role || user?.role === filters.role);
    };

    // Per question: stage durations and where it is now.
    const byEscalation = new Map<string, any[]>();
    for (const event of events.rows) byEscalation.set(event.escalation_id, [...(byEscalation.get(event.escalation_id) || []), event]);
    const stageTimes: Record<string, number[]> = {};
    const now = Date.now();
    const stuck: any[] = [];
    let open = 0;
    let overdue = 0;
    for (const row of escalations) {
      const stage = stageOf(row);
      if (filters.stage && stage !== filters.stage) continue;
      if ((filters.userId || filters.role) && !keepUser(row.contact_user_id)) continue;
      const list = byEscalation.get(row.id) || [];
      for (const [name, ms] of Object.entries(stageDurations(list, now))) (stageTimes[name] ||= []).push(ms);
      // Still moving: not approved, rejected or closed.
      if (!TERMINAL.has(stage)) {
        open += 1;
        const overdueNow = Boolean(row.due_at && OPEN_STATUSES.includes(row.status) && new Date(row.due_at).getTime() < now);
        if (overdueNow) overdue += 1;
        const marks = list.filter((event: any) => event.stage);
        const since = marks.length ? new Date(marks[marks.length - 1].created_at).getTime() : new Date(row.created_at).getTime();
        stuck.push({ id: row.id, question: row.question, categoryName: row.category_name || "", stage, assignee: row.contact_name || "",
          minutesInStage: minutes(now - since), overdue: overdueNow, dueAt: toIso(row.due_at) });
      }
    }

    // Per person and per role.
    const people = new Map<string, any>();
    const person = (userId: string) => {
      if (!people.has(userId)) {
        const user = userById.get(userId);
        people.set(userId, { userId, name: user?.full_name || "Former user", role: user?.role || "", roleName: user?.role_name || "", assigned: 0, submitted: 0,
          approved: 0, corrections: 0, rejected: 0, responses: [] as number[], pending: 0, overdue: 0 });
      }
      return people.get(userId);
    };
    for (const row of assignments.rows) {
      if (!row.user_id || !keepUser(row.user_id)) continue;
      const entry = person(row.user_id);
      entry.assigned += 1;
      if (row.submitted_at) entry.responses.push(new Date(row.submitted_at).getTime() - new Date(row.assigned_at).getTime());
    }
    for (const row of versions.rows) {
      if (!row.submitted_by_user || !keepUser(row.submitted_by_user)) continue;
      const entry = person(row.submitted_by_user);
      entry.submitted += 1;
      if (row.decision === "APPROVED") entry.approved += 1;
      if (row.decision === "CORRECTION") entry.corrections += 1;
      if (row.decision === "REJECTED") entry.rejected += 1;
    }
    // Load right now, whatever the date range.
    const load = await postgresService.query(
      `SELECT c.user_id, COUNT(*)::int AS pending, COUNT(*) FILTER (WHERE e.due_at < NOW())::int AS overdue
       FROM ai_escalations e JOIN ai_contacts c ON c.id = e.contact_id WHERE e.institution_id = $1 AND e.status = ANY($2) AND c.user_id IS NOT NULL
       GROUP BY c.user_id`, [institutionId, OPEN_STATUSES]);
    for (const row of load.rows) {
      if (!keepUser(row.user_id)) continue;
      const entry = person(row.user_id);
      entry.pending = row.pending;
      entry.overdue = row.overdue;
    }
    const peopleList = [...people.values()].map(({ responses, ...entry }) => ({ ...entry, avgResponseMinutes: minutes(average(responses)) }))
      .sort((a, b) => b.assigned - a.assigned || a.name.localeCompare(b.name));
    const roles = new Map<string, any>();
    for (const entry of peopleList) {
      const key = entry.role || "—";
      const role = roles.get(key) || { role: key, roleName: entry.roleName || key, people: 0, assigned: 0, submitted: 0, approved: 0, corrections: 0, pending: 0, overdue: 0 };
      role.people += 1;
      for (const field of ["assigned", "submitted", "approved", "corrections", "pending", "overdue"]) role[field] += entry[field];
      roles.set(key, role);
    }
    return {
      range: { from, to },
      totals: {
        questions: escalations.length, open, overdue,
        approved: escalations.filter((row: any) => stageOf(row) === "APPROVED").length,
        corrections: versions.rows.filter((row: any) => row.decision === "CORRECTION").length,
      },
      stageAverageMinutes: Object.fromEntries(Object.entries(stageTimes).map(([stage, list]) => [stage, minutes(average(list))])),
      stuck: stuck.sort((a, b) => (b.minutesInStage || 0) - (a.minutesInStage || 0)).slice(0, 25),
      people: peopleList,
      roles: [...roles.values()].sort((a, b) => b.assigned - a.assigned),
    };
  },
};

// ---- Token usage --------------------------------------------------------------------------------

export const usageService = {
  async summary(institutionId: string, filters: { from?: string; to?: string; role?: string; userId?: string; operation?: string }) {
    const { from, to } = await range(filters, 30, institutionId);
    const operation = filters.operation ? oneOf(filters.operation, "Operation", OPERATIONS) : null;
    const where = `t.institution_id = $1 AND (t.created_at AT TIME ZONE ${TZ("$1")})::date BETWEEN $2 AND $3
      AND ($4::text IS NULL OR t.user_role = $4) AND ($5::text IS NULL OR t.user_id = $5) AND ($6::text IS NULL OR t.operation = $6)`;
    const params = [institutionId, from, to, filters.role || null, filters.userId || null, operation];
    const sums = "COALESCE(SUM(t.input_tokens), 0)::bigint AS input, COALESCE(SUM(t.output_tokens), 0)::bigint AS output, COUNT(*)::int AS calls";
    const group = (key: string) => postgresService.query(
      `SELECT ${key} AS key, ${sums} FROM ai_token_usage t WHERE ${where} GROUP BY 1 ORDER BY SUM(t.input_tokens + t.output_tokens) DESC LIMIT 100`, params);
    const period = (unit: string) => postgresService.query(
      `SELECT to_char(date_trunc('${unit}', t.created_at AT TIME ZONE ${TZ("$1")}), 'YYYY-MM-DD') AS key, ${sums}
       FROM ai_token_usage t WHERE ${where} GROUP BY 1 ORDER BY 1`, params);
    const [total, operations, roles, users, models, daily, weekly, monthly] = await Promise.all([
      postgresService.query(`SELECT ${sums} FROM ai_token_usage t WHERE ${where}`, params),
      group("t.operation"), group("t.user_role"),
      postgresService.query(
        `SELECT t.user_id, COALESCE(u.full_name, CASE WHEN t.user_id IS NULL THEN 'System (documents, drafts)' ELSE 'Former user' END) AS key, ${sums}
         FROM ai_token_usage t LEFT JOIN erp_users u ON u.id = t.user_id WHERE ${where} GROUP BY 1, 2 ORDER BY SUM(t.input_tokens + t.output_tokens) DESC LIMIT 100`, params),
      group("t.model"), period("day"), period("week"), period("month"),
    ]);
    const shape = (rows: any[]) => rows.map((row) => ({ key: row.key || "—", input: Number(row.input), output: Number(row.output), total: Number(row.input) + Number(row.output),
      calls: row.calls, ...(row.user_id !== undefined ? { userId: row.user_id } : {}) }));
    const t = total.rows[0];
    return {
      range: { from, to },
      totals: { input: Number(t.input), output: Number(t.output), total: Number(t.input) + Number(t.output), calls: t.calls },
      byOperation: shape(operations.rows), byRole: shape(roles.rows), byUser: shape(users.rows), byModel: shape(models.rows),
      daily: shape(daily.rows), weekly: shape(weekly.rows), monthly: shape(monthly.rows),
    };
  },
};

// ---- Platform owner: service use per institution, without their content ---------------------

export const platformAssistantService = {
  async summary(filters: { from?: string; to?: string }) {
    const { from, to } = await range(filters);
    const { rows } = await postgresService.query(
      `SELECT t.id, t.name, t.status,
         EXISTS (SELECT 1 FROM erp_tenant_modules tm WHERE tm.tenant_id = t.id AND tm.module_id = 'voice-ai' AND tm.status = 'ACTIVE') AS subscribed,
         q.*, e.escalated, e.open_escalations, r.reviewed, k.approved_knowledge, u.input_tokens, u.output_tokens, u.models, u.ai_calls
       FROM erp_tenants t
       LEFT JOIN LATERAL (SELECT COUNT(*)::int AS questions,
           COUNT(*) FILTER (WHERE status = 'ANSWERED' AND answer_source IN ('DOCUMENT', 'KNOWLEDGE', 'ERP'))::int AS ai_answers,
           COUNT(*) FILTER (WHERE answer_source = 'DOCUMENT')::int AS document_answers,
           COUNT(*) FILTER (WHERE answer_source = 'KNOWLEDGE')::int AS knowledge_answers,
           COUNT(*) FILTER (WHERE kind = 'LIVE_DATA')::int AS live_data,
           COUNT(*) FILTER (WHERE channel = 'VOICE')::int AS voice_questions,
           AVG(latency_ms)::int AS avg_latency_ms, MAX(created_at) AS last_question_at
         FROM ai_questions WHERE institution_id = t.id AND created_at::date BETWEEN $1 AND $2) q ON TRUE
       LEFT JOIN LATERAL (SELECT COUNT(*)::int AS escalated, COUNT(*) FILTER (WHERE status IN ('WAITING_ADMIN', 'SENDING', 'SENT', 'FAILED'))::int AS open_escalations
         FROM ai_escalations WHERE institution_id = t.id AND created_at::date BETWEEN $1 AND $2) e ON TRUE
       LEFT JOIN LATERAL (SELECT COUNT(*) FILTER (WHERE status IN ('APPROVED', 'REJECTED'))::int AS reviewed FROM ai_reviews
         WHERE institution_id = t.id AND created_at::date BETWEEN $1 AND $2) r ON TRUE
       LEFT JOIN LATERAL (SELECT COUNT(*) FILTER (WHERE status = 'ACTIVE')::int AS approved_knowledge FROM ai_knowledge WHERE institution_id = t.id) k ON TRUE
       LEFT JOIN LATERAL (SELECT COALESCE(SUM(input_tokens), 0)::bigint AS input_tokens, COALESCE(SUM(output_tokens), 0)::bigint AS output_tokens,
           COUNT(*)::int AS ai_calls, COALESCE(ARRAY_AGG(DISTINCT model) FILTER (WHERE model <> ''), '{}') AS models
         FROM ai_token_usage WHERE institution_id = t.id AND created_at::date BETWEEN $1 AND $2) u ON TRUE
       ORDER BY u.input_tokens + u.output_tokens DESC, t.name`,
      [from, to]);
    const institutions = rows.filter((row: any) => row.subscribed || row.questions > 0 || Number(row.input_tokens) > 0).map((row: any) => ({
      id: row.id, name: row.name, status: row.status, subscribed: row.subscribed,
      questions: row.questions, aiAnswers: row.ai_answers, documentAnswers: row.document_answers, knowledgeAnswers: row.knowledge_answers,
      liveData: row.live_data, voiceQuestions: row.voice_questions, escalated: row.escalated, openEscalations: row.open_escalations,
      reviewed: row.reviewed, approvedKnowledge: row.approved_knowledge,
      automaticRate: row.questions ? Math.round((row.ai_answers / row.questions) * 1000) / 10 : null,
      avgLatencyMs: row.avg_latency_ms, lastQuestionAt: toIso(row.last_question_at),
      tokens: { input: Number(row.input_tokens), output: Number(row.output_tokens), total: Number(row.input_tokens) + Number(row.output_tokens), calls: row.ai_calls },
      models: row.models || [],
    }));
    const [models, operations] = await Promise.all([
      postgresService.query(
        `SELECT model AS key, COALESCE(SUM(input_tokens), 0)::bigint AS input, COALESCE(SUM(output_tokens), 0)::bigint AS output, COUNT(*)::int AS calls
         FROM ai_token_usage WHERE created_at::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC`, [from, to]),
      postgresService.query(
        `SELECT operation AS key, COALESCE(SUM(input_tokens), 0)::bigint AS input, COALESCE(SUM(output_tokens), 0)::bigint AS output, COUNT(*)::int AS calls
         FROM ai_token_usage WHERE created_at::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC`, [from, to]),
    ]);
    const shape = (list: any[]) => list.map((row) => ({ key: row.key || "—", input: Number(row.input), output: Number(row.output), total: Number(row.input) + Number(row.output), calls: row.calls }));
    const sum = (field: string) => institutions.reduce((total: number, item: any) => total + (field === "tokens" ? item.tokens.total : item[field] || 0), 0);
    return {
      range: { from, to },
      totals: { institutions: institutions.filter((item: any) => item.subscribed).length, questions: sum("questions"), aiAnswers: sum("aiAnswers"),
        escalated: sum("escalated"), approvedKnowledge: sum("approvedKnowledge"), tokens: sum("tokens") },
      byModel: shape(models.rows),
      byOperation: shape(operations.rows),
      service: await assistantEngine.status(true),
      institutions,
    };
  },
};

// ---- Internal Yes/No check of AI answers ------------------------------------------------------

const AI_SOURCES = ["DOCUMENT", "KNOWLEDGE", "ERP"];

export const verificationService = {
  async list(institutionId: string, filters: { verdict?: string; search?: string; from?: string; to?: string; id?: string }) {
    const { from, to } = await range(filters, 90, institutionId);
    const verdict = filters.verdict || "";
    const { rows } = await postgresService.query(
      `SELECT q.id, q.question, q.answer, q.answer_source, q.mode, q.asker_name, q.asker_role, q.channel, q.confidence, q.created_at, q.sources,
         v.verdict, v.comment, v.verified_by, v.created_at AS verified_at, v.escalation_id
       FROM ai_questions q LEFT JOIN LATERAL (SELECT * FROM ai_verifications x WHERE x.question_id = q.id ORDER BY x.created_at DESC LIMIT 1) v ON TRUE
       WHERE q.institution_id = $1 AND q.status = 'ANSWERED' AND q.answer_source = ANY($2) AND (q.created_at AT TIME ZONE ${TZ("$1")})::date BETWEEN $3 AND $4
         AND ($5 = '' OR ($5 = 'UNVERIFIED' AND v.verdict IS NULL) OR v.verdict = $5) AND ($6 = '' OR q.question ILIKE '%' || $6 || '%')
         AND ($7::text IS NULL OR q.id = $7)
       ORDER BY q.created_at DESC LIMIT 300`,
      [institutionId, AI_SOURCES, from, to, verdict, filters.search || "", filters.id || null]);
    return rows.map((row: any) => ({
      id: row.id, question: row.question, answer: row.answer, answerSource: row.answer_source, mode: row.mode, askerName: row.asker_name,
      askerRole: row.asker_role, channel: row.channel, confidence: row.confidence === null ? null : Number(row.confidence), sources: row.sources || [],
      askedAt: toIso(row.created_at), verdict: row.verdict || null, comment: row.comment || "", verifiedBy: row.verified_by || "",
      verifiedAt: toIso(row.verified_at), escalationId: row.escalation_id || null,
    }));
  },

  // Yes: recorded. No: recorded with the reason, and the question goes to a responsible person
  // for the right answer, which is reviewed like any other before the assistant learns it.
  async verify(actor: Actor, questionId: string, body: any) {
    const verdict = oneOf(body?.verdict, "Verdict", ["YES", "NO"] as const);
    const comment = text(body?.comment, "Comment", 2000, verdict === "NO");
    let escalationId: string | null = null;
    let created = false;
    await inTx(async (tx) => {
      const question = (await tx.query(
        "SELECT * FROM ai_questions WHERE institution_id = $1 AND id = $2 AND status = 'ANSWERED' AND answer_source = ANY($3) FOR UPDATE",
        [actor.institutionId, questionId, AI_SOURCES])).rows[0];
      if (!question) fail(404, "Answer not found.");
      const name = await nameOfUser(tx, actor.institutionId, actor.userId) || actor.email;
      if (verdict === "NO") {
        const existing = (await tx.query("SELECT id FROM ai_escalations WHERE question_id = $1", [questionId])).rows[0];
        if (existing) {
          escalationId = existing.id;
        } else {
          escalationId = (await createEscalation(tx, actor.institutionId, questionId, question.question, {
            source: "VERIFICATION", byUserId: actor.userId, byName: name,
            contextNote: `The assistant answered: "${String(question.answer).slice(0, 400)}". Marked incorrect: ${comment}`,
          })).id;
          created = true;
        }
      }
      await tx.query(
        `INSERT INTO ai_verifications (id, institution_id, question_id, verdict, comment, ai_answer, verified_by_user, verified_by, escalation_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [newId(), actor.institutionId, questionId, verdict, comment, question.answer, actor.userId, name, escalationId]);
      await audit(tx, actor, "assistant.answer.verify", "ai_question", questionId,
        verdict === "YES" ? "Marked an AI answer correct." : `Marked an AI answer incorrect and sent it for a correct answer. ${comment.slice(0, 300)}`);
    });
    if (created && escalationId) await deliverEscalation(escalationId).catch((err) => console.error("[Assistant] Delivery failed:", err.message));
    return (await this.list(actor.institutionId, { from: "2000-01-01", id: questionId }))[0];
  },
};
