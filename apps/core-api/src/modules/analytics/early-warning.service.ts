import { Request } from "express";
import { postgresService } from "../../database/postgres";
import { HostelError } from "../hostel/hostel.common";
import { myTeacherId } from "../academics/academics.common";
import { aiRequest, AiUnavailable } from "../classroom/classroom-ai.service";

// Early warning: which students may be slipping away, and why. core-api gathers each student's
// indicators from the modules the school uses (attendance, exams, assignments, fees), ai-api turns
// them into a score with stated rules (ids only, never names), and a dated snapshot is kept for each
// student and day. Teachers see the students of their own classes; ai-analytics.view_all sees all.

const fail = (status: number, message: string): never => {
  throw new HostelError(status, message);
};
const TODAY = "(NOW() AT TIME ZONE 'Asia/Dhaka')::date";
const round1 = (v: number) => Math.round(v * 10) / 10;

// The students this person may see: everyone, or a teacher's own classes (and sections shared with them).
const scope = async (req: Request) => {
  const user = req.user!;
  const teacher = await myTeacherId(req);
  const all = user.permissions.includes("ai-analytics.view_all") || !teacher;
  return { all, teacher };
};

const studentsOf = async (inst: string, s: { all: boolean; teacher: string | null }, sectionId: string) => {
  const { rows } = await postgresService.query(
    `SELECT st.id, st.student_no, st.full_name, st.gender, st.section_id, sec.name AS section_name, sec.term_no, p.term_label, p.code AS program_code
     FROM acad_students st JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections sec ON sec.id = st.section_id
     WHERE st.institution_id = $1 AND st.status = 'ACTIVE' AND ($2 = '' OR st.section_id = $2)
       AND ($3::boolean OR st.section_id IN (
         SELECT k.section_id FROM acad_classes k WHERE k.teacher_id = $4
         UNION SELECT sh.section_id FROM cls_shares sh JOIN acad_classes k ON k.id = sh.class_id WHERE k.teacher_id = $4))
     ORDER BY p.code, sec.term_no, sec.name, st.student_no`, [inst, sectionId, s.all, s.teacher || ""]);
  return rows;
};

// Indicators for many students at once; a module the school does not use gives null.
export const indicatorsOf = async (inst: string, ids: string[], modules: string[]) => {
  const out = new Map<string, Record<string, number | null>>(ids.map((id) => [id, {
    attendance: null, attendanceDrop: null, absenceStreak: null, coursePercent: null, weakCourses: null, missingWork: null, feeOverdueDays: null,
  }]));
  if (!ids.length) return out;
  if (modules.includes("attendance")) {
    const { rows } = await postgresService.query(
      `SELECT m.student_id, s.held_on, m.status, (${TODAY} - s.held_on) AS days_ago FROM acad_attendance_marks m JOIN acad_attendance_sessions s ON s.id = m.session_id
       WHERE s.institution_id = $1 AND m.student_id = ANY($2) AND s.held_on > ${TODAY} - 30 ORDER BY s.held_on DESC, s.slot DESC`, [inst, ids]);
    const by = new Map<string, any[]>();
    for (const row of rows) by.set(row.student_id, [...(by.get(row.student_id) || []), row]);
    for (const [id, marks] of by) {
      const counted = marks.filter((m) => m.status !== "EXCUSED");
      if (!counted.length) continue;
      const rate = (list: any[]) => (list.length ? (list.filter((m) => m.status === "PRESENT" || m.status === "LATE").length / list.length) * 100 : null);
      const recent = rate(counted.filter((m) => m.days_ago < 15));
      const before = rate(counted.filter((m) => m.days_ago >= 15));
      let streak = 0;
      for (const m of counted) {
        if (m.status !== "ABSENT") break;
        streak += 1;
      }
      Object.assign(out.get(id)!, {
        attendance: round1(rate(counted) as number),
        attendanceDrop: recent !== null && before !== null ? round1(Math.max(0, before - recent)) : null,
        absenceStreak: streak,
      });
    }
  }
  if (modules.includes("examination")) {
    const { rows } = await postgresService.query(
      `SELECT m.student_id, a.class_id, AVG(CASE WHEN m.is_absent OR m.marks IS NULL THEN 0 ELSE m.marks / a.max_marks * 100 END) AS pct
       FROM acad_marks m JOIN acad_assessments a ON a.id = m.assessment_id JOIN acad_exams e ON e.id = a.exam_id JOIN acad_sessions se ON se.id = e.session_id
       WHERE a.institution_id = $1 AND m.student_id = ANY($2) AND se.is_current AND (m.is_absent OR m.marks IS NOT NULL)
       GROUP BY m.student_id, a.class_id`, [inst, ids]);
    const by = new Map<string, number[]>();
    for (const row of rows) by.set(row.student_id, [...(by.get(row.student_id) || []), Number(row.pct)]);
    for (const [id, list] of by) {
      Object.assign(out.get(id)!, { coursePercent: round1(list.reduce((a, b) => a + b, 0) / list.length), weakCourses: list.filter((p) => p < 40).length });
    }
  }
  if (modules.includes("lms")) {
    const { rows } = await postgresService.query(
      `SELECT st.id AS student_id, COUNT(a.id) AS n FROM acad_students st
       JOIN acad_classes k ON k.section_id = st.section_id OR k.id IN (SELECT class_id FROM cls_shares WHERE section_id = st.section_id)
       JOIN lms_assignments a ON a.class_id = k.id AND a.status = 'PUBLISHED' AND a.submission_type <> 'PAPER'
       LEFT JOIN lms_extensions e ON e.assignment_id = a.id AND e.student_id = st.id
       LEFT JOIN lms_submissions s ON s.assignment_id = a.id AND s.student_id = st.id
       WHERE st.id = ANY($1) AND COALESCE(e.due_at, a.due_at) < NOW() AND COALESCE(e.due_at, a.due_at) > NOW() - INTERVAL '60 days'
         AND (s.id IS NULL OR (s.submitted_at IS NULL AND s.paper_received_at IS NULL))
       GROUP BY st.id`, [ids]);
    for (const id of ids) out.get(id)!.missingWork = 0;
    for (const row of rows) out.get(row.student_id)!.missingWork = Number(row.n);
  }
  if (modules.includes("finance")) {
    const { rows } = await postgresService.query(
      `SELECT student_id, MAX(${TODAY} - due_date) AS days FROM fin_invoice_balances
       WHERE institution_id = $1 AND student_id = ANY($2) AND status = 'ISSUED' AND outstanding_amount > 0 AND due_date < ${TODAY} GROUP BY student_id`, [inst, ids]);
    for (const id of ids) out.get(id)!.feeOverdueDays = 0;
    for (const row of rows) out.get(row.student_id)!.feeOverdueDays = Number(row.days);
  }
  return out;
};

