import { postgresService } from "../../database/postgres";
import { amount, date, fail, inTx, one, text, whole } from "../academics/academics.common";
import { examsService, gradingOf } from "../academics/teaching.service";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";
import { hm, time } from "./timetable.service";

// Sitting a course again: a retake after failing it, an improvement after passing it. A student asks
// (or the office adds it), the office says yes with a day, and enters the new result out of 100.
// computeClass then counts the better of the two everywhere: results, transcript, GPA, promotion.

const DEFAULTS = { isOpen: true, allowImprovement: true, retakeMaxPoint: null as number | null, improveBelowPoint: null as number | null, maxTimes: 2 };
const numberOrNull = (value: any) => (value === null || value === undefined ? null : Number(value));

const SELECT = `SELECT x.*, st.student_no, st.full_name, c.code, c.title, c.credits, se.name AS session_name, p.code || ' ' || p.term_label || ' ' || s.term_no AS section
  FROM exam_resits x JOIN acad_students st ON st.id = x.student_id JOIN acad_classes k ON k.id = x.class_id JOIN acad_courses c ON c.id = k.course_id
  JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id JOIN acad_programs p ON p.id = s.program_id`;

const fromRow = (row: any) => ({
  id: row.id, kind: row.kind, status: row.status, reason: row.reason, studentId: row.student_id, studentNo: row.student_no, fullName: row.full_name,
  classId: row.class_id, courseCode: row.code, courseTitle: row.title, sessionName: row.session_name, section: row.section,
  oldPercent: Number(row.old_percent), percent: numberOrNull(row.percent), wasAbsent: row.was_absent, examDate: row.exam_date, startsAt: hm(row.starts_at), venue: row.venue,
  note: row.note, requestedBy: row.requested_by, decidedBy: row.decided_by, decidedAt: toIso(row.decided_at), resultAt: toIso(row.result_at), createdAt: toIso(row.created_at),
});

const tell = async (row: any, title: string, body: string) => {
  const { rows } = await postgresService.query(
    "SELECT id FROM erp_users WHERE institution_id = $1 AND linked_type = 'STUDENT' AND LOWER(linked_id) = LOWER($2) AND status = 'ACTIVE'", [row.institution_id, row.student_no]);
  await notificationService.send(rows.map((user: any) => ({ institutionId: row.institution_id, userId: user.id, kind: "EXAM", title, body, studentNo: row.student_no, link: "/portal?tab=exams", refKey: `resit:${row.id}:${row.status}:${row.percent ?? ""}:${row.exam_date ?? ""}` })));
};

