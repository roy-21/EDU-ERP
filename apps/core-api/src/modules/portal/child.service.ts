import { postgresService } from "../../database/postgres";
import { db } from "../../database/db";
import { toIso } from "../hostel/hostel.common";
import { fail, todayBd } from "../academics/academics.common";
import { examsService } from "../academics/teaching.service";
import { WEEKDAYS, calendarService, routineService } from "../schedule/schedule.service";

// One student as their guardian (or the student) sees them: every subject with its teacher, how the
// student did in each exam and class test against the class, quizzes, assignments and practice,
// attendance per subject, skills, and a list of what to work on and what is going well. Also a
// month of attendance day by day (class days, absences, leave, holidays, off days) and the routine.
//
// Marks show once the teacher has locked them or the class's results are published; quizzes once
// marked; assignments once returned. Nothing here changes a record.

const round1 = (value: number) => Math.round(value * 10) / 10;
const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));
const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : null);

export const studentRow = async (institutionId: string, studentNo: string) => {
  const row = (await postgresService.query(
    `SELECT st.*, p.name AS program_name, p.term_label, s.term_no, s.name AS section_name, se.name AS session_name,
       ct.full_name AS class_teacher, ct.designation AS class_teacher_designation, ct.id AS class_teacher_id
     FROM acad_students st JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections s ON s.id = st.section_id
     LEFT JOIN acad_sessions se ON se.id = s.session_id LEFT JOIN acad_teachers ct ON ct.id = s.class_teacher_id
     WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2)`, [institutionId, studentNo])).rows[0];
  return row || null;
};

const passMarks = async (institutionId: string) => {
  const row = (await postgresService.query("SELECT data FROM erp_settings WHERE tenant_id = $1 AND section = 'grading'", [institutionId])).rows[0];
  return Number(row?.data?.passMarks ?? db.gradingConfig.passMarks ?? 40);
};

type Point = { level: "HIGH" | "MEDIUM" | "LOW"; area: string; subject: string | null; text: string };

