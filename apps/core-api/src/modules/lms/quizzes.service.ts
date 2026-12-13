import { randomInt } from "crypto";
import { postgresService } from "../../database/postgres";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { audit } from "../identity/identity.service";
import { fail, inTx, oneOf, text } from "../academics/academics.common";
import { CLASS_SELECT, classLabel, roster, studentInClass, Viewer } from "../classroom/classroom.service";
import { managedClass, number, round2, seenClass, when } from "./lms.common";

// The question bank (per course) and timed quizzes (per class). A quiz takes its questions from the
// bank and keeps a copy of them when it is published. Students take it in the portal within its
// window; the server keeps the clock. Multiple choice and true/false are marked at once; short
// answers wait for the teacher. The best attempt counts.

const TYPES = ["MCQ", "TRUE_FALSE", "SHORT"] as const;
const GRACE_MS = 30_000;

const shuffle = <T>(list: T[]) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

// ---- The question bank ----------------------------------------------------------------------

// Who may keep a course's bank: someone who manages all classes, or a teacher of the course.
export const courseAccess = async (v: Viewer, courseId: string) => {
  const { rows } = await postgresService.query("SELECT id, code, title FROM acad_courses WHERE id = $1 AND institution_id = $2", [courseId, v.institutionId]);
  if (!rows[0]) fail(404, "Course not found.");
  if (!v.permissions.includes("lms.manage_all")) {
    const teaches = v.teacherId && (await postgresService.query("SELECT 1 FROM acad_classes WHERE course_id = $1 AND teacher_id = $2 LIMIT 1", [courseId, v.teacherId])).rows[0];
    if (!teaches) fail(403, "Only teachers of this course keep its question bank.");
  }
  return rows[0];
};

const questionFromRow = (row: any) => ({
  id: row.id, courseId: row.course_id, type: row.type, text: row.text, options: row.options, answer: row.answer, explanation: row.explanation,
  points: toMoney(row.points), topic: row.topic, difficulty: row.difficulty, source: row.source, status: row.status, createdBy: row.created_by,
  updatedAt: toIso(row.updated_at),
});

export const questionValues = (body: any) => {
  const type = oneOf(body?.type, "Question type", TYPES);
  const values: any = {
    type, text: text(body?.text, "Question", 2000, true), explanation: text(body?.explanation, "Explanation", 1000),
    points: number(body?.points, "Points", 0.5, 100, 1), topic: text(body?.topic, "Topic", 120),
    difficulty: oneOf(body?.difficulty, "Difficulty", ["EASY", "MEDIUM", "HARD"] as const, "MEDIUM"), options: [], answer: null,
  };
  if (type === "MCQ") {
    const options = (Array.isArray(body?.options) ? body.options : []).map((o: unknown, i: number) => text(o, `Option ${i + 1}`, 300, true));
    if (options.length < 2 || options.length > 6) fail(400, "A multiple-choice question has 2 to 6 options.");
    if (new Set(options.map((o: string) => o.toLowerCase())).size !== options.length) fail(400, "The options must all be different.");
    const answer = Number(body?.answer);
    if (!Number.isInteger(answer) || answer < 0 || answer >= options.length) fail(400, "Choose the correct option.");
    values.options = options;
    values.answer = answer;
  } else if (type === "TRUE_FALSE") {
    if (typeof body?.answer !== "boolean") fail(400, "Choose whether the statement is true or false.");
    values.answer = body.answer;
  } else {
    values.answer = text(body?.answer, "Model answer", 2000);
  }
  return values;
};