export const resitsService = {
  async rules(institutionId: string) {
    const row = (await postgresService.query("SELECT * FROM exam_resit_rules WHERE institution_id = $1", [institutionId])).rows[0];
    return row
      ? { isOpen: row.is_open as boolean, allowImprovement: row.allow_improvement as boolean, retakeMaxPoint: numberOrNull(row.retake_max_point), improveBelowPoint: numberOrNull(row.improve_below_point), maxTimes: Number(row.max_times) }
      : DEFAULTS;
  },

  async saveRules(actor: Actor, body: any) {
    const top = Math.max(...(await gradingOf(actor.institutionId)).gradeRanges.map((range: any) => Number(range.gradePoint)));
    const point = (value: unknown, label: string) => (value === null || value === undefined || value === "" ? null : amount(value, label, 0, top));
    await postgresService.query(
      `INSERT INTO exam_resit_rules (institution_id, is_open, allow_improvement, retake_max_point, improve_below_point, max_times, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (institution_id) DO UPDATE SET is_open = EXCLUDED.is_open, allow_improvement = EXCLUDED.allow_improvement, retake_max_point = EXCLUDED.retake_max_point,
         improve_below_point = EXCLUDED.improve_below_point, max_times = EXCLUDED.max_times, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [actor.institutionId, body?.isOpen !== false, body?.allowImprovement !== false, point(body?.retakeMaxPoint, "Best grade point of a retake"), point(body?.improveBelowPoint, "Grade point for improvement"), whole(body?.maxTimes ?? 2, "Times", 1, 10), actor.email]);
    await audit(postgresService, actor, "Updated", "Exam", "", "Changed the rules for retakes and improvements.");
    return this.rules(actor.institutionId);
  },

  async list(institutionId: string, filters: { status?: string; kind?: string; studentId?: string }) {
    const { rows } = await postgresService.query(
      `${SELECT} WHERE x.institution_id = $1 AND ($2 = '' OR x.status = $2) AND ($3 = '' OR x.kind = $3) AND ($4 = '' OR x.student_id = $4)
       ORDER BY (x.status = 'REQUESTED') DESC, (x.status = 'APPROVED') DESC, x.created_at DESC LIMIT 500`,
      [institutionId, filters.status || "", filters.kind || "", filters.studentId || ""]);
    return rows.map(fromRow);
  },

  async one(institutionId: string, id: string) {
    return fromRow(await one(`${SELECT} WHERE x.institution_id = $1 AND x.id = $2`, [institutionId, id], "Request not found."));
  },

  // The published courses of a student, and for each whether it can be sat again now.
  async choices(institutionId: string, studentId: string) {
    const [rules, transcript, mine, grading] = await Promise.all([
      this.rules(institutionId), examsService.transcript(institutionId, studentId), this.list(institutionId, { studentId }), gradingOf(institutionId)]);
    const top = Math.max(...grading.gradeRanges.map((range: any) => Number(range.gradePoint)));
    return transcript.terms.flatMap((term: any) => term.courses.map((course: any) => {
      const kind = course.passed ? "IMPROVEMENT" : "RETAKE";
      const before = mine.filter((item: any) => item.classId === course.classId);
      const times = before.filter((item: any) => item.status === "DONE").length;
      let why = "";
      if (before.some((item: any) => ["REQUESTED", "APPROVED"].includes(item.status))) why = "Asked already.";
      else if (times >= rules.maxTimes) why = `Sat again ${times} time(s) already.`;
      else if (kind === "IMPROVEMENT" && !rules.allowImprovement) why = "There are no improvement exams here.";
      else if (kind === "IMPROVEMENT" && course.gradePoint >= Math.min(rules.improveBelowPoint ?? top, top)) why = "This result is too good to improve.";
      return { classId: course.classId, courseCode: course.courseCode, courseTitle: course.courseTitle, term: term.term, session: term.session, percent: course.percent, letter: course.letter, gradePoint: course.gradePoint, passed: course.passed, kind, allowed: !why, why };
    }));
  },

  async ask(actor: Actor, studentId: string, body: any, byStudent: boolean) {
    const student = await one("SELECT id, student_no, full_name FROM acad_students WHERE institution_id = $1 AND id = $2", [actor.institutionId, studentId], "Student not found.");
    if (byStudent && !(await this.rules(actor.institutionId)).isOpen) fail(409, "Your institution does not take requests now.");
    const choice: any = (await this.choices(actor.institutionId, studentId)).find((item: any) => item.classId === body?.classId);
    if (!choice) return fail(404, "There is no published result for that course.");
    if (!choice.allowed) fail(409, choice.why);
    const id = newId();
    await postgresService.query(
      "INSERT INTO exam_resits (id, institution_id, student_id, class_id, kind, reason, old_percent, requested_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, actor.institutionId, studentId, choice.classId, choice.kind, text(body?.reason, "Reason", 500), choice.percent, actor.email]
    ).catch((err: any) => (err.code === "23505" ? fail(409, "Asked already.") : Promise.reject(err)));
    await audit(postgresService, actor, "Requested", "Resit", id, `${student.full_name} (${student.student_no}): ${choice.kind === "RETAKE" ? "retake" : "improvement"} of ${choice.courseCode}.`);
    return this.one(actor.institutionId, id);
  },

  async decide(actor: Actor, id: string, body: any) {
    const yes = body?.approve === true;
    const note = text(body?.note, "Note", 500, !yes);
    const examDate = yes ? date(body?.examDate, "Exam date") : null;
    const values = [examDate, yes && body?.startsAt ? time(body.startsAt, "Start") : null, yes ? text(body?.venue, "Place", 100) : ""];
    await inTx(async (tx) => {
      const { rows: [row] } = await tx.query(`${SELECT} WHERE x.institution_id = $1 AND x.id = $2 FOR UPDATE OF x`, [actor.institutionId, id]);
      if (!row) fail(404, "Request not found.");
      // An approved one may get another day, or be turned down, until its result is in.
      if (!["REQUESTED", "APPROVED"].includes(row.status)) fail(409, "This request is closed.");
      await tx.query("UPDATE exam_resits SET status = $2, note = $3, exam_date = $4, starts_at = $5, venue = $6, decided_by = $7, decided_at = NOW() WHERE id = $1", [id, yes ? "APPROVED" : "REJECTED", note, ...values, actor.email]);
      await audit(tx, actor, yes ? "Approved" : "Rejected", "Resit", id, `${yes ? "Approved" : "Turned down"} ${row.full_name}'s ${row.kind.toLowerCase()} of ${row.code}.`);
    });
    const { rows: [row] } = await postgresService.query(`${SELECT} WHERE x.id = $1`, [id]);
    const when = `It is on ${row.exam_date}${row.starts_at ? ` at ${hm(row.starts_at)}` : ""}${row.venue ? `, ${row.venue}` : ""}.`;
    await tell(row, `${row.code} ${row.kind === "RETAKE" ? "retake" : "improvement"}: ${yes ? "approved" : "not approved"}`, yes ? `You can sit the exam. ${when}` : row.note);
    return fromRow(row);
  },

  // A wrong result can be entered again; the audit keeps both.
  async result(actor: Actor, id: string, body: any) {
    const absent = body?.absent === true;
    const percent = absent ? 0 : amount(body?.percent, "Result", 0, 100);
    await inTx(async (tx) => {
      const { rows: [row] } = await tx.query(`${SELECT} WHERE x.institution_id = $1 AND x.id = $2 FOR UPDATE OF x`, [actor.institutionId, id]);
      if (!row) fail(404, "Request not found.");
      if (!["APPROVED", "DONE"].includes(row.status)) fail(409, "Approve the request first.");
      await tx.query("UPDATE exam_resits SET status = 'DONE', percent = $2, was_absent = $3, result_by = $4, result_at = NOW() WHERE id = $1", [id, percent, absent, actor.email]);
      await audit(tx, actor, "Marks", "Resit", id, `${row.full_name}, ${row.code}: ${absent ? "absent" : `${percent}%`}${row.percent !== null ? ` (was ${row.percent}%)` : ""}; first result ${row.old_percent}%.`);
    });
    const { rows: [row] } = await postgresService.query(`${SELECT} WHERE x.id = $1`, [id]);
    await tell(row, `${row.code}: new result`, absent ? "You were marked absent, so your first result stays." : `${percent}%. The better of your two results counts.`);
    return fromRow(row);
  },

  // The student's own, while nobody has decided.
  async cancel(actor: Actor, studentId: string, id: string) {
    const { rowCount } = await postgresService.query("UPDATE exam_resits SET status = 'CANCELLED' WHERE institution_id = $1 AND student_id = $2 AND id = $3 AND status = 'REQUESTED'", [actor.institutionId, studentId, id]);
    if (!rowCount) fail(409, "This request was decided already.");
    await audit(postgresService, actor, "Cancelled", "Resit", id, "Took back a request to sit a course again.");
    return this.one(actor.institutionId, id);
  },
};
