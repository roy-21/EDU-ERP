import { registerJob, runTracked } from "../monitoring/recorder";
import { postgresService } from "../../database/postgres";
import { newId } from "../hostel/hostel.common";
import { isSmtpConfigured, renderEmailHtml, sendSmtpMail } from "../hostel/hostel-email.service";
import { usersWithPermission } from "../identity/identity.service";
import { NewNotice, notificationService } from "../notifications/notifications.service";
import { stepRef } from "./applications.service";

// Email and SMS for Application Management: whoever a step now waits for hears about it (the named
// person, everyone with the role, or the people holding the decision permission), and the
// applicant hears the decision. A background job claims what is due, so a restart or a second
// API instance never sends the same email twice. Nothing is queued up while email is not
// configured: those steps are marked as handled, so turning email on later sends no backlog.

const BATCH = 20;
const MAX_PEOPLE = 10;
// Reserved domains never deliver; test accounts use them. The demo accounts' institution.edu is not ours, so
// nothing is ever sent there.
const UNDELIVERABLE = /@(example\.(com|org|net)|([^@]*\.)?institution\.edu|[^@]*\.(test|invalid|localhost|example))$/i;

export const notifyHealth = { lastRunAt: null as string | null, sent: 0, failed: 0, smsSent: 0, smsFailed: 0, lastError: "" };

type Person = { id: string; email: string; name: string; phone: string };

// SMS goes through the same HTTP gateway as hostel SMS (SMS_API_URL, or HOSTEL_SMS_API_URL).
const smsProvider = () => {
  const url = process.env.SMS_API_URL || process.env.HOSTEL_SMS_API_URL || "";
  if (!url) return null;
  return { url, key: process.env.SMS_API_KEY || process.env.HOSTEL_SMS_API_KEY || "", from: process.env.SMS_FROM || process.env.HOSTEL_SMS_FROM || "" };
};
export const isSmsConfigured = () => smsProvider() !== null;

const phoneOf = (raw: string) => {
  const digits = String(raw || "").replace(/[^\d+]/g, "");
  return /^\+?\d{10,15}$/.test(digits) ? digits : "";
};

// EMAIL_ALLOW_RESERVED lets tests send to reserved addresses through a local fake mail server.
export const isDeliverableEmail = (email: string) => Boolean(email) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  && (process.env.EMAIL_ALLOW_RESERVED === "true" || !UNDELIVERABLE.test(email));
const deliverable = (person: Person) => isDeliverableEmail(person.email);

const appUrl = () => (process.env.APP_PUBLIC_URL || "").replace(/\/$/, "");

// The people a step waits for, at most MAX_PEOPLE, never the applicant.
export const peopleFor = async (step: any): Promise<Person[]> => {
  const params = [step.institution_id, step.applicant_user_id];
  let rows: any[] = [];
  if (step.target_type === "USER") {
    rows = (await postgresService.query(
      "SELECT id, email, full_name, phone FROM erp_users WHERE institution_id = $1 AND id = $3 AND id <> $2 AND status = 'ACTIVE'", [...params, step.target])).rows;
  } else if (step.target_type === "ROLE") {
    rows = (await postgresService.query(
      "SELECT id, email, full_name, phone FROM erp_users WHERE institution_id = $1 AND role = $3 AND id <> $2 AND status = 'ACTIVE' ORDER BY full_name LIMIT $4",
      [...params, step.target, MAX_PEOPLE])).rows;
  } else {
    const holders = (await usersWithPermission(step.institution_id, step.target)).map((person) => person.userId).filter((id) => id !== step.applicant_user_id);
    rows = (await postgresService.query("SELECT id, email, full_name, phone FROM erp_users WHERE id = ANY($1) ORDER BY full_name LIMIT $2", [holders, MAX_PEOPLE])).rows;
  }
  return rows.map((row) => ({ id: row.id, email: row.email || "", name: row.full_name || "", phone: phoneOf(row.phone) }));
};