export const earlyWarningService = {
  async list(req: Request, filters: { level?: string; sectionId?: string } = {}) {
    const inst = req.institutionId as string;
    const s = await scope(req);
    if (!s.all && !s.teacher) fail(403, "Only teachers, for their own classes, and those allowed to see all students see early warnings.");
    const students = await studentsOf(inst, s, filters.sectionId || "");
    const indicators = await indicatorsOf(inst, students.map((st: any) => st.id), req.user!.modules);
    let scored: any;
    try {
      scored = students.length
        ? await aiRequest("/forecast/early-warning", { students: students.map((st: any) => ({ id: st.id, indicators: indicators.get(st.id) })) }, 60_000)
        : { method: null, students: [] };
    } catch (err: any) {
      if (err instanceof AiUnavailable) fail(503, `Early warnings could not be worked out: ${err.message}`);
      throw err;
    }
    const byId = new Map<string, any>(scored.students.map((r: any) => [r.id, r]));
    // The last earlier score, to show whether each student is getting better or worse.
    const { rows: before } = await postgresService.query(
      `SELECT DISTINCT ON (student_id) student_id, score, taken_on FROM risk_snapshots
       WHERE institution_id = $1 AND student_id = ANY($2) AND taken_on < ${TODAY} ORDER BY student_id, taken_on DESC`, [inst, students.map((st: any) => st.id)]);
    const previous = new Map<string, any>(before.map((row: any) => [row.student_id, row]));
    // Today's snapshot (one per student per day; the latest working of the day wins).
    for (const st of students) {
      const r = byId.get(st.id);
      await postgresService.query(
        `INSERT INTO risk_snapshots (student_id, taken_on, institution_id, indicators, score, level, coverage) VALUES ($1, ${TODAY}, $2, $3, $4, $5, $6)
         ON CONFLICT (student_id, taken_on) DO UPDATE SET indicators = EXCLUDED.indicators, score = EXCLUDED.score, level = EXCLUDED.level, coverage = EXCLUDED.coverage`,
        [st.id, inst, JSON.stringify(indicators.get(st.id)), r.score, r.level, r.coverage]);
    }
    const rows = students.map((st: any) => {
      const r = byId.get(st.id);
      const p = previous.get(st.id);
      return {
        studentId: st.id, studentNo: st.student_no, name: st.full_name,
        section: st.section_id ? `${st.program_code} ${st.term_label} ${st.term_no} (${st.section_name})` : "No section", sectionId: st.section_id,
        score: r.score, level: r.level, coverage: r.coverage, reasons: r.reasons, flags: r.flags || [], actions: r.actions, indicators: indicators.get(st.id),
        previous: p ? { score: Number(p.score), on: p.taken_on } : null,
      };
    }).filter((row: any) => !filters.level || row.level === filters.level)
      .sort((a: any, b: any) => (b.level === "NOT_ENOUGH_DATA" ? -1 : 0) - (a.level === "NOT_ENOUGH_DATA" ? -1 : 0) || b.score - a.score);
    const counts = { HIGH: 0, MEDIUM: 0, LOW: 0, NOT_ENOUGH_DATA: 0 } as Record<string, number>;
    for (const st of students) counts[byId.get(st.id).level] += 1;
    const sections = [...new Map(students.filter((st: any) => st.section_id).map((st: any) => [st.section_id, `${st.program_code} ${st.term_label} ${st.term_no} (${st.section_name})`])).entries()]
      .map(([id, label]) => ({ id, label }));
    return { scope: s.all ? "ALL" : "MY_CLASSES", method: scored.method, counts, students: rows, sections, modules: ["attendance", "examination", "lms", "finance"].filter((m) => req.user!.modules.includes(m)) };
  },

  // One student's scores over time.
  async history(req: Request, studentId: string) {
    const inst = req.institutionId as string;
    const s = await scope(req);
    const visible = (await studentsOf(inst, s, "")).some((st: any) => st.id === studentId);
    if (!visible) fail(404, "Student not found among those you can see.");
    const { rows } = await postgresService.query("SELECT taken_on, score, level, indicators FROM risk_snapshots WHERE student_id = $1 AND institution_id = $2 ORDER BY taken_on DESC LIMIT 120", [studentId, inst]);
    return rows.map((row: any) => ({ on: row.taken_on, score: Number(row.score), level: row.level, indicators: row.indicators }));
  },
};
