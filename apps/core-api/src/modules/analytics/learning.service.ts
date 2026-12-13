import { Request } from "express";
import { postgresService } from "../../database/postgres";
import { fail, myTeacherId, todayBd } from "../academics/academics.common";
import { gradeFor, gradingOf } from "../academics/teaching.service";
import { AiUnavailable, aiRequest } from "../classroom/classroom-ai.service";
import { toMoney } from "../hostel/hostel.common";

// Where attendance and results are heading, and what a class has not understood yet. Teachers see
// their own classes; ai-analytics.view_all sees every class. ai-api gets ids and figures only.

const round1 = (value: number) => Math.round(value * 10) / 10;
export type Scope = { all: boolean; teacher: string };
export const scopeOf = async (req: Request): Promise<Scope> => {
  const teacher = await myTeacherId(req), all = req.user!.permissions.includes("ai-analytics.view_all");
  if (!all && !teacher) fail(403, "Only teachers, for their own classes, and those allowed to see all students see this.");
  return { all, teacher: teacher || "" };
};
export const askAi = async (path: string, body: unknown, what: string, timeoutMs = 60_000) => {
  try { return await aiRequest(`/forecast/${path}`, body, timeoutMs); } catch (err: any) {
    if (err instanceof AiUnavailable) return fail(503, /not found/i.test(err.message) ? `${what} needs the newer AI service. Ask for it to be started again.` : `${what} could not be worked out: ${err.message}`);
    throw err;
  }
};

// Classes of the current session this person may see.
const CLASSES = `SELECT k.id, k.section_id, k.teacher_id, k.results_published_at, co.id AS course_id, co.code, co.title, co.credits, t.full_name AS teacher, s.name AS section, s.term_no, p.code AS program, p.term_label, se.starts_on::text AS starts_on, se.ends_on::text AS ends_on
  FROM acad_classes k JOIN acad_courses co ON co.id = k.course_id JOIN acad_sections s ON s.id = k.section_id JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id LEFT JOIN acad_teachers t ON t.id = k.teacher_id
  WHERE k.institution_id = $1 AND se.is_current AND ($2::boolean OR k.teacher_id = $3) ORDER BY p.code, s.term_no, s.name, co.code`;
export const classesOf = async (inst: string, scope: Scope): Promise<any[]> => (await postgresService.query(CLASSES, [inst, scope.all, scope.teacher])).rows;
export const sectionLabel = (row: any) => `${row.program} ${row.term_label} ${row.term_no} (${row.section})`;
const classOf = (row: any) => ({ id: row.id, course: `${row.code} ${row.title}`, section: sectionLabel(row), teacher: row.teacher || "No teacher" });

// ---- Attendance ahead ---------------------------------------------------------------------------

