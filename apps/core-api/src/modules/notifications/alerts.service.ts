import { postgresService } from "../../database/postgres";
import { fail, oneOf, todayBd, whole } from "../academics/academics.common";
import { indicatorsOf } from "../analytics/early-warning.service";
import { aiRequest, AiUnavailable } from "../classroom/classroom-ai.service";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit, entitledModules, usersWithPermission } from "../identity/identity.service";
import { registerJob, runTracked } from "../monitoring/recorder";
import { Channel, CHANNELS } from "./channels.service";
import { addMessage, sendSoon } from "./messages.service";

// Alerts the system raises by itself: once a day it looks at every student and tells the right people.
// A guardian hears about their own child only; a teacher and the office get one list, not one message
// for each student. The early-warning score is for staff and never goes to families.

type Alert = { label: string; unit: string; about: string; usual: number; min: number; max: number; tell: ("TEACHER" | "OFFICE" | "GUARDIAN")[]; needs: string };
export const ALERTS: Record<string, Alert> = {
  LOW_ATTENDANCE: { label: "Low attendance", unit: "%", about: "Attendance in the last 30 days is under", usual: 75, min: 10, max: 100, tell: ["TEACHER", "OFFICE", "GUARDIAN"], needs: "attendance" },
  ABSENT_STREAK: { label: "Absent in a row", unit: "classes", about: "Absent from this many classes one after the other", usual: 5, min: 2, max: 60, tell: ["TEACHER", "OFFICE", "GUARDIAN"], needs: "attendance" },
  MISSING_WORK: { label: "Work not handed in", unit: "assignments", about: "Assignments past their date and not handed in", usual: 3, min: 1, max: 50, tell: ["TEACHER", "OFFICE", "GUARDIAN"], needs: "lms" },
  HIGH_RISK: { label: "High early-warning score", unit: "", about: "The early-warning level of a student is high", usual: 0, min: 0, max: 0, tell: ["TEACHER", "OFFICE"], needs: "ai-analytics" },
};
const KINDS = Object.keys(ALERTS);

const hitOf = (kind: string, limit: number, figures: any, level?: string): string | null => {
  if (kind === "LOW_ATTENDANCE") return figures.attendance !== null && figures.attendance < limit ? `attendance ${figures.attendance}%` : null;
  if (kind === "ABSENT_STREAK") return figures.absenceStreak !== null && figures.absenceStreak >= limit ? `absent from ${figures.absenceStreak} classes in a row` : null;
  if (kind === "MISSING_WORK") return figures.missingWork !== null && figures.missingWork >= limit ? `${figures.missingWork} assignments not handed in` : null;
  return level === "HIGH" ? "high early-warning score" : null;
};

