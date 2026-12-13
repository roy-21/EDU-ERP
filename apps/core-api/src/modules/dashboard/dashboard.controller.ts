import { Request, Router } from "express";
import { postgresService } from "../../database/postgres";
import { route, send, toMoney } from "../hostel/hostel.common";
import { myTeacherId } from "../academics/academics.common";
import { CORE_MODULES, MODULES } from "../identity/identity.catalog";
import { institutionProfileService } from "../institution/profile.service";
import { authorityLinksService } from "../oversight/oversight.service";

// The home page of whoever signs in: one card per module the institution subscribes to and this
// person may open, with a few live figures. A hostel on its own sees only its hostel; a school sees
// its students, attendance and fees. Nothing here is made up: a module without figures shows a link.
export const dashboardRouter = Router();

type Figure = { label: string; value: string | number; tone?: "warn" | "good" };
type Card = { moduleId: string; title: string; icon: string; href: string; figures: Figure[] };

const count = async (sql: string, params: unknown[]) => Number((await postgresService.query(sql, params)).rows[0]?.n || 0);
const money = (value: unknown) => `৳${Math.round(toMoney(value as any)).toLocaleString("en-IN")}`;
const TODAY = "(NOW() AT TIME ZONE 'Asia/Dhaka')::date";

// Figures per module. Each runs only when the module is shown, so a hostel never queries exams.
const FIGURES: Record<string, (inst: string, req: Request) => Promise<Figure[]>> = {
  student: async (inst) => [
    { label: "Active students", value: await count("SELECT COUNT(*) AS n FROM acad_students WHERE institution_id = $1 AND status = 'ACTIVE'", [inst]) },
    { label: "Admitted this month", value: await count(`SELECT COUNT(*) AS n FROM acad_students WHERE institution_id = $1 AND created_at >= date_trunc('month', NOW() AT TIME ZONE 'Asia/Dhaka')`, [inst]) },
  ],
  teacher: async (inst) => [
    { label: "Active teachers", value: await count("SELECT COUNT(*) AS n FROM acad_teachers WHERE institution_id = $1 AND status = 'ACTIVE'", [inst]) },
  ],
  attendance: async (inst) => {
    const { rows } = await postgresService.query(
      `SELECT COUNT(*) AS marked, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE')) AS present FROM acad_attendance_marks m
       JOIN acad_attendance_sessions s ON s.id = m.session_id WHERE s.institution_id = $1 AND s.held_on = ${TODAY}`, [inst]);
    const marked = Number(rows[0].marked);
    return [
      { label: "Present today", value: marked ? `${Math.round((Number(rows[0].present) / marked) * 100)}%` : "Not taken yet" },
      { label: "Classes taken today", value: await count(`SELECT COUNT(*) AS n FROM acad_attendance_sessions WHERE institution_id = $1 AND held_on = ${TODAY}`, [inst]) },
    ];
  },
  examination: async (inst) => [
    { label: "Marks sheets still open", value: await count(
      `SELECT COUNT(*) AS n FROM acad_assessments a JOIN acad_exams e ON e.id = a.exam_id JOIN acad_sessions se ON se.id = e.session_id
       WHERE a.institution_id = $1 AND a.locked_at IS NULL AND se.is_current`, [inst]) },
  ],
  finance: async (inst) => {
    const { rows } = await postgresService.query(
      `SELECT COALESCE(SUM(outstanding_amount) FILTER (WHERE outstanding_amount > 0), 0) AS due,
         COALESCE(SUM(outstanding_amount) FILTER (WHERE outstanding_amount > 0 AND due_date < ${TODAY}), 0) AS overdue
       FROM fin_invoice_balances WHERE institution_id = $1 AND status = 'ISSUED'`, [inst]);
    const collected = (await postgresService.query(
      `SELECT COALESCE(SUM(amount), 0) AS n FROM fin_payments WHERE institution_id = $1 AND status = 'CONFIRMED' AND paid_on >= date_trunc('month', ${TODAY})`, [inst])).rows[0].n;
    return [
      { label: "Collected this month", value: money(collected), tone: "good" },
      { label: "Fees outstanding", value: money(rows[0].due) },
      { label: "Overdue", value: money(rows[0].overdue), tone: Number(rows[0].overdue) > 0 ? "warn" : undefined },
    ];
  },
  hostel: async (inst) => {
    const seats = await count("SELECT COUNT(*) AS n FROM hostel_seats WHERE institution_id = $1", [inst]);
    const living = await count("SELECT COUNT(*) AS n FROM hostel_allocations WHERE institution_id = $1 AND status = 'Allocated'", [inst]);
    const waiting = await count("SELECT COUNT(*) AS n FROM hostel_allocations WHERE institution_id = $1 AND status = 'Pending'", [inst]);
    const { rows } = await postgresService.query(
      `SELECT COALESCE(SUM(outstanding_amount) FILTER (WHERE outstanding_amount > 0), 0) AS due,
         COALESCE(SUM(outstanding_amount) FILTER (WHERE outstanding_amount > 0 AND due_date < ${TODAY}), 0) AS overdue
       FROM hostel_invoice_balances WHERE institution_id = $1`, [inst]);
    return [
      { label: "Seats filled", value: seats ? `${living} of ${seats} (${Math.round((living / seats) * 100)}%)` : "No seats yet" },
      { label: "Waiting for a seat", value: waiting, tone: waiting ? "warn" : undefined },
      { label: "Rent outstanding", value: money(rows[0].due) },
      { label: "Overdue", value: money(rows[0].overdue), tone: Number(rows[0].overdue) > 0 ? "warn" : undefined },
    ];
  },
  library: async (inst) => [
    { label: "Books (copies)", value: await count("SELECT COALESCE(SUM(total_copies), 0) AS n FROM lib_books WHERE institution_id = $1", [inst]) },
    { label: "On loan", value: await count("SELECT COUNT(*) AS n FROM lib_loans WHERE institution_id = $1 AND returned_on IS NULL", [inst]) },
    { label: "Overdue", value: await count(`SELECT COUNT(*) AS n FROM lib_loans WHERE institution_id = $1 AND returned_on IS NULL AND due_on < ${TODAY}`, [inst]) },
    { label: "Readers waiting", value: await count("SELECT COUNT(*) AS n FROM lib_holds WHERE institution_id = $1 AND status = 'WAITING'", [inst]) },
    { label: "E-books and repository", value: await count("SELECT COUNT(*) AS n FROM lib_digital_items WHERE institution_id = $1 AND status = 'PUBLISHED'", [inst]) },
  ],
  hr: async (inst) => [
    { label: "Active staff", value: await count("SELECT COUNT(*) AS n FROM hr_staff WHERE institution_id = $1 AND status = 'ACTIVE'", [inst]) },
  ],
  inventory: async (inst) => [
    { label: "Items kept", value: await count("SELECT COUNT(*) AS n FROM inv_items WHERE institution_id = $1 AND status = 'ACTIVE'", [inst]) },
  ],
  application: async (inst) => [
    { label: "Applications in progress", value: await count("SELECT COUNT(*) AS n FROM app_applications WHERE institution_id = $1 AND status = 'IN_PROGRESS'", [inst]) },
  ],
  notice: async (inst) => [
    { label: "Notices up now", value: await count(
      `SELECT COUNT(*) AS n FROM notices WHERE institution_id = $1 AND status = 'PUBLISHED' AND (expires_at IS NULL OR expires_at > NOW())`, [inst]) },
  ],
  oversight: async (inst) => {
    const { rows } = await postgresService.query("SELECT status, COUNT(*) AS n FROM erp_authority_links WHERE authority_id = $1 GROUP BY status", [inst]);
    const n = (status: string) => Number(rows.find((row: any) => row.status === status)?.n || 0);
    return [{ label: "Linked institutions", value: n("ACTIVE"), tone: "good" }, { label: "Waiting for an answer", value: n("PENDING") }];
  },
  // A teacher sees their own classes; someone who sees all classes sees the whole institution.
  classroom: async (inst, req) => {
    const all = req.user!.permissions.some((key) => key === "classroom.view_analytics" || key === "classroom.manage_content");
    const teacher = all ? null : await myTeacherId(req);
    return [
      { label: all ? "Classes" : "My classes", value: await count(
        "SELECT COUNT(*) AS n FROM acad_classes WHERE institution_id = $1 AND ($2::text IS NULL OR teacher_id = $2)", [inst, teacher]) },
      { label: "Lessons published", value: await count(
        `SELECT COUNT(*) AS n FROM cls_items i JOIN acad_classes k ON k.id = i.class_id WHERE k.institution_id = $1 AND i.status = 'PUBLISHED'
           AND ($2::text IS NULL OR k.teacher_id = $2)`, [inst, teacher]) },
    ];
  },
  lms: async (inst, req) => {
    const all = req.user!.permissions.some((key) => key === "lms.manage_all" || key === "lms.view_all");
    const teacher = all ? null : await myTeacherId(req);
    return [
      { label: "Work waiting to be marked", tone: "warn", value: await count(
        `SELECT COUNT(*) AS n FROM lms_submissions s JOIN lms_assignments a ON a.id = s.assignment_id JOIN acad_classes k ON k.id = a.class_id
         WHERE s.institution_id = $1 AND s.status = 'SUBMITTED' AND (s.submitted_at IS NOT NULL OR s.paper_received_at IS NOT NULL)
           AND ($2::text IS NULL OR k.teacher_id = $2)`, [inst, teacher]) },
      { label: "Assignments due this week", value: await count(
        `SELECT COUNT(*) AS n FROM lms_assignments a JOIN acad_classes k ON k.id = a.class_id WHERE a.institution_id = $1 AND a.status = 'PUBLISHED'
           AND a.due_at BETWEEN NOW() AND NOW() + INTERVAL '7 days' AND ($2::text IS NULL OR k.teacher_id = $2)`, [inst, teacher]) },
    ];
  },
};