type DayCount = { on: string; present: number; counted: number };
export const attendanceAhead = async (req: Request) => {
  const inst = req.institutionId as string, scope = await scopeOf(req), classes = await classesOf(inst, scope);
  const { rows } = await postgresService.query(
    `SELECT k.section_id, a.held_on::text AS held_on, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE'))::int AS present, COUNT(*) FILTER (WHERE m.status <> 'EXCUSED')::int AS counted
     FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id JOIN acad_classes k ON k.id = a.class_id
     WHERE a.class_id = ANY($1) AND a.held_on > $2::date - 200 AND a.held_on <= $2::date GROUP BY k.section_id, a.held_on`, [classes.map((row) => row.id), todayBd()]);
  const series = new Map<string, DayCount[]>(), whole = new Map<string, DayCount>();
  for (const row of rows) {
    const day = { on: row.held_on as string, present: row.present as number, counted: row.counted as number }, sum = whole.get(day.on) || { on: day.on, present: 0, counted: 0 };
    series.set(row.section_id, [...(series.get(row.section_id) || []), day]);
    whole.set(day.on, { on: day.on, present: sum.present + day.present, counted: sum.counted + day.counted });
  }
  const tomorrow = new Date(Date.parse(`${todayBd()}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const asked = [...[...series].map(([id, days]) => ({ id, days })), ...(series.size > 1 ? [{ id: "ALL", days: [...whole.values()] }] : [])];
  const answer = asked.length ? await askAi("attendance", { start: tomorrow, series: asked }, "The attendance forecast") : { series: [] };
  const of = new Map<string, any>(answer.series.map((item: any) => [item.id, item]));
  const sections = [...new Map<string, any>(classes.map((row) => [row.section_id, row])).values()];
  return {
    scope: scope.all ? "ALL" : "MY_CLASSES", all: of.get("ALL") || null,
    sections: sections.map((row) => ({ classDays: 0, enough: false, ...of.get(row.section_id), id: row.section_id, label: sectionLabel(row) })),
  };
};

// Students of one section against a line such as 75%: where they stand, where they end if they go on as
// in their last ten classes, and how many of the classes still to come they must attend.
export const attendanceOfSection = async (req: Request, sectionId: string, minimum: number) => {
  const inst = req.institutionId as string, scope = await scopeOf(req);
  if (!Number.isFinite(minimum) || minimum < 1 || minimum > 100) fail(400, "The line must be between 1 and 100%.");
  const classes = (await classesOf(inst, scope)).filter((row) => row.section_id === sectionId);
  if (!classes.length) fail(404, "Section not found among those you can see.");
  const ids = classes.map((row) => row.id);
  const { rows } = await postgresService.query(
    `SELECT st.id, st.student_no, st.full_name, x.marks FROM acad_students st
     LEFT JOIN (SELECT m.student_id, STRING_AGG(CASE WHEN m.status = 'ABSENT' THEN '0' ELSE '1' END, '' ORDER BY a.held_on, a.slot, a.id) AS marks
       FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id WHERE a.class_id = ANY($2) AND m.status <> 'EXCUSED' GROUP BY m.student_id) x ON x.student_id = st.id
     WHERE st.section_id = $1 AND st.status = 'ACTIVE' ORDER BY st.student_no`, [sectionId, ids]);
  // Classes still to come: as many a week as in the last four weeks.
  const { rows: [held] } = await postgresService.query("SELECT COUNT(*)::int AS n FROM acad_attendance_sessions WHERE class_id = ANY($1) AND held_on > $2::date - 28 AND held_on <= $2::date", [ids, todayBd()]);
  const weeksLeft = Math.max(0, (Date.parse(classes[0].ends_on) - Date.parse(todayBd())) / (7 * 86_400_000));
  const left = Math.round((held.n / 4) * weeksLeft);
  const students = rows.map((row: any) => {
    const marks: string = row.marks || "", came = [...marks].filter((mark) => mark === "1").length, last = [...marks.slice(-10)];
    if (!marks) return { id: row.id, studentNo: row.student_no, name: row.full_name, classes: 0, now: null, recent: null, atEnd: null, needed: null, outlook: "NO_DATA" };
    const recent = last.filter((mark) => mark === "1").length / last.length, atEnd = ((came + recent * left) / (marks.length + left)) * 100;
    const needed = Math.max(0, Math.ceil(((marks.length + left) * minimum) / 100 - came - 1e-9));
    return {
      id: row.id, studentNo: row.student_no, name: row.full_name, classes: marks.length, now: round1((came / marks.length) * 100), recent: round1(recent * 100), atEnd: round1(atEnd), needed,
      outlook: needed > left ? "CANNOT" : atEnd < minimum ? "WILL_FALL_SHORT" : "FINE",
    };
  });
  const rank = { CANNOT: 0, WILL_FALL_SHORT: 1, FINE: 2, NO_DATA: 3 } as Record<string, number>;
  return { id: sectionId, label: sectionLabel(classes[0]), minimum, classesLeft: left, endsOn: classes[0].ends_on, students: students.sort((a: any, b: any) => rank[a.outlook] - rank[b.outlook] || (a.now ?? 0) - (b.now ?? 0)) };
};

// ---- Results ahead ------------------------------------------------------------------------------

type Part = { weight: number; percent: number };
const mean = (list: number[]) => (list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : null);
const averageOf = (parts: Part[]) => { const weight = parts.reduce((sum, part) => sum + part.weight, 0); return weight ? parts.reduce((sum, part) => sum + part.weight * part.percent, 0) / weight : null; };
const key = (klass: string, student: string) => `${klass}|${student}`;

export const resultsAhead = async (req: Request, classId: string) => {
  const inst = req.institutionId as string, scope = await scopeOf(req);
  const running = (await classesOf(inst, scope)).filter((row) => !row.results_published_at);
  const chosen = running.find((row) => row.id === classId);
  if (classId && !chosen) fail(404, "Class not found among those you can see, or its results are published already.");
  // Finished results of the whole institution (figures only) are what the forecast learns from.
  const { rows: finished } = await postgresService.query(
    `SELECT k.id, k.course_id, se.starts_on::text AS starts_on FROM acad_classes k JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id
     WHERE k.institution_id = $1 AND k.results_published_at > NOW() - INTERVAL '4 years' ORDER BY k.results_published_at DESC LIMIT 1500`, [inst]);
  const ids = [...finished, ...running].map((row: any) => row.id);
  const { rows: marks } = await postgresService.query(
    `SELECT a.class_id, m.student_id, e.weight, CASE WHEN m.is_absent THEN 0 ELSE m.marks / a.max_marks * 100 END AS percent FROM acad_marks m JOIN acad_assessments a ON a.id = m.assessment_id JOIN acad_exams e ON e.id = a.exam_id
     WHERE a.class_id = ANY($1) AND (m.is_absent OR m.marks IS NOT NULL) ORDER BY COALESCE(a.exam_date, e.starts_on), e.created_at`, [ids]);
  const { rows: totals } = await postgresService.query("SELECT a.class_id, SUM(e.weight) AS weight, COUNT(*)::int AS n FROM acad_assessments a JOIN acad_exams e ON e.id = a.exam_id WHERE a.class_id = ANY($1) GROUP BY a.class_id", [ids]);
  const { rows: came } = await postgresService.query(
    `SELECT a.class_id, m.student_id, STRING_AGG(CASE WHEN m.status = 'ABSENT' THEN '0' ELSE '1' END, '' ORDER BY a.held_on, a.slot) AS marks FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id
     WHERE a.class_id = ANY($1) AND m.status <> 'EXCUSED' GROUP BY a.class_id, m.student_id`, [ids]);
  const weightOf = new Map<string, { weight: number; n: number }>(totals.map((row: any) => [row.class_id, { weight: toMoney(row.weight), n: row.n }]));
  const attendance = new Map<string, string>(came.map((row: any) => [key(row.class_id, row.student_id), row.marks]));
  // Attendance as it was known when that much of the course was marked, so nothing from later leaks in.
  const attended = (klass: string, student: string, share: number) => {
    const all = attendance.get(key(klass, student)) || "", part = [...all.slice(0, Math.ceil(all.length * Math.max(share, 0.25)))];
    return part.length >= 3 ? (part.filter((mark) => mark === "1").length / part.length) * 100 : null;
  };
  const parts = new Map<string, Map<string, Part[]>>();
  for (const row of marks) {
    if (!parts.has(row.class_id)) parts.set(row.class_id, new Map());
    const of = parts.get(row.class_id)!;
    of.set(row.student_id, [...(of.get(row.student_id) || []), { weight: toMoney(row.weight), percent: Number(row.percent) }]);
  }
  // Each student's finished courses with the day their session began; each course's usual result.
  const history = new Map<string, { starts: string; percent: number }[]>(), usual = new Map<string, { klass: string; percent: number }[]>();
  const done = finished.filter((row: any) => weightOf.get(row.id)?.weight);
  for (const klass of done) {
    const complete = [...(parts.get(klass.id) || [])].filter(([, list]) => list.length === weightOf.get(klass.id)!.n).map(([student, list]) => [student, averageOf(list) as number] as const);
    for (const [student, percent] of complete) history.set(student, [...(history.get(student) || []), { starts: klass.starts_on, percent }]);
    if (complete.length) usual.set(klass.course_id, [...(usual.get(klass.course_id) || []), { klass: klass.id, percent: mean(complete.map(([, percent]) => percent)) as number }]);
  }
  const before = (student: string, starts: string) => mean((history.get(student) || []).filter((item) => item.starts < starts).map((item) => item.percent));
  const courseMean = (course: string, except: string) => mean((usual.get(course) || []).filter((item) => item.klass !== except).map((item) => item.percent));

  // One line for every point in a finished course at which somebody could have asked "how will it end?".
  const train: any[] = [];
  for (const klass of done) {
    const total = weightOf.get(klass.id)!, course = courseMean(klass.course_id, klass.id);
    for (const [student, list] of parts.get(klass.id) || []) {
      if (list.length !== total.n) continue;
      const earlier = before(student, klass.starts_on);
      for (let cut = earlier === null ? 1 : 0; cut < list.length; cut += 1) {
        const share = list.slice(0, cut).reduce((sum, part) => sum + part.weight, 0) / total.weight;
        train.push({ student, share, soFar: averageOf(list.slice(0, cut)), before: earlier, attendance: attended(klass.id, student, share), course, rest: averageOf(list.slice(cut)) });
      }
    }
  }
  // Exams not made yet still count: a course is out of what finished courses here carried, else out of 100.
  const carried = done.map((row: any) => weightOf.get(row.id)!.weight).sort((a: number, b: number) => a - b), usualWeight = carried.length ? carried[Math.floor(carried.length / 2)] : 100;
  const { rows: roster } = await postgresService.query("SELECT id, student_no, full_name, section_id FROM acad_students WHERE section_id = ANY($1) AND status = 'ACTIVE' ORDER BY student_no", [[...new Set(running.map((row) => row.section_id))]]);
  const studentsOf = (klass: any): any[] => roster.filter((row: any) => row.section_id === klass.section_id);
  const rows: any[] = running.flatMap((klass) => studentsOf(klass).map((student) => {
    const list = parts.get(klass.id)?.get(student.id) || [], outOf = Math.max(usualWeight, weightOf.get(klass.id)?.weight || 0);
    return {
      id: key(klass.id, student.id), share: Math.min(1, list.reduce((sum, part) => sum + part.weight, 0) / outOf), soFar: averageOf(list),
      before: before(student.id, klass.starts_on), attendance: attended(klass.id, student.id, 1), course: courseMean(klass.course_id, klass.id),
    };
  }));
  const answer = await askAi("grades", { train: train.slice(0, 100_000), rows }, "Expected results");
  const of = new Map<string, any>(answer.rows.map((row: any) => [row.id, row])), given = new Map<string, any>(rows.map((row) => [row.id, row]));
  const grading = await gradingOf(inst), pass = Number(grading.passMarks);
  const outlook = (item: any) => (item.expected === null ? "NO_DATA" : item.high < pass ? "LIKELY_FAIL" : item.low < pass ? "MAY_FAIL" : "FINE");
  const optional = (value: number | null) => (value === null ? null : round1(value));
  return {
    scope: scope.all ? "ALL" : "MY_CLASSES", passMark: pass,
    method: { kind: answer.method, trainedOn: answer.trainedOn, students: answer.students, needed: answer.needed, margin: answer.margin, isTested: answer.tested, ruleError: answer.ruleError, modelError: answer.modelError },
    classes: running.map((klass) => {
      const mine = studentsOf(klass).map((row) => of.get(key(klass.id, row.id))), known = mine.filter((item) => item.expected !== null);
      return {
        ...classOf(klass), students: mine.length, marked: Math.round((mean(studentsOf(klass).map((row) => given.get(key(klass.id, row.id)).share)) || 0) * 100),
        expected: optional(mean(known.map((item) => item.expected))), likelyFail: known.filter((item) => outlook(item) === "LIKELY_FAIL").length, mayFail: known.filter((item) => outlook(item) === "MAY_FAIL").length,
      };
    }),
    students: !chosen ? null : studentsOf(chosen).map((row) => {
      const item = of.get(key(chosen.id, row.id)), known = given.get(key(chosen.id, row.id));
      return {
        id: row.id, studentNo: row.student_no, name: row.full_name, share: Math.round(known.share * 100), soFar: optional(known.soFar), before: optional(known.before), attendance: optional(known.attendance),
        expected: item.expected, low: item.low ?? null, high: item.high ?? null, letter: item.expected === null ? "" : gradeFor(grading, item.expected).letter, outlook: outlook(item),
      };
    }).sort((a, b) => (a.expected ?? 101) - (b.expected ?? 101)),
  };
};

// ---- Learning gaps ------------------------------------------------------------------------------

const WEAK = 50;
type Gap = { classId: string; kind: string; topic: string; items: Set<string>; students: Map<string, { got: number; of: number }> };
// What each class has shown about each topic: quiz questions by topic, rubric criteria, whole exams.
export const gapsOf = async (classes: any[]) => {
  const ids = classes.map((row) => row.id), found = new Map<string, Gap>();
  const add = (classId: string, kind: string, topic: string, item: string, student: string, got: number, of: number) => {
    const at = `${classId}|${kind}|${topic.toLowerCase()}`;
    if (!found.has(at)) found.set(at, { classId, kind, topic, items: new Set(), students: new Map() });
    const entry = found.get(at)!, sum = entry.students.get(student) || { got: 0, of: 0 };
    entry.items.add(item);
    entry.students.set(student, { got: sum.got + got, of: sum.of + of });
  };
  // The newest marked attempt of each student at each quiz: what the student knows now.
  const { rows: attempts } = await postgresService.query(
    "SELECT DISTINCT ON (a.quiz_id, a.student_id) a.quiz_id, a.student_id, a.marks, z.class_id, z.title FROM lms_quiz_attempts a JOIN lms_quizzes z ON z.id = a.quiz_id WHERE z.class_id = ANY($1) AND a.status = 'GRADED' ORDER BY a.quiz_id, a.student_id, a.number DESC", [ids]);
  const { rows: questions } = await postgresService.query("SELECT q.quiz_id, q.position, q.points, q.question->>'topic' AS topic FROM lms_quiz_questions q WHERE q.quiz_id = ANY($1)", [[...new Set(attempts.map((row: any) => row.quiz_id))]]);
  const asked = new Map<string, any[]>();
  for (const question of questions) asked.set(question.quiz_id, [...(asked.get(question.quiz_id) || []), question]);
  for (const attempt of attempts) for (const question of asked.get(attempt.quiz_id) || []) add(attempt.class_id, "QUIZ", String(question.topic || "").trim() || attempt.title, `${attempt.quiz_id}:${question.position}`, attempt.student_id, Number(attempt.marks[question.position] ?? 0), toMoney(question.points));
  const { rows: graded } = await postgresService.query(
    "SELECT a.id, a.class_id, s.student_id, s.rubric_scores, r.criteria FROM lms_submissions s JOIN lms_assignments a ON a.id = s.assignment_id JOIN lms_rubrics r ON r.id = a.rubric_id WHERE a.class_id = ANY($1) AND s.rubric_scores IS NOT NULL", [ids]);
  for (const row of graded) for (const criterion of row.criteria) {
    const level = criterion.levels[row.rubric_scores[criterion.id]], most = Math.max(...criterion.levels.map((item: any) => Number(item.points)));
    if (level && most > 0) add(row.class_id, "RUBRIC", criterion.title, `${row.id}:${criterion.id}`, row.student_id, Number(level.points), most);
  }
  const { rows: exams } = await postgresService.query(
    "SELECT a.id, a.class_id, e.name, a.max_marks, m.student_id, m.marks FROM acad_marks m JOIN acad_assessments a ON a.id = m.assessment_id JOIN acad_exams e ON e.id = a.exam_id WHERE a.class_id = ANY($1) AND m.marks IS NOT NULL AND NOT m.is_absent", [ids]);
  for (const row of exams) add(row.class_id, "EXAM", row.name, row.id, row.student_id, toMoney(row.marks), toMoney(row.max_marks));
  return [...found.values()].map((entry) => {
    const students = [...entry.students].filter(([, sum]) => sum.of > 0).map(([id, sum]) => ({ id, percent: round1((sum.got / sum.of) * 100) }));
    return { classId: entry.classId, kind: entry.kind, topic: entry.topic, items: entry.items.size, students: students.length, average: round1(mean(students.map((item) => item.percent)) ?? 0), weak: students.filter((item) => item.percent < WEAK).sort((a, b) => a.percent - b.percent) };
  }).sort((a, b) => a.average - b.average);
};

export const learningGaps = async (req: Request, classId: string) => {
  const inst = req.institutionId as string, scope = await scopeOf(req), classes = await classesOf(inst, scope);
  if (classId && !classes.some((row) => row.id === classId)) fail(404, "Class not found among those you can see.");
  const gaps = await gapsOf(classes), chosen = gaps.filter((item) => item.classId === classId);
  const { rows: people } = await postgresService.query("SELECT id, student_no, full_name FROM acad_students WHERE id = ANY($1)", [[...new Set(chosen.flatMap((item) => item.weak.map((row) => row.id)))]]);
  const person = new Map<string, any>(people.map((row: any) => [row.id, row]));
  return {
    scope: scope.all ? "ALL" : "MY_CLASSES", line: WEAK,
    classes: classes.map((row) => {
      const mine = gaps.filter((item) => item.classId === row.id), topics = mine.filter((item) => item.kind !== "EXAM");
      return { ...classOf(row), topics: topics.length, weakTopics: topics.filter((item) => item.average < WEAK).length, weakest: topics[0] ? { topic: topics[0].topic, average: topics[0].average } : null, exams: mine.length - topics.length };
    }),
    topics: classId ? chosen.map((item) => ({ ...item, weak: item.weak.map((row) => ({ ...row, studentNo: person.get(row.id)?.student_no as string, name: person.get(row.id)?.full_name as string })).sort((a, b) => a.percent - b.percent || a.studentNo.localeCompare(b.studentNo)) })) : null,
  };
};