const runRule = async (institutionId: string, rule: any): Promise<number> => {
  const alert = ALERTS[rule.kind], modules = [...(await entitledModules(institutionId))];
  if (!modules.includes(alert.needs) || !modules.includes("notification")) return 0;
  const { rows: students } = await postgresService.query(
    `SELECT st.id, st.student_no, st.full_name, st.section_id, sec.name AS section_name, sec.term_no, p.term_label, p.code, u.id AS teacher_user FROM acad_students st JOIN acad_programs p ON p.id = st.program_id
     LEFT JOIN acad_sections sec ON sec.id = st.section_id LEFT JOIN acad_teachers t ON t.id = sec.class_teacher_id LEFT JOIN erp_users u ON u.institution_id = st.institution_id AND u.linked_type = 'TEACHER' AND LOWER(u.linked_id) = LOWER(t.employee_no) AND u.status = 'ACTIVE'
     WHERE st.institution_id = $1 AND st.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM ntf_alert_log l WHERE l.student_id = st.id AND l.kind = $2 AND l.created_at > NOW() - make_interval(days => $3)) ORDER BY p.code, sec.term_no, sec.name, st.full_name`, [institutionId, rule.kind, rule.quiet_days]);
  if (!students.length) return 0;
  const figures = await indicatorsOf(institutionId, students.map((row: any) => row.id), modules), levels = new Map<string, string>();
  if (rule.kind === "HIGH_RISK") {
    const scored: any = await aiRequest("/forecast/early-warning", { students: students.map((row: any) => ({ id: row.id, indicators: figures.get(row.id) })) }, 60_000);
    for (const item of scored.students) levels.set(item.id, item.level);
  }
  const hits = students.map((row: any) => ({ ...row, text: hitOf(rule.kind, Number(rule.threshold), figures.get(row.id), levels.get(row.id)) })).filter((row: any) => row.text);
  if (!hits.length) return 0;
  const channels = rule.channels as Channel[], tell = rule.tell as string[], by = "Automatic alert";
  const line = (row: any) => `${row.full_name} (${row.student_no}${row.section_id ? `, ${row.code} ${row.term_label} ${row.term_no} (${row.section_name})` : ""}): ${row.text}`;
  const list = (rows: any[]) => `${rows.slice(0, 40).map(line).join("\n")}${rows.length > 40 ? `\nand ${rows.length - 40} more` : ""}`;
  const title = (rows: any[]) => `${alert.label}: ${rows.length} student${rows.length === 1 ? "" : "s"}`;
  const lists = new Map<string, any[]>();
  if (tell.includes("TEACHER")) for (const row of hits) if (row.teacher_user) lists.set(row.teacher_user, [...(lists.get(row.teacher_user) || []), row]);
  // Someone in the office who is also a class teacher gets the whole list once.
  const office = tell.includes("OFFICE") ? (await usersWithPermission(institutionId, "ai-analytics.view_all")).map((item) => item.userId) : [];
  for (const userId of office) lists.delete(userId);
  const send = (userIds: string[], heading: string, body: string, link: string, label: string) => addMessage(postgresService, { institutionId, title: heading.slice(0, 150), body: body.slice(0, 4000), link, channels, audience: { userIds }, label, source: "ALERT", by });
  if (office.length) await send(office, title(hits), list(hits), "/admin/ai-analytics/risk-score", "Office");
  for (const [userId, rows] of lists) await send([userId], title(rows), list(rows), "/admin/ai-analytics/risk-score", "Class teacher");
  if (tell.includes("GUARDIAN")) for (const row of hits) {
    const { rows: guardians } = await postgresService.query("SELECT l.guardian_user_id FROM erp_guardian_links l JOIN erp_users u ON u.id = l.guardian_user_id AND u.status = 'ACTIVE' WHERE l.institution_id = $1 AND LOWER(l.student_id) = LOWER($2)", [institutionId, row.student_no]);
    if (guardians.length) await send(guardians.map((item: any) => item.guardian_user_id), `${row.full_name}: ${alert.label.toLowerCase()}`, `${row.full_name} has ${row.text}. Please talk with your child, and write to the class teacher if you need help or think this is a mistake.`, `/portal?student=${encodeURIComponent(row.student_no)}`, `Guardians of ${row.full_name}`.slice(0, 300));
  }
  for (const row of hits) await postgresService.query("INSERT INTO ntf_alert_log (id, institution_id, student_id, kind, detail) VALUES ($1, $2, $3, $4, $5)", [newId(), institutionId, row.id, rule.kind, row.text]);
  return hits.length;
};

// Each rule once a day, from eight in the morning. If the AI service is away, it is tried again at the next turn.
export const runAlerts = async (institutionId: string | null = null, now = false): Promise<number> => {
  const hour = new Date(Date.now() + 6 * 3_600_000).getUTCHours();
  if (!now && hour < 8) return 0;
  let found = 0;
  const { rows } = await postgresService.query(`SELECT r.* FROM ntf_alert_rules r JOIN erp_tenants t ON t.id = r.institution_id AND t.status = 'ACTIVE' WHERE r.is_on AND (($1::text IS NULL AND r.institution_id NOT LIKE 'test-%') OR r.institution_id = $1) AND ($2 OR r.last_run_on IS DISTINCT FROM $3::date)`, [institutionId, now, todayBd()]);
  for (const rule of rows) {
    // Whoever changes the day does the work, so two servers never send twice.
    const { rowCount } = await postgresService.query("UPDATE ntf_alert_rules SET last_run_on = $3, problem = '' WHERE institution_id = $1 AND kind = $2 AND ($4 OR last_run_on IS DISTINCT FROM $3::date)", [rule.institution_id, rule.kind, todayBd(), now]);
    if (!rowCount) continue;
    try {
      const hits = await runRule(rule.institution_id, rule);
      found += hits;
      await postgresService.query("UPDATE ntf_alert_rules SET last_found = $3 WHERE institution_id = $1 AND kind = $2", [rule.institution_id, rule.kind, hits]);
      if (hits) sendSoon(rule.institution_id);
    } catch (err: any) {
      const away = err instanceof AiUnavailable;
      if (!away) console.error("[Alerts]", err?.message);
      await postgresService.query("UPDATE ntf_alert_rules SET last_run_on = $3, problem = $4 WHERE institution_id = $1 AND kind = $2", [rule.institution_id, rule.kind, away ? null : todayBd(), away ? "The AI service did not answer. It is tried again soon." : "This alert could not be worked out because of a fault in the system."]);
    }
  }
  return found;
};