export const childService = {
  async overview(institutionId: string, studentNo: string) {
    const student = await studentRow(institutionId, studentNo);
    if (!student) return { enrolled: false };
    const pass = await passMarks(institutionId);
    const { rows: classRows } = await postgresService.query(
      `SELECT k.id, c.code, c.title, c.credits, k.results_published_at, t.id AS teacher_id, t.full_name AS teacher_name, t.designation
       FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id LEFT JOIN acad_teachers t ON t.id = k.teacher_id
       WHERE k.institution_id = $1 AND k.section_id = $2 ORDER BY c.code`, [institutionId, student.section_id || ""]);
    const classIds = classRows.map((row: any) => row.id);

    const [attendance, exams, quizzes, assignments, practice, skills, transcript] = await Promise.all([
      postgresService.query(
        `SELECT a.class_id, COUNT(*) FILTER (WHERE m.status = 'PRESENT') AS present, COUNT(*) FILTER (WHERE m.status = 'LATE') AS late,
           COUNT(*) FILTER (WHERE m.status = 'ABSENT') AS absent, COUNT(*) FILTER (WHERE m.status = 'EXCUSED') AS excused
         FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id WHERE m.student_id = $1 AND a.class_id = ANY($2) GROUP BY a.class_id`,
        [student.id, classIds]),
      postgresService.query(
        `SELECT a.id, a.class_id, e.name, e.weight, a.max_marks, COALESCE(a.exam_date, e.starts_on) AS held_on, mk.marks, COALESCE(mk.is_absent, FALSE) AS is_absent,
           (SELECT AVG(x.marks / a.max_marks * 100) FROM acad_marks x WHERE x.assessment_id = a.id AND x.marks IS NOT NULL) AS class_avg,
           (SELECT MAX(x.marks / a.max_marks * 100) FROM acad_marks x WHERE x.assessment_id = a.id AND x.marks IS NOT NULL) AS class_best,
           (SELECT COUNT(*) FROM acad_marks x WHERE x.assessment_id = a.id AND x.marks IS NOT NULL) AS takers,
           CASE WHEN mk.marks IS NULL THEN NULL ELSE 1 + (SELECT COUNT(*) FROM acad_marks x WHERE x.assessment_id = a.id AND x.marks > mk.marks) END AS position
         FROM acad_assessments a JOIN acad_exams e ON e.id = a.exam_id JOIN acad_classes k ON k.id = a.class_id
         LEFT JOIN acad_marks mk ON mk.assessment_id = a.id AND mk.student_id = $2
         WHERE a.class_id = ANY($1) AND (a.locked_at IS NOT NULL OR k.results_published_at IS NOT NULL)
         ORDER BY COALESCE(a.exam_date, e.starts_on, e.created_at::date), e.created_at`, [classIds, student.id]),
      postgresService.query(
        `SELECT q.id, q.class_id, q.title, q.closes_at, q.closes_at < NOW() AS closed,
           (SELECT MAX(t.score / NULLIF(t.out_of, 0) * 100) FROM lms_quiz_attempts t WHERE t.quiz_id = q.id AND t.student_id = $2 AND t.status = 'GRADED') AS best,
           EXISTS (SELECT 1 FROM lms_quiz_attempts t WHERE t.quiz_id = q.id AND t.student_id = $2 AND t.submitted_at IS NOT NULL) AS tried
         FROM lms_quizzes q WHERE q.class_id = ANY($1) AND q.status = 'PUBLISHED' AND q.opens_at <= NOW() ORDER BY q.closes_at`, [classIds, student.id]),
      postgresService.query(
        `SELECT g.id, g.class_id, g.title, g.max_marks, g.due_at, s.status, s.final_marks, s.late_days,
           (s.submitted_at IS NOT NULL OR s.paper_received_at IS NOT NULL) AS handed_in,
           COALESCE(x.due_at, g.late_until, g.due_at) < NOW() AS past_due
         FROM lms_assignments g LEFT JOIN lms_submissions s ON s.assignment_id = g.id AND s.student_id = $2
         LEFT JOIN lms_extensions x ON x.assignment_id = g.id AND x.student_id = $2
         WHERE g.class_id = ANY($1) AND g.status = 'PUBLISHED' ORDER BY g.due_at`, [classIds, student.id]),
      postgresService.query(
        `SELECT p.class_id, COUNT(*) AS attempts, AVG(a.score::numeric / NULLIF(a.out_of, 0) * 100) AS average
         FROM cls_practice_attempts a JOIN cls_practice_sets p ON p.id = a.set_id WHERE a.student_id = $2 AND p.class_id = ANY($1) GROUP BY p.class_id`,
        [classIds, student.id]),
      student.identity_id
        ? postgresService.query(
          `SELECT kind, category, title, level, verification FROM student_portfolio_items WHERE identity_id = $1 AND kind IN ('SKILL', 'ACHIEVEMENT')
           ORDER BY kind DESC, (verification <> 'SELF_DECLARED') DESC, created_at DESC LIMIT 50`, [student.identity_id])
        : Promise.resolve({ rows: [] as any[] }),
      examsService.transcript(institutionId, student.id),
    ]);

    // Published grades of this term's courses.
    const termKey = `${student.term_label} ${student.term_no}`;
    const thisTerm = transcript.terms.find((term: any) => term.session === student.session_name && term.term === termKey);
    const grades = new Map<string, any>((thisTerm?.courses || []).map((course: any) => [course.courseCode, course]));

    const points: Point[] = [];
    const strengths: Point[] = [];
    let present = 0; let late = 0; let absent = 0; let excused = 0;

    const subjects = classRows.map((klass: any) => {
      const att = attendance.rows.find((row: any) => row.class_id === klass.id);
      const a = { present: Number(att?.present || 0), late: Number(att?.late || 0), absent: Number(att?.absent || 0), excused: Number(att?.excused || 0) };
      present += a.present; late += a.late; absent += a.absent; excused += a.excused;
      const attendancePercent = pct(a.present + a.late, a.present + a.late + a.absent);

      const examList = exams.rows.filter((row: any) => row.class_id === klass.id).map((row: any) => {
        const marks = num(row.marks);
        const max = Number(row.max_marks);
        return {
          name: row.name, heldOn: row.held_on, maxMarks: max, marks, absent: row.is_absent, percent: marks === null ? null : round1((marks / max) * 100),
          classAverage: row.class_avg === null ? null : round1(Number(row.class_avg)), classBest: row.class_best === null ? null : round1(Number(row.class_best)),
          position: num(row.position), takers: Number(row.takers),
        };
      });
      const scored = examList.filter((exam: any) => exam.percent !== null);
      const examAverage = scored.length ? round1(scored.reduce((sum: number, exam: any) => sum + exam.percent, 0) / scored.length) : null;
      const compared = scored.filter((exam: any) => exam.classAverage !== null);
      const classAverage = compared.length ? round1(compared.reduce((sum: number, exam: any) => sum + exam.classAverage, 0) / compared.length) : null;
      const last = scored[scored.length - 1];
      const before = scored[scored.length - 2];

      const quizList = quizzes.rows.filter((row: any) => row.class_id === klass.id).map((row: any) => ({
        title: row.title, closesAt: toIso(row.closes_at), percent: row.best === null ? null : round1(Number(row.best)), missed: row.closed && !row.tried,
      }));
      const quizScored = quizList.filter((quiz: any) => quiz.percent !== null);
      const quizAverage = quizScored.length ? round1(quizScored.reduce((sum: number, quiz: any) => sum + quiz.percent, 0) / quizScored.length) : null;

      const workList = assignments.rows.filter((row: any) => row.class_id === klass.id).map((row: any) => ({
        title: row.title, dueAt: toIso(row.due_at), handedIn: row.handed_in, late: Number(row.late_days || 0) > 0,
        missing: !row.handed_in && row.past_due,
        percent: row.status === "RETURNED" && row.final_marks !== null ? round1((Number(row.final_marks) / Number(row.max_marks)) * 100) : null,
      }));
      const workScored = workList.filter((work: any) => work.percent !== null);
      const assignmentAverage = workScored.length ? round1(workScored.reduce((sum: number, work: any) => sum + work.percent, 0) / workScored.length) : null;
      const missing = workList.filter((work: any) => work.missing);

      const prac = practice.rows.find((row: any) => row.class_id === klass.id);
      const grade = grades.get(klass.code);
      const subject = `${klass.code} ${klass.title}`;

      // What to work on in this subject.
      if (attendancePercent !== null && attendancePercent < 75 && a.present + a.late + a.absent >= 3) {
        points.push({ level: attendancePercent < 60 ? "HIGH" : "MEDIUM", area: "ATTENDANCE", subject, text: `Attendance in ${klass.title} is ${attendancePercent}% (${a.absent} classes missed); 75% is needed.` });
      }
      for (const exam of examList) {
        if (exam.absent) points.push({ level: "HIGH", area: "EXAM", subject, text: `Was absent from the ${exam.name} of ${klass.title}.` });
        else if (exam.percent !== null && exam.percent < pass) points.push({ level: "HIGH", area: "EXAM", subject, text: `Scored ${exam.percent}% in the ${exam.name} of ${klass.title}; the pass mark is ${pass}%.` });
      }
      if (examAverage !== null && classAverage !== null && examAverage < classAverage - 10) {
        points.push({ level: "MEDIUM", area: "EXAM", subject, text: `Below the class in ${klass.title}: ${examAverage}% against a class average of ${classAverage}%.` });
      }
      if (last && before && last.percent < before.percent - 10) {
        points.push({ level: "MEDIUM", area: "TREND", subject, text: `${klass.title} fell from ${before.percent}% (${before.name}) to ${last.percent}% (${last.name}).` });
      }
      if (missing.length) {
        points.push({ level: missing.length > 1 ? "HIGH" : "MEDIUM", area: "ASSIGNMENT", subject, text: `${missing.length} assignment${missing.length > 1 ? "s" : ""} in ${klass.title} not handed in: ${missing.map((work: any) => work.title).join(", ")}.` });
      }
      const missedQuizzes = quizList.filter((quiz: any) => quiz.missed);
      if (missedQuizzes.length) points.push({ level: "MEDIUM", area: "QUIZ", subject, text: `Missed ${missedQuizzes.length} quiz${missedQuizzes.length > 1 ? "zes" : ""} in ${klass.title}.` });
      if (quizAverage !== null && quizAverage < 50) points.push({ level: "MEDIUM", area: "QUIZ", subject, text: `Quiz average in ${klass.title} is ${quizAverage}%.` });
      if (grade && grade.passed === false) points.push({ level: "HIGH", area: "RESULT", subject, text: `Failed ${klass.title} in the published result (${grade.letter}).` });

      // What is going well.
      if (examAverage !== null && (examAverage >= 80 || (classAverage !== null && examAverage >= classAverage + 10))) {
        strengths.push({ level: "LOW", area: "EXAM", subject, text: `Strong in ${klass.title}: ${examAverage}%${classAverage !== null ? ` against a class average of ${classAverage}%` : ""}.` });
      }
      if (last && before && last.percent >= before.percent + 10) {
        strengths.push({ level: "LOW", area: "TREND", subject, text: `${klass.title} improved from ${before.percent}% to ${last.percent}%.` });
      }

      return {
        classId: klass.id, courseCode: klass.code, courseTitle: klass.title, credits: Number(klass.credits),
        teacher: klass.teacher_id ? { id: klass.teacher_id, name: klass.teacher_name, designation: klass.designation } : null,
        attendance: { ...a, percent: attendancePercent },
        exams: examList, examAverage, classAverage,
        quizzes: quizList, quizAverage,
        assignments: workList, assignmentAverage, missingAssignments: missing.length,
        practice: prac ? { attempts: Number(prac.attempts), average: prac.average === null ? null : round1(Number(prac.average)) } : null,
        result: grade ? { letter: grade.letter, gradePoint: grade.gradePoint, percent: grade.percent, passed: grade.passed } : null,
      };
    });

    const overallAttendance = pct(present + late, present + late + absent);
    if (overallAttendance !== null && overallAttendance < 75) {
      points.unshift({ level: "HIGH", area: "ATTENDANCE", subject: null, text: `Overall attendance is ${overallAttendance}%; 75% is needed.` });
    } else if (overallAttendance !== null && overallAttendance >= 95 && present + late + absent >= 10) {
      strengths.push({ level: "LOW", area: "ATTENDANCE", subject: null, text: `Excellent attendance: ${overallAttendance}%.` });
    }
    if (late >= 3) points.push({ level: "LOW", area: "ATTENDANCE", subject: null, text: `Came late ${late} times.` });
    const skillRows = skills.rows;
    const verified = skillRows.filter((row: any) => row.verification !== "SELF_DECLARED");
    if (verified.length) strengths.push({ level: "LOW", area: "SKILL", subject: null, text: `${verified.length} skill${verified.length > 1 ? "s or achievements" : " or achievement"} verified by an institution.` });
    const order = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    points.sort((x, y) => order[x.level] - order[y.level]);

    const allExams = subjects.flatMap((s: any) => s.exams.filter((e: any) => e.percent !== null));
    return {
      enrolled: true,
      student: {
        studentNo: student.student_no, name: student.full_name, status: student.status, program: student.program_name,
        section: student.section_name ? `${student.term_label} ${student.term_no} (${student.section_name})` : null, session: student.session_name,
        classTeacher: student.class_teacher_id ? { id: student.class_teacher_id, name: student.class_teacher, designation: student.class_teacher_designation } : null,
      },
      passMarks: pass,
      summary: {
        attendancePercent: overallAttendance, present, late, absent, excused,
        examAverage: allExams.length ? round1(allExams.reduce((sum: number, e: any) => sum + e.percent, 0) / allExams.length) : null,
        missingAssignments: subjects.reduce((sum: number, s: any) => sum + s.missingAssignments, 0),
        gpa: thisTerm?.gpa ?? null, cgpa: transcript.cgpa,
      },
      improve: points,
      strengths,
      subjects,
      skills: skillRows.map((row: any) => ({ kind: row.kind, category: row.category, title: row.title, level: row.level, verified: row.verification !== "SELF_DECLARED" })),
    };
  },

  // One month, day by day.
  async attendanceMonth(institutionId: string, studentNo: string, month?: string) {
    const student = await studentRow(institutionId, studentNo);
    if (!student) return { enrolled: false };
    const ym = month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : todayBd().slice(0, 7);
    const first = `${ym}-01`;
    const days = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
    const last = `${ym}-${String(days).padStart(2, "0")}`;
    const [{ rows: marks }, { rows: leaves }, calendar] = await Promise.all([
      postgresService.query(
        `SELECT a.held_on, a.slot, c.code, c.title, m.status, m.note FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id
         JOIN acad_classes k ON k.id = a.class_id JOIN acad_courses c ON c.id = k.course_id
         WHERE m.student_id = $1 AND a.held_on BETWEEN $2 AND $3 ORDER BY a.held_on, a.slot, c.code`, [student.id, first, last]),
      postgresService.query(
        `SELECT leave_type, status, COALESCE(approved_from, from_date) AS from_on, COALESCE(approved_to, to_date) AS to_on, reason FROM student_leaves
         WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND status IN ('APPROVED', 'PENDING')
           AND COALESCE(approved_to, to_date) >= $3 AND COALESCE(approved_from, from_date) <= $4`, [institutionId, student.student_no, first, last]),
      calendarService.list(institutionId, first, last),
    ]);
    const today = todayBd();
    const totals = { classDays: 0, presentDays: 0, absentDays: 0, partialDays: 0, lateDays: 0, leaveDays: 0, holidays: 0, sessions: { present: 0, late: 0, absent: 0, excused: 0 } };
    const list = [];
    for (let d = 1; d <= days; d += 1) {
      const day = `${ym}-${String(d).padStart(2, "0")}`;
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      const sessions = marks.filter((row: any) => row.held_on === day).map((row: any) => ({ courseCode: row.code, courseTitle: row.title, slot: row.slot, status: row.status, note: row.note }));
      const entries = calendar.days.filter((entry: any) => entry.startsOn <= day && entry.endsOn >= day);
      const holiday = entries.find((entry: any) => entry.kind === "HOLIDAY");
      const leave = leaves.find((row: any) => row.from_on <= day && row.to_on >= day);
      for (const s of sessions) totals.sessions[s.status.toLowerCase() as "present" | "late" | "absent" | "excused"] += 1;
      let status: string;
      if (sessions.length) {
        totals.classDays += 1;
        const came = sessions.filter((s: any) => s.status === "PRESENT" || s.status === "LATE").length;
        const away = sessions.filter((s: any) => s.status === "ABSENT").length;
        if (!came && !away) status = "LEAVE";
        else if (!away) status = sessions.some((s: any) => s.status === "LATE") ? "LATE" : "PRESENT";
        else status = came ? "PARTIAL" : "ABSENT";
        if (status === "PRESENT" || status === "LATE") totals.presentDays += 1;
        if (status === "LATE") totals.lateDays += 1;
        if (status === "ABSENT") totals.absentDays += 1;
        if (status === "PARTIAL") totals.partialDays += 1;
        if (status === "LEAVE") totals.leaveDays += 1;
      } else if (holiday) {
        status = "HOLIDAY";
        totals.holidays += 1;
      } else if (leave?.status === "APPROVED") {
        status = "LEAVE";
        totals.leaveDays += 1;
      } else if (calendar.weeklyOff.includes(weekday)) {
        status = "OFF";
      } else if (day > today) {
        status = "UPCOMING";
      } else {
        status = "NO_CLASS";
      }
      list.push({
        date: day, weekday, day: WEEKDAYS[weekday], status, sessions,
        holiday: holiday?.title || null, events: entries.filter((entry: any) => entry.kind !== "HOLIDAY").map((entry: any) => ({ kind: entry.kind, title: entry.title })),
        leave: leave ? { type: leave.leave_type, status: leave.status } : null,
      });
    }
    return { enrolled: true, month: ym, weeklyOff: calendar.weeklyOff, days: list, totals,
      percent: pct(totals.sessions.present + totals.sessions.late, totals.sessions.present + totals.sessions.late + totals.sessions.absent) };
  },

  async routine(institutionId: string, studentNo: string) {
    const student = await studentRow(institutionId, studentNo);
    if (!student) fail(404, "No academic record for this student.");
    return routineService.ofStudentSection(institutionId, student.section_id);
  },
};
