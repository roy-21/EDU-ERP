import { createHash, createHmac, randomBytes } from "crypto";
import { PoolClient } from "pg";
import { config } from "../../config/environment";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { isSmtpConfigured, renderEmailHtml, sendSmtpMail } from "../hostel/hostel-email.service";
import { Actor, audit, permissionsOfUser } from "../identity/identity.service";
import { email as emailOf, fail, inTx, oneOf, phone as phoneOf, text } from "../academics/academics.common";
import { assistantEngine } from "./assistant-engine.client";
import { languageOf } from "./assistant-text";
import { withUsage } from "./assistant-usage";
import {
  addEvent, addVersion, assign, candidatesOf, categoryOf, chooseResponsible, eligibility, nameOfUser, OPEN_STATUSES, stageOf, versionsOf,
} from "./assistant-workflow.service";

// Questions the assistant could not answer go to a responsible person. They answer through a
// private link (or an admin records an answer given by phone); the answer then waits for an
// admin's review before the assistant may use it.

const CHANNELS = ["SMS", "EMAIL", "CALL", "PANEL"] as const;
const MAX_ATTEMPTS = 5;
const LINK_DAYS = 14;
const PROVIDER_TIMEOUT_MS = 10_000;

// ---- Settings -------------------------------------------------------------------------

export const settingsService = {
  async get(institutionId: string) {
    const row = (await postgresService.query("SELECT * FROM ai_settings WHERE institution_id = $1", [institutionId])).rows[0];
    return {
      timezone: row?.timezone || "Asia/Dhaka",
      minConfidence: row ? Number(row.min_confidence) : 0.6,
      adminEmail: row?.admin_email || "",
      leavePolicy: row?.leave_policy || "REASSIGN",
      defaultDeadlineHours: row?.default_deadline_hours ? Number(row.default_deadline_hours) : null,
      updatedBy: row?.updated_by || "",
      updatedAt: toIso(row?.updated_at || null),
    };
  },

  async save(actor: Actor, body: any) {
    const timezone = text(body?.timezone, "Time zone", 60) || "Asia/Dhaka";
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      fail(400, "Time zone is not valid. Use a name like Asia/Dhaka.");
    }
    const minConfidence = Number(body?.minConfidence ?? 0.6);
    if (!Number.isFinite(minConfidence) || minConfidence < 0.3 || minConfidence > 0.95) fail(400, "Confidence must be from 0.3 to 0.95.");
    const adminEmail = emailOf(body?.adminEmail, "Admin email") || "";
    const leavePolicy = oneOf(body?.leavePolicy, "Leave policy", ["REASSIGN", "KEEP"] as const, "REASSIGN");
    const rawHours = body?.defaultDeadlineHours;
    const hours = rawHours === undefined || rawHours === null || rawHours === "" ? null : Number(rawHours);
    if (hours !== null && (!Number.isInteger(hours) || hours < 1 || hours > 2160)) fail(400, "The default deadline must be a whole number of hours from 1 to 2160.");
    await inTx(async (tx) => {
      await tx.query(
        `INSERT INTO ai_settings (institution_id, timezone, min_confidence, admin_email, leave_policy, default_deadline_hours, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (institution_id) DO UPDATE SET timezone = $2, min_confidence = $3, admin_email = $4, leave_policy = $5,
           default_deadline_hours = $6, updated_by = $7, updated_at = NOW()`,
        [actor.institutionId, timezone, minConfidence, adminEmail, leavePolicy, hours, actor.email]
      );
      await audit(tx, actor, "assistant.settings.update", "ai_settings", actor.institutionId, `Assistant settings: ${timezone}, confidence ${minConfidence}.`);
    });
    return this.get(actor.institutionId);
  },
};

// ---- Delivery providers ---------------------------------------------------------------

type Provider = { url: string; key: string; from: string };
const providerOf = (prefixes: string[]): Provider | null => {
  for (const prefix of prefixes) {
    const url = process.env[`${prefix}_API_URL`];
    if (url) return { url, key: process.env[`${prefix}_API_KEY`] || "", from: process.env[`${prefix}_FROM`] || "" };
  }
  return null;
};
const smsProvider = () => providerOf(["ASSISTANT_SMS", "HOSTEL_SMS"]);
const emailProvider = () => providerOf(["ASSISTANT_EMAIL", "HOSTEL_EMAIL"]);
// Forwarding a call needs a telephony provider; it is reached through the same kind of
// HTTP hook as SMS, e.g. a small adapter in front of Twilio or a local SIP gateway.
const callProvider = () => providerOf(["ASSISTANT_CALL"]);

export const deliveryStatus = () => ({
  sms: Boolean(smsProvider()),
  email: isSmtpConfigured() || Boolean(emailProvider()),
  emailMode: isSmtpConfigured() ? "SMTP" : emailProvider() ? "HTTP" : "",
  call: Boolean(callProvider()),
  panel: true,
});