export const startAlertScheduler = () => {
  registerJob("student-alerts", "Notification Center: daily student alerts", 900);
  const tick = async () => {
    if (!postgresService.isLive()) return;
    await runTracked("student-alerts", () => runAlerts()).catch((err: any) => console.error("[Alerts]", err?.message));
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 900_000).unref();
};

export const alertsService = {
  async list(institutionId: string) {
    const { rows } = await postgresService.query("SELECT * FROM ntf_alert_rules WHERE institution_id = $1", [institutionId]), modules = await entitledModules(institutionId);
    const { rows: log } = await postgresService.query("SELECT l.kind, l.detail, l.created_at, st.full_name, st.student_no FROM ntf_alert_log l JOIN acad_students st ON st.id = l.student_id WHERE l.institution_id = $1 ORDER BY l.created_at DESC LIMIT 100", [institutionId]);
    return {
      rules: KINDS.map((kind) => {
        const row = rows.find((item: any) => item.kind === kind), alert = ALERTS[kind];
        return { kind, label: alert.label, about: alert.about, unit: alert.unit, min: alert.min, max: alert.max, canTell: alert.tell, hasModule: modules.has(alert.needs), isOn: row?.is_on || false, threshold: Number(row?.threshold ?? alert.usual), tell: row?.tell || alert.tell.slice(0, 2), channels: row?.channels || ["APP"], quietDays: row?.quiet_days ?? 14, lastRunOn: row?.last_run_on || null, lastFound: row?.last_found ?? null, problem: row?.problem || "" };
      }),
      log: log.map((row: any) => ({ kind: row.kind, label: ALERTS[row.kind]?.label || row.kind, detail: row.detail, name: row.full_name, studentNo: row.student_no, at: toIso(row.created_at) })),
    };
  },
  async save(actor: Actor, kind: string, body: any) {
    const alert = ALERTS[oneOf(kind, "Alert", KINDS as [string, ...string[]])];
    const tell = alert.tell.filter((item) => Array.isArray(body?.tell) && body.tell.includes(item)), channels = CHANNELS.filter((item) => Array.isArray(body?.channels) && body.channels.includes(item));
    if (!tell.length) fail(400, "Choose who is told.");
    if (!channels.length) fail(400, "Choose at least one channel.");
    const threshold = alert.max ? whole(body?.threshold, "Limit", alert.min, alert.max) : 0, quiet = whole(body?.quietDays, "Days before telling again", 1, 90);
    await postgresService.query(`INSERT INTO ntf_alert_rules (institution_id, kind, is_on, threshold, tell, channels, quiet_days) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (institution_id, kind) DO UPDATE SET is_on = EXCLUDED.is_on, threshold = EXCLUDED.threshold, tell = EXCLUDED.tell, channels = EXCLUDED.channels, quiet_days = EXCLUDED.quiet_days`, [actor.institutionId, kind, body?.isOn === true, threshold, tell, channels, quiet]);
    await audit(postgresService, actor, "notify.alert", "notify", kind, `${body?.isOn === true ? "Switched on" : "Switched off"} the alert "${alert.label}".`);
    return this.list(actor.institutionId);
  },
  async runNow(actor: Actor) {
    const found = await runAlerts(actor.institutionId, true);
    return { found, ...(await this.list(actor.institutionId)) };
  },
};
