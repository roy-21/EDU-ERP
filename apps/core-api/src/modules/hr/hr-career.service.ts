import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { amount, date, fail, inTx, oneOf, text, todayBd } from "../academics/academics.common";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { registerJob, runTracked } from "../monitoring/recorder";
import { notificationService } from "../notifications/notifications.service";
import { EMPLOYEES, findPerson } from "./hr.service";
import { recruitService } from "./hr-recruit.service";

// Promotions, increments and transfers. A change is proposed, approved, and carried out on its day:
// then the post, the department and the salary change together, and it stays in the service record.

export const CHANGE_KINDS = ["PROMOTION", "INCREMENT", "TRANSFER", "OTHER"] as const;
const PERSON_TYPES = ["TEACHER", "STAFF"] as const;

// The person's own account, if there is one.
export const accountOf = async (institutionId: string, type: string, employeeNo: string): Promise<string> =>
  (await postgresService.query("SELECT id FROM erp_users WHERE institution_id = $1 AND linked_type = $2 AND LOWER(linked_id) = LOWER($3) AND status = 'ACTIVE' LIMIT 1", [institutionId, type, employeeNo])).rows[0]?.id || "";

const SELECT = `SELECT c.*, e.full_name, e.employee_no, e.joined_on, t.name AS institution FROM hr_career_changes c JOIN (${EMPLOYEES}) e ON e.institution_id = c.institution_id AND e.person_type = c.person_type AND e.id = c.person_id JOIN erp_tenants t ON t.id = c.institution_id`;
const fromRow = (row: any) => ({
  id: row.id, personType: row.person_type, personId: row.person_id, fullName: row.full_name, employeeNo: row.employee_no, institution: row.institution, kind: row.kind, fromDesignation: row.from_designation, toDesignation: row.to_designation, fromDepartment: row.from_department, toDepartment: row.to_department,
  fromBasic: row.from_basic === null ? null : toMoney(row.from_basic), toBasic: row.to_basic === null ? null : toMoney(row.to_basic), keepShare: row.keep_share, effectiveOn: row.effective_on, reason: row.reason, status: row.status, proposedBy: row.proposed_by, decidedBy: row.decided_by, decisionNote: row.decision_note, appliedAt: toIso(row.applied_at), createdAt: toIso(row.created_at),
});

const apply = async (tx: PoolClient, row: any) => {
  if (row.person_type === "TEACHER") await tx.query("UPDATE acad_teachers SET designation = $3, department_id = COALESCE($4, department_id), updated_at = NOW() WHERE institution_id = $1 AND id = $2", [row.institution_id, row.person_id, row.to_designation, row.to_department_id]);
  else await tx.query("UPDATE hr_staff SET designation = $3, department = $4 WHERE institution_id = $1 AND id = $2", [row.institution_id, row.person_id, row.to_designation, row.to_department]);
  if (row.to_basic !== null) {
    // House rent and medical are usually a share of the basic pay, so they may grow with it.
    await tx.query(
      `INSERT INTO hr_salaries (institution_id, person_type, person_id, basic, updated_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (institution_id, person_type, person_id) DO UPDATE SET
         house_rent = CASE WHEN $6 AND hr_salaries.basic > 0 THEN ROUND(hr_salaries.house_rent / hr_salaries.basic * $4, 2) ELSE hr_salaries.house_rent END,
         medical = CASE WHEN $6 AND hr_salaries.basic > 0 THEN ROUND(hr_salaries.medical / hr_salaries.basic * $4, 2) ELSE hr_salaries.medical END,
         basic = $4, updated_by = $5, updated_at = NOW()`, [row.institution_id, row.person_type, row.person_id, row.to_basic, row.decided_by, row.keep_share]);
  }
  await tx.query("UPDATE hr_career_changes SET status = 'DONE', applied_at = NOW() WHERE id = $1", [row.id]);
};

const tell = async (institutionId: string, id: string) => {
  const row = (await postgresService.query(`${SELECT} WHERE c.institution_id = $1 AND c.id = $2`, [institutionId, id])).rows[0];
  const userId = row && await accountOf(institutionId, row.person_type, row.employee_no);
  if (!userId) return;
  const parts = [row.to_designation !== row.from_designation ? `Your post becomes ${row.to_designation}.` : "", row.to_department !== row.from_department ? `Your department becomes ${row.to_department}.` : "", row.to_basic !== null ? `Your basic pay becomes ${toMoney(row.to_basic)} taka.` : ""].filter(Boolean);
  await notificationService.send([{ institutionId, userId, kind: "HR", title: `${row.kind === "PROMOTION" ? "Promotion" : row.kind === "INCREMENT" ? "Pay rise" : row.kind === "TRANSFER" ? "Transfer" : "Change in your service"} from ${row.effective_on}`, body: parts.join(" "), link: "/admin/hr/me", refKey: `hr-career:${id}` }]);
};