export const bankService = {
  // The courses this person may keep a bank for, with how many questions each has.
  async courses(v: Viewer) {
    const all = v.permissions.includes("lms.manage_all");
    const { rows } = await postgresService.query(
      `SELECT c.id, c.code, c.title, (SELECT COUNT(*) FROM lms_questions q WHERE q.course_id = c.id AND q.status = 'ACTIVE') AS active,
         (SELECT COUNT(*) FROM lms_questions q WHERE q.course_id = c.id AND q.status = 'REVIEW') AS review
       FROM acad_courses c WHERE c.institution_id = $1 AND ($2::boolean OR EXISTS (SELECT 1 FROM acad_classes k WHERE k.course_id = c.id AND k.teacher_id = $3))
       ORDER BY c.code`, [v.institutionId, all, v.teacherId || ""]);
    return rows.map((row: any) => ({ id: row.id, code: row.code, title: row.title, active: Number(row.active), review: Number(row.review) }));
  },

  async list(v: Viewer, courseId: string, filters: { status?: string; search?: string } = {}) {
    const course = await courseAccess(v, courseId);
    const { rows } = await postgresService.query(
      `SELECT * FROM lms_questions WHERE course_id = $1 AND ($2 = '' OR status = $2) AND status <> 'ARCHIVED' AND ($3 = '' OR text ILIKE '%' || $3 || '%' OR topic ILIKE '%' || $3 || '%')
       ORDER BY (status = 'REVIEW') DESC, topic, created_at DESC LIMIT 1000`, [courseId, filters.status || "", filters.search || ""]);
    // Lessons the AI has read, in classes of this course, to make new questions from.
    const { rows: lessons } = await postgresService.query(
      `SELECT i.id, i.title, s.name AS section_name FROM cls_items i JOIN acad_classes k ON k.id = i.class_id JOIN acad_sections s ON s.id = k.section_id
       WHERE k.course_id = $1 AND i.ai_status = 'READY' ORDER BY i.updated_at DESC LIMIT 100`, [courseId]);
    const jobs = (await postgresService.query("SELECT id, status, error, payload, created_at FROM lms_ai_jobs WHERE kind = 'QUESTIONS' AND target_id = $1 ORDER BY created_at DESC LIMIT 5", [courseId])).rows;
    return {
      course: { id: course.id, code: course.code, title: course.title },
      questions: rows.map(questionFromRow),
      lessons: lessons.map((row: any) => ({ id: row.id, title: `${row.title} (section ${row.section_name})` })),
      jobs: jobs.map((job: any) => ({ id: job.id, status: job.status, error: job.error, count: job.payload?.count, createdAt: toIso(job.created_at) })),
    };
  },

  async save(v: Viewer, courseId: string, body: any, id?: string) {
    await courseAccess(v, courseId);
    const values = questionValues(body);
    const status = body?.status === "REVIEW" ? "REVIEW" : "ACTIVE";
    const columns = [values.type, values.text, JSON.stringify(values.options), JSON.stringify(values.answer), values.explanation, values.points, values.topic, values.difficulty, status];
    if (id) {
      const { rowCount } = await postgresService.query(
        `UPDATE lms_questions SET type = $3, text = $4, options = $5, answer = $6, explanation = $7, points = $8, topic = $9, difficulty = $10, status = $11, updated_at = NOW()
         WHERE id = $1 AND course_id = $2`, [id, courseId, ...columns]);
      if (!rowCount) fail(404, "Question not found.");
    } else {
      id = newId();
      await postgresService.query(
        `INSERT INTO lms_questions (id, institution_id, course_id, type, text, options, answer, explanation, points, topic, difficulty, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`, [id, v.institutionId, courseId, ...columns, v.email]);
    }
    return questionFromRow((await postgresService.query("SELECT * FROM lms_questions WHERE id = $1", [id])).rows[0]);
  },

  async setStatus(v: Viewer, id: string, status: string) {
    const { rows } = await postgresService.query("SELECT course_id FROM lms_questions WHERE id = $1 AND institution_id = $2", [id, v.institutionId]);
    if (!rows[0]) fail(404, "Question not found.");
    await courseAccess(v, rows[0].course_id);
    await postgresService.query("UPDATE lms_questions SET status = $2, updated_at = NOW() WHERE id = $1", [id, oneOf(status, "Status", ["ACTIVE", "ARCHIVED"] as const)]);
    return { status };
  },

  // The AI writes multiple-choice questions from a lesson it has read; they wait for review.
  async generate(v: Viewer, courseId: string, body: any) {
    await courseAccess(v, courseId);
    const { rows } = await postgresService.query(
      "SELECT i.id, i.title FROM cls_items i JOIN acad_classes k ON k.id = i.class_id WHERE i.id = $1 AND k.course_id = $2 AND i.ai_status = 'READY'", [body?.itemId || "", courseId]);
    if (!rows[0]) fail(400, "Choose a lesson of this course that the AI has read (in the Digital Classroom).");
    const count = Math.max(1, Math.min(Number(body?.count) || 5, 10));
    await postgresService.query("INSERT INTO lms_ai_jobs (id, institution_id, kind, target_id, payload, created_by) VALUES ($1, $2, 'QUESTIONS', $3, $4, $5)",
      [newId(), v.institutionId, courseId, JSON.stringify({ itemId: rows[0].id, itemTitle: rows[0].title, count, topic: text(body?.topic, "Topic", 120) || rows[0].title }), v.email]);
    return this.list(v, courseId);
  },
};

