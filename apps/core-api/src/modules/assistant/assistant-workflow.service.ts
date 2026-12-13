import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit, permissionsOfUser } from "../identity/identity.service";
import { fail, inTx, text } from "../academics/academics.common";
import { termsOf } from "./assistant-text";

// The building blocks of the forwarding workflow: question categories, choosing the
// responsible person by workload, assignments, the answer versions, and the timeline.

type Db = PoolClient | typeof postgresService;

export const ANSWER_PERMISSION = "voice-ai.answer_questions";
// Forwarded questions still waiting for their answer.
export const OPEN_STATUSES = ["WAITING_ADMIN", "SENDING", "SENT", "FAILED"];
const OPEN_SQL = OPEN_STATUSES.map((status) => `'${status}'`).join(", ");

// The day "today" in the institution's time zone, as Postgres computes it.
export const TODAY_SQL = (institutionParam: string) =>
  `(NOW() AT TIME ZONE COALESCE((SELECT timezone FROM ai_settings WHERE institution_id = ${institutionParam}), 'Asia/Dhaka'))::date`;

export const nameOfUser = async (db: Db, institutionId: string, userId: string | null | undefined) => {
  if (!userId) return "";
  const row = (await db.query("SELECT full_name, email FROM erp_users WHERE institution_id = $1 AND id = $2", [institutionId, userId])).rows[0];
  return row?.full_name || row?.email || "";
};

// ---- Categories ---------------------------------------------------------------------------

