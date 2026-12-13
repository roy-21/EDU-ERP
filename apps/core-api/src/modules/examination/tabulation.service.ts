import { Request } from "express";
import { postgresService } from "../../database/postgres";
import { fail, has, myTeacherId, one } from "../academics/academics.common";
import { computeClass, gradingOf } from "../academics/teaching.service";

const round2 = (value: number) => Math.round(value * 100) / 100;
type Cell = { percent: number; letter: string | null; gradePoint: number | null; passed: boolean | null; complete: boolean; resit: unknown };

export const tabulationService = {
  async sections(req: Request) {
    const everything = has(req, "examination.approve");
    const mine = everything ? null : await myTeacherId(req);
    const { rows } = await postgresService.query(
      `SELECT s.id, p.code || ' ' || p.term_label || ' ' || s.term_no || ' (' || s.name || ')' AS label, se.name AS session
       FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id
       WHERE s.institution_id = $1 AND ($2::boolean OR s.class_teacher_id = $3) ORDER BY se.is_current DESC, se.starts_on DESC, p.code, s.term_no, s.name`, [req.institutionId, everything, mine || ""]);
    return rows;
  },

  // The sheet of one section: every student, every course, GPA and place. Unpublished results are in it
  // too, so it is for the exam office and the section's class teacher only.
  async section(req: Request, sectionId: string) {
    const institutionId = req.institutionId as string;
    const section = await one(
      `SELECT s.*, p.code AS program_code, p.name AS program_name, p.term_label, se.name AS session_name, t.full_name AS class_teacher FROM acad_sections s
       JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id LEFT JOIN acad_teachers t ON t.id = s.class_teacher_id
       WHERE s.institution_id = $1 AND s.id = $2`, [institutionId, sectionId], "Section not found.");
    if (!has(req, "examination.approve")) {
      const mine = await myTeacherId(req);
      if (!mine || mine !== section.class_teacher_id) fail(403, "Only the exam office and the class teacher can open this sheet.");
    }
    const { rows: classes } = await postgresService.query(
      "SELECT k.id, c.code, c.title, c.credits, k.results_published_at FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id WHERE k.section_id = $1 ORDER BY c.code", [sectionId]);

    const students = new Map<string, { studentId: string; studentNo: string; fullName: string; cells: Record<string, Cell> }>();
    for (const item of classes) {
      const { results, assessments } = await computeClass(item.id, institutionId);
      for (const row of results) {
        if (!students.has(row.studentId)) students.set(row.studentId, { studentId: row.studentId, studentNo: row.studentNo, fullName: row.fullName, cells: {} });
        students.get(row.studentId)!.cells[item.id] = {
          percent: row.percent, letter: row.letter, gradePoint: row.gradePoint, passed: row.passed, complete: row.complete && assessments.length > 0, resit: row.resit,
        };
      }
    }

    const list = [...students.values()].map((student) => {
      const cells = classes.map((item: any) => ({ credits: Number(item.credits), cell: student.cells[item.id] as Cell | undefined }));
      const complete = cells.length > 0 && cells.every((item: any) => item.cell?.complete);
      const credits = cells.reduce((sum: number, item: any) => sum + item.credits, 0);
      return {
        ...student, complete,
        failed: cells.filter((item: any) => item.cell?.complete && !item.cell.passed).length,
        gpa: complete && credits ? round2(cells.reduce((sum: number, item: any) => sum + item.cell.gradePoint * item.credits, 0) / credits) : null,
        average: complete ? round2(cells.reduce((sum: number, item: any) => sum + item.cell.percent, 0) / cells.length) : null,
        position: null as number | null,
      };
    });
    // Those who passed everything come first, then by GPA, then by marks. The same on all three: the same place.
    const ranked = list.filter((item) => item.complete).sort((a, b) => a.failed - b.failed || (b.gpa ?? 0) - (a.gpa ?? 0) || b.average! - a.average!);
    ranked.forEach((item, index) => {
      const above = ranked[index - 1];
      item.position = above && above.failed === item.failed && above.gpa === item.gpa && above.average === item.average ? above.position : index + 1;
    });
    const passed = ranked.filter((item) => !item.failed).length;
    return {
      section: { id: section.id, label: `${section.program_code} ${section.term_label} ${section.term_no} (${section.name})`, program: section.program_name, session: section.session_name, classTeacher: section.class_teacher },
      courses: classes.map((item: any) => ({ classId: item.id, code: item.code, title: item.title, credits: Number(item.credits), published: Boolean(item.results_published_at) })),
      students: list.sort((a, b) => a.studentNo.localeCompare(b.studentNo)),
      scale: (await gradingOf(institutionId)).gpaScale,
      summary: {
        students: list.length, complete: ranked.length, passed, passPercent: ranked.length ? round2((passed / ranked.length) * 100) : null,
        averageGpa: ranked.length ? round2(ranked.reduce((sum, item) => sum + (item.gpa ?? 0), 0) / ranked.length) : null,
      },
    };
  },
};
