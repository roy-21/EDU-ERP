import { Request } from "express";
import { postgresService } from "../../database/postgres";
import { fail, myTeacherId, todayBd } from "../academics/academics.common";
import { Standing, standingsOf } from "../academics/standing.service";
import { gapsOf } from "./learning.service";

// Student Analytics: how the students are doing together, and one student's trends. Counted from
// attendance, published results and the Early Warning history. A teacher sees the students of their
// own classes; others who may read student records see all.

const round1 = (value: number) => Math.round(value * 10) / 10;
const SECTION = "COALESCE(p.code || ' ' || p.term_label || ' ' || s.term_no || ' (' || s.name || ')', 'No section')";
const scopeOf = async (req: Request) => {
  const teacher = await myTeacherId(req);
  return { all: req.user!.permissions.includes("ai-analytics.view_all") || !teacher, teacher: teacher || "" };
};
const STUDENTS = `SELECT st.id, st.student_no, st.full_name, st.section_id, ${SECTION} AS section, d.name AS department
  FROM acad_students st JOIN acad_programs p ON p.id = st.program_id JOIN acad_departments d ON d.id = p.department_id LEFT JOIN acad_sections s ON s.id = st.section_id
  WHERE st.institution_id = $1 AND ($2::boolean OR st.section_id IN (
    SELECT k.section_id FROM acad_classes k WHERE k.teacher_id = $3 UNION SELECT sh.section_id FROM cls_shares sh JOIN acad_classes k ON k.id = sh.class_id WHERE k.teacher_id = $3))`;
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const known = (values: (number | null)[]) => values.filter((value): value is number => value !== null);
const to1 = (value: number | null) => (value === null ? null : round1(value));
const to2 = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);

export const studentAnalytics = {
  async overview(req: Request, sectionId: string) {
    const inst = req.institutionId as string, scope = await scopeOf(req);
    const { rows: all } = await postgresService.query(`${STUDENTS} AND st.status = 'ACTIVE' ORDER BY st.student_no`, [inst, scope.all, scope.teacher]);
    const sections = [...new Map<string, string>(all.filter((row: any) => row.section_id).map((row: any) => [row.section_id, row.section]))].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
    const students: any[] = sectionId ? all.filter((row: any) => row.section_id === sectionId) : all, ids = students.map((row) => row.id);
    const [{ scale, of }, { rows: weeks }, { rows: risks }] = await Promise.all([
      standingsOf(inst, ids),
      // Weeks begin on Sunday.
      postgresService.query(
        `SELECT (a.held_on - EXTRACT(DOW FROM a.held_on)::int)::text AS week, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE'))::int AS came, COUNT(*)::int AS counted
         FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id
         WHERE a.institution_id = $1 AND m.student_id = ANY($2) AND m.status <> 'EXCUSED' AND a.held_on > $3::date - 84 AND a.held_on <= $3::date GROUP BY 1 ORDER BY 1`, [inst, ids, todayBd()]),
      postgresService.query("SELECT DISTINCT ON (student_id) student_id, level, taken_on::text AS taken_on FROM risk_snapshots WHERE institution_id = $1 AND student_id = ANY($2) AND taken_on > $3::date - 30 ORDER BY student_id, taken_on DESC", [inst, ids, todayBd()]),
    ]);
    const risk = new Map<string, any>(risks.map((row: any) => [row.student_id, row]));
    const rows = students.map((row) => {
      const mine = of.get(row.id) as Standing;
      return { id: row.id, studentNo: row.student_no, name: row.full_name, sectionId: row.section_id, section: row.section, cgpa: mine.cgpa, failed: mine.failed, attendance: to1(mine.attendancePercent), risk: (risk.get(row.id)?.level || null) as string | null };
    });
    const step = scale / 8, graded = known(rows.map((row) => row.cgpa));
    const totalsOf = (list: typeof rows) => ({
      students: list.length, cgpa: to2(mean(known(list.map((row) => row.cgpa)))), attendance: to1(mean(known(list.map((row) => row.attendance)))), highRisk: list.filter((row) => row.risk === "HIGH").length,
    });
    return {
      scope: scope.all ? "ALL" : "MY_CLASSES", scale, sections,
      totals: { ...totalsOf(rows), withResults: graded.length, riskKnown: risk.size, riskOn: risks.map((row: any) => row.taken_on).sort().pop() || null },
      // Eight equal steps of the grading scale; the last step holds the top mark too.
      spread: Array.from({ length: 8 }, (_, index) => ({ from: to2(index * step), to: to2((index + 1) * step), n: graded.filter((value) => Math.min(7, Math.floor(value / step + 1e-9)) === index).length })),
      weeks: weeks.map((row: any) => ({ week: row.week, percent: round1((row.came / row.counted) * 100) })),
      bySection: sections.filter((item) => !sectionId || item.id === sectionId).map((item) => ({ ...item, ...totalsOf(rows.filter((row) => row.sectionId === item.id)) })),
      students: rows,
    };
  },

  async one(req: Request, studentId: string) {
    const inst = req.institutionId as string, scope = await scopeOf(req);
    const { rows: [student] } = await postgresService.query(`${STUDENTS} AND st.id = $4`, [inst, scope.all, scope.teacher, studentId]);
    if (!student) return fail(404, "Student not found among those you can see.");
    const [{ scale, of }, { rows: months }, { rows: risks }, { rows: classes }] = await Promise.all([
      standingsOf(inst, [studentId]),
      postgresService.query(
        `SELECT TO_CHAR(a.held_on, 'YYYY-MM') AS month, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE'))::int AS came, COUNT(*)::int AS counted
         FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id
         WHERE a.institution_id = $1 AND m.student_id = $2 AND m.status <> 'EXCUSED' AND a.held_on > $3::date - 365 GROUP BY 1 ORDER BY 1`, [inst, studentId, todayBd()]),
      postgresService.query("SELECT taken_on::text AS taken_on, score, level FROM risk_snapshots WHERE institution_id = $1 AND student_id = $2 ORDER BY taken_on DESC LIMIT 60", [inst, studentId]),
      postgresService.query("SELECT k.id, co.code, co.title FROM acad_classes k JOIN acad_courses co ON co.id = k.course_id WHERE k.section_id = $1", [student.section_id || ""]),
    ]);
    const mine = of.get(studentId) as Standing, course = new Map<string, string>(classes.map((row: any) => [row.id, `${row.code} ${row.title}`]));
    const weak = (await gapsOf(classes)).flatMap((gap) => gap.weak.filter((row) => row.id === studentId).map((row) => ({ course: course.get(gap.classId) as string, topic: gap.topic, kind: gap.kind, percent: row.percent, classAverage: gap.average })));
    return {
      student: { id: student.id, studentNo: student.student_no, name: student.full_name, section: student.section, department: student.department },
      scale, cgpa: mine.cgpa, credits: mine.credits, failed: mine.failed, attendance: to1(mine.attendancePercent),
      terms: mine.terms.map((term) => ({ label: `${term.term}, ${term.session}`, gpa: term.gpa })),
      courses: mine.courses.map((item) => ({ code: item.code, title: item.title, percent: item.percent, letter: item.letter, passed: item.passed, term: item.term, session: item.session })),
      months: months.map((row: any) => ({ month: row.month, percent: round1((row.came / row.counted) * 100), classes: row.counted })),
      risk: risks.map((row: any) => ({ on: row.taken_on, score: Number(row.score), level: row.level })).reverse(),
      weak: weak.sort((a, b) => a.percent - b.percent).slice(0, 20),
    };
  },
};