const categoryFromRow = (row: any) => ({
  id: row.id,
  name: row.name,
  description: row.description,
  keywords: row.keywords || [],
  deadlineHours: row.deadline_hours === null ? null : Number(row.deadline_hours),
  isActive: row.is_active,
  people: row.people === undefined ? undefined : Number(row.people),
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

const wordList = (value: unknown, label: string) => {
  const items = (Array.isArray(value) ? value : String(value || "").split(","))
    .map((item: unknown) => String(item).trim().toLowerCase()).filter(Boolean);
  if (items.length > 40) fail(400, `Use at most 40 ${label}.`);
  if (items.some((item: string) => item.length > 60)) fail(400, `Each of the ${label} must be 60 characters or fewer.`);
  return [...new Set(items)] as string[];
};

const optionalHours = (value: unknown, label: string) => {
  if (value === undefined || value === null || value === "") return null;
  const hours = Number(value);
  if (!Number.isInteger(hours) || hours < 1 || hours > 2160) fail(400, `${label} must be a whole number of hours from 1 to 2160.`);
  return hours;
};

export const categoriesService = {
  async list(institutionId: string) {
    const { rows } = await postgresService.query(
      `SELECT k.*, (SELECT COUNT(*) FROM ai_contacts c WHERE c.institution_id = k.institution_id AND k.id = ANY(c.category_ids) AND c.is_active) AS people
       FROM ai_categories k WHERE k.institution_id = $1 ORDER BY k.name`, [institutionId]);
    return rows.map(categoryFromRow);
  },

  async save(actor: Actor, id: string | null, body: any) {
    const name = text(body?.name, "Name", 80, true);
    const data = {
      name,
      description: text(body?.description, "Description", 300),
      keywords: wordList(body?.keywords, "keywords"),
      deadlineHours: optionalHours(body?.deadlineHours, "Deadline"),
      isActive: body?.isActive !== false,
    };
    if (data.keywords.length === 0) fail(400, "Add at least one keyword, so questions can be put in this category.");
    const categoryId = id || newId();
    await inTx(async (tx) => {
      if (id && !(await tx.query("SELECT 1 FROM ai_categories WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0]) {
        fail(404, "Category not found.");
      }
      const clash = (await tx.query("SELECT 1 FROM ai_categories WHERE institution_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3", [actor.institutionId, name, categoryId])).rows[0];
      if (clash) fail(409, "A category with this name already exists.");
      await tx.query(
        `INSERT INTO ai_categories (id, institution_id, name, description, keywords, deadline_hours, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET name = $3, description = $4, keywords = $5, deadline_hours = $6, is_active = $7, updated_at = NOW()`,
        [categoryId, actor.institutionId, data.name, data.description, data.keywords, data.deadlineHours, data.isActive]
      );
      await audit(tx, actor, id ? "assistant.category.update" : "assistant.category.create", "ai_category", categoryId,
        `${id ? "Edited" : "Added"} question category ${data.name} (${data.keywords.join(", ")}).`);
    });
    return (await this.list(actor.institutionId)).find((item: { id: string }) => item.id === categoryId);
  },

  async remove(actor: Actor, id: string) {
    return inTx(async (tx) => {
      const row = (await tx.query("SELECT name FROM ai_categories WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!row) fail(404, "Category not found.");
      await tx.query("UPDATE ai_contacts SET category_ids = array_remove(category_ids, $2) WHERE institution_id = $1", [actor.institutionId, id]);
      await tx.query("UPDATE ai_leaves SET category_ids = array_remove(category_ids, $2) WHERE institution_id = $1", [actor.institutionId, id]);
      await tx.query("DELETE FROM ai_categories WHERE id = $1", [id]);
      await audit(tx, actor, "assistant.category.delete", "ai_category", id, `Removed question category ${row.name}.`);
      return { id };
    });
  },
};

// The active category whose keywords best match the question, or null.
export const categoryOf = async (db: Db, institutionId: string, question: string) => {
  const categories = (await db.query("SELECT * FROM ai_categories WHERE institution_id = $1 AND is_active", [institutionId])).rows;
  const asked = new Set(termsOf(question));
  let best: any = null;
  let bestScore = 0;
  for (const category of categories) {
    let score = 0;
    for (const keyword of category.keywords || []) {
      const words = termsOf(keyword);
      if (words.length && words.every((word) => asked.has(word))) score += words.length;
    }
    if (score > bestScore) {
      best = category;
      bestScore = score;
    }
  }
  return best;
};

// ---- Choosing the responsible person ------------------------------------------------------

export type Candidate = { id: string; name: string; user_id: string | null; open_count: number; capacity: number | null; on_leave: boolean; [key: string]: any };

// Whether a person may be given questions now: an active contact; a user account must be
// active and hold the answering permission; not on approved leave for this category; not full.
export const eligibility = async (institutionId: string, candidate: Candidate, cache = new Map<string, string[] | null>()) => {
  if (candidate.user_id && candidate.user_status !== "ACTIVE") return `${candidate.name}'s account is inactive.`;
  if (!candidate.is_active) return "This responsible person is turned off.";
  if (candidate.on_leave) return `${candidate.name} is on approved leave.`;
  if (candidate.capacity && candidate.open_count >= candidate.capacity) return `${candidate.name} already has ${candidate.open_count} open questions (limit ${candidate.capacity}).`;
  if (candidate.user_id) {
    if (!cache.has(candidate.user_id)) cache.set(candidate.user_id, await permissionsOfUser(institutionId, candidate.user_id));
    const permissions = cache.get(candidate.user_id);
    if (!permissions) return `${candidate.name}'s account is inactive.`;
    if (!permissions.includes(ANSWER_PERMISSION)) return `${candidate.name} does not have permission to answer forwarded questions.`;
  }
  return "";
};

// Every responsible person with their open load and whether leave covers this category today.
export const candidatesOf = async (db: Db, institutionId: string, categoryId: string | null): Promise<Candidate[]> => {
  const { rows } = await db.query(
    `SELECT c.*, u.status AS user_status,
       (SELECT COUNT(*)::int FROM ai_escalations e WHERE e.contact_id = c.id AND e.status IN (${OPEN_SQL})) AS open_count,
       (c.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM ai_leaves l WHERE l.institution_id = c.institution_id AND l.user_id = c.user_id
          AND l.status = 'APPROVED' AND ${TODAY_SQL("$1")} BETWEEN l.approved_start AND l.approved_end
          AND (l.scope = 'FULL' OR ($2::text IS NOT NULL AND $2 = ANY(l.category_ids))))) AS on_leave
     FROM ai_contacts c LEFT JOIN erp_users u ON u.id = c.user_id AND u.institution_id = c.institution_id
     WHERE c.institution_id = $1`,
    [institutionId, categoryId]
  );
  return rows;
};

const topicScore = (contact: any, asked: Set<string>) => {
  let score = 0;
  for (const topic of contact.topics || []) {
    const words = termsOf(topic);
    if (words.length && words.every((word) => asked.has(word))) score += words.length;
  }
  return score;
};

// The least-loaded eligible person for the question. Ties go to whoever was given a question
// longest ago (round robin), then by name, so the choice is fair and repeatable.
// People in the question's category come first; without a category, those whose topics match
// the question; when none of them can take it, the fallback (default) people.
export const chooseResponsible = async (tx: PoolClient, institutionId: string, input: { categoryId: string | null; question: string; exclude?: string[] }) => {
  // One assignment at a time per institution, so two questions arriving together see each other's load.
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`ai-assign:${institutionId}`]);
  const everyone = await candidatesOf(tx, institutionId, input.categoryId);
  const excluded = new Set(input.exclude || []);
  const asked = new Set(termsOf(input.question));
  let pool: Candidate[];
  if (input.categoryId) {
    pool = everyone.filter((item) => (item.category_ids || []).includes(input.categoryId));
  } else {
    const scored = everyone.map((item) => ({ item, score: topicScore(item, asked) })).filter((entry) => entry.score > 0);
    const top = Math.max(0, ...scored.map((entry) => entry.score));
    pool = scored.filter((entry) => entry.score === top).map((entry) => entry.item);
  }
  const cache = new Map<string, string[] | null>();
  const pick = async (list: Candidate[]) => {
    const able: Candidate[] = [];
    for (const item of list) if (!excluded.has(item.id) && !(await eligibility(institutionId, item, cache))) able.push(item);
    able.sort((a, b) => a.open_count - b.open_count
      || (a.last_assigned_at ? new Date(a.last_assigned_at).getTime() : 0) - (b.last_assigned_at ? new Date(b.last_assigned_at).getTime() : 0)
      || a.name.localeCompare(b.name));
    return able[0] || null;
  };
  const chosen = (await pick(pool)) || (await pick(everyone.filter((item) => item.is_default && !pool.includes(item))));
  return chosen;
};

// ---- Timeline and assignments --------------------------------------------------------------

export type EventInput = {
  escalationId: string;
  questionId: string;
  institutionId: string;
  action: string;
  actorUserId?: string | null;
  actorName?: string;
  fromUserId?: string | null;
  fromName?: string;
  toUserId?: string | null;
  toName?: string;
  version?: number | null;
  comment?: string;
  stage?: string;
};

export const addEvent = (db: Db, event: EventInput) =>
  db.query(
    `INSERT INTO ai_workflow_events (id, institution_id, escalation_id, question_id, action, actor_user_id, actor_name, from_user_id, from_name,
       to_user_id, to_name, version, comment, stage) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [newId(), event.institutionId, event.escalationId, event.questionId, event.action, event.actorUserId || null, (event.actorName || "").slice(0, 255),
      event.fromUserId || null, (event.fromName || "").slice(0, 150), event.toUserId || null, (event.toName || "").slice(0, 150), event.version ?? null,
      (event.comment || "").slice(0, 2000), event.stage || ""]
  );

const deadlineHours = async (db: Db, institutionId: string, categoryId: string | null) => {
  if (categoryId) {
    const row = (await db.query("SELECT deadline_hours FROM ai_categories WHERE id = $1", [categoryId])).rows[0];
    if (row?.deadline_hours) return Number(row.deadline_hours);
  }
  const settings = (await db.query("SELECT default_deadline_hours FROM ai_settings WHERE institution_id = $1", [institutionId])).rows[0];
  return settings?.default_deadline_hours ? Number(settings.default_deadline_hours) : null;
};

// Gives the question to a person: ends the open assignment, opens a new one, sets the deadline,
// and writes the timeline. Delivery (panel, SMS, email) is the caller's next step.
export const assign = async (tx: PoolClient, escalation: { id: string; institution_id: string; question_id: string; category_id: string | null },
  contact: { id: string; name: string; user_id: string | null }, how: { method: "AUTO" | "MANUAL" | "CORRECTION" | "LEAVE"; byUserId?: string | null; byName: string; reason?: string; endReason?: string }) => {
  const previous = (await tx.query("SELECT * FROM ai_assignments WHERE escalation_id = $1 ORDER BY assigned_at DESC LIMIT 1", [escalation.id])).rows[0];
  await tx.query("UPDATE ai_assignments SET ended_at = clock_timestamp(), end_reason = $2 WHERE escalation_id = $1 AND ended_at IS NULL",
    [escalation.id, how.endReason || "REASSIGNED"]);
  const id = newId();
  await tx.query(
    `INSERT INTO ai_assignments (id, institution_id, escalation_id, contact_id, contact_name, user_id, method, assigned_by, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [id, escalation.institution_id, escalation.id, contact.id, contact.name, contact.user_id, how.method, how.byName.slice(0, 255), (how.reason || "").slice(0, 500)]
  );
  const hours = await deadlineHours(tx, escalation.institution_id, escalation.category_id);
  await tx.query(
    `UPDATE ai_escalations SET assignment_id = $2, contact_id = $3, contact_name = $4,
       due_at = CASE WHEN $5::int IS NULL THEN NULL ELSE clock_timestamp() + ($5::int || ' hours')::interval END, updated_at = NOW() WHERE id = $1`,
    [escalation.id, id, contact.id, contact.name, hours]
  );
  await tx.query("UPDATE ai_contacts SET last_assigned_at = clock_timestamp() WHERE id = $1", [contact.id]);
  const reassigned = previous && previous.contact_id !== contact.id;
  await addEvent(tx, {
    escalationId: escalation.id, questionId: escalation.question_id, institutionId: escalation.institution_id,
    action: how.method === "CORRECTION" ? "RETURNED_FOR_CORRECTION" : reassigned ? "REASSIGNED" : "ASSIGNED",
    actorUserId: how.byUserId, actorName: how.byName,
    fromUserId: previous?.user_id, fromName: reassigned || how.method === "CORRECTION" ? previous?.contact_name : "",
    toUserId: contact.user_id, toName: contact.name, comment: how.reason, stage: how.method === "CORRECTION" ? "CORRECTION" : "PENDING",
  });
  return id;
};

// ---- Answer versions -------------------------------------------------------------------------

export const versionFromRow = (row: any) => ({
  id: row.id,
  version: Number(row.version),
  answer: row.answer,
  submittedBy: row.submitted_by,
  submittedByUserId: row.submitted_by_user,
  via: row.via,
  submittedAt: toIso(row.submitted_at),
  decision: row.decision,
  decidedBy: row.decided_by,
  decidedAt: toIso(row.decided_at),
  comment: row.comment,
});

export const versionsOf = async (db: Db, escalationId: string) =>
  (await db.query("SELECT * FROM ai_answer_versions WHERE escalation_id = $1 ORDER BY version", [escalationId])).rows.map(versionFromRow);

// Adds the next version; an earlier version still waiting for review is superseded, never changed.
export const addVersion = async (tx: PoolClient, escalation: { id: string; institution_id: string; assignment_id: string | null },
  input: { answer: string; userId: string | null; name: string; via: string }) => {
  const next = Number((await tx.query("SELECT COALESCE(MAX(version), 0) + 1 AS next FROM ai_answer_versions WHERE escalation_id = $1", [escalation.id])).rows[0].next);
  await tx.query("UPDATE ai_answer_versions SET decision = 'SUPERSEDED' WHERE escalation_id = $1 AND decision = 'PENDING'", [escalation.id]);
  await tx.query(
    `INSERT INTO ai_answer_versions (id, institution_id, escalation_id, assignment_id, version, answer, submitted_by_user, submitted_by, via)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [newId(), escalation.institution_id, escalation.id, escalation.assignment_id, next, input.answer, input.userId, input.name.slice(0, 150), input.via]
  );
  return next;
};

// Records the reviewer's decision on the version waiting for review.
export const decideVersion = async (tx: PoolClient, escalationId: string, decision: "APPROVED" | "CORRECTION" | "REJECTED", actor: Actor, actorName: string, comment: string) => {
  const row = (await tx.query(
    `UPDATE ai_answer_versions SET decision = $2, decided_by = $3, decided_by_user = $4, decided_at = clock_timestamp(), comment = $5
     WHERE id = (SELECT id FROM ai_answer_versions WHERE escalation_id = $1 AND decision = 'PENDING' ORDER BY version DESC LIMIT 1) RETURNING version`,
    [escalationId, decision, actorName || actor.email, actor.userId, comment.slice(0, 2000)]
  )).rows[0];
  return row ? Number(row.version) : null;
};

// Where a forwarded question stands, from its row joined with its assignment and review.
export const stageOf = (row: any) => {
  if (row.status === "CLOSED") return "CLOSED";
  if (row.status === "ANSWERED") return row.review_status === "APPROVED" ? "APPROVED" : row.review_status === "REJECTED" ? "REJECTED" : "SUBMITTED";
  if (!row.contact_id) return "UNASSIGNED";
  if (row.assignment_started_at && !row.assignment_ended_at) return "IN_PROGRESS";
  return Number(row.correction_round) > 0 ? "CORRECTION" : "PENDING";
};
