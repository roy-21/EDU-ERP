import { postgresService } from "../../database/postgres";
import { toIso } from "../hostel/hostel.common";
import { Actor, usersWithPermission } from "../identity/identity.service";
import { FlowGroup, flowsService, gateFor } from "../applications/applications.service";
import { workflowsService } from "./definitions.service";

// The workflow dashboard: how many requests are moving, what is late, what nobody can act on, and
// where requests wait longest. It shows references, kinds and steps only. What a request says, and
// who sent it, stays on the request itself, where the people allowed to see it can open it.

const DAYS = 90;
const round = (value: unknown) => (value === null || value === undefined ? null : Math.round(Number(value) * 10) / 10);

const labelsOf = async (institutionId: string) => {
  const custom = await workflowsService.list(institutionId);
  return {
    custom,
    labels: new Map<string, string>([...flowsService.types().map((type) => [type.id, type.label] as [string, string]), ...custom.map((item: any) => [item.type, item.name] as [string, string])]),
  };
};

export const workflowOverview = {
  async get(institutionId: string) {
    const [counts, kinds, waiting, slow, months, { labels, custom }, rules] = await Promise.all([
      postgresService.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'IN_PROGRESS')::int AS open,
           COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '30 days')::int AS sent,
           COUNT(*) FILTER (WHERE status = 'APPROVED' AND decided_at > NOW() - INTERVAL '30 days')::int AS approved,
           COUNT(*) FILTER (WHERE status = 'REJECTED' AND decided_at > NOW() - INTERVAL '30 days')::int AS rejected,
           AVG(EXTRACT(EPOCH FROM decided_at - created_at) / 3600) FILTER (WHERE status IN ('APPROVED', 'REJECTED') AND decided_at > NOW() - INTERVAL '30 days') AS hours
         FROM app_applications WHERE institution_id = $1`, [institutionId]),
      postgresService.query(
        `SELECT a.application_type AS type, MAX(a.type_label) AS label, COUNT(*) FILTER (WHERE a.status = 'IN_PROGRESS')::int AS open,
           COUNT(*) FILTER (WHERE a.status = 'APPROVED')::int AS approved, COUNT(*) FILTER (WHERE a.status = 'REJECTED')::int AS rejected,
           AVG(EXTRACT(EPOCH FROM a.decided_at - a.created_at) / 3600) FILTER (WHERE a.status IN ('APPROVED', 'REJECTED')) AS hours
         FROM app_applications a WHERE a.institution_id = $1 AND (a.status = 'IN_PROGRESS' OR a.created_at > NOW() - $2 * INTERVAL '1 day') GROUP BY a.application_type ORDER BY open DESC, approved DESC`,
        [institutionId, DAYS]),
      postgresService.query(
        `SELECT s.id, s.label, s.kind, s.target_type, s.target, s.target_name, s.requested_at, s.due_at, s.reminders, a.id AS application_id, a.reference_no, a.application_type, a.type_label, a.applicant_user_id,
           CASE s.target_type WHEN 'USER' THEN EXISTS (SELECT 1 FROM erp_users u WHERE u.id = s.target AND u.status = 'ACTIVE' AND u.id <> a.applicant_user_id)
             WHEN 'ROLE' THEN EXISTS (SELECT 1 FROM erp_users u WHERE u.institution_id = s.institution_id AND u.role = s.target AND u.status = 'ACTIVE' AND u.id <> a.applicant_user_id) END AS someone
         FROM app_steps s JOIN app_applications a ON a.id = s.application_id
         WHERE s.institution_id = $1 AND s.status = 'PENDING' AND a.status = 'IN_PROGRESS' ORDER BY s.requested_at`, [institutionId]),
      postgresService.query(
        `SELECT a.application_type AS type, MAX(a.type_label) AS type_label, s.label, COUNT(*)::int AS times, AVG(EXTRACT(EPOCH FROM s.acted_at - s.requested_at) / 3600) AS hours,
           MAX(EXTRACT(EPOCH FROM s.acted_at - s.requested_at) / 3600) AS longest
         FROM app_steps s JOIN app_applications a ON a.id = s.application_id
         WHERE s.institution_id = $1 AND s.acted_at > NOW() - $2 * INTERVAL '1 day' AND s.requested_at IS NOT NULL AND s.status IN ('SIGNED', 'APPROVED', 'REJECTED', 'DECLINED')
         GROUP BY a.application_type, s.label ORDER BY hours DESC LIMIT 8`, [institutionId, DAYS]),
      postgresService.query(
        `SELECT to_char(w, 'YYYY-MM-DD') AS week, (SELECT COUNT(*)::int FROM app_applications a WHERE a.institution_id = $1 AND (a.created_at AT TIME ZONE 'Asia/Dhaka') >= w AND (a.created_at AT TIME ZONE 'Asia/Dhaka') < w + INTERVAL '7 days') AS sent,
           (SELECT COUNT(*)::int FROM app_applications a WHERE a.institution_id = $1 AND a.status IN ('APPROVED', 'REJECTED') AND (a.decided_at AT TIME ZONE 'Asia/Dhaka') >= w AND (a.decided_at AT TIME ZONE 'Asia/Dhaka') < w + INTERVAL '7 days') AS decided
         FROM generate_series(date_trunc('week', NOW() AT TIME ZONE 'Asia/Dhaka') - INTERVAL '11 weeks', date_trunc('week', NOW() AT TIME ZONE 'Asia/Dhaka'), INTERVAL '1 week') w`, [institutionId]),
      labelsOf(institutionId),
      postgresService.query("SELECT COUNT(*) FILTER (WHERE is_active)::int AS active, COUNT(*)::int AS total FROM wf_rules WHERE institution_id = $1", [institutionId]),
    ]);
    const holders = new Map<string, string[]>();
    for (const row of waiting.rows) {
      if (row.target_type === "PERMISSION" && !holders.has(row.target)) holders.set(row.target, (await usersWithPermission(institutionId, row.target)).map((person) => person.userId));
    }
    const steps = waiting.rows.map((row: any) => ({
      id: row.id, applicationId: row.application_id, referenceNo: row.reference_no, kind: labels.get(row.application_type) || row.type_label || "Request", step: row.label,
      waitingFor: row.target_name, since: toIso(row.requested_at), dueAt: toIso(row.due_at), late: Boolean(row.due_at && new Date(row.due_at).getTime() <= Date.now()), reminders: row.reminders,
      stuck: row.target_type === "PERMISSION" ? !holders.get(row.target)!.some((id) => id !== row.applicant_user_id) : !row.someone,
    }));
    const c = counts.rows[0];
    return {
      open: c.open, late: steps.filter((step: any) => step.late).length, stuck: steps.filter((step: any) => step.stuck).length,
      last30: { sent: c.sent, approved: c.approved, rejected: c.rejected, hoursToDecide: round(c.hours) },
      kinds: kinds.rows.map((row: any) => ({ type: row.type, label: labels.get(row.type) || row.label || "Request", open: row.open, approved: row.approved, rejected: row.rejected, hoursToDecide: round(row.hours) })),
      // Stuck first, then late, then the longest waiting.
      waiting: steps.sort((a: any, b: any) => Number(b.stuck) - Number(a.stuck) || Number(b.late) - Number(a.late)).slice(0, 25), waitingTotal: steps.length,
      slowest: slow.rows.map((row: any) => ({ kind: labels.get(row.type) || row.type_label || "Request", step: row.label, times: row.times, hours: round(row.hours), longest: round(row.longest) })),
      weeks: months.rows, days: DAYS,
      workflows: { active: custom.filter((item: any) => item.status === "ACTIVE").length, total: custom.length }, rules: rules.rows[0],
    };
  },

  // One page of the menu (leave, certificate, admission, payment or everything else): the built-in
  // kinds with their flows in a line, and the institution's own workflows of that kind.
  async group(actor: Actor, group: FlowGroup) {
    const institutionId = actor.institutionId;
    const [flows, counts, custom] = await Promise.all([
      postgresService.query("SELECT * FROM app_flows WHERE institution_id = $1", [institutionId]),
      postgresService.query("SELECT application_type AS type, COUNT(*) FILTER (WHERE status = 'IN_PROGRESS')::int AS open, COUNT(*)::int AS total FROM app_applications WHERE institution_id = $1 GROUP BY application_type", [institutionId]),
      workflowsService.list(institutionId, group),
    ]);
    const flowOf = new Map<string, any>(flows.rows.map((row: any) => [row.application_type, row]));
    const countOf = new Map<string, any>(counts.rows.map((row: any) => [row.type, row]));
    const builtIn = await Promise.all(flowsService.types().filter((type) => type.group === group).map(async (type) => ({
      type: type.id, label: type.label, decisionLabel: type.decisionLabel, canEdit: flowsService.canManage(actor, type.id),
      steps: (flowOf.get(type.id)?.steps || []).map((step: any) => ({ label: step.label, when: step.when?.label || "", dueHours: step.dueHours || null })),
      gate: type.gate ? { label: type.gate.label, ...(await gateFor(postgresService, institutionId, type.id)) } : null,
      open: countOf.get(type.id)?.open || 0, total: countOf.get(type.id)?.total || 0,
    })));
    return { builtIn, custom };
  },
};
