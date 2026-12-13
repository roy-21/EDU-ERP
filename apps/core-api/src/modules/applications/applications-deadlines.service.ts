import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { inTx } from "../academics/academics.common";
import { usersWithPermission } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";
import { advance, logEvent, stepRef } from "./applications.service";

// Time limits of steps. When the person a step waits for does not answer in time, the flow does
// what the institution chose: remind them, tell someone else, give the step to someone else, or
// go on without it. A decision is never made by the clock: it can only be reminded about, told
// about or moved. Each late step is claimed in its own transaction, so two servers never do it twice.

const BATCH = 25;
const REMIND_EVERY_HOURS = 24;
const MAX_REMINDERS = 3;
const ENGINE = { name: "Workflow" };

const hours = (value: number) => (value % 24 === 0 ? `${value / 24} day${value === 24 ? "" : "s"}` : `${value} hour${value === 1 ? "" : "s"}`);

// Whether there is anyone, other than the applicant, who could act on it now.
const someoneCanAct = async (tx: PoolClient, institutionId: string, targetType: string, target: string, applicant: string) => {
  if (targetType === "USER") return Boolean((await tx.query("SELECT 1 FROM erp_users WHERE institution_id = $1 AND id = $2 AND id <> $3 AND status = 'ACTIVE'", [institutionId, target, applicant])).rows[0]);
  if (targetType === "ROLE") return Boolean((await tx.query("SELECT 1 FROM erp_users WHERE institution_id = $1 AND role = $2 AND id <> $3 AND status = 'ACTIVE' LIMIT 1", [institutionId, target, applicant])).rows[0]);
  return (await usersWithPermission(institutionId, target)).some((person) => person.userId !== applicant);
};

type Tell = { institutionId: string; targetType: string; target: string; applicant: string; title: string; body: string; link: string; refKey: string };
const tell = async (message: Tell) => {
  const { rows } = await postgresService.query(
    `SELECT id FROM erp_users WHERE institution_id = $1 AND status = 'ACTIVE' AND id <> $4 AND (($2 = 'USER' AND id = $3) OR ($2 = 'ROLE' AND role = $3)) LIMIT 10`,
    [message.institutionId, message.targetType, message.target, message.applicant]);
  await notificationService.send(rows.map((row: any) => ({
    institutionId: message.institutionId, userId: row.id, kind: "APPLICATION", title: message.title, body: message.body, link: message.link, refKey: message.refKey,
  })));
};