// ---- Quizzes: the teacher's side ---------------------------------------------------------------

const quizFromRow = (row: any) => ({
  id: row.id, classId: row.class_id, title: row.title, instructions: row.instructions, opensAt: toIso(row.opens_at), closesAt: toIso(row.closes_at),
  minutes: row.minutes, attemptsAllowed: row.attempts_allowed, shuffle: row.shuffle, showAnswers: row.show_answers, questionIds: row.question_ids,
  status: row.status, updatedAt: toIso(row.updated_at),
});

const quizOf = async (institutionId: string, id: string) => {
  const { rows } = await postgresService.query("SELECT * FROM lms_quizzes WHERE id = $1 AND institution_id = $2", [id, institutionId]);
  if (!rows[0]) fail(404, "Quiz not found.");
  return rows[0];
};

const pointsOf = (questions: any[]) => round2(questions.reduce((sum, q) => sum + toMoney(q.points), 0));

export const quizzesService = {
  async forClass(v: Viewer, classId: string) {
    const cls = await seenClass(postgresService, v, classId);
    const { rows } = await postgresService.query(
      `SELECT z.*, (SELECT COUNT(DISTINCT a.student_id) FROM lms_quiz_attempts a WHERE a.quiz_id = z.id AND a.status <> 'IN_PROGRESS') AS took,
         (SELECT COUNT(*) FROM lms_quiz_attempts a WHERE a.quiz_id = z.id AND a.status = 'NEEDS_MARKING') AS to_mark,
         (SELECT COALESCE(SUM(points), 0) FROM lms_quiz_questions q WHERE q.quiz_id = z.id) AS out_of
       FROM lms_quizzes z WHERE z.class_id = $1 ORDER BY z.opens_at DESC`, [classId]);
    const students = (await roster(postgresService, cls)).length;
    return {
      courseId: (await postgresService.query("SELECT course_id FROM acad_classes WHERE id = $1", [classId])).rows[0].course_id,
      quizzes: rows.map((row: any) => ({ ...quizFromRow(row), students, took: Number(row.took), toMark: Number(row.to_mark), outOf: toMoney(row.out_of) })),
    };
  },

  async everywhere(v: Viewer) {
    const all = v.permissions.includes("lms.manage_all") || v.permissions.includes("lms.view_all");
    if (!all && !v.teacherId) return [];
    const { rows } = await postgresService.query(
      `SELECT z.*, cls.course_code, cls.course_title, cls.program_code, cls.term_label, cls.term_no, cls.section_name, cls.session_name,
         (SELECT COUNT(*) FROM lms_quiz_attempts a WHERE a.quiz_id = z.id AND a.status = 'NEEDS_MARKING') AS to_mark,
         (SELECT COUNT(DISTINCT a.student_id) FROM lms_quiz_attempts a WHERE a.quiz_id = z.id AND a.status <> 'IN_PROGRESS') AS took
       FROM lms_quizzes z JOIN (${CLASS_SELECT}) cls ON cls.id = z.class_id WHERE z.institution_id = $1 AND ($2::boolean OR cls.teacher_id = $3)
       ORDER BY z.opens_at DESC LIMIT 500`, [v.institutionId, all, v.teacherId || ""]);
    return rows.map((row: any) => ({ ...quizFromRow(row), classLabel: classLabel(row), toMark: Number(row.to_mark), took: Number(row.took) }));
  },

  async save(v: Viewer, classId: string, body: any, id?: string) {
    await inTx(async (tx) => {
      const cls = await managedClass(tx, v, classId);
      const courseId = (await tx.query("SELECT course_id FROM acad_classes WHERE id = $1", [classId])).rows[0].course_id;
      const values = {
        title: text(body?.title, "Title", 200, true), instructions: text(body?.instructions, "Instructions", 4000),
        opensAt: when(body?.opensAt, "Opens", true) as string, closesAt: when(body?.closesAt, "Closes", true) as string,
        minutes: number(body?.minutes, "Time allowed (minutes)", 1, 300, 20), attempts: number(body?.attemptsAllowed, "Attempts allowed", 1, 5, 1),
        shuffle: body?.shuffle !== false, showAnswers: oneOf(body?.showAnswers, "Show answers", ["AFTER_SUBMIT", "AFTER_CLOSE", "NEVER"] as const, "AFTER_CLOSE"),
        status: oneOf(body?.status, "Status", ["DRAFT", "PUBLISHED"] as const, "DRAFT"),
      };
      if (values.closesAt <= values.opensAt) fail(400, "The quiz must close after it opens.");
      const picked: { questionId: string; points: number | null }[] = (Array.isArray(body?.questions) ? body.questions : []).map((item: any) => ({
        questionId: String(item?.questionId || ""), points: item?.points ? number(item.points, "Points", 0.5, 100) : null,
      }));
      if (picked.length > 100) fail(400, "A quiz has at most 100 questions.");
      const { rows: bank } = await tx.query("SELECT * FROM lms_questions WHERE id = ANY($1) AND course_id = $2 AND status = 'ACTIVE'", [picked.map((p) => p.questionId), courseId]);
      if (bank.length !== new Set(picked.map((p) => p.questionId)).size) fail(400, "Use active questions from this course's bank.");
      if (values.status === "PUBLISHED" && !picked.length) fail(400, "Add questions before publishing.");
      if (id) {
        const current = await quizOf(v.institutionId, id);
        if (current.class_id !== classId) fail(404, "Quiz not found.");
        const tried = Number((await tx.query("SELECT COUNT(*) AS n FROM lms_quiz_attempts WHERE quiz_id = $1", [id])).rows[0].n);
        if (tried && JSON.stringify(current.question_ids) !== JSON.stringify(picked)) fail(409, "Students have started this quiz, so its questions cannot change.");
      } else {
        id = newId();
        await tx.query(
          "INSERT INTO lms_quizzes (id, institution_id, class_id, title, opens_at, closes_at, minutes, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
          [id, v.institutionId, classId, values.title, values.opensAt, values.closesAt, values.minutes, v.email]);
        await audit(tx, v, "Created", "Quiz", id, `Quiz "${values.title}" for ${classLabel(cls)}.`);
      }
      await tx.query(
        `UPDATE lms_quizzes SET title = $2, instructions = $3, opens_at = $4, closes_at = $5, minutes = $6, attempts_allowed = $7, shuffle = $8, show_answers = $9,
           question_ids = $10, status = $11, updated_at = NOW() WHERE id = $1`,
        [id, values.title, values.instructions, values.opensAt, values.closesAt, values.minutes, values.attempts, values.shuffle, values.showAnswers, JSON.stringify(picked), values.status]);
      // A copy of the questions as they are now; untouched once anyone has started.
      const tried = Number((await tx.query("SELECT COUNT(*) AS n FROM lms_quiz_attempts WHERE quiz_id = $1", [id])).rows[0].n);
      if (!tried) {
        await tx.query("DELETE FROM lms_quiz_questions WHERE quiz_id = $1", [id]);
        for (const [position, item] of picked.entries()) {
          const q = bank.find((row: any) => row.id === item.questionId);
          await tx.query("INSERT INTO lms_quiz_questions (quiz_id, position, question_id, question, points) VALUES ($1, $2, $3, $4, $5)",
            [id, position, q.id, JSON.stringify({ type: q.type, text: q.text, options: q.options, answer: q.answer, explanation: q.explanation }), item.points ?? toMoney(q.points)]);
        }
      }
    });
    return this.get(v, id as string);
  },

  async remove(v: Viewer, id: string) {
    const quiz = await quizOf(v.institutionId, id);
    await managedClass(postgresService, v, quiz.class_id);
    const tried = Number((await postgresService.query("SELECT COUNT(*) AS n FROM lms_quiz_attempts WHERE quiz_id = $1", [id])).rows[0].n);
    if (tried) fail(409, "Students have taken this quiz. Set it back to draft to hide it instead.");
    await postgresService.query("DELETE FROM lms_quizzes WHERE id = $1", [id]);
    return { removed: true };
  },

  async get(v: Viewer, id: string) {
    const quiz = await quizOf(v.institutionId, id);
    const cls = await seenClass(postgresService, v, quiz.class_id);
    await finishOverdue(id);
    const [questions, attempts, students] = await Promise.all([
      postgresService.query("SELECT * FROM lms_quiz_questions WHERE quiz_id = $1 ORDER BY position", [id]),
      postgresService.query("SELECT * FROM lms_quiz_attempts WHERE quiz_id = $1 ORDER BY student_id, number", [id]),
      roster(postgresService, cls),
    ]);
    return {
      ...quizFromRow(quiz),
      outOf: pointsOf(questions.rows),
      questions: questions.rows.map((row: any) => ({ position: row.position, questionId: row.question_id, points: toMoney(row.points), ...row.question })),
      students: students.map((student: any) => {
        const mine = attempts.rows.filter((a: any) => a.student_id === student.id);
        const done = mine.filter((a: any) => a.status === "GRADED");
        const best = done.reduce((top: any, a: any) => (!top || toMoney(a.score) > toMoney(top.score) ? a : top), null);
        return {
          studentId: student.id, studentNo: student.student_no, name: student.full_name, attempts: mine.length,
          best: best ? toMoney(best.score) : null, inProgress: mine.some((a: any) => a.status === "IN_PROGRESS"),
          toMark: mine.filter((a: any) => a.status === "NEEDS_MARKING").map((a: any) => ({
            attemptId: a.id, number: a.number,
            answers: questions.rows.filter((q: any) => q.question.type === "SHORT").map((q: any) => ({
              position: q.position, question: q.question.text, modelAnswer: q.question.answer, points: toMoney(q.points), given: a.answers[q.position] ?? "",
              marks: a.marks[q.position] ?? null,
            })),
          })),
        };
      }),
    };
  },

  // The teacher marks the short answers of an attempt; the score is then complete.
  async mark(v: Viewer, attemptId: string, body: any) {
    let quizId = "";
    await inTx(async (tx) => {
      const { rows } = await tx.query(
        "SELECT a.*, z.class_id FROM lms_quiz_attempts a JOIN lms_quizzes z ON z.id = a.quiz_id WHERE a.id = $1 AND a.institution_id = $2 FOR UPDATE OF a", [attemptId, v.institutionId]);
      const attempt = rows[0];
      if (!attempt) fail(404, "Attempt not found.");
      quizId = attempt.quiz_id;
      await managedClass(tx, v, attempt.class_id);
      if (attempt.status === "IN_PROGRESS") fail(409, "The student has not finished this attempt.");
      const { rows: questions } = await tx.query("SELECT * FROM lms_quiz_questions WHERE quiz_id = $1", [attempt.quiz_id]);
      const marks = { ...attempt.marks };
      for (const q of questions.filter((row: any) => row.question.type === "SHORT")) {
        const given = body?.marks?.[q.position];
        if (given === undefined || given === null || given === "") continue;
        marks[q.position] = number(given, `Marks for question ${q.position + 1}`, 0, toMoney(q.points));
      }
      const complete = questions.every((q: any) => marks[q.position] !== undefined);
      await tx.query("UPDATE lms_quiz_attempts SET marks = $2, score = $3, status = $4 WHERE id = $1",
        [attemptId, JSON.stringify(marks), complete ? round2(Object.values(marks).reduce((s: number, m: any) => s + Number(m), 0)) : null, complete ? "GRADED" : "NEEDS_MARKING"]);
    });
    return this.get(v, quizId);
  },

  // How each question went: how many got it right, and whether it separates strong and weak students.
  async analysis(v: Viewer, id: string) {
    const quiz = await quizOf(v.institutionId, id);
    await seenClass(postgresService, v, quiz.class_id);
    const { rows: questions } = await postgresService.query("SELECT * FROM lms_quiz_questions WHERE quiz_id = $1 ORDER BY position", [id]);
    const { rows: attempts } = await postgresService.query(
      "SELECT DISTINCT ON (student_id) * FROM lms_quiz_attempts WHERE quiz_id = $1 AND status = 'GRADED' ORDER BY student_id, score DESC", [id]);
    const ranked = [...attempts].sort((a: any, b: any) => toMoney(b.score) - toMoney(a.score));
    const group = Math.max(1, Math.round(ranked.length * 0.27));
    const top = ranked.slice(0, group);
    const bottom = ranked.slice(-group);
    const right = (a: any, q: any) => Number(a.marks[q.position] ?? 0) >= toMoney(q.points) * 0.5;
    return {
      students: attempts.length,
      average: attempts.length ? round2(attempts.reduce((s: number, a: any) => s + toMoney(a.score), 0) / attempts.length) : null,
      outOf: pointsOf(questions),
      questions: questions.map((q: any) => {
        const correct = attempts.filter((a: any) => right(a, q)).length;
        const options = q.question.type === "MCQ" ? q.question.options.map((_: string, index: number) => attempts.filter((a: any) => a.answers[q.position] === index).length) : null;
        return {
          position: q.position, text: q.question.text, type: q.question.type, answer: q.question.answer, options: q.question.options, chosen: options,
          correctPercent: attempts.length ? Math.round((correct / attempts.length) * 100) : null,
          discrimination: ranked.length >= 4 ? round2((top.filter((a: any) => right(a, q)).length - bottom.filter((a: any) => right(a, q)).length) / group) : null,
        };
      }),
    };
  },
};

