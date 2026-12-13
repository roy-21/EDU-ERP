import { postgresService } from "../../database/postgres";
import { NewNotice, notificationService } from "./notifications.service";
import { queueAbsenceEmails } from "./absence-email.service";

// After a teacher saves attendance, each guardian of a child marked ABSENT hears about it at once.
// A child on approved leave is already EXCUSED by then (attendanceService.save), so they are not
// reported. If the mark is later corrected, the same notice turns into a correction (and the
// email, see absence-email.service, is cancelled or followed by a correction). Days older
// than the edit window are not reported: an old register being filled in is not news.

const ALERT_WINDOW_DAYS = 7;
const todayBd = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const STATUS_WORD: Record<string, string> = { PRESENT: "present", LATE: "late", EXCUSED: "excused" };

export const absenceAlerts = {
  // onlyStudentId: one student's mark was corrected from a grievance case. Their earlier notice is
  // corrected however old the day is, and nobody else in the register hears anything.
  async afterSave(institutionId: string, sessionId: string, onlyStudentId: string | null = null) {
    const session = (await postgresService.query(
      `SELECT a.id, a.held_on, a.slot, a.taken_by, k.id AS class_id, c.code, c.title, t.full_name AS teacher_name
       FROM acad_attendance_sessions a JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses c ON c.id = k.course_id
       LEFT JOIN acad_teachers t ON t.id = k.teacher_id WHERE a.institution_id = $1 AND a.id = $2`, [institutionId, sessionId])).rows[0];
    if (!session) return { alerted: 0, corrected: 0 };
    const heldOn = String(session.held_on);
    const age = Math.round((Date.parse(todayBd()) - Date.parse(heldOn)) / 86_400_000);
    if (!onlyStudentId && age > ALERT_WINDOW_DAYS) return { alerted: 0, corrected: 0 };

    const { rows } = await postgresService.query(
      `SELECT m.student_id, m.status, st.student_no, st.full_name, l.guardian_user_id
       FROM acad_attendance_marks m JOIN acad_students st ON st.id = m.student_id
       JOIN erp_guardian_links l ON l.institution_id = st.institution_id AND LOWER(l.student_id) = LOWER(st.student_no)
       JOIN erp_users u ON u.id = l.guardian_user_id AND u.status = 'ACTIVE'
       WHERE m.session_id = $1 AND ($2::text IS NULL OR m.student_id = $2)`, [sessionId, onlyStudentId]);
    if (rows.length === 0) return { alerted: 0, corrected: 0 };

    // Earlier absence notices for this register, to turn into corrections if the mark changed.
    const refs = rows.map((row: any) => `absent:${sessionId}:${row.student_id}`);
    const earlier = new Set((await postgresService.query(
      "SELECT user_id, ref_key FROM erp_user_notifications WHERE ref_key = ANY($1) AND kind = 'ABSENT'", [refs])).rows.map((row: any) => `${row.user_id}|${row.ref_key}`));

    const subject = `${session.title} (${session.code})`;
    const when = `${heldOn}, period ${session.slot}`;
    const notices: NewNotice[] = [];
    for (const row of rows) {
      const refKey = `absent:${sessionId}:${row.student_id}`;
      const base = {
        institutionId, userId: row.guardian_user_id, studentNo: row.student_no, refKey,
        link: `/portal?student=${encodeURIComponent(row.student_no)}`,
        data: { sessionId, classId: session.class_id, heldOn, slot: session.slot, courseTitle: session.title, status: row.status },
      };
      if (row.status === "ABSENT") {
        notices.push({
          ...base, kind: "ABSENT",
          title: `${row.full_name} is absent from ${session.title}`,
          body: `${row.full_name} was marked absent in ${subject} on ${when}${session.teacher_name ? ` (teacher: ${session.teacher_name})` : ""}. If your child is unwell or this is a mistake, apply for leave or message the teacher.`,
        });
      } else if (earlier.has(`${row.guardian_user_id}|${refKey}`)) {
        notices.push({
          ...base, kind: "ABSENT_CORRECTED",
          title: `Correction: ${row.full_name} was not absent`,
          body: `The register for ${subject} on ${when} was corrected: ${row.full_name} is now marked ${STATUS_WORD[row.status] || row.status.toLowerCase()}.`,
        });
      }
    }
    const sent = await notificationService.send(notices);
    // The same notices go out by email after a short grace period.
    await queueAbsenceEmails(sent.filter((n) => n.kind === "ABSENT").map((n) => n.id), sent.filter((n) => n.kind === "ABSENT_CORRECTED").map((n) => n.id));
    return { alerted: sent.filter((n) => n.kind === "ABSENT").length, corrected: sent.filter((n) => n.kind === "ABSENT_CORRECTED").length };
  },
};
