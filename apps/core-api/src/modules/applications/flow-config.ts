import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { SYSTEM_ROLES } from "../identity/identity.catalog";
import { amount, fail, oneOf, text, whole } from "../academics/academics.common";
import { Condition, Fact, conditionOf } from "./flow-conditions";

// The design of a flow: who signs or approves, in which order, only when, how long each has and
// what happens when nobody answers in time. Used for the built-in kinds of application and for
// the ones an institution makes itself.

type Db = PoolClient | typeof postgresService;

export type Who = { targetType: "USER" | "ROLE"; target: string; targetName: string };
export type Overdue = "REMIND" | "TELL" | "ESCALATE" | "SKIP";
export type FlowStep = {
  kind: "SIGNATURE" | "APPROVAL"; label: string; targetType: "USER" | "ROLE" | "CLASS_TEACHER"; target: string; targetName: string;
  when: Condition | null; dueHours: number | null; onOverdue: Overdue; overdueTo: Who | null;
};
export type FlowOptions = { dueHours: number | null; onOverdue: Overdue; overdueTo: Who | null };
export type Gate = { enabled: boolean; above: number };

export const MAX_STEPS = 10;
const MAX_DUE_HOURS = 24 * 90;

export const roleName = async (db: Db, institutionId: string, roleId: string): Promise<string> =>
  SYSTEM_ROLES[roleId]?.name || (await db.query("SELECT name FROM erp_roles WHERE institution_id = $1 AND id = $2", [institutionId, roleId])).rows[0]?.name || "";

const NOT_IN_FLOWS = ["STUDENT", "GUARDIAN", "NOT_SYSTEM_USER"];

// A person or a role of this institution who can take a step.
export const whoOf = async (db: Db, institutionId: string, rawType: unknown, rawTarget: unknown, where: string): Promise<Who> => {
  const targetType = oneOf(rawType, `${where} who`, ["USER", "ROLE"] as const);
  const target = text(rawTarget, `${where} person or role`, 64, true);
  if (targetType === "USER") {
    const user = (await db.query("SELECT full_name, status, role FROM erp_users WHERE institution_id = $1 AND id = $2", [institutionId, target])).rows[0];
    if (!user || user.status !== "ACTIVE") fail(400, `${where}: pick an active user of this institution.`);
    if (NOT_IN_FLOWS.includes(user.role)) fail(400, `${where}: students and guardians cannot sign or approve.`);
    return { targetType, target, targetName: user.full_name };
  }
  const targetName = await roleName(db, institutionId, target);
  if (!targetName) fail(400, `${where}: pick a role of this institution.`);
  if (NOT_IN_FLOWS.includes(target)) fail(400, `${where}: students and guardians cannot sign or approve.`);
  return { targetType, target, targetName };
};

const overdueOf = async (db: Db, institutionId: string, item: any, where: string, allowed: readonly Overdue[]) => {
  const dueHours = item?.dueHours === undefined || item?.dueHours === null || item?.dueHours === "" ? null : whole(item.dueHours, `${where}: time limit in hours`, 1, MAX_DUE_HOURS);
  if (!dueHours) return { dueHours: null, onOverdue: "REMIND" as Overdue, overdueTo: null };
  const onOverdue = oneOf(item?.onOverdue, `${where}: when it is late`, allowed, "REMIND" as Overdue);
  const overdueTo = onOverdue === "TELL" || onOverdue === "ESCALATE"
    ? await whoOf(db, institutionId, item?.overdueTo?.targetType, item?.overdueTo?.target, `${where}, when it is late:`) : null;
  return { dueHours, onOverdue, overdueTo };
};

export const stepsOf = async (db: Db, institutionId: string, raw: unknown, facts: Fact[], aboutStudent: boolean): Promise<FlowStep[]> => {
  if (!Array.isArray(raw)) fail(400, "Steps must be a list.");
  const list = raw as any[];
  if (list.length > MAX_STEPS) fail(400, `Use at most ${MAX_STEPS} steps before the decision.`);
  const steps: FlowStep[] = [];
  for (const [index, item] of list.entries()) {
    const where = `Step ${index + 1}`;
    const kind = oneOf(item?.kind, `${where} kind`, ["SIGNATURE", "APPROVAL"] as const);
    let who: { targetType: FlowStep["targetType"]; target: string; targetName: string };
    if (item?.targetType === "CLASS_TEACHER") {
      if (!aboutStudent) fail(400, `${where}: this kind of request is not about a student, so there is no class teacher.`);
      who = { targetType: "CLASS_TEACHER", target: "", targetName: "The student's class teacher" };
    } else who = await whoOf(db, institutionId, item?.targetType, item?.target, where);
    steps.push({
      kind, ...who,
      label: text(item?.label, `${where} label`, 150) || `${kind === "SIGNATURE" ? "Signature" : "Approval"}: ${who.targetName}`.slice(0, 150),
      when: conditionOf(item?.when, facts, where),
      ...(await overdueOf(db, institutionId, item, where, ["REMIND", "TELL", "ESCALATE", "SKIP"])),
    });
  }
  return steps;
};

// How long the final decision may take. It is never skipped, and moves to someone else only where
// the institution itself chose who decides (canMove).
export const decisionOptionsOf = async (db: Db, institutionId: string, raw: any, canMove: boolean): Promise<FlowOptions> =>
  overdueOf(db, institutionId, raw, "The decision", canMove ? ["REMIND", "TELL", "ESCALATE"] : ["REMIND", "TELL"]);

export const gateOf = (raw: any): Gate => ({
  enabled: raw?.enabled === true,
  above: raw?.above === undefined || raw?.above === null || raw?.above === "" ? 0 : amount(raw.above, "The amount above which approval is needed", 0),
});
