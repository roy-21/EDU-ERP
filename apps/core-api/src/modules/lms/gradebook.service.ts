import { postgresService } from "../../database/postgres";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { audit } from "../identity/identity.service";
import { fail, inTx } from "../academics/academics.common";
import { classLabel, roster, Viewer } from "../classroom/classroom.service";
import { managedClass, round2, seenClass } from "./lms.common";

// The gradebook: every assignment and quiz of a class, side by side. Marks can be sent to an exam's
// marks sheet for the class (for example "Class Test", 20% of the term), so they count toward the
// published result and GPA. Locked or published marks sheets are never changed.

export const gradebookService = {
  async get(v: Viewer, classId: string) {
    const cls = await seenClass(postgresService, v, classId);
    const students = await roster(postgresService, cls);
    const [assignments, quizzes, assessments, transfers] = await Promise.all([
      postgresService.query(
        `SELECT a.id, a.title, a.max_marks, a.due_at FROM lms_assignments a WHERE a.class_id = $1 AND a.status = 'PUBLISHED' ORDER BY a.due_at`, [classId]),
      postgresService.query(
        `SELECT z.id, z.title, z.closes_at, (SELECT COALESCE(SUM(points), 0) FROM lms_quiz_questions q WHERE q.quiz_id = z.id) AS out_of
         FROM lms_quizzes z WHERE z.class_id = $1 AND z.status = 'PUBLISHED' ORDER BY z.closes_at`, [classId]),
      postgresService.query(
        `SELECT a.id, a.max_marks, a.locked_at, e.name, e.weight, k.results_published_at FROM acad_assessments a JOIN acad_exams e ON e.id = a.exam_id
         JOIN acad_classes k ON k.id = a.class_id WHERE a.class_id = $1 ORDER BY e.created_at`, [classId]),
      postgresService.query("SELECT * FROM lms_mark_transfers WHERE class_id = $1 ORDER BY created_at DESC LIMIT 10", [classId]),
    ]);
    const { rows: submissionRows } = await postgresService.query(
      "SELECT assignment_id, student_id, final_marks, status, submitted_at, paper_received_at FROM lms_submissions WHERE assignment_id = ANY($1)", [assignments.rows.map((a: any) => a.id)]);
    const { rows: attemptRows } = await postgresService.query(
      "SELECT quiz_id, student_id, MAX(score) AS best FROM lms_quiz_attempts WHERE quiz_id = ANY($1) AND status = 'GRADED' GROUP BY quiz_id, student_id", [quizzes.rows.map((q: any) => q.id)]);
    const columns = [
      ...assignments.rows.map((a: any) => ({ type: "ASSIGNMENT", id: a.id, title: a.title, outOf: toMoney(a.max_marks), date: toIso(a.due_at) })),
      ...quizzes.rows.map((q: any) => ({ type: "QUIZ", id: q.id, title: q.title, outOf: toMoney(q.out_of), date: toIso(q.closes_at) })),
    ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const cell = (column: any, studentId: string) => {
      if (column.type === "ASSIGNMENT") {
        const row = submissionRows.find((s: any) => s.assignment_id === column.id && s.student_id === studentId);
        if (!row) return { score: null, state: "MISSING" };
        if (row.status === "SUBMITTED") return { score: null, state: "TO_MARK" };
        return { score: toMoney(row.final_marks), state: row.status };
      }
      const row = attemptRows.find((a: any) => a.quiz_id === column.id && a.student_id === studentId);
      return row ? { score: toMoney(row.best), state: "GRADED" } : { score: null, state: "MISSING" };
    };
    return {
      class: { id: cls.id, label: classLabel(cls) },
      columns,
      students: students.map((student: any) => {
        const cells = Object.fromEntries(columns.map((column) => [column.id, cell(column, student.id)]));
        const scored = columns.filter((column) => cells[column.id].score !== null);
        const got = scored.reduce((sum, column) => sum + (cells[column.id].score as number), 0);
        const possible = scored.reduce((sum, column) => sum + column.outOf, 0);
        return { studentId: student.id, studentNo: student.student_no, name: student.full_name, cells, percent: possible ? Math.round((got / possible) * 1000) / 10 : null };
      }),
      markSheets: assessments.rows.map((a: any) => ({
        id: a.id, exam: a.name, weight: toMoney(a.weight), maxMarks: toMoney(a.max_marks), locked: Boolean(a.locked_at), published: Boolean(a.results_published_at),
      })),
      transfers: transfers.rows.map((t: any) => ({ id: t.id, assessmentId: t.assessment_id, items: t.items, students: t.students, sentBy: t.sent_by, createdAt: toIso(t.created_at) })),
    };
  },

  // Marks for the chosen work, as a share of its full marks, scaled to the marks sheet's full marks.
  // With dryRun nothing is written; the preview shows what would be.
  async sendToMarkSheet(v: Viewer, classId: string, body: any) {
    const book = await this.get(v, classId);
    const sheet = book.markSheets.find((s: any) => s.id === body?.assessmentId);
    if (!sheet) fail(400, "Choose the exam marks sheet of this class.");
    if (sheet.locked || sheet.published) fail(409, "Those marks are locked or published. Ask someone with approve rights to unlock them first.");
    const chosen = book.columns.filter((column: any) => (body?.items || []).some((item: any) => item?.id === column.id));
    if (!chosen.length) fail(400, "Choose the assignments and quizzes to count.");
    const missingAsZero = body?.missingAsZero === true;
    const possible = chosen.reduce((sum: number, column: any) => sum + column.outOf, 0);
    const lines = book.students.map((student: any) => {
      const states = chosen.map((column: any) => student.cells[column.id]);
      const waiting = states.some((cell: any) => cell.state === "TO_MARK");
      const got = states.reduce((sum: number, cell: any) => sum + (cell.score ?? 0), 0);
      const nothing = states.every((cell: any) => cell.score === null);
      const marks = waiting || (nothing && !missingAsZero) ? null : round2((got / possible) * sheet.maxMarks);
      return { studentId: student.studentId, name: student.name, marks, note: waiting ? "Some work is not marked yet" : nothing && !missingAsZero ? "Nothing handed in" : "" };
    });
    if (body?.dryRun !== false) return { sheet, lines, possible };
    const cls = await managedClass(postgresService, v, classId);
    let written = 0;
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT locked_at FROM acad_assessments WHERE id = $1 FOR UPDATE", [sheet.id]);
      if (rows[0].locked_at) fail(409, "Those marks were locked a moment ago.");
      for (const line of lines.filter((item: any) => item.marks !== null)) {
        await tx.query(
          `INSERT INTO acad_marks (assessment_id, student_id, marks, is_absent, entered_by) VALUES ($1, $2, $3, FALSE, $4)
           ON CONFLICT (assessment_id, student_id) DO UPDATE SET marks = EXCLUDED.marks, is_absent = FALSE, entered_by = EXCLUDED.entered_by, updated_at = NOW()`,
          [sheet.id, line.studentId, line.marks, `${v.email} (from the gradebook)`]);
        written += 1;
      }
      await tx.query("INSERT INTO lms_mark_transfers (id, institution_id, class_id, assessment_id, items, students, sent_by) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [newId(), v.institutionId, classId, sheet.id, JSON.stringify(chosen.map((c: any) => ({ type: c.type, id: c.id, title: c.title }))), written, v.email]);
      await audit(tx, v, "Marks", "Gradebook", classId, `Sent ${chosen.length} item(s) to "${sheet.exam}" for ${classLabel(cls)}: ${written} student(s).`);
    });
    return { sheet, lines, possible, written };
  },
};
