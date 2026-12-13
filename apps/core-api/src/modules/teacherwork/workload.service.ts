import { postgresService } from "../../database/postgres";
import { fail, inTx, todayBd } from "../academics/academics.common";
import { Actor, audit } from "../identity/identity.service";
import { calendarService } from "../schedule/schedule.service";

// How much each teacher has this session, counted from the records: classes and credits, hours a
// week from the routine, exam duty to come, papers waiting for marks, and leave.

const CLASS = "FROM acad_classes k JOIN acad_courses co ON co.id = k.course_id JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id JOIN acad_programs p ON p.id = s.program_id";
const SECTION = "p.code || ' ' || p.term_label || ' ' || s.term_no || ' (' || s.name || ')'";
const num = (value: unknown) => Math.round(Number(value || 0) * 10) / 10;
// A paper whose day has gone by and whose marks are not locked yet.
const WAITING = `SELECT k.teacher_id, a.id, co.code, co.title, ${SECTION} AS section, e.name AS exam, COALESCE(a.exam_date, e.ends_on)::text AS held_on, ($2::date - COALESCE(a.exam_date, e.ends_on)) AS days,
    (SELECT COUNT(*)::int FROM acad_students st WHERE st.section_id = k.section_id AND st.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM acad_marks m WHERE m.assessment_id = a.id AND m.student_id = st.id AND (m.is_absent OR m.marks IS NOT NULL))) AS missing
  ${CLASS} JOIN acad_assessments a ON a.class_id = k.id JOIN acad_exams e ON e.id = a.exam_id
  WHERE k.institution_id = $1 AND se.is_current AND k.teacher_id IS NOT NULL AND a.locked_at IS NULL AND COALESCE(a.exam_date, e.ends_on) < $2::date AND ($3 = '' OR k.teacher_id = $3)`;
const TEACHERS = `SELECT t.id, t.employee_no, t.full_name, t.designation, t.status, t.department_id, d.name AS department, c.classes, c.credits, c.students, h.hours, h.days, h.slots,
    (SELECT COUNT(*)::int FROM exam_invigilators i WHERE i.teacher_id = t.id AND i.exam_date >= $2::date) AS duties,
    (SELECT COUNT(*)::int FROM acad_sections s JOIN acad_sessions se ON se.id = s.session_id WHERE s.class_teacher_id = t.id AND se.is_current) AS heads,
    (SELECT COALESCE(SUM(LEAST(l.to_date, $2::date + 30) - GREATEST(l.from_date, $2::date) + 1), 0)::int FROM hr_leave_requests l
      WHERE l.institution_id = $1 AND l.person_type = 'TEACHER' AND l.person_id = t.id AND l.status = 'APPROVED' AND l.to_date >= $2::date AND l.from_date <= $2::date + 30) AS leave_days
  FROM acad_teachers t LEFT JOIN acad_departments d ON d.id = t.department_id
  LEFT JOIN LATERAL (SELECT COUNT(*)::int AS classes, SUM(co.credits) AS credits, SUM((SELECT COUNT(*) FROM acad_students st WHERE st.section_id = k.section_id AND st.status = 'ACTIVE'))::int AS students ${CLASS} WHERE k.teacher_id = t.id AND se.is_current) c ON TRUE
  LEFT JOIN LATERAL (SELECT SUM(EXTRACT(EPOCH FROM r.ends_at - r.starts_at)) / 3600 AS hours, COUNT(DISTINCT r.weekday)::int AS days, COUNT(*)::int AS slots ${CLASS} JOIN acad_routine_slots r ON r.class_id = k.id WHERE k.teacher_id = t.id AND se.is_current) h ON TRUE
  WHERE t.institution_id = $1 AND t.status <> 'INACTIVE' AND ($3 = '' OR t.id = $3) ORDER BY t.full_name`;

const ask = async (sql: string, params: unknown[]): Promise<any[]> => (await postgresService.query(sql, params)).rows;
const limitsOf = async (institutionId: string) => {
  const [row] = await ask("SELECT max_hours, max_credits FROM tch_load_limits WHERE institution_id = $1", [institutionId]);
  return { maxHours: row ? Number(row.max_hours) : 20, maxCredits: row ? Number(row.max_credits) : 18 };
};

const loads = async (institutionId: string, teacherId = "") => {
  const params = [institutionId, todayBd(), teacherId];
  const [rows, waiting, limits] = await Promise.all([ask(TEACHERS, params), ask(WAITING, params), limitsOf(institutionId)]);
  const teachers = rows.map((row) => {
    const hours = num(row.hours), credits = num(row.credits), papers = waiting.filter((item) => item.teacher_id === row.id);
    return {
      id: row.id, employeeNo: row.employee_no, name: row.full_name, designation: row.designation, departmentId: row.department_id, department: row.department || "No department", onLeave: row.status === "ON_LEAVE",
      classes: row.classes, credits, students: row.students || 0, hours, days: row.days || 0, hasRoutine: row.slots > 0, duties: row.duties, heads: row.heads, leaveDays: row.leave_days,
      papersWaiting: papers.length, marksMissing: papers.reduce((sum, item) => sum + item.missing, 0),
      state: hours > limits.maxHours || credits > limits.maxCredits ? "OVER" : row.classes === 0 ? "FREE" : "FINE",
    };
  });
  return { limits, waiting, teachers };
};

