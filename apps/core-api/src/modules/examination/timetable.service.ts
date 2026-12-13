import { postgresService } from "../../database/postgres";
import { date, fail, inTx, one, text } from "../academics/academics.common";
import { toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { calendarService } from "../schedule/schedule.service";

// When each paper of an exam is written. A paper is one class's assessment in the exam.

export const time = (value: unknown, label: string): string => {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(:\d{2})?$/.exec(text(value, label, 8, true));
  if (!match) return fail(400, `${label} must be a time like 10:00.`);
  return `${match[1].padStart(2, "0")}:${match[2]}`;
};
export const hm = (value: string | null): string | null => (value ? String(value).slice(0, 5) : null);

const loadExam = (institutionId: string, examId: string) => one(
  "SELECT e.*, s.name AS session_name FROM acad_exams e JOIN acad_sessions s ON s.id = e.session_id WHERE e.institution_id = $1 AND e.id = $2", [institutionId, examId], "Exam not found.");

// Papers of an exam, soonest first; those without a date last.
export const papersOf = async (examId: string): Promise<any[]> => (await postgresService.query(
  `SELECT a.id, a.class_id, a.exam_date, a.starts_at, a.ends_at, k.section_id, c.code, c.title, c.course_type, t.full_name AS teacher,
     p.code || ' ' || p.term_label || ' ' || s.term_no || ' (' || s.name || ')' AS section,
     (SELECT COUNT(*)::int FROM acad_students st WHERE st.section_id = k.section_id AND st.status = 'ACTIVE') AS students,
     (SELECT COUNT(*)::int FROM exam_seats x WHERE x.assessment_id = a.id) AS seated
   FROM acad_assessments a JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses c ON c.id = k.course_id JOIN acad_sections s ON s.id = k.section_id
   JOIN acad_programs p ON p.id = s.program_id LEFT JOIN acad_teachers t ON t.id = k.teacher_id
   WHERE a.exam_id = $1 ORDER BY a.exam_date NULLS LAST, a.starts_at, p.code, s.term_no, s.name, c.code`, [examId])).rows;

const paperFromRow = (row: any) => ({
  assessmentId: row.id, courseCode: row.code, courseTitle: row.title, courseType: row.course_type, section: row.section, sectionId: row.section_id, teacher: row.teacher,
  students: row.students, seated: row.seated, examDate: row.exam_date, startsAt: hm(row.starts_at), endsAt: hm(row.ends_at),
});

export const timetableService = {
  async view(institutionId: string, examId: string) {
    const exam = await loadExam(institutionId, examId);
    const papers = (await papersOf(examId)).map(paperFromRow);
    // Days on which the institution is closed are allowed, but pointed out.
    const days = [...new Set(papers.map((paper) => paper.examDate).filter(Boolean))].sort() as string[];
    const warnings: string[] = [];
    if (days.length) {
      const off = await calendarService.weeklyOff(institutionId);
      const { rows } = await postgresService.query("SELECT starts_on, ends_on, title FROM acad_calendar_days WHERE institution_id = $1 AND kind = 'HOLIDAY' AND starts_on <= $3 AND ends_on >= $2", [institutionId, days[0], days[days.length - 1]]);
      for (const day of days) {
        const holiday = rows.find((row: any) => row.starts_on <= day && row.ends_on >= day);
        if (holiday) warnings.push(`${day} is a holiday: ${holiday.title}.`);
        else if (off.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) warnings.push(`${day} is a weekly day off.`);
      }
    }
    return {
      exam: { id: exam.id, name: exam.name, sessionName: exam.session_name, startsOn: exam.starts_on, endsOn: exam.ends_on, publishedAt: toIso(exam.schedule_published_at), seatsPublishedAt: toIso(exam.seats_published_at) },
      papers, warnings, undated: papers.filter((paper) => !paper.examDate && paper.students > 0).length,
    };
  },

  // Saves the papers sent. A section cannot write two papers at once. A moved paper loses its seats.
  async save(actor: Actor, examId: string, body: any) {
    const exam = await loadExam(actor.institutionId, examId);
    const sent: any[] = Array.isArray(body?.papers) ? body.papers : fail(400, "Send the papers as a list.");
    const papers = new Map<string, any>((await papersOf(examId)).map((row: any) => [row.id, { ...row, starts_at: hm(row.starts_at), ends_at: hm(row.ends_at) }]));
    const moved: string[] = [];
    for (const item of sent) {
      const paper: any = papers.get(item?.assessmentId) || fail(400, "A paper in the list is not in this exam.");
      const examDate = date(item.examDate, `${paper.code} date`);
      const startsAt = examDate ? time(item.startsAt, `${paper.code} start`) : null;
      const endsAt = examDate ? time(item.endsAt, `${paper.code} end`) : null;
      if (examDate && endsAt! <= startsAt!) fail(400, `${paper.code}: the end must be after the start.`);
      if (examDate && ((exam.starts_on && examDate < exam.starts_on) || (exam.ends_on && examDate > exam.ends_on))) fail(400, `${paper.code}: ${examDate} is outside the exam (${exam.starts_on || "…"} to ${exam.ends_on || "…"}).`);
      if (paper.exam_date !== examDate || paper.starts_at !== startsAt || paper.ends_at !== endsAt) moved.push(paper.id);
      Object.assign(paper, { exam_date: examDate, starts_at: startsAt, ends_at: endsAt });
    }
    const dated = [...papers.values()].filter((paper) => paper.exam_date);
    dated.forEach((a, index) => dated.slice(index + 1).forEach((b) => {
      if (a.section_id === b.section_id && a.exam_date === b.exam_date && a.starts_at < b.ends_at && b.starts_at < a.ends_at) fail(409, `${a.section} has ${a.code} and ${b.code} at the same time on ${a.exam_date}.`);
    }));
    let seatsCleared = 0;
    await inTx(async (tx) => {
      for (const id of moved) {
        const paper = papers.get(id);
        seatsCleared += (await tx.query("DELETE FROM exam_seats WHERE assessment_id = $1", [id])).rowCount || 0;
        await tx.query("UPDATE acad_assessments SET exam_date = $2, starts_at = $3, ends_at = $4 WHERE id = $1", [id, paper.exam_date, paper.starts_at, paper.ends_at]);
      }
      // Invigilators of a sitting nobody writes any more.
      await tx.query(
        `DELETE FROM exam_invigilators i WHERE i.exam_id = $1 AND NOT EXISTS (
           SELECT 1 FROM acad_assessments a WHERE a.exam_id = i.exam_id AND a.exam_date = i.exam_date AND a.starts_at = i.starts_at)`, [examId]);
      if (moved.length) await audit(tx, actor, "Timetable", "Exam", examId, `Set the time of ${moved.length} paper(s) of ${exam.name}.`);
    });
    return { ...(await this.view(actor.institutionId, examId)), seatsCleared };
  },

  async publish(actor: Actor, examId: string, published: boolean) {
    const { exam, papers } = await this.view(actor.institutionId, examId);
    if (published && !papers.some((paper) => paper.examDate)) fail(409, "No paper has a date yet.");
    await postgresService.query("UPDATE acad_exams SET schedule_published_at = $2 WHERE id = $1", [examId, published ? new Date() : null]);
    await audit(postgresService, actor, published ? "Published" : "Withdrawn", "Exam", examId, `${published ? "Published" : "Withdrew"} the timetable of ${exam.name}.`);
    return this.view(actor.institutionId, examId);
  },
};
