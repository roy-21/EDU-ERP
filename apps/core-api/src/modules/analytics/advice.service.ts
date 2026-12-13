import { Request } from "express";
import { postgresService } from "../../database/postgres";
import { fail, oneOf, text, todayBd } from "../academics/academics.common";
import { standingsOf } from "../academics/standing.service";
import { toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { classesOf, gapsOf, scopeOf, sectionLabel } from "./learning.service";

// What the records suggest doing next. Every piece of advice comes from one stated rule over the
// school's own figures, says why, and leads to the page where it is done. People mark it as done or
// put it off; the rule speaks again only when that time is up and it is still true.

type Advice = { key: string; kind: string; about: string; why: string; todo: string; link: string; weight: number };
export const RULES: Record<string, { label: string; rule: string }> = {
  RISK: { label: "Students slipping away", rule: "The newest early-warning level, from the last 14 days, is high." },
  ATTENDANCE: { label: "Low attendance", rule: "A section's attendance in the last 30 days is under 75%, over at least 5 class days." },
  REGISTER: { label: "Attendance not taken", rule: "A class with a teacher has had attendance before, but none in the last 14 days." },
  MARKS: { label: "Marks not entered", rule: "An exam was over 14 days ago and some students have no mark." },
  TOPIC: { label: "Topic to teach again", rule: "At least 5 students were asked and the average is under 50%." },
  NO_TEACHER: { label: "Class without a teacher", rule: "A class of the current session has nobody to teach it." },
  FAILING: { label: "Course many fail", rule: "At least 10 published results in a course, and 3 in 10 or more failed." },
  LOAD: { label: "Uneven teaching load", rule: "A teacher has at least 12 credits and more than one and a half times the department's average." },
  GOOD_OWING: { label: "Good student who owes fees", rule: "CGPA is at least 85% of the highest possible and a fee is more than 60 days late." },
};

const collect = async (req: Request) => {
  const inst = req.institutionId as string, scope = await scopeOf(req), classes = await classesOf(inst, scope), today = todayBd(), out: Advice[] = [];
  const ids = classes.map((row) => row.id), named = new Map<string, any>(classes.map((row) => [row.id, row])), sections = new Map<string, any>(classes.map((row) => [row.section_id, row]));
  const ask = async (sql: string, params: unknown[]): Promise<any[]> => (await postgresService.query(sql, params)).rows;
  const klass = (id: string) => `${named.get(id).code} ${named.get(id).title}, ${sectionLabel(named.get(id))}`;

  for (const row of await ask(
    `SELECT k.section_id, COUNT(DISTINCT a.held_on)::int AS days, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE')) * 100.0 / NULLIF(COUNT(*) FILTER (WHERE m.status <> 'EXCUSED'), 0) AS percent
     FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id JOIN acad_classes k ON k.id = a.class_id WHERE a.class_id = ANY($1) AND a.held_on > $2::date - 30 GROUP BY k.section_id`, [ids, today])) {
    const percent = Math.round(Number(row.percent));
    if (row.days >= 5 && percent < 75) out.push({ key: `ATTENDANCE:${row.section_id}`, kind: "ATTENDANCE", about: sectionLabel(sections.get(row.section_id)), why: `${percent}% came in the last 30 days.`, todo: "Look at who is missing and talk with the guardians.", link: `/admin/ai-analytics/attendance-prediction?section=${row.section_id}`, weight: 95 - percent });
  }
  for (const row of await ask("SELECT class_id, MAX(held_on)::text AS last FROM acad_attendance_sessions WHERE class_id = ANY($1) GROUP BY class_id HAVING MAX(held_on) < $2::date - 14", [ids, today])) {
    const item = named.get(row.class_id);
    if (item.teacher_id && !item.results_published_at) out.push({ key: `REGISTER:${row.class_id}`, kind: "REGISTER", about: klass(row.class_id), why: `Attendance was last taken on ${row.last}.`, todo: scope.all ? `Ask ${item.teacher} whether the class is still held.` : "Take attendance at the next class.", link: "/admin/attendance", weight: 25 });
  }
  for (const row of await ask(
    `SELECT a.id, a.class_id, e.name, COALESCE(a.exam_date, e.ends_on)::text AS held, COUNT(st.id) FILTER (WHERE m.student_id IS NULL OR (m.marks IS NULL AND NOT m.is_absent))::int AS missing, COUNT(st.id)::int AS students
     FROM acad_assessments a JOIN acad_exams e ON e.id = a.exam_id JOIN acad_classes k ON k.id = a.class_id JOIN acad_students st ON st.section_id = k.section_id AND st.status = 'ACTIVE' LEFT JOIN acad_marks m ON m.assessment_id = a.id AND m.student_id = st.id
     WHERE a.class_id = ANY($1) AND COALESCE(a.exam_date, e.ends_on) < $2::date - 14 GROUP BY a.id, e.id`, [ids, today])) {
    if (row.missing) out.push({ key: `MARKS:${row.id}`, kind: "MARKS", about: `${row.name}: ${klass(row.class_id)}`, why: `The exam was on ${row.held}; ${row.missing} of ${row.students} students have no mark.`, todo: "Enter the marks.", link: "/admin/examination", weight: 40 });
  }
  for (const gap of await gapsOf(classes)) {
    if (gap.kind !== "EXAM" && gap.students >= 5 && gap.average < 50) out.push({ key: `TOPIC:${gap.classId}:${gap.topic.toLowerCase().slice(0, 100)}`, kind: "TOPIC", about: `${gap.topic}: ${klass(gap.classId)}`, why: `${gap.students} students got ${gap.average}% on average; ${gap.weak.length} are under half.`, todo: "Go over the topic again, then ask a few new questions.", link: `/admin/ai-analytics/learning-gap?class=${gap.classId}`, weight: 60 - gap.average });
  }
  const [risk] = await ask(
    `SELECT COUNT(*)::int AS n FROM (SELECT DISTINCT ON (r.student_id) r.level FROM risk_snapshots r JOIN acad_students st ON st.id = r.student_id AND st.status = 'ACTIVE'
       WHERE r.institution_id = $1 AND r.taken_on > $2::date - 14 AND ($3::boolean OR st.section_id IN (SELECT section_id FROM acad_classes WHERE teacher_id = $4)) ORDER BY r.student_id, r.taken_on DESC) x WHERE level = 'HIGH'`, [inst, today, scope.all, scope.teacher]);
  if (risk.n) out.push({ key: "RISK", kind: "RISK", about: `${risk.n} student${risk.n === 1 ? "" : "s"}`, why: "Their early-warning level is high.", todo: "Talk with each of them this week.", link: "/admin/ai-analytics/risk-score", weight: 100 });
  if (!scope.all) return { scope, advice: out.sort((a, b) => b.weight - a.weight) };

  for (const row of classes.filter((item) => !item.teacher_id)) out.push({ key: `NO_TEACHER:${row.id}`, kind: "NO_TEACHER", about: klass(row.id), why: "Nobody is named as the teacher.", todo: "Give the class a teacher.", link: "/admin/teacher/subject-assign", weight: 60 });
  for (const row of await ask(
    `SELECT * FROM (SELECT t.id, t.full_name, d.name AS department, SUM(co.credits) AS credits, AVG(SUM(co.credits)) OVER (PARTITION BY t.department_id) AS usual, COUNT(*) OVER (PARTITION BY t.department_id) AS teachers
       FROM acad_classes k JOIN acad_teachers t ON t.id = k.teacher_id JOIN acad_departments d ON d.id = t.department_id JOIN acad_courses co ON co.id = k.course_id WHERE k.id = ANY($1) GROUP BY t.id, d.id) x WHERE credits >= 12 AND credits > usual * 1.5 AND teachers > 1`, [ids])) {
    out.push({ key: `LOAD:${row.id}`, kind: "LOAD", about: `${row.full_name}, ${row.department}`, why: `${toMoney(row.credits)} credits; the department's average is ${Math.round(Number(row.usual) * 10) / 10}.`, todo: "Share some classes with another teacher.", link: "/admin/teacher/workload", weight: 30 });
  }
  const studied = await ask("SELECT DISTINCT m.student_id AS id FROM acad_marks m JOIN acad_assessments a ON a.id = m.assessment_id JOIN acad_classes k ON k.id = a.class_id WHERE k.institution_id = $1 AND k.results_published_at IS NOT NULL", [inst]);
  const { of, scale } = await standingsOf(inst, studied.map((row) => row.id)), courses = new Map<string, { title: string; n: number; failed: number }>();
  for (const mine of of.values()) for (const course of mine.courses) {
    const sum = courses.get(course.code) || { title: `${course.code} ${course.title}`, n: 0, failed: 0 };
    courses.set(course.code, { ...sum, n: sum.n + 1, failed: sum.failed + (course.passed ? 0 : 1) });
  }
  for (const [code, sum] of courses) if (sum.n >= 10 && sum.failed / sum.n >= 0.3) out.push({ key: `FAILING:${code}`, kind: "FAILING", about: sum.title, why: `${sum.failed} of ${sum.n} results are a fail.`, todo: "Look at how it is taught and examined, and offer extra classes.", link: "/admin/ai-analytics/department-analytics", weight: (sum.failed / sum.n) * 100 });
  if (req.user!.permissions.includes("finance.read")) for (const row of await ask(
    `SELECT i.student_id, MAX($2::date - i.due_date)::int AS days, SUM(i.outstanding_amount) AS owes, MIN(st.full_name) AS name, MIN(st.student_no) AS no FROM fin_invoice_balances i JOIN acad_students st ON st.id = i.student_id AND st.status = 'ACTIVE'
     WHERE i.institution_id = $1 AND i.status = 'ISSUED' AND i.outstanding_amount > 0 AND i.due_date < $2::date - 60 GROUP BY i.student_id`, [inst, today])) {
    const cgpa = of.get(row.student_id)?.cgpa;
    if (cgpa && cgpa >= scale * 0.85) out.push({ key: `GOOD_OWING:${row.student_id}`, kind: "GOOD_OWING", about: `${row.name} (${row.no})`, why: `CGPA ${cgpa}, and ${toMoney(row.owes).toLocaleString("en-GB")} taka is ${row.days} days late.`, todo: "Offer a scholarship or payment in parts before the student leaves.", link: "/admin/scholarship", weight: 55 });
  }
  return { scope, advice: out.sort((a, b) => b.weight - a.weight) };
};

export const adviceService = {
  async list(req: Request) {
    const { scope, advice } = await collect(req);
    const { rows } = await postgresService.query("SELECT *, until_on::text AS until_day FROM ai_advice_marks WHERE institution_id = $1 AND until_on >= $2::date", [req.institutionId, todayBd()]);
    const marks = new Map<string, any>(rows.map((row: any) => [row.advice_key, row]));
    return {
      scope: scope.all ? "ALL" : "MY_CLASSES", rules: RULES, total: advice.length,
      advice: advice.slice(0, 300).map(({ weight: _weight, ...item }) => {
        const mark = marks.get(item.key);
        return { ...item, label: RULES[item.kind].label, mark: mark ? { state: mark.state, until: mark.until_day, by: mark.marked_by, note: mark.note, at: toIso(mark.marked_at) } : null };
      }),
    };
  },

  // Only advice this person can see now may be marked.
  async mark(req: Request, actor: Actor, body: any) {
    const { advice } = await collect(req), item = advice.find((entry) => entry.key === body?.key) || fail(404, "This advice is not there any more.");
    const state = oneOf(body?.state, "Answer", ["DONE", "LATER", "OPEN"] as const), note = text(body?.note, "Note", 300);
    if (state === "OPEN") await postgresService.query("DELETE FROM ai_advice_marks WHERE institution_id = $1 AND advice_key = $2", [actor.institutionId, item.key]);
    else await postgresService.query(
      `INSERT INTO ai_advice_marks (institution_id, advice_key, state, until_on, note, marked_by) VALUES ($1, $2, $3, $4::date + $5::int, $6, $7)
       ON CONFLICT (institution_id, advice_key) DO UPDATE SET state = EXCLUDED.state, until_on = EXCLUDED.until_on, note = EXCLUDED.note, marked_by = EXCLUDED.marked_by, marked_at = NOW()`,
      [actor.institutionId, item.key, state, todayBd(), state === "DONE" ? 30 : 7, note, actor.email]);
    await audit(postgresService, actor, "advice.mark", "advice", item.key.slice(0, 60), `${state === "DONE" ? "Done" : state === "LATER" ? "Put off" : "Opened again"}: ${RULES[item.kind].label}, ${item.about}.`);
    return this.list(req);
  },
};