export const workloadService = {
  async list(institutionId: string) {
    const { limits, teachers } = await loads(institutionId);
    const [none] = await ask(`SELECT COUNT(*)::int AS n ${CLASS} WHERE k.institution_id = $1 AND se.is_current AND k.teacher_id IS NULL`, [institutionId]);
    return { limits, teachers, classesWithoutTeacher: none.n };
  },

  async one(institutionId: string, teacherId: string) {
    const { limits, teachers: [teacher], waiting } = await loads(institutionId, teacherId);
    if (!teacherId || !teacher) return fail(404, "Teacher not found.");
    const today = todayBd(), mine = [institutionId, teacherId];
    const [classes, slots, duties, leave, weeklyOff] = await Promise.all([
      ask(`SELECT k.id, co.code, co.title, co.credits, ${SECTION} AS section, (SELECT COUNT(*)::int FROM acad_students st WHERE st.section_id = k.section_id AND st.status = 'ACTIVE') AS students,
          (SELECT COUNT(*)::int FROM acad_attendance_sessions a WHERE a.class_id = k.id) AS held, k.results_published_at IS NOT NULL AS published
        ${CLASS} WHERE k.institution_id = $1 AND k.teacher_id = $2 AND se.is_current ORDER BY co.code`, mine),
      ask(`SELECT r.weekday, TO_CHAR(r.starts_at, 'HH24:MI') AS starts_at, TO_CHAR(r.ends_at, 'HH24:MI') AS ends_at, r.room, co.code, ${SECTION} AS section
        ${CLASS} JOIN acad_routine_slots r ON r.class_id = k.id WHERE k.institution_id = $1 AND k.teacher_id = $2 AND se.is_current ORDER BY r.weekday, r.starts_at`, mine),
      ask(`SELECT i.exam_date::text AS on_date, TO_CHAR(i.starts_at, 'HH24:MI') AS starts_at, r.name AS room, e.name AS exam FROM exam_invigilators i JOIN exam_rooms r ON r.id = i.room_id JOIN acad_exams e ON e.id = i.exam_id
        WHERE i.teacher_id = $1 AND i.exam_date >= $2::date ORDER BY i.exam_date, i.starts_at LIMIT 50`, [teacherId, today]),
      ask(`SELECT from_date::text AS from_date, to_date::text AS to_date, days FROM hr_leave_requests
        WHERE institution_id = $1 AND person_type = 'TEACHER' AND person_id = $2 AND status = 'APPROVED' AND to_date >= $3::date ORDER BY from_date LIMIT 20`, [...mine, today]),
      calendarService.weeklyOff(institutionId),
    ]);
    return {
      limits, teacher, weeklyOff,
      classes: classes.map((row) => ({ id: row.id, course: `${row.code} ${row.title}`, section: row.section, credits: num(row.credits), students: row.students, held: row.held, isPublished: row.published })),
      slots: slots.map((row) => ({ weekday: Number(row.weekday), startsAt: row.starts_at, endsAt: row.ends_at, room: row.room, course: row.code, section: row.section })),
      duties: duties.map((row) => ({ on: row.on_date, startsAt: row.starts_at, room: row.room, exam: row.exam })),
      papers: waiting.map((row) => ({ id: row.id, course: `${row.code} ${row.title}`, section: row.section, exam: row.exam, heldOn: row.held_on, days: Number(row.days), missing: row.missing })).sort((a, b) => b.days - a.days),
      leave: leave.map((row) => ({ from: row.from_date, to: row.to_date, days: row.days })),
    };
  },

  async saveLimits(actor: Actor, body: any) {
    const read = (value: unknown, label: string) => {
      const number = Number(value);
      if (value === "" || value === null || !Number.isFinite(number) || number < 1 || number > 60 || Math.round(number * 10) !== Number((number * 10).toFixed(6))) fail(400, `${label} must be from 1 to 60, with at most one decimal.`);
      return number;
    };
    const hours = read(body?.maxHours, "Hours a week"), credits = read(body?.maxCredits, "Credits");
    await inTx(async (tx) => {
      await tx.query(
        `INSERT INTO tch_load_limits (institution_id, max_hours, max_credits, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (institution_id) DO UPDATE SET max_hours = EXCLUDED.max_hours, max_credits = EXCLUDED.max_credits, updated_by = EXCLUDED.updated_by, updated_at = NOW()`, [actor.institutionId, hours, credits, actor.email]);
      await audit(tx, actor, "teacher.workload.limits", "tch_load_limits", actor.institutionId, `Set the teachers' limits to ${hours} hours a week and ${credits} credits.`);
    });
    return limitsOf(actor.institutionId);
  },
};