// Modules that are part of every subscription and have their own place (settings, the system
// pages, the institution profile) are left off the cards; notices stay, they are everyday work.
const HIDDEN = new Set(CORE_MODULES.filter((id) => id !== "notice"));

dashboardRouter.get("/dashboard/summary", route(async (req, res) => {
  const user = req.user!;
  const inst = req.institutionId as string;
  const { rows } = await postgresService.query("SELECT name, type FROM erp_tenants WHERE id = $1", [inst]);
  const authority = user.tenantKind === "AUTHORITY";
  // Oversight is an authority's work; nobody else gets its card.
  const mine = MODULES.filter((m) => user.modules.includes(m.id) && !HIDDEN.has(m.id) && (m.id !== "oversight" || authority)
    && user.permissions.some((key) => key.startsWith(`${m.id}.`)));
  const cards: Card[] = [];
  for (const m of mine) {
    let figures: Figure[] = [];
    try {
      figures = FIGURES[m.id] ? await FIGURES[m.id](inst, req) : [];
    } catch (err: any) {
      console.warn(`[Dashboard] ${m.id}:`, err.message);
    }
    cards.push({ moduleId: m.id, title: m.name, icon: m.icon, href: `/admin/${m.id}`, figures });
  }
  // Modules the institution could add, for the people who manage its subscription.
  const canSubscribe = user.role === "ADMIN" || user.role === "SUPER_ADMIN";
  // Whoever keeps the institution's profile is reminded until it is complete.
  const profile = user.permissions.includes("institution.update") ? (await institutionProfileService.get(inst)).completeness : null;
  // Requests from education authorities that this institution's admin has not answered.
  const authorityRequests = !authority && user.permissions.includes("institution.update") ? await authorityLinksService.pendingCount(inst) : 0;
  send(res, 200, {
    profile,
    authorityRequests,
    institution: { name: rows[0]?.name || "", type: rows[0]?.type || "", kind: user.tenantKind || "EDUCATION" },
    cards,
    notSubscribed: canSubscribe ? MODULES.filter((m) => !user.modules.includes(m.id) && (m.id !== "oversight" || authority)).length : 0,
  });
}));