const postToProvider = async (provider: Provider, payload: Record<string, unknown>) => {
  const response = await fetch(provider.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(provider.key ? { Authorization: `Bearer ${provider.key}` } : {}) },
    body: JSON.stringify({ from: provider.from, ...payload }),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Provider answered HTTP ${response.status}.`);
};

// ---- Reply links ----------------------------------------------------------------------

// The link token is derived from a secret and the escalation, so a retry can send the same
// link again; only its hash is stored, so the database alone cannot answer as the person.
const linkSecret = () => process.env.ASSISTANT_LINK_SECRET || config.jwtSecret;
const tokenFor = (escalationId: string, nonce: string) => createHmac("sha256", linkSecret()).update(`${escalationId}.${nonce}`).digest("base64url");
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
const appUrl = () => (process.env.APP_PUBLIC_URL || "http://localhost:3000").replace(/\/$/, "");
export const replyLink = (token: string) => `${appUrl()}/assistant/answer/${token}`;

// ---- Contacts -------------------------------------------------------------------------

const contactFromRow = (row: any) => ({
  id: row.id,
  name: row.name,
  title: row.title,
  phone: row.phone,
  email: row.email,
  userId: row.user_id,
  topics: row.topics || [],
  categoryIds: row.category_ids || [],
  capacity: row.capacity === null || row.capacity === undefined ? null : Number(row.capacity),
  channels: row.channels || [],
  isDefault: row.is_default,
  isActive: row.is_active,
  openCount: row.open_count === undefined ? undefined : Number(row.open_count),
  onLeave: row.on_leave === undefined ? undefined : Boolean(row.on_leave),
  userRole: row.user_role || "",
  problem: row.problem || "",
  lastAssignedAt: toIso(row.last_assigned_at || null),
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

const contactInput = async (institutionId: string, body: any) => {
  const topics = (Array.isArray(body?.topics) ? body.topics : String(body?.topics || "").split(","))
    .map((item: unknown) => String(item).trim().toLowerCase()).filter(Boolean);
  if (topics.length > 40) fail(400, "Use at most 40 topics.");
  if (topics.some((item: string) => item.length > 60)) fail(400, "Each topic must be 60 characters or fewer.");
  const channels = (Array.isArray(body?.channels) ? body.channels : []).map((item: unknown) => oneOf(item, "Channel", CHANNELS));
  if (channels.length === 0) fail(400, "Pick at least one way to reach this person.");
  const phone = phoneOf(body?.phone) || "";
  const email = emailOf(body?.email) || "";
  const userId = text(body?.userId, "User", 64) || null;
  if (channels.includes("SMS") && !phone) fail(400, "A phone number is needed to send SMS.");
  if (channels.includes("CALL") && !phone) fail(400, "A phone number is needed to forward calls.");
  if (channels.includes("EMAIL") && !email) fail(400, "An email address is needed to send email.");
  if (channels.includes("PANEL") && !userId) fail(400, "Pick the person's user account to show questions in their panel.");
  if (userId) {
    const user = (await postgresService.query("SELECT full_name, status FROM erp_users WHERE institution_id = $1 AND id = $2", [institutionId, userId])).rows[0];
    if (!user) fail(400, "That user is not in this institution.");
    if (user.status !== "ACTIVE") fail(400, `${user.full_name}'s account is inactive.`);
    // Questions go only to people allowed to answer them.
    const permissions = await permissionsOfUser(institutionId, userId);
    if (!permissions?.includes("voice-ai.answer_questions")) {
      fail(400, `${user.full_name} cannot answer forwarded questions yet. Give their role, or them, the "Receive forwarded questions" permission of the Voice & Message Assistant first.`);
    }
  }
  const categoryIds = [...new Set((Array.isArray(body?.categoryIds) ? body.categoryIds : []).map((item: unknown) => String(item)))] as string[];
  if (categoryIds.length) {
    const found = (await postgresService.query("SELECT COUNT(*)::int AS n FROM ai_categories WHERE institution_id = $1 AND id = ANY($2)", [institutionId, categoryIds])).rows[0].n;
    if (found !== categoryIds.length) fail(400, "Pick categories of this institution.");
  }
  const rawCapacity = body?.capacity;
  const capacity = rawCapacity === undefined || rawCapacity === null || rawCapacity === "" ? null : Number(rawCapacity);
  if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 1000)) fail(400, "Capacity must be a whole number from 1 to 1000, or empty for no limit.");
  return {
    name: text(body?.name, "Name", 150, true),
    title: text(body?.title, "Title", 150),
    phone,
    email,
    userId,
    topics: [...new Set(topics)] as string[],
    categoryIds,
    capacity,
    channels: [...new Set(channels)] as string[],
    isDefault: body?.isDefault === true,
    isActive: body?.isActive !== false,
  };
};