const handleLate = async (stepId: string): Promise<boolean> => {
  const after: { tell?: Tell; done?: string } = {};
  const handled = await inTx(async (tx) => {
    const found = (await tx.query("SELECT application_id FROM app_steps WHERE id = $1", [stepId])).rows[0];
    if (!found) return false;
    const application = (await tx.query("SELECT * FROM app_applications WHERE id = $1 FOR UPDATE SKIP LOCKED", [found.application_id])).rows[0];
    if (!application || application.status !== "IN_PROGRESS") return false;
    // Looked at again under the lock: it may have been signed or reminded about a moment ago.
    const step = (await tx.query(
      `SELECT * FROM app_steps WHERE id = $1 AND status = 'PENDING' AND ((overdue_at IS NULL AND due_at <= NOW()) OR next_reminder_at <= NOW()) FOR UPDATE`, [stepId])).rows[0];
    if (!step) return false;

    const remind = async () => {
      const again = step.reminders + 1;
      // The notice job sends it again to whoever the step waits for.
      await tx.query(
        `UPDATE app_steps SET overdue_at = COALESCE(overdue_at, NOW()), reminders = $2::int, notified_at = NULL,
           next_reminder_at = CASE WHEN $2::int < $3::int THEN NOW() + $4::int * INTERVAL '1 hour' END WHERE id = $1`, [step.id, again, MAX_REMINDERS, REMIND_EVERY_HOURS]);
      await logEvent(tx, application, "REMINDED", ENGINE, `${step.label}: reminder ${again} of ${MAX_REMINDERS} to ${step.target_name}`, step.id);
    };

    if (step.overdue_at) {
      await remind();
      return true;
    }
    await logEvent(tx, application, "OVERDUE", ENGINE, `${step.label}: no answer from ${step.target_name} within ${hours(step.due_hours)}`, step.id);

    if (step.on_overdue === "SKIP" && step.kind !== "DECISION") {
      await tx.query("UPDATE app_steps SET status = 'SKIPPED', overdue_at = NOW(), next_reminder_at = NULL, acted_by_name = 'Workflow', acted_at = clock_timestamp(), comment = $2 WHERE id = $1",
        [step.id, `No answer within ${hours(step.due_hours)}`]);
      await logEvent(tx, application, "SKIPPED", ENGINE, `${step.label}: no answer within ${hours(step.due_hours)}, so the flow went on as set`, step.id);
      await advance(tx, application.id);
      await tx.query("UPDATE app_applications SET updated_at = NOW() WHERE id = $1", [application.id]);
      after.done = step.id;
      return true;
    }
    const canMove = step.on_overdue === "ESCALATE" && step.overdue_target && step.target_type !== "PERMISSION"
      && await someoneCanAct(tx, application.institution_id, step.overdue_target_type, step.overdue_target, application.applicant_user_id);
    if (canMove) {
      // The next person gets the same time, and is only reminded if they are late too.
      await tx.query(
        `UPDATE app_steps SET target_type = overdue_target_type, target = overdue_target, target_name = overdue_target_name, on_overdue = 'REMIND', overdue_target_type = NULL,
           overdue_target = NULL, overdue_target_name = '', requested_at = clock_timestamp(), notified_at = NULL, reminders = 0, next_reminder_at = NULL, overdue_at = NULL,
           due_at = clock_timestamp() + due_hours * INTERVAL '1 hour' WHERE id = $1`, [step.id]);
      await logEvent(tx, application, "ESCALATED", ENGINE, `${step.label}: from ${step.target_name} to ${step.overdue_target_name}`, step.id);
      await tx.query("UPDATE app_applications SET updated_at = NOW() WHERE id = $1", [application.id]);
      after.done = step.id;
      return true;
    }
    if (step.on_overdue === "TELL" && step.overdue_target) {
      await logEvent(tx, application, "TOLD", ENGINE, `${step.overdue_target_name} was told that "${step.label}" is late`, step.id);
      after.tell = {
        institutionId: application.institution_id, targetType: step.overdue_target_type, target: step.overdue_target, applicant: application.applicant_user_id,
        title: `${application.reference_no} is late`, body: `"${step.label}" has waited more than ${hours(step.due_hours)} for ${step.target_name}.`,
        link: `/admin/application/${application.id}`, refKey: `app-late:${step.id}`,
      };
    }
    await remind();
    return true;
  });
  if (after.done) await notificationService.closeRef(stepRef(after.done));
  if (after.tell) await tell(after.tell);
  return handled;
};

// institutionId limits a run to one institution (tests use it).
export const handleLateSteps = async (institutionId: string | null = null): Promise<number> => {
  const { rows } = await postgresService.query(
    `SELECT s.id FROM app_steps s JOIN app_applications a ON a.id = s.application_id
     WHERE s.status = 'PENDING' AND a.status = 'IN_PROGRESS' AND ((s.overdue_at IS NULL AND s.due_at <= NOW()) OR s.next_reminder_at <= NOW())
       AND CASE WHEN $1::text IS NULL THEN s.institution_id NOT LIKE 'test-%' ELSE s.institution_id = $1 END
     ORDER BY s.due_at LIMIT ${BATCH}`, [institutionId]);
  let handled = 0;
  for (const row of rows) if (await handleLate(row.id)) handled += 1;
  return handled;
};
