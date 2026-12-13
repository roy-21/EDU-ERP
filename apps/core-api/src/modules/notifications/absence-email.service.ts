import { registerJob, runTracked } from "../monitoring/recorder";
import { postgresService } from "../../database/postgres";
import { newId } from "../hostel/hostel.common";
import { isPermanentMailFailure, isSmtpConfigured, renderEmailHtml, sendSmtpMail } from "../hostel/hostel-email.service";
import { isDeliverableEmail } from "../applications/applications-notify.service";

// Emails for absence notices. The in-app notice is instant; the email waits a short grace period
// (ABSENCE_EMAIL_DELAY_SECONDS, default 2 minutes) so a register fixed straight away sends nothing.
// Several absences of one child on one day go out as one email. A correction is emailed only if
// the absence email already went out. Rows are claimed with a lease (SENDING until email_due_at),
// so a restart or a second API instance never sends twice; a failed send is tried again later.

const BATCH = 100;
const LEASE_MINUTES = 10;
const MAX_ATTEMPTS = 3;

export const absenceEmailHealth = { lastRunAt: null as string | null, sent: 0, failed: 0, skipped: 0, lastError: "" };

export const absenceEmailDelaySeconds = () => {
  const value = Number(process.env.ABSENCE_EMAIL_DELAY_SECONDS);
  return Number.isFinite(value) && value >= 0 ? value : 120;
};

const appUrl = () => (process.env.APP_PUBLIC_URL || "").replace(/\/$/, "");

// Called by absence alerts once the in-app notices are saved.
export const queueAbsenceEmails = async (absentIds: string[], correctedIds: string[]) => {
  const delay = absenceEmailDelaySeconds();
  if (absentIds.length) {
    await postgresService.query(
      `UPDATE erp_user_notifications SET email_status = 'PENDING', email_attempts = 0, email_error = NULL,
         email_due_at = NOW() + make_interval(secs => $2::double precision) WHERE id = ANY($1)`, [absentIds, delay]);
  }
  if (correctedIds.length) {
    // Only a guardian who was emailed about the absence needs the correction; otherwise the
    // waiting absence email is simply cancelled.
    await postgresService.query(
      `UPDATE erp_user_notifications SET email_attempts = 0, email_error = NULL,
         email_status = CASE WHEN emailed_at IS NOT NULL THEN 'PENDING' ELSE 'SKIPPED' END,
         email_due_at = CASE WHEN emailed_at IS NOT NULL THEN NOW() + make_interval(secs => $2::double precision) ELSE email_due_at END
       WHERE id = ANY($1)`, [correctedIds, delay]);
  }
};

const finish = (ids: string[], status: string, error = "") =>
  postgresService.query(
    `UPDATE erp_user_notifications SET email_status = $2::varchar, email_error = NULLIF($3::varchar, ''),
       emailed_at = CASE WHEN $2::varchar = 'SENT' THEN NOW() ELSE emailed_at END
     WHERE id = ANY($1) AND email_status = 'SENDING'`, [ids, status, error.slice(0, 500)]);

const log = (institutionId: string, userId: string, recipient: string, status: string, error = "") =>
  postgresService.query(
    "INSERT INTO erp_email_log (id, institution_id, user_id, kind, recipient, status, error, sent_by) VALUES ($1, $2, $3, 'ABSENCE', $4, $5, $6, 'Attendance')",
    [newId(), institutionId, userId, recipient.slice(0, 255), status, error.slice(0, 500)]);

const period = (row: any) => `${row.data.courseTitle || "Class"} (period ${row.data.slot || "-"})`;

// One email for one guardian, one child, one day and one kind (absent or corrected).
const compose = (group: any[], person: { name: string }, brand: string) => {
  const first = group[0];
  const child = first.child_name || first.student_no;
  const day = first.data.heldOn;
  const link = appUrl() ? `${appUrl()}/portal?student=${encodeURIComponent(first.student_no)}` : undefined;
  if (first.kind === "ABSENT") {
    const classes = group.map(period);
    const subject = group.length === 1 ? `${child} was absent from ${first.data.courseTitle} on ${day}` : `${child} was absent from ${group.length} classes on ${day}`;
    return {
      subject,
      content: {
        brand, title: subject,
        body: `Hello ${person.name || "Guardian"},\n\n${child} was marked absent in ${classes.join(", ")} on ${day}.\n\nIf your child is unwell, you can apply for leave from the guardian portal. If you think this is a mistake, message the teacher from the portal.`,
        rows: [["Student", child], ["Student ID", first.student_no], ["Date", day], ["Absent in", classes.join(", ")]] as [string, string][],
        actionUrl: link, actionLabel: "Open the guardian portal",
      },
    };
  }
  const classes = group.map((row) => `${period(row)}: now ${String(row.data.status || "present").toLowerCase()}`);
  const subject = `Correction: ${child} was not absent on ${day}`;
  return {
    subject,
    content: {
      brand, title: subject,
      body: `Hello ${person.name || "Guardian"},\n\nWe emailed you that ${child} was absent. The register was corrected:\n${classes.join("\n")}\n\nSorry for the confusion.`,
      rows: [["Student", child], ["Student ID", first.student_no], ["Date", day]] as [string, string][],
      actionUrl: link, actionLabel: "Open the guardian portal",
    },
  };
};