export const contactsService = {
  // Each person with their open load, whether leave covers today, and why they cannot be given questions, if so.
  async list(institutionId: string) {
    const rows = await candidatesOf(postgresService, institutionId, null);
    const roles = new Map<string, string>((await postgresService.query("SELECT id, role FROM erp_users WHERE institution_id = $1 AND id = ANY($2)",
      [institutionId, rows.map((row) => row.user_id).filter(Boolean)])).rows.map((row: any) => [row.id, row.role]));
    const cache = new Map<string, string[] | null>();
    const list = [];
    for (const row of rows.sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name))) {
      list.push(contactFromRow({ ...row, user_role: row.user_id ? roles.get(row.user_id) || "" : "", problem: await eligibility(institutionId, row, cache) }));
    }
    return list;
  },

  async save(actor: Actor, id: string | null, body: any) {
    const data = await contactInput(actor.institutionId, body);
    const contactId = id || newId();
    await inTx(async (tx) => {
      if (id) {
        const current = (await tx.query("SELECT 1 FROM ai_contacts WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
        if (!current) fail(404, "Contact not found.");
      }
      // Only one fallback person per institution.
      if (data.isDefault) await tx.query("UPDATE ai_contacts SET is_default = FALSE WHERE institution_id = $1 AND id <> $2", [actor.institutionId, contactId]);
      await tx.query(
        `INSERT INTO ai_contacts (id, institution_id, name, title, phone, email, user_id, topics, channels, is_default, is_active, category_ids, capacity)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
         ON CONFLICT (id) DO UPDATE SET name = $3, title = $4, phone = $5, email = $6, user_id = $7, topics = $8, channels = $9,
           is_default = $10, is_active = $11, category_ids = $12, capacity = $13, updated_at = NOW()`,
        [contactId, actor.institutionId, data.name, data.title, data.phone, data.email, data.userId, data.topics, data.channels, data.isDefault, data.isActive,
          data.categoryIds, data.capacity]
      );
      await audit(tx, actor, id ? "assistant.contact.update" : "assistant.contact.create", "ai_contact", contactId,
        `${id ? "Edited" : "Added"} responsible person ${data.name} (${data.channels.join(", ")}; topics: ${data.topics.join(", ") || "none"}).`);
    });
    return (await this.list(actor.institutionId)).find((item) => item.id === contactId);
  },

  // Adds users picked from their roles as responsible persons who answer in the panel.
  async addUsers(actor: Actor, body: any) {
    const userIds = [...new Set((Array.isArray(body?.userIds) ? body.userIds : []).map((item: unknown) => String(item)))] as string[];
    if (userIds.length === 0) fail(400, "Pick at least one user.");
    if (userIds.length > 100) fail(400, "Pick at most 100 users at a time.");
    const existing = new Set((await postgresService.query("SELECT user_id FROM ai_contacts WHERE institution_id = $1 AND user_id = ANY($2)", [actor.institutionId, userIds]))
      .rows.map((row: any) => row.user_id));
    const added: string[] = [];
    const skipped: { userId: string; name: string; reason: string }[] = [];
    for (const userId of userIds) {
      const user = (await postgresService.query("SELECT full_name, email, phone FROM erp_users WHERE institution_id = $1 AND id = $2", [actor.institutionId, userId])).rows[0];
      if (!user) {
        skipped.push({ userId, name: "", reason: "That user is not in this institution." });
        continue;
      }
      if (existing.has(userId)) {
        skipped.push({ userId, name: user.full_name, reason: "Already a responsible person; edit them instead." });
        continue;
      }
      try {
        const saved = await this.save(actor, null, {
          name: user.full_name, email: user.email || "", phone: user.phone || "", userId, channels: ["PANEL"],
          categoryIds: body?.categoryIds, capacity: body?.capacity, topics: body?.topics,
        });
        if (saved) added.push(saved.id);
      } catch (err: any) {
        skipped.push({ userId, name: user.full_name, reason: err.message });
      }
    }
    return { added: added.length, skipped };
  },

  async remove(actor: Actor, id: string) {
    return inTx(async (tx) => {
      const current = (await tx.query("SELECT name FROM ai_contacts WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!current) fail(404, "Contact not found.");
      await tx.query("DELETE FROM ai_contacts WHERE id = $1", [id]);
      await audit(tx, actor, "assistant.contact.delete", "ai_contact", id, `Removed responsible person ${current.name}.`);
      return { id };
    });
  },
};

// ---- Escalations ----------------------------------------------------------------------

const ESCALATION_SELECT = `SELECT e.*, q.question, q.asker_name, q.asker_role, q.language, q.created_at AS asked_at,
    c.name AS current_contact_name, c.title AS contact_title, c.phone AS contact_phone, c.email AS contact_email, c.channels AS contact_channels,
    c.user_id AS contact_user_id, r.id AS review_id, r.status AS review_status, k.name AS category_name,
    a.assigned_at AS assignment_assigned_at, a.started_at AS assignment_started_at, a.ended_at AS assignment_ended_at, a.method AS assignment_method,
    (SELECT v.comment FROM ai_answer_versions v WHERE v.escalation_id = e.id AND v.decision = 'CORRECTION' ORDER BY v.version DESC LIMIT 1) AS correction_comment
  FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id
  LEFT JOIN ai_contacts c ON c.id = e.contact_id LEFT JOIN ai_reviews r ON r.escalation_id = e.id
  LEFT JOIN ai_categories k ON k.id = e.category_id LEFT JOIN ai_assignments a ON a.id = e.assignment_id`;

const escalationFromRow = (row: any) => ({
  id: row.id,
  questionId: row.question_id,
  question: row.question,
  askerName: row.asker_name,
  askerRole: row.asker_role,
  askedAt: toIso(row.asked_at),
  contactId: row.contact_id,
  contactName: row.current_contact_name || row.contact_name,
  contactTitle: row.contact_title || "",
  status: row.status,
  smsStatus: row.sms_status,
  emailStatus: row.email_status,
  callStatus: row.call_status,
  attempts: Number(row.attempts),
  nextAttemptAt: toIso(row.next_attempt_at),
  lastError: row.last_error,
  answer: row.answer,
  answeredBy: row.answered_by,
  answeredVia: row.answered_via,
  answeredAt: toIso(row.answered_at),
  closedNote: row.closed_note,
  reviewId: row.review_id,
  reviewStatus: row.review_status,
  stage: stageOf(row),
  categoryId: row.category_id,
  categoryName: row.category_name || "",
  assigneeUserId: row.contact_user_id || null,
  assignedAt: toIso(row.assignment_assigned_at || null),
  startedAt: row.assignment_ended_at ? null : toIso(row.assignment_started_at || null),
  assignmentMethod: row.assignment_method || "",
  dueAt: toIso(row.due_at || null),
  overdue: Boolean(row.due_at && OPEN_STATUSES.includes(row.status) && new Date(row.due_at).getTime() < Date.now()),
  correctionRound: Number(row.correction_round || 0),
  correctionComment: row.correction_comment || "",
  source: row.source || "UNANSWERED",
  contextNote: row.context_note || "",
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

const NOBODY = "No responsible person can take this question now: nobody is set up for it, or everyone who can is on leave, at their limit or without permission. "
  + "It is given to someone automatically as soon as a person is available; an admin can also answer or assign it.";

// Creates the escalation in the asker's transaction and gives it to the least-loaded eligible
// person of its category. Delivery happens after commit.
export const createEscalation = async (tx: PoolClient, institutionId: string, questionId: string, question: string,
  options: { source?: "UNANSWERED" | "VERIFICATION"; contextNote?: string; byUserId?: string | null; byName?: string } = {}) => {
  const category = await categoryOf(tx, institutionId, question);
  const contact = await chooseResponsible(tx, institutionId, { categoryId: category?.id || null, question });
  const id = newId();
  const nonce = randomBytes(16).toString("hex");
  const token = tokenFor(id, nonce);
  await tx.query(
    `INSERT INTO ai_escalations (id, institution_id, question_id, status, reply_nonce, reply_token_hash, token_expires_at, last_error, next_attempt_at,
       category_id, source, context_note)
     VALUES ($1, $2, $3, $4, $5, $6, NOW() + ($7 || ' days')::interval, $8, $9, $10, $11, $12)`,
    [id, institutionId, questionId, contact ? "SENDING" : "WAITING_ADMIN", nonce, hashOf(token), String(LINK_DAYS), contact ? "" : NOBODY,
      contact ? new Date() : null, category?.id || null, options.source || "UNANSWERED", (options.contextNote || "").slice(0, 1000)]
  );
  await addEvent(tx, {
    escalationId: id, questionId, institutionId, action: options.source === "VERIFICATION" ? "MARKED_INCORRECT" : "QUESTION_RECEIVED",
    actorUserId: options.byUserId, actorName: options.byName || "Assistant", comment: [category ? `Category: ${category.name}` : "", options.contextNote || ""].filter(Boolean).join(". "),
    stage: "UNASSIGNED",
  });
  if (contact) {
    await assign(tx, { id, institution_id: institutionId, question_id: questionId, category_id: category?.id || null }, contact,
      { method: "AUTO", byName: "System (least workload)", reason: `${contact.open_count} open question${contact.open_count === 1 ? "" : "s"} before this one` });
  } else {
    await addEvent(tx, { escalationId: id, questionId, institutionId, action: "WAITING_FOR_ASSIGNMENT", actorName: "System", comment: NOBODY, stage: "UNASSIGNED" });
  }
  return { id, hasContact: Boolean(contact) };
};

const institutionName = async (institutionId: string) =>
  (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [institutionId])).rows[0]?.name || "Your institution";

// Sends the question to the responsible person on every channel they use. A channel that
// is not configured is recorded as such; a failure is retried with a growing wait.
export const deliverEscalation = async (escalationId: string) => {
  const row = (await postgresService.query(
    `SELECT e.*, q.question, q.asker_name, q.created_at AS asked_at, c.name AS person, c.phone, c.email, c.user_id, c.channels,
       (SELECT v.comment FROM ai_answer_versions v WHERE v.escalation_id = e.id AND v.decision = 'CORRECTION' ORDER BY v.version DESC LIMIT 1) AS correction_comment
     FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id LEFT JOIN ai_contacts c ON c.id = e.contact_id
     WHERE e.id = $1`, [escalationId])).rows[0];
  if (!row || !["SENDING", "FAILED"].includes(row.status)) return;
  if (!row.contact_id) {
    await postgresService.query("UPDATE ai_escalations SET status = 'WAITING_ADMIN', next_attempt_at = NULL, updated_at = NOW() WHERE id = $1", [escalationId]);
    return;
  }
  const brand = await institutionName(row.institution_id);
  const link = replyLink(tokenFor(row.id, row.reply_nonce));
  const channels: string[] = row.channels || [];
  const statuses: Record<string, string> = { SMS: row.sms_status, EMAIL: row.email_status, CALL: row.call_status };
  const errors: string[] = [];
  const correction = Number(row.correction_round) > 0 ? `Your answer was returned for correction: "${String(row.correction_comment || "").slice(0, 200)}". ` : "";
  const message = `${brand}: ${correction ? correction : "a question needs your answer. "}"${row.question.slice(0, 200)}" Answer here: ${link}`;

  const attempt = async (channel: "SMS" | "EMAIL" | "CALL", send: () => Promise<void>, configured: boolean, address: string) => {
    if (!channels.includes(channel)) return void (statuses[channel] = "NOT_USED");
    if (statuses[channel] === "SENT") return; // already delivered on an earlier attempt
    if (!address) return void (statuses[channel] = "NO_ADDRESS");
    if (!configured) return void (statuses[channel] = "NOT_CONFIGURED");
    try {
      await send();
      statuses[channel] = "SENT";
    } catch (err: any) {
      statuses[channel] = "FAILED";
      errors.push(`${channel}: ${err.message}`);
    }
  };

  await attempt("SMS", () => postToProvider(smsProvider() as Provider, { channel: "SMS", to: row.phone, text: message, reference: row.id }), Boolean(smsProvider()), row.phone);
  await attempt("EMAIL", async () => {
    const subject = `Question for you from ${brand}'s assistant`;
    const textBody = `${row.person},\n\n${correction ? `${correction}\n\n` : ""}Someone asked the ${brand} assistant a question it could not answer:\n\n"${row.question}"\n\nPlease answer it here (the link works for ${LINK_DAYS} days): ${link}\n\nYour answer is reviewed by an admin before the assistant uses it.`;
    const html = renderEmailHtml({ brand, title: "A question needs your answer", body: `${row.person}, someone asked the assistant a question it could not answer. Your answer is reviewed by an admin before the assistant uses it.`,
      rows: [["Question", row.question.slice(0, 300)], ["Asked by", row.asker_name || "A user"]], actionUrl: link, actionLabel: "Answer the question" });
    if (isSmtpConfigured()) await sendSmtpMail({ brand, to: row.email, subject, text: textBody, html });
    else await postToProvider(emailProvider() as Provider, { channel: "EMAIL", to: row.email, subject, text: textBody, html, reference: row.id });
  }, isSmtpConfigured() || Boolean(emailProvider()), row.email);
  await attempt("CALL", () => postToProvider(callProvider() as Provider, { channel: "CALL", to: row.phone, text: `Question from ${brand}: ${row.question}`, reference: row.id }), Boolean(callProvider()), row.phone);

  const reached = Object.values(statuses).includes("SENT") || (channels.includes("PANEL") && Boolean(row.user_id));
  const failed = Object.values(statuses).includes("FAILED");
  const attempts = Number(row.attempts) + 1;
  let status = "SENT";
  let next: Date | null = null;
  let lastError = errors.join(" | ");
  if (failed && attempts < MAX_ATTEMPTS) {
    status = reached ? "SENT" : "FAILED";
    next = new Date(Date.now() + 2 ** attempts * 60_000);
  } else if (!reached) {
    status = "WAITING_ADMIN";
    lastError = lastError || "None of this person's channels is set up (check SMS, email and call settings). An admin needs to answer it.";
  }
  await postgresService.query(
    `UPDATE ai_escalations SET status = CASE WHEN status IN ('ANSWERED', 'CLOSED') THEN status ELSE $2 END, sms_status = $3, email_status = $4, call_status = $5,
       attempts = $6, next_attempt_at = $7, last_error = $8, updated_at = NOW() WHERE id = $1`,
    [escalationId, status, statuses.SMS, statuses.EMAIL, statuses.CALL, attempts, next, lastError.slice(0, 1000)]
  );
};

// Retries due deliveries. Run by the scheduler.
export const retryDueEscalations = async () => {
  const { rows } = await postgresService.query(
    "SELECT id FROM ai_escalations WHERE status IN ('SENDING', 'FAILED') AND next_attempt_at <= NOW() ORDER BY next_attempt_at LIMIT 20"
  );
  for (const row of rows) await deliverEscalation(row.id).catch((err) => console.error("[Assistant] Delivery failed:", err.message));
  return rows.length;
};

// The answer of the responsible person becomes a new version and a review for an admin.
// Never knowledge yet. Earlier versions stay as they were.
const recordAnswer = async (tx: PoolClient, escalation: any, answer: string, answeredBy: string, via: "LINK" | "PANEL", userId: string | null = null) => {
  if (!OPEN_STATUSES.includes(escalation.status)) fail(409, "This question has already been answered or closed.");
  const version = await addVersion(tx, escalation, { answer, userId, name: answeredBy, via });
  await tx.query(
    `UPDATE ai_assignments SET started_at = COALESCE(started_at, clock_timestamp()), submitted_at = clock_timestamp(), ended_at = clock_timestamp(),
       end_reason = 'SUBMITTED' WHERE escalation_id = $1 AND ended_at IS NULL`, [escalation.id]);
  await tx.query(
    `UPDATE ai_escalations SET status = 'ANSWERED', answer = $2, answered_by = $3, answered_via = $4, answered_at = NOW(), next_attempt_at = NULL,
       reply_token_hash = NULL, updated_at = NOW() WHERE id = $1`,
    [escalation.id, answer, answeredBy, via]
  );
  // A corrected answer goes back into the same review.
  const existing = (await tx.query("SELECT id FROM ai_reviews WHERE escalation_id = $1 FOR UPDATE", [escalation.id])).rows[0];
  let reviewId = existing?.id;
  if (existing) {
    await tx.query(
      `UPDATE ai_reviews SET status = 'PENDING', received_answer = $2, answered_by = $3, final_answer = $2, ai_draft = '', reviewed_by = '',
         reviewed_at = NULL, review_note = '' WHERE id = $1`, [reviewId, answer, answeredBy]);
  } else {
    reviewId = newId();
    await tx.query(
      `INSERT INTO ai_reviews (id, institution_id, question_id, escalation_id, question, received_answer, answered_by, final_answer)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $6)`,
      [reviewId, escalation.institution_id, escalation.question_id, escalation.id, escalation.question, answer, answeredBy]
    );
  }
  await addEvent(tx, {
    escalationId: escalation.id, questionId: escalation.question_id, institutionId: escalation.institution_id, action: "ANSWER_SUBMITTED",
    actorUserId: userId, actorName: answeredBy, version, comment: via === "LINK" ? "Through the private answer link" : "", stage: "SUBMITTED",
  });
  return reviewId as string;
};

// After the answer is saved, the AI Backend may suggest a cleaner wording for the admin.
const addDraft = async (reviewId: string, question: string, answer: string) => {
  try {
    const status = await assistantEngine.status();
    if (!status.llm) return;
    const institutionId = (await postgresService.query("SELECT institution_id FROM ai_reviews WHERE id = $1", [reviewId])).rows[0]?.institution_id;
    const draft = await withUsage({ institutionId, userId: null, role: "" }, () =>
      assistantEngine.draft({ question, received_answer: answer, language: languageOf(question) }));
    if (draft) await postgresService.query("UPDATE ai_reviews SET ai_draft = $2 WHERE id = $1 AND status = 'PENDING'", [reviewId, draft.slice(0, 8000)]);
  } catch (err: any) {
    console.warn("[Assistant] Draft suggestion failed:", err.message);
  }
};

const answerText = (value: unknown) => {
  const answer = text(value, "Answer", 5000, true);
  if (answer.length < 2) fail(400, "Write an answer.");
  return answer;
};

// A new private link for the person it now goes to, and delivery from the start.
const sendAgainSql = `UPDATE ai_escalations SET status = 'SENDING', sms_status = 'NOT_USED', email_status = 'NOT_USED', call_status = 'NOT_USED', attempts = 0,
  next_attempt_at = NOW(), last_error = '', reply_token_hash = $2, token_expires_at = NOW() + ($3 || ' days')::interval, reply_nonce = $4, updated_at = NOW()
  WHERE id = $1`;
const freshLink = (id: string) => {
  const nonce = randomBytes(16).toString("hex");
  return [id, hashOf(tokenFor(id, nonce)), String(LINK_DAYS), nonce];
};
// After a question changes hands: the old link stops working and delivery starts again.
export const restartDelivery = (tx: PoolClient, id: string) => tx.query(sendAgainSql, freshLink(id));

// Gives a question back to a person: after a reviewer asks for a correction. The new
// assignment and link are made here; the caller delivers after commit.
export const returnForCorrection = async (tx: PoolClient, actor: Actor, actorName: string, escalation: any, comment: string, contactId: string | null) => {
  const everyone = await candidatesOf(tx, actor.institutionId, escalation.category_id);
  let contact = contactId ? everyone.find((item) => item.id === contactId) : everyone.find((item) => item.id === escalation.contact_id);
  if (contactId && !contact) fail(400, "Pick a responsible person of this institution.");
  if (contact) {
    const problem = await eligibility(actor.institutionId, contact);
    if (problem && contactId) fail(400, problem);
    if (problem) contact = undefined;
  }
  // The person who answered cannot take it back (left, on leave): the next eligible person does.
  if (!contact) contact = (await chooseResponsible(tx, actor.institutionId, { categoryId: escalation.category_id, question: escalation.question })) || undefined;
  await tx.query("UPDATE ai_escalations SET correction_round = correction_round + 1 WHERE id = $1", [escalation.id]);
  if (contact) {
    await assign(tx, escalation, contact, { method: "CORRECTION", byUserId: actor.userId, byName: actorName, reason: comment, endReason: "CORRECTION" });
    await tx.query(sendAgainSql, freshLink(escalation.id));
  } else {
    await tx.query("UPDATE ai_escalations SET status = 'WAITING_ADMIN', contact_id = NULL, contact_name = '', last_error = $2, updated_at = NOW() WHERE id = $1",
      [escalation.id, NOBODY]);
    await addEvent(tx, { escalationId: escalation.id, questionId: escalation.question_id, institutionId: escalation.institution_id,
      action: "WAITING_FOR_ASSIGNMENT", actorName: "System", comment: NOBODY, stage: "UNASSIGNED" });
  }
  return Boolean(contact);
};

// Questions waiting for someone get a person as soon as one is available (leave over, load
// down, permission given). Run by the scheduler.
export const assignWaiting = async () => {
  const { rows } = await postgresService.query(
    "SELECT id FROM ai_escalations WHERE status = 'WAITING_ADMIN' AND contact_id IS NULL ORDER BY created_at LIMIT 20");
  let assigned = 0;
  for (const { id } of rows) {
    let given = false;
    await inTx(async (tx) => {
      const escalation = (await tx.query(
        `SELECT e.*, q.question FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id
         WHERE e.id = $1 AND e.status = 'WAITING_ADMIN' AND e.contact_id IS NULL FOR UPDATE OF e`, [id])).rows[0];
      if (!escalation) return;
      const contact = await chooseResponsible(tx, escalation.institution_id, { categoryId: escalation.category_id, question: escalation.question });
      if (!contact) return;
      await assign(tx, escalation, contact, { method: "AUTO", byName: "System (least workload)", reason: "A responsible person became available" });
      await tx.query(sendAgainSql, freshLink(id));
      given = true;
    });
    if (given) {
      assigned += 1;
      await deliverEscalation(id).catch((err) => console.error("[Assistant] Delivery failed:", err.message));
    }
  }
  return assigned;
};

export const escalationsService = {
  async list(institutionId: string, filters: { status?: string; stage?: string; categoryId?: string; userId?: string } = {}) {
    const status = filters.status && filters.status !== "ALL" ? filters.status : null;
    const { rows } = await postgresService.query(
      `${ESCALATION_SELECT} WHERE e.institution_id = $1 AND ($2::text IS NULL OR e.status = $2) AND ($3::text IS NULL OR e.category_id = $3)
         AND ($4::text IS NULL OR c.user_id = $4) ORDER BY e.created_at DESC LIMIT 500`,
      [institutionId, status, filters.categoryId || null, filters.userId || null]
    );
    const list = rows.map(escalationFromRow);
    return filters.stage ? list.filter((item: { stage: string }) => item.stage === filters.stage) : list;
  },

  async get(institutionId: string, id: string) {
    const { rows } = await postgresService.query(`${ESCALATION_SELECT} WHERE e.institution_id = $1 AND e.id = $2`, [institutionId, id]);
    if (!rows[0]) fail(404, "Forwarded question not found.");
    return escalationFromRow(rows[0]);
  },

  // Questions now with the signed-in user: to answer, or answered and still editable before review.
  async assignedTo(institutionId: string, userId: string) {
    const { rows } = await postgresService.query(
      `${ESCALATION_SELECT} WHERE e.institution_id = $1 AND c.user_id = $2
         AND (e.status IN ('SENDING', 'SENT', 'FAILED', 'WAITING_ADMIN') OR (e.status = 'ANSWERED' AND r.status = 'PENDING'))
       ORDER BY e.due_at NULLS LAST, e.created_at DESC LIMIT 200`,
      [institutionId, userId]
    );
    return rows.map(escalationFromRow);
  },

  // One question for the person it is (or was) assigned to, with every answer version and comment.
  async assignedDetail(actor: Actor, id: string) {
    const { rows } = await postgresService.query(`${ESCALATION_SELECT} WHERE e.institution_id = $1 AND e.id = $2`, [actor.institutionId, id]);
    const row = rows[0];
    const involved = row && (row.contact_user_id === actor.userId
      || (await postgresService.query("SELECT 1 FROM ai_assignments WHERE escalation_id = $1 AND user_id = $2 LIMIT 1", [id, actor.userId])).rows[0]);
    if (!involved) fail(404, "This question is not assigned to you.");
    return { ...escalationFromRow(row), versions: await versionsOf(postgresService, id) };
  },

  // The assignee opens the question and starts working: the clock for "in progress" starts.
  async start(actor: Actor, id: string) {
    await inTx(async (tx) => {
      const row = (await tx.query(
        `SELECT e.*, c.user_id AS contact_user_id, a.started_at, a.ended_at AS assignment_ended_at FROM ai_escalations e
         LEFT JOIN ai_contacts c ON c.id = e.contact_id LEFT JOIN ai_assignments a ON a.id = e.assignment_id
         WHERE e.institution_id = $1 AND e.id = $2 FOR UPDATE OF e`, [actor.institutionId, id])).rows[0];
      if (!row || row.contact_user_id !== actor.userId) fail(404, "This question is not assigned to you.");
      if (!OPEN_STATUSES.includes(row.status)) fail(409, "This question is not waiting for your answer.");
      if (row.started_at && !row.assignment_ended_at) return;
      await tx.query("UPDATE ai_assignments SET started_at = clock_timestamp() WHERE id = $1 AND started_at IS NULL", [row.assignment_id]);
      await addEvent(tx, { escalationId: id, questionId: row.question_id, institutionId: row.institution_id, action: "WORK_STARTED",
        actorUserId: actor.userId, actorName: await nameOfUser(tx, actor.institutionId, actor.userId) || actor.email, stage: "IN_PROGRESS" });
    });
    return this.assignedDetail(actor, id);
  },

  // The person who answered changes their answer before it is reviewed: a new version.
  async editAnswer(actor: Actor, id: string, body: any) {
    const answer = answerText(body?.answer);
    let reviewId = "";
    let question = "";
    await inTx(async (tx) => {
      const row = (await tx.query(
        `SELECT e.*, q.question, r.id AS review_id, r.status AS review_status FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id
         LEFT JOIN ai_reviews r ON r.escalation_id = e.id WHERE e.institution_id = $1 AND e.id = $2 FOR UPDATE OF e`, [actor.institutionId, id])).rows[0];
      if (!row) fail(404, "Forwarded question not found.");
      const latest = (await tx.query("SELECT * FROM ai_answer_versions WHERE escalation_id = $1 ORDER BY version DESC LIMIT 1", [id])).rows[0];
      if (!latest || latest.submitted_by_user !== actor.userId) fail(403, "Only the person who submitted the answer can edit it.");
      if (row.status !== "ANSWERED" || row.review_status !== "PENDING") fail(409, "This answer has already been reviewed; it can no longer be edited.");
      const name = await nameOfUser(tx, actor.institutionId, actor.userId) || actor.email;
      const version = await addVersion(tx, row, { answer, userId: actor.userId, name, via: "PANEL" });
      await tx.query("UPDATE ai_escalations SET answer = $2, answered_at = NOW(), updated_at = NOW() WHERE id = $1", [id, answer]);
      await tx.query("UPDATE ai_reviews SET received_answer = $2, final_answer = $2, ai_draft = '' WHERE id = $1", [row.review_id, answer]);
      await addEvent(tx, { escalationId: id, questionId: row.question_id, institutionId: row.institution_id, action: "ANSWER_EDITED",
        actorUserId: actor.userId, actorName: name, version, stage: "SUBMITTED" });
      await audit(tx, actor, "assistant.escalation.edit_answer", "ai_escalation", id, `Edited a submitted answer (version ${version}).`);
      reviewId = row.review_id;
      question = row.question;
    });
    await addDraft(reviewId, question, answer);
    return this.assignedDetail(actor, id);
  },

  // An authorised person gives the question to someone else: a chosen person, or the
  // least-loaded eligible one other than the current person.
  async reassign(actor: Actor, id: string, body: any) {
    const reason = text(body?.reason, "Reason", 500);
    await inTx(async (tx) => {
      const escalation = (await tx.query(
        `SELECT e.*, q.question FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id WHERE e.institution_id = $1 AND e.id = $2 FOR UPDATE OF e`,
        [actor.institutionId, id])).rows[0];
      if (!escalation) fail(404, "Forwarded question not found.");
      if (!OPEN_STATUSES.includes(escalation.status)) fail(409, "This question has already been answered or closed.");
      let contact: any = null;
      if (body?.auto === true) {
        contact = await chooseResponsible(tx, actor.institutionId, { categoryId: escalation.category_id, question: escalation.question,
          exclude: escalation.contact_id ? [escalation.contact_id] : [] });
        if (!contact) fail(409, "Nobody else can take this question now (leave, workload limit or permission).");
      } else {
        const contactId = text(body?.contactId, "Responsible person", 64) || escalation.contact_id;
        if (!contactId) fail(400, "Pick a responsible person to send this question to.");
        contact = (await candidatesOf(tx, actor.institutionId, escalation.category_id)).find((item) => item.id === contactId);
        if (!contact) fail(400, "Pick an active responsible person.");
        const problem = await eligibility(actor.institutionId, contact);
        if (problem) fail(400, problem);
      }
      const name = await nameOfUser(tx, actor.institutionId, actor.userId) || actor.email;
      await assign(tx, escalation, contact, { method: "MANUAL", byUserId: actor.userId, byName: name, reason: reason || (contact.id === escalation.contact_id ? "Sent again" : "") });
      await tx.query(sendAgainSql, freshLink(id));
      await audit(tx, actor, "assistant.escalation.reassign", "ai_escalation", id, `Gave the question to ${contact.name}.${reason ? ` ${reason}` : ""}`);
    });
    await deliverEscalation(id);
    return this.get(actor.institutionId, id);
  },

  // An admin, or the person it was forwarded to, records the answer (for example one given by phone).
  async answerInPanel(actor: Actor, id: string, body: any, canManage: boolean) {
    const answer = answerText(body?.answer);
    let reviewId = "";
    let question = "";
    await inTx(async (tx) => {
      const escalation = (await tx.query(
        `SELECT e.*, q.question, c.user_id AS contact_user_id FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id
         LEFT JOIN ai_contacts c ON c.id = e.contact_id WHERE e.institution_id = $1 AND e.id = $2 FOR UPDATE OF e`,
        [actor.institutionId, id]
      )).rows[0];
      if (!escalation) fail(404, "Forwarded question not found.");
      if (!canManage && escalation.contact_user_id !== actor.userId) fail(403, "This question was not forwarded to you.");
      const answeredBy = text(body?.answeredBy, "Answered by", 150) || await nameOfUser(tx, actor.institutionId, actor.userId) || actor.email;
      question = escalation.question;
      reviewId = await recordAnswer(tx, escalation, answer, answeredBy, "PANEL", actor.userId);
      await audit(tx, actor, "assistant.escalation.answer", "ai_escalation", id, `Recorded an answer from ${answeredBy} for review.`);
    });
    await addDraft(reviewId, question, answer);
    return this.get(actor.institutionId, id);
  },

  // Send again to the same person, or to another: both are assignments on the timeline.
  async resend(actor: Actor, id: string, body: any) {
    return this.reassign(actor, id, { contactId: body?.contactId, reason: body?.reason });
  },

  async close(actor: Actor, id: string, body: any) {
    const note = text(body?.note, "Reason", 500, true);
    await inTx(async (tx) => {
      const escalation = (await tx.query("SELECT status FROM ai_escalations WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!escalation) fail(404, "Forwarded question not found.");
      if (["ANSWERED", "CLOSED"].includes(escalation.status)) fail(409, "This question has already been answered or closed.");
      await tx.query(
        "UPDATE ai_escalations SET status = 'CLOSED', closed_note = $2, next_attempt_at = NULL, reply_token_hash = NULL, updated_at = NOW() WHERE id = $1",
        [id, note]
      );
      await tx.query("UPDATE ai_assignments SET ended_at = clock_timestamp(), end_reason = 'CLOSED' WHERE escalation_id = $1 AND ended_at IS NULL", [id]);
      const row = (await tx.query("SELECT question_id, institution_id FROM ai_escalations WHERE id = $1", [id])).rows[0];
      await addEvent(tx, { escalationId: id, questionId: row.question_id, institutionId: row.institution_id, action: "CLOSED",
        actorUserId: actor.userId, actorName: await nameOfUser(tx, actor.institutionId, actor.userId) || actor.email, comment: note, stage: "CLOSED" });
      await audit(tx, actor, "assistant.escalation.close", "ai_escalation", id, `Closed without an answer. ${note}`);
    });
    return this.get(actor.institutionId, id);
  },
};

// ---- The public reply page ---------------------------------------------------------

const byToken = async (db: PoolClient | typeof postgresService, token: string, lock = false) => {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) fail(404, "This link is not valid.");
  const row = (await db.query(
    `SELECT e.*, q.question, q.created_at AS asked_at, t.name AS institution FROM ai_escalations e JOIN ai_questions q ON q.id = e.question_id
     JOIN erp_tenants t ON t.id = e.institution_id WHERE e.reply_token_hash = $1 ${lock ? "FOR UPDATE OF e" : ""}`,
    [hashOf(token)]
  )).rows[0];
  if (!row) fail(404, "This link is not valid or the question was already answered.");
  if (row.token_expires_at && new Date(row.token_expires_at).getTime() < Date.now()) fail(410, "This link has expired. Ask the institution to send the question again.");
  return row;
};

export const publicReplyService = {
  async view(token: string) {
    const row = await byToken(postgresService, token);
    const versions = await versionsOf(postgresService, row.id);
    const returned = [...versions].reverse().find((item) => item.decision === "CORRECTION");
    return { institution: row.institution, question: row.question, askedAt: toIso(row.asked_at), contactName: row.contact_name, status: row.status,
      correctionComment: returned?.comment || "", previousAnswer: returned?.answer || "" };
  },

  async answer(token: string, body: any) {
    const answer = answerText(body?.answer);
    let reviewId = "";
    let question = "";
    await inTx(async (tx) => {
      const row = await byToken(tx, token, true);
      question = row.question;
      const answeredBy = text(body?.name, "Your name", 150) || row.contact_name || "Responsible person";
      reviewId = await recordAnswer(tx, row, answer, answeredBy, "LINK");
      await audit(tx, { institutionId: row.institution_id, userId: "", email: answeredBy }, "assistant.escalation.answer", "ai_escalation", row.id,
        `${answeredBy} answered a forwarded question through the private link. Waiting for admin review.`);
    });
    await addDraft(reviewId, question, answer);
    return { received: true };
  },
};