// ---- Quizzes: the student's side ---------------------------------------------------------------

// An attempt whose time is up is handed in with whatever was saved.
const finishOverdue = async (quizId: string | null, attemptId: string | null = null) => {
  const { rows } = await postgresService.query(
    `SELECT a.* FROM lms_quiz_attempts a WHERE a.status = 'IN_PROGRESS' AND a.deadline_at < NOW() - INTERVAL '30 seconds'
       AND ($1::text IS NULL OR a.quiz_id = $1) AND ($2::text IS NULL OR a.id = $2)`, [quizId, attemptId]);
  for (const attempt of rows) await finish(attempt);
};

const finish = async (attempt: any) => {
  const { rows: questions } = await postgresService.query("SELECT * FROM lms_quiz_questions WHERE quiz_id = $1", [attempt.quiz_id]);
  const marks: Record<number, number> = {};
  for (const q of questions) {
    const given = attempt.answers[q.position];
    if (q.question.type === "MCQ") marks[q.position] = given === q.question.answer ? toMoney(q.points) : 0;
    else if (q.question.type === "TRUE_FALSE") marks[q.position] = given === q.question.answer ? toMoney(q.points) : 0;
    else if (given === undefined || String(given).trim() === "") marks[q.position] = 0; // nothing written: nothing to mark
  }
  const complete = questions.every((q: any) => marks[q.position] !== undefined);
  await postgresService.query(
    "UPDATE lms_quiz_attempts SET submitted_at = LEAST(NOW(), deadline_at + INTERVAL '30 seconds'), marks = $2, score = $3, status = $4 WHERE id = $1 AND status = 'IN_PROGRESS'",
    [attempt.id, JSON.stringify(marks), complete ? round2(Object.values(marks).reduce((s, m) => s + m, 0)) : null, complete ? "GRADED" : "NEEDS_MARKING"]);
};