// institutionId limits a run to one institution (tests use it); the scheduler leaves test institutions alone.
export const sendAbsenceEmails = async (institutionId: string | null = null) => {
  absenceEmailHealth.lastRunAt = new Date().toISOString();
  const { rows } = await postgresService.query(
    `UPDATE erp_user_notifications n SET email_status = 'SENDING', email_attempts = n.email_attempts + 1,
       email_due_at = NOW() + INTERVAL '${LEASE_MINUTES} minutes'
     FROM erp_users u, erp_tenants t
     WHERE n.id IN (SELECT x.id FROM erp_user_notifications x
                    WHERE x.email_status IN ('PENDING', 'SENDING') AND x.email_due_at <= NOW()
                      AND (($1::text IS NULL AND x.institution_id NOT LIKE 'test-%') OR x.institution_id = $1)
                    ORDER BY x.email_due_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
       AND u.id = n.user_id AND t.id = n.institution_id
     RETURNING n.id, n.institution_id, n.user_id, n.kind, n.student_no, n.data, n.email_attempts,
       u.email, u.full_name, u.status AS user_status, t.name AS brand,
       (SELECT full_name FROM acad_students s WHERE s.institution_id = n.institution_id AND LOWER(s.student_no) = LOWER(n.student_no) LIMIT 1) AS child_name,
       COALESCE((SELECT absence_email FROM erp_notification_prefs p WHERE p.user_id = n.user_id), TRUE) AS wants_email`, [institutionId]);
  if (rows.length === 0) return { sent: 0, failed: 0, skipped: 0 };

  const groups = new Map<string, any[]>();
  for (const row of rows) {
    const key = [row.user_id, String(row.student_no).toLowerCase(), row.data?.heldOn, row.kind].join("|");
    groups.set(key, [...(groups.get(key) || []), row]);
  }
  const counts = { sent: 0, failed: 0, skipped: 0 };
  for (const group of groups.values()) {
    const first = group[0];
    const ids = group.map((row) => row.id);
    const skip = !isSmtpConfigured() ? "Email is not set up."
      : first.user_status !== "ACTIVE" ? "The account is not active."
      : !first.wants_email ? "The guardian turned absence emails off."
      : !isDeliverableEmail(first.email || "") ? "No email address that can receive mail."
      : "";
    if (skip) {
      await finish(ids, "SKIPPED", skip);
      counts.skipped += 1;
      continue;
    }
    const { subject, content } = compose(group, { name: first.full_name }, first.brand || "CERIMS");
    // Only the send itself may fail here: once the mail server took it, it is never sent again.
    let failure: any = null;
    try {
      const text = [content.body, "", ...content.rows.map(([label, value]) => `${label}: ${value}`), ...(content.actionUrl ? ["", content.actionUrl] : [])].join("\n");
      await sendSmtpMail({ brand: content.brand, to: first.email, subject, text, html: renderEmailHtml(content) });
    } catch (err: any) {
      failure = err;
    }
    if (!failure) {
      await finish(ids, "SENT");
      await log(first.institution_id, first.user_id, first.email, "SENT");
      counts.sent += 1;
    } else {
      const err = failure;
      const reason = String(err?.message || "Sending failed.");
      absenceEmailHealth.lastError = reason.slice(0, 300);
      await log(first.institution_id, first.user_id, first.email, "FAILED", reason);
      counts.failed += 1;
      if (isPermanentMailFailure(err) || first.email_attempts >= MAX_ATTEMPTS) {
        await finish(ids, "FAILED", reason);
      } else {
        // Try again after a pause that grows with each attempt.
        await postgresService.query(
          `UPDATE erp_user_notifications SET email_status = 'PENDING', email_error = $2, email_due_at = NOW() + make_interval(mins => $3::int)
           WHERE id = ANY($1) AND email_status = 'SENDING'`, [ids, reason.slice(0, 500), 5 * first.email_attempts]);
      }
    }
  }
  absenceEmailHealth.sent += counts.sent;
  absenceEmailHealth.failed += counts.failed;
  absenceEmailHealth.skipped += counts.skipped;
  return counts;
};

export const startAbsenceEmailScheduler = (): void => {
  const seconds = Number(process.env.ABSENCE_EMAIL_SECONDS) || 30;
  registerJob("absence-emails", "Attendance: absence emails to guardians", seconds);
  const tick = async () => {
    if (!postgresService.isLive()) return;
    try {
      await runTracked("absence-emails", () => sendAbsenceEmails());
    } catch (err: any) {
      absenceEmailHealth.lastError = String(err?.message || err).slice(0, 300);
      console.error("[Absence Emails]", err?.message);
    }
  };
  setTimeout(tick, 10_000).unref();
  setInterval(tick, seconds * 1000).unref();
  console.log(`[Absence Emails] Guardians are emailed ${absenceEmailDelaySeconds()}s after an absence is marked (checked every ${seconds}s).`);
};