export const careerService = {
  async list(institutionId: string, filters: { status?: string; personType?: string; personId?: string } = {}) {
    return (await postgresService.query(`${SELECT} WHERE c.institution_id = $1 AND ($2 = '' OR c.status = $2) AND ($3 = '' OR (c.person_type = $3 AND c.person_id = $4)) ORDER BY (c.status = 'PROPOSED') DESC, c.effective_on DESC, c.created_at DESC LIMIT 500`,
      [institutionId, filters.status || "", filters.personType || "", filters.personId || ""])).rows.map(fromRow);
  },

  // Everyone with the years in the present post and the last review: what a promotion board asks first.
  async candidates(institutionId: string) {
    const { rows } = await postgresService.query(
      `SELECT e.person_type, e.id, e.employee_no, e.full_name, e.department, e.designation, e.joined_on, s.basic, p.effective_on AS last_post, i.effective_on AS last_rise, r.score, r.cycle
       FROM (${EMPLOYEES}) e LEFT JOIN hr_salaries s ON s.institution_id = e.institution_id AND s.person_type = e.person_type AND s.person_id = e.id
       LEFT JOIN LATERAL (SELECT effective_on FROM hr_career_changes c WHERE c.institution_id = e.institution_id AND c.person_type = e.person_type AND c.person_id = e.id AND c.status = 'DONE' AND c.to_designation <> c.from_designation ORDER BY effective_on DESC LIMIT 1) p ON TRUE
       LEFT JOIN LATERAL (SELECT effective_on FROM hr_career_changes c WHERE c.institution_id = e.institution_id AND c.person_type = e.person_type AND c.person_id = e.id AND c.status = 'DONE' AND c.to_basic > COALESCE(c.from_basic, 0) ORDER BY effective_on DESC LIMIT 1) i ON TRUE
       LEFT JOIN LATERAL (SELECT v.score, y.name AS cycle FROM hr_reviews v JOIN hr_review_cycles y ON y.id = v.cycle_id WHERE y.institution_id = e.institution_id AND v.person_type = e.person_type AND v.person_id = e.id AND v.status = 'DONE' ORDER BY y.to_on DESC LIMIT 1) r ON TRUE
       WHERE e.institution_id = $1 AND e.status <> 'INACTIVE' ORDER BY COALESCE(p.effective_on, e.joined_on) NULLS LAST, e.full_name`, [institutionId]);
    const years = (from: string | null) => (from ? Math.max(0, Math.round(((Date.parse(todayBd()) - Date.parse(from)) / 86_400_000 / 365.25) * 10) / 10) : null);
    return rows.map((row: any) => ({
      personType: row.person_type, personId: row.id, employeeNo: row.employee_no, fullName: row.full_name, department: row.department, designation: row.designation, joinedOn: row.joined_on, basic: row.basic === null ? null : toMoney(row.basic),
      yearsInPost: years(row.last_post || row.joined_on), lastRiseOn: row.last_rise, yearsHere: years(row.joined_on), score: row.score === null || row.score === undefined ? null : Number(row.score), cycle: row.cycle || "",
    }));
  },

  async propose(actor: Actor, body: any) {
    const type = oneOf(body?.personType, "Employee type", PERSON_TYPES), kind = oneOf(body?.kind, "Kind", CHANGE_KINDS);
    const person = await findPerson(postgresService, actor.institutionId, type, String(body?.personId || ""));
    if (person.status === "INACTIVE") fail(409, "This employee no longer works here.");
    const effectiveOn = date(body?.effectiveOn, "From", true) as string;
    const designation = text(body?.toDesignation, "New post", 100) || person.designation;
    let department = person.department as string, departmentId: string | null = null;
    if (type === "TEACHER" && body?.toDepartmentId) {
      const { rows: [row] } = await postgresService.query("SELECT id, name FROM acad_departments WHERE institution_id = $1 AND id = $2", [actor.institutionId, body.toDepartmentId]);
      if (!row) fail(400, "That department does not exist.");
      [department, departmentId] = [row.name, row.id];
    } else if (type === "STAFF" && body?.toDepartment) department = text(body.toDepartment, "New department", 100);
    const fromBasic = person.basic === null || person.basic === undefined ? null : toMoney(person.basic);
    const basic = body?.toBasic === undefined || body?.toBasic === null || body?.toBasic === "" ? null : amount(body.toBasic, "New basic pay", 0, 10_000_000);
    if (designation === person.designation && department === person.department && (basic === null || basic === fromBasic)) fail(400, "Nothing changes. Write a new post, department or basic pay.");
    if (kind === "PROMOTION" && designation === person.designation) fail(400, "A promotion needs a new post.");
    if (kind === "INCREMENT" && (basic === null || basic <= (fromBasic || 0))) fail(400, "A pay rise needs a higher basic pay.");
    const id = newId();
    await inTx(async (tx) => {
      const { rows: [open] } = await tx.query("SELECT 1 FROM hr_career_changes WHERE institution_id = $1 AND person_type = $2 AND person_id = $3 AND status IN ('PROPOSED', 'APPROVED')", [actor.institutionId, type, person.id]);
      if (open) fail(409, `${person.full_name} already has a change that waits. Finish that one first.`);
      await tx.query(
        `INSERT INTO hr_career_changes (id, institution_id, person_type, person_id, kind, from_designation, to_designation, from_department, to_department, to_department_id, from_basic, to_basic, keep_share, effective_on, reason, proposed_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [id, actor.institutionId, type, person.id, kind, person.designation || "", designation, person.department || "", department || "", departmentId, fromBasic, basic, body?.keepShare !== false, effectiveOn, text(body?.reason, "Reason", 1000, true), actor.email]);
      await audit(tx, actor, "hr.career.propose", "hr_career_change", id, `Proposed ${kind.toLowerCase()} of ${person.full_name} from ${effectiveOn}.`);
    });
    return fromRow((await postgresService.query(`${SELECT} WHERE c.id = $1`, [id])).rows[0]);
  },

  async decide(actor: Actor, id: string, body: any) {
    const decision = oneOf(body?.decision, "Decision", ["APPROVE", "REJECT", "CANCEL"] as const);
    const note = text(body?.note, "Note", 500, decision !== "APPROVE");
    await inTx(async (tx) => {
      const { rows: [row] } = await tx.query("SELECT * FROM hr_career_changes WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      if (!row) fail(404, "Change not found.");
      if (decision === "CANCEL" ? !["PROPOSED", "APPROVED"].includes(row.status) : row.status !== "PROPOSED") fail(409, row.status === "DONE" ? "This change has already been carried out. Propose a new one to undo it." : "This change is already decided.");
      const status = decision === "APPROVE" ? "APPROVED" : decision === "REJECT" ? "REJECTED" : "CANCELLED";
      await tx.query("UPDATE hr_career_changes SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1", [id, status, actor.email, note]);
      if (decision === "APPROVE" && row.effective_on <= todayBd()) await apply(tx, { ...row, decided_by: actor.email });
      await audit(tx, actor, `hr.career.${decision.toLowerCase()}`, "hr_career_change", id, `${decision === "APPROVE" ? "Approved" : decision === "REJECT" ? "Rejected" : "Cancelled"} a ${row.kind.toLowerCase()}. ${note}`);
    });
    if (decision === "APPROVE") await tell(actor.institutionId, id);
    return fromRow((await postgresService.query(`${SELECT} WHERE c.id = $1`, [id])).rows[0]);
  },

  // Approved changes whose day has come. `only` limits it to one institution (tests).
  async applyDue(only = ""): Promise<number> {
    const { rows } = await postgresService.query("SELECT id FROM hr_career_changes WHERE status = 'APPROVED' AND effective_on <= $1 AND ($2 = '' AND institution_id NOT LIKE 'test-%' OR institution_id = $2)", [todayBd(), only]);
    let done = 0;
    for (const { id } of rows) {
      await inTx(async (tx) => {
        const { rows: [row] } = await tx.query("SELECT * FROM hr_career_changes WHERE id = $1 AND status = 'APPROVED' FOR UPDATE SKIP LOCKED", [id]);
        if (row) { await apply(tx, row); done += 1; }
      });
    }
    return done;
  },
};

let busy = false;
export const startHrScheduler = () => {
  const seconds = 3600;
  registerJob("hr", "HR: promotions that start today, old job applications", seconds);
  const tick = async () => {
    if (busy || !postgresService.isLive()) return;
    busy = true;
    try {
      await runTracked("hr", async () => ({ changes: await careerService.applyDue(), cleared: await recruitService.clearOld() }));
    } catch (err: any) {
      console.warn("[HR]", err.message);
    } finally {
      busy = false;
    }
  };
  setTimeout(tick, 45_000).unref();
  setInterval(tick, seconds * 1000).unref();
};