const send = async (institutionId: string, person: Person, subject: string, content: Parameters<typeof renderEmailHtml>[0], kind = "APPLICATION", sentBy = "Application Management") => {
  let status = "SENT";
  let reason = "";
  try {
    const text = [content.body, "", ...content.rows.map(([label, value]) => `${label}: ${value}`), ...(content.actionUrl ? ["", content.actionUrl] : [])].join("\n");
    await sendSmtpMail({ brand: content.brand, to: person.email, subject, text, html: renderEmailHtml(content) });
    notifyHealth.sent += 1;
  } catch (err: any) {
    status = "FAILED";
    reason = String(err?.message || "Sending failed.");
    notifyHealth.failed += 1;
    notifyHealth.lastError = reason.slice(0, 300);
  }
  await postgresService.query(
    "INSERT INTO erp_email_log (id, institution_id, user_id, kind, recipient, status, error, sent_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    [newId(), institutionId, person.id, kind, person.email.slice(0, 255), status, reason.slice(0, 500), sentBy]);
};

// One SMS through the gateway; throws when the gateway did not take it.
export const postSms = async (to: string, text: string, reference: string) => {
  const provider = smsProvider();
  if (!provider) throw new Error("SMS is not set up on the server.");
  const response = await fetch(provider.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(provider.key ? { Authorization: `Bearer ${provider.key}` } : {}) },
    body: JSON.stringify({ channel: "SMS", to, from: provider.from, text: text.slice(0, 300), reference }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`The SMS gateway answered HTTP ${response.status}.`);
};

const sendSms = async (institutionId: string, person: Person, text: string, reference: string, kind = "APPLICATION_SMS", sentBy = "Application Management") => {
  if (!smsProvider() || !person.phone) return;
  let status = "SENT";
  let reason = "";
  try {
    await postSms(person.phone, text, reference);
    notifyHealth.smsSent += 1;
  } catch (err: any) {
    status = "FAILED";
    reason = String(err?.message || "Sending failed.");
    notifyHealth.smsFailed += 1;
    notifyHealth.lastError = reason.slice(0, 300);
  }
  await postgresService.query(
    "INSERT INTO erp_email_log (id, institution_id, user_id, kind, recipient, status, error, sent_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    [newId(), institutionId, person.id, kind, person.phone, status, reason.slice(0, 500), sentBy]);
};

// For other modules: one message to one person, by email (when set up and deliverable) and SMS
// (when a gateway is set up and the person has a phone). Each try is logged in erp_email_log.
export type Recipient = Person;
export const recipientsByUserIds = async (institutionId: string, userIds: string[]): Promise<Person[]> =>
  userIds.length ? (await postgresService.query(
    "SELECT id, email, full_name, phone FROM erp_users WHERE institution_id = $1 AND id = ANY($2) AND status = 'ACTIVE'", [institutionId, userIds])).rows
    .map((row: any) => ({ id: row.id, email: row.email || "", name: row.full_name || "", phone: phoneOf(row.phone) })) : [];
export const deliverMessage = async (institutionId: string, person: Person, message: {
  kind: string; sentBy: string; subject: string; brand: string; title: string; body: string; rows?: [string, string][]; path?: string; sms?: string;
}) => {
  const link = appUrl() && message.path ? `${appUrl()}${message.path}` : undefined;
  if (message.sms) await sendSms(institutionId, person, `${message.sms}${link ? ` ${link}` : ""}`, message.kind, `${message.kind}_SMS`, message.sentBy);
  if (isSmtpConfigured() && deliverable(person)) {
    await send(institutionId, person, message.subject, { brand: message.brand, title: message.title, body: message.body, rows: message.rows || [], actionUrl: link, actionLabel: "Open" }, message.kind, message.sentBy);
  }
};

const WAITING_FOR: Record<string, string> = { SIGNATURE: "your signature", APPROVAL: "your approval", DECISION: "a decision" };

// The bell inside CERIMS, which works without email. A failure here never stops the emails.
const ring = async (notices: NewNotice[]) => {
  await notificationService.send(notices).catch((err: any) => {
    notifyHealth.lastError = String(err?.message || err).slice(0, 300);
  });
};

// Steps that started waiting since the last run.
const notifySteps = async (emailOn: boolean, institutionId: string | null) => {
  const { rows } = await postgresService.query(
    `UPDATE app_steps s SET notified_at = NOW()
     FROM app_applications a, erp_tenants t
     WHERE s.id IN (SELECT x.id FROM app_steps x WHERE x.status = 'PENDING' AND x.notified_at IS NULL AND ($1::text IS NULL OR x.institution_id = $1) ORDER BY x.requested_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
       AND a.id = s.application_id AND t.id = a.institution_id
     RETURNING s.id, s.kind, s.label, s.target_type, s.target, s.note, s.reminders, a.id AS application_id, a.institution_id, a.reference_no, a.title, a.summary,
       a.applicant_name, a.applicant_user_id, a.status AS application_status, t.name AS brand`, [institutionId]);
  for (const step of rows) {
    if (step.application_status !== "IN_PROGRESS") continue;
    const link = appUrl() ? `${appUrl()}/admin/application/${step.application_id}` : undefined;
    const people = await peopleFor(step);
    const again = step.reminders > 0 ? `Reminder ${step.reminders}: ` : "";
    await ring(people.map((person) => ({
      institutionId: step.institution_id, userId: person.id, kind: "APPLICATION", title: `${again}${step.reference_no} is waiting for ${WAITING_FOR[step.kind] || "you"}`,
      body: `${step.applicant_name}: ${step.title}. Step: ${step.label}.${again ? ` ${again.replace(": ", "")} of a late answer.` : ""}`.slice(0, 500),
      link: `/admin/application/${step.application_id}`, refKey: stepRef(step.id),
    })));
    for (const person of people) {
      await sendSms(step.institution_id, person, `${again}${step.reference_no} is waiting for ${WAITING_FOR[step.kind] || "you"}: ${step.title}.${link ? ` ${link}` : ""}`, step.id);
    }
    if (!emailOn) continue;
    for (const person of people.filter(deliverable)) {
      await send(step.institution_id, person, `${again}${step.reference_no}: waiting for ${WAITING_FOR[step.kind] || "you"}`, {
        brand: step.brand || "CERIMS",
        title: `${step.reference_no} is waiting for ${WAITING_FOR[step.kind] || "you"}`,
        body: `Hello ${person.name || ""},\n\n${step.applicant_name} applied: ${step.title}. The step "${step.label}" is now waiting for ${step.target_type === "USER" ? "you" : "you or a colleague"}.${step.note ? `\n\nMessage: ${step.note}` : ""}`,
        rows: [["Reference", step.reference_no], ["Applicant", step.applicant_name], ["Application", step.title], ["Summary", String(step.summary || "").slice(0, 300)]],
        actionUrl: link,
        actionLabel: "Open the application",
      });
    }
  }
  return rows.length;
};

// Decided applications: the applicant hears the outcome.
const notifyApplicants = async (emailOn: boolean, institutionId: string | null) => {
  const { rows } = await postgresService.query(
    `UPDATE app_applications a SET applicant_notified_at = NOW()
     FROM erp_tenants t
     WHERE a.id IN (SELECT x.id FROM app_applications x WHERE x.status IN ('APPROVED', 'REJECTED') AND x.applicant_notified_at IS NULL AND ($1::text IS NULL OR x.institution_id = $1) LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
       AND t.id = a.institution_id
     RETURNING a.id, a.institution_id, a.reference_no, a.title, a.status, a.decided_by, a.decision_note, a.applicant_user_id, t.name AS brand`, [institutionId]);
  for (const application of rows) {
    const user = (await postgresService.query("SELECT id, email, full_name, role, phone FROM erp_users WHERE institution_id = $1 AND id = $2 AND status = 'ACTIVE'",
      [application.institution_id, application.applicant_user_id])).rows[0];
    if (!user) continue;
    const person = { id: user.id, email: user.email || "", name: user.full_name || "", phone: phoneOf(user.phone) };
    const approved = application.status === "APPROVED";
    const page = ["STUDENT", "GUARDIAN"].includes(user.role) ? "/portal" : `/admin/application/${application.id}`;
    await ring([{
      institutionId: application.institution_id, userId: user.id, kind: "APPLICATION", title: `${application.reference_no} was ${approved ? "approved" : "rejected"}`,
      body: `${application.title}${application.decision_note ? `: ${application.decision_note}` : ""}`.slice(0, 500), link: page, refKey: `app-decided:${application.id}`,
    }]);
    await sendSms(application.institution_id, person, `${application.reference_no} (${application.title}) was ${approved ? "approved" : "rejected"}.${application.decision_note ? ` ${application.decision_note}` : ""}`, application.id);
    if (!emailOn || !deliverable(person)) continue;
    await send(application.institution_id, person, `${application.reference_no}: ${approved ? "approved" : "rejected"}`, {
      brand: application.brand || "CERIMS",
      title: `Your application was ${approved ? "approved" : "rejected"}`,
      body: `Hello ${person.name},\n\n${application.title} (${application.reference_no}) was ${approved ? "approved" : "rejected"} by ${application.decided_by}.`,
      rows: [["Reference", application.reference_no], ["Decision", approved ? "Approved" : "Rejected"], ...(application.decision_note ? [["Comment", application.decision_note] as [string, string]] : [])],
      actionUrl: appUrl() ? `${appUrl()}${page}` : undefined,
      actionLabel: "Open",
    });
  }
  return rows.length;
};

// institutionId limits a run to one institution (tests use it).
export const notifyApplications = async (institutionId: string | null = null) => {
  notifyHealth.lastRunAt = new Date().toISOString();
  const emailOn = isSmtpConfigured();
  // Nothing to send through: still mark what is due, so turning a channel on later sends no backlog.
  let handled = 0;
  for (let index = 0; index < 5; index += 1) {
    const count = (await notifySteps(emailOn, institutionId)) + (await notifyApplicants(emailOn, institutionId));
    handled += count;
    if (count === 0) break;
  }
  return handled;
};

export const startApplicationsScheduler = (): void => {
  const seconds = Number(process.env.APPLICATION_NOTIFY_SECONDS) || 30;
  registerJob("application-notices", "Applications: emails to signers and applicants", seconds);
  const tick = async () => {
    if (!postgresService.isLive()) return;
    try {
      await runTracked("application-notices", () => notifyApplications());
    } catch (err: any) {
      notifyHealth.lastError = String(err?.message || err).slice(0, 300);
      console.error("[Application Notifications]", err?.message);
    }
  };
  setTimeout(tick, 8_000).unref();
  setInterval(tick, seconds * 1000).unref();
  console.log(`[Application Notifications] Signers and applicants are emailed${isSmsConfigured() ? " and sent an SMS" : ""} every ${seconds}s.`);
};
