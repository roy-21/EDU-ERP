import { postgresService } from "../../database/postgres";
import { toMoney } from "../hostel/hostel.common";
import { computeClass, gradingOf } from "./teaching.service";

// Where students stand: CGPA from published results and attendance over all their classes. Each class
// is worked out once, however many of its students are asked for.

export type TermStanding = { session: string; term: string; startsOn: string; gpa: number | null; credits: number };
export type Standing = {
  cgpa: number | null; credits: number; failed: number; attendancePercent: number | null; attended: number; counted: number;
  terms: TermStanding[]; courses: { classId: string; code: string; title: string; credits: number; percent: number; gradePoint: number; letter: string; passed: boolean; session: string; term: string }[];
};
export const round2 = (value: number) => Math.round(value * 100) / 100;

const EMPTY = (): Standing => ({ cgpa: null, credits: 0, failed: 0, attendancePercent: null, attended: 0, counted: 0, terms: [], courses: [] });

export const standingsOf = async (institutionId: string, studentIds: string[]): Promise<{ scale: number; of: Map<string, Standing> }> => {
  const of = new Map<string, Standing>(studentIds.map((id) => [id, EMPTY()]));
  const config = await gradingOf(institutionId);
  if (!studentIds.length) return { scale: config.gpaScale, of };
  const { rows: classes } = await postgresService.query(
    `SELECT k.id, c.code, c.title, c.credits, se.name AS session_name, se.starts_on, s.term_no, p.term_label
     FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id JOIN acad_programs p ON p.id = s.program_id
     WHERE k.institution_id = $1 AND k.results_published_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM acad_assessments a JOIN acad_marks m ON m.assessment_id = a.id WHERE a.class_id = k.id AND m.student_id = ANY($2))
     ORDER BY se.starts_on, s.term_no, c.code`, [institutionId, studentIds]);
  for (const klass of classes) {
    const { results } = await computeClass(klass.id, institutionId);
    for (const item of results as any[]) {
      const mine = of.get(item.studentId);
      if (!mine || !item.complete) continue;
      mine.courses.push({ classId: klass.id, code: klass.code, title: klass.title, credits: toMoney(klass.credits), percent: item.percent, gradePoint: item.gradePoint, letter: item.letter, passed: item.passed, session: klass.session_name, term: `${klass.term_label} ${klass.term_no}` });
      if (!item.passed) mine.failed += 1;
      let term = mine.terms.find((entry) => entry.session === klass.session_name && entry.term === `${klass.term_label} ${klass.term_no}`);
      if (!term) mine.terms.push(term = { session: klass.session_name, term: `${klass.term_label} ${klass.term_no}`, startsOn: klass.starts_on, gpa: 0, credits: 0 });
      term.gpa = (term.gpa as number) + item.gradePoint * toMoney(klass.credits);
      term.credits += toMoney(klass.credits);
    }
  }
  const { rows: attendance } = await postgresService.query(
    `SELECT m.student_id, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE'))::int AS attended, COUNT(*) FILTER (WHERE m.status = 'ABSENT')::int AS absent
     FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id JOIN acad_classes k ON k.id = a.class_id
     WHERE k.institution_id = $1 AND m.student_id = ANY($2) GROUP BY m.student_id`, [institutionId, studentIds]);
  for (const row of attendance) {
    const mine = of.get(row.student_id) as Standing;
    mine.attended = row.attended;
    mine.counted = row.attended + row.absent;
    mine.attendancePercent = mine.counted ? round2((mine.attended / mine.counted) * 100) : null;
  }
  for (const mine of of.values()) {
    const points = mine.terms.reduce((sum, term) => sum + (term.gpa as number), 0);
    mine.credits = mine.terms.reduce((sum, term) => sum + term.credits, 0);
    mine.cgpa = mine.credits ? round2(points / mine.credits) : null;
    for (const term of mine.terms) term.gpa = term.credits ? round2((term.gpa as number) / term.credits) : null;
  }
  return { scale: config.gpaScale, of };
};