export const finishAllOverdue = () => finishOverdue(null);

const studentQuiz = async (institutionId: string, studentNo: string, quizId: string) => {
  const quiz = await quizOf(institutionId, quizId);
  if (quiz.status !== "PUBLISHED") fail(404, "Quiz not found.");
  const { student } = await studentInClass(postgresService, institutionId, studentNo, quiz.class_id);
  return { quiz, student };
};

// What the student sees of a question: never the answer while it can still be changed.
const shown = (q: any, order: number[] | undefined) => ({
  position: q.position, type: q.question.type, text: q.question.text, points: toMoney(q.points),
  options: q.question.type === "MCQ" ? (order || q.question.options.map((_: string, i: number) => i)).map((i: number) => ({ index: i, text: q.question.options[i] })) : undefined,
});

export const myQuizzesService = {
  async list(institutionId: string, studentNo: string) {
    const { rows: students } = await postgresService.query(
      "SELECT id, section_id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND status = 'ACTIVE'", [institutionId, studentNo]);
    const student = students[0];
    if (!student) return [];
    const { rows } = await postgresService.query(
      `SELECT z.*, cls.course_code, cls.course_title, (SELECT COUNT(*) FROM lms_quiz_attempts a WHERE a.quiz_id = z.id AND a.student_id = $2) AS tries,
         (SELECT MAX(score) FROM lms_quiz_attempts a WHERE a.quiz_id = z.id AND a.student_id = $2 AND a.status = 'GRADED') AS best,
         (SELECT COUNT(*) FROM lms_quiz_attempts a WHERE a.quiz_id = z.id AND a.student_id = $2 AND a.status = 'IN_PROGRESS' AND a.deadline_at > NOW()) AS open_attempt,
         (SELECT COALESCE(SUM(points), 0) FROM lms_quiz_questions q WHERE q.quiz_id = z.id) AS out_of
       FROM lms_quizzes z JOIN (${CLASS_SELECT}) cls ON cls.id = z.class_id
       WHERE z.institution_id = $1 AND z.status = 'PUBLISHED' AND (cls.section_id = $3 OR cls.id IN (SELECT class_id FROM cls_shares WHERE section_id = $3))
       ORDER BY z.closes_at`, [institutionId, student.id, student.section_id]);
    const now = Date.now();
    return rows.map((row: any) => ({
      id: row.id, title: row.title, classLabel: `${row.course_code} · ${row.course_title}`, opensAt: toIso(row.opens_at), closesAt: toIso(row.closes_at),
      minutes: row.minutes, attemptsAllowed: row.attempts_allowed, tries: Number(row.tries), best: row.best === null ? null : toMoney(row.best), outOf: toMoney(row.out_of),
      state: Number(row.open_attempt) ? "IN_PROGRESS" : now < new Date(row.opens_at).getTime() ? "UPCOMING" : now > new Date(row.closes_at).getTime() ? "CLOSED"
        : Number(row.tries) >= row.attempts_allowed ? "DONE" : "OPEN",
    }));
  },

  async get(institutionId: string, studentNo: string, quizId: string) {
    const { quiz, student } = await studentQuiz(institutionId, studentNo, quizId);
    await finishOverdue(quizId);
    const { rows: questions } = await postgresService.query("SELECT * FROM lms_quiz_questions WHERE quiz_id = $1 ORDER BY position", [quizId]);
    const { rows: attempts } = await postgresService.query("SELECT * FROM lms_quiz_attempts WHERE quiz_id = $1 AND student_id = $2 ORDER BY number", [quizId, student.id]);
    const closed = Date.now() > new Date(quiz.closes_at).getTime();
    const reveal = quiz.show_answers === "AFTER_SUBMIT" || (quiz.show_answers === "AFTER_CLOSE" && closed);
    const open = attempts.find((a: any) => a.status === "IN_PROGRESS");
    return {
      ...quizFromRow(quiz), questionIds: undefined, outOf: pointsOf(questions), questionCount: questions.length,
      canStart: !open && !closed && Date.now() >= new Date(quiz.opens_at).getTime() && attempts.length < quiz.attempts_allowed,
      current: open ? {
        attemptId: open.id, deadlineAt: toIso(open.deadline_at), answers: open.answers, secondsLeft: Math.max(0, Math.floor((new Date(open.deadline_at).getTime() - Date.now()) / 1000)),
        questions: open.question_order.map((position: number) => shown(questions.find((q: any) => q.position === position), open.option_orders[position])),
      } : null,
      attempts: attempts.filter((a: any) => a.status !== "IN_PROGRESS").map((a: any) => ({
        id: a.id, number: a.number, submittedAt: toIso(a.submitted_at), status: a.status, score: a.score === null ? null : toMoney(a.score),
        review: reveal ? questions.map((q: any) => ({
          position: q.position, text: q.question.text, type: q.question.type, options: q.question.options, answer: q.question.answer, explanation: q.question.explanation,
          given: a.answers[q.position] ?? null, marks: a.marks[q.position] ?? null, points: toMoney(q.points),
        })) : null,
      })),
      answersShown: reveal ? "YES" : quiz.show_answers === "AFTER_CLOSE" ? "AFTER_CLOSE" : "NO",
    };
  },

  async start(institutionId: string, studentNo: string, quizId: string) {
    await inTx(async (tx) => {
      const { quiz, student } = await studentQuiz(institutionId, studentNo, quizId);
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`quiz:${quizId}:${student.id}`]);
      const now = Date.now();
      if (now < new Date(quiz.opens_at).getTime()) fail(409, "This quiz has not opened yet.");
      if (now > new Date(quiz.closes_at).getTime()) fail(409, "This quiz has closed.");
      const { rows: attempts } = await tx.query("SELECT * FROM lms_quiz_attempts WHERE quiz_id = $1 AND student_id = $2", [quizId, student.id]);
      if (attempts.some((a: any) => a.status === "IN_PROGRESS" && new Date(a.deadline_at).getTime() > now)) return;
      if (attempts.length >= quiz.attempts_allowed) fail(409, "You have used all your attempts.");
      const { rows: questions } = await tx.query("SELECT * FROM lms_quiz_questions WHERE quiz_id = $1 ORDER BY position", [quizId]);
      const order = quiz.shuffle ? shuffle(questions.map((q: any) => q.position)) : questions.map((q: any) => q.position);
      const optionOrders: Record<number, number[]> = {};
      for (const q of questions) if (q.question.type === "MCQ") optionOrders[q.position] = quiz.shuffle ? shuffle(q.question.options.map((_: string, i: number) => i)) : q.question.options.map((_: string, i: number) => i);
      const deadline = Math.min(now + quiz.minutes * 60_000, new Date(quiz.closes_at).getTime());
      await tx.query(
        `INSERT INTO lms_quiz_attempts (id, institution_id, quiz_id, student_id, number, question_order, option_orders, deadline_at, out_of)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [newId(), institutionId, quizId, student.id, attempts.length + 1, JSON.stringify(order), JSON.stringify(optionOrders), new Date(deadline).toISOString(), pointsOf(questions)]);
    });
    return this.get(institutionId, studentNo, quizId);
  },

  // Answers are saved as the student goes, and checked against the clock on the server.
  async save(institutionId: string, studentNo: string, attemptId: string, body: any, submit: boolean) {
    const { rows } = await postgresService.query("SELECT * FROM lms_quiz_attempts WHERE id = $1 AND institution_id = $2", [attemptId, institutionId]);
    const attempt = rows[0];
    if (!attempt) fail(404, "Attempt not found.");
    const { student } = await studentQuiz(institutionId, studentNo, attempt.quiz_id);
    if (student.id !== attempt.student_id) fail(404, "Attempt not found.");
    if (attempt.status !== "IN_PROGRESS") fail(409, "This attempt is already handed in.");
    if (Date.now() > new Date(attempt.deadline_at).getTime() + GRACE_MS) {
      await finish(attempt);
      fail(409, "Time is up. Your saved answers were handed in.");
    }
    const { rows: questions } = await postgresService.query("SELECT * FROM lms_quiz_questions WHERE quiz_id = $1", [attempt.quiz_id]);
    const answers = { ...attempt.answers };
    for (const q of questions) {
      const given = body?.answers?.[q.position];
      if (given === undefined) continue;
      if (given === null) delete answers[q.position];
      else if (q.question.type === "MCQ") answers[q.position] = Number.isInteger(given) && given >= 0 && given < q.question.options.length ? given : fail(400, "Choose one of the options.");
      else if (q.question.type === "TRUE_FALSE") answers[q.position] = typeof given === "boolean" ? given : fail(400, "Answer true or false.");
      else answers[q.position] = text(given, "Answer", 5000);
    }
    await postgresService.query("UPDATE lms_quiz_attempts SET answers = $2 WHERE id = $1", [attemptId, JSON.stringify(answers)]);
    if (submit) await finish({ ...attempt, answers });
    return this.get(institutionId, studentNo, attempt.quiz_id);
  },
};
