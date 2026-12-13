import { randomUUID } from "node:crypto";
import { postgresService } from "../../database/postgres";
import { date, fail, inTx, one, oneOf, text, todayBd } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";

// Students' feedback about teaching. A round asks the students of every class of a session the same
// questions. The roll says who has answered; the paper says what, with no student, account or time
// on it. Answers are shown only after the round is closed, and only for a class with at least LEAST
// papers, so nobody can work out who wrote one. Nothing here scores a person by itself.

export const LEAST = 5;
type Question = { id: string; text: string; kind: "RATING" | "TEXT" };
const READY_MADE: Omit<Question, "id">[] = [
  { text: "The teacher explains the subject clearly", kind: "RATING" },
  { text: "The teacher comes prepared and on time", kind: "RATING" },
  { text: "Questions are welcome and get answered", kind: "RATING" },
  { text: "Marking is fair, and I learn from what comes back", kind: "RATING" },
  { text: "What helped you most in this class?", kind: "TEXT" },
  { text: "What should change?", kind: "TEXT" },
];
const round2 = (value: number) => Math.round(value * 100) / 100;
const SECTION = "p.code || ' ' || p.term_label || ' ' || s.term_no || ' (' || s.name || ')'";
const CLASS = "FROM acad_classes k JOIN acad_courses co ON co.id = k.course_id JOIN acad_sections s ON s.id = k.section_id JOIN acad_programs p ON p.id = s.program_id";

const isOpen = (row: any) => !row.closed_at && row.closes_on >= todayBd();
const ROUND = `SELECT r.*, se.name AS session, (SELECT COUNT(*)::int FROM tch_feedback_roll x WHERE x.round_id = r.id) AS asked, (SELECT COUNT(*)::int FROM tch_feedback_roll x WHERE x.round_id = r.id AND x.has_answered) AS answered
  FROM tch_feedback_rounds r JOIN acad_sessions se ON se.id = r.session_id`;
const fromRow = (row: any) => ({
  id: row.id, name: row.name, session: row.session, questions: row.questions as Question[], closesOn: row.closes_on, isOpen: isOpen(row), sharedAt: toIso(row.shared_at),
  asked: row.asked, answered: row.answered, createdBy: row.created_by, createdAt: toIso(row.created_at),
});
const roundOf = (institutionId: string, id: string) => one(`${ROUND} WHERE r.institution_id = $1 AND r.id = $2`, [institutionId, id], "Feedback round not found.");

const mean = (values: number[]) => (values.length ? round2(values.reduce((a, b) => a + b, 0) / values.length) : null);
// What a set of papers says: each question's average and how many chose 1 to 5.
const summary = (questions: Question[], papers: any[]) => {
  const ratings = questions.filter((item) => item.kind === "RATING").map((item) => {
    const given = papers.map((paper) => paper.ratings[item.id]).filter((value): value is number => typeof value === "number");
    return { id: item.id, text: item.text, average: mean(given), counts: [1, 2, 3, 4, 5].map((value) => given.filter((mark) => mark === value).length) };
  });
  return { ratings, average: mean(papers.flatMap((paper) => questions.map((item) => paper.ratings[item.id]).filter((value): value is number => typeof value === "number"))) };
};
const papersOf = async (roundId: string, classId = ""): Promise<any[]> =>
  (await postgresService.query("SELECT id, class_id, teacher_id, ratings, texts, is_hidden FROM tch_feedback_papers WHERE round_id = $1 AND ($2 = '' OR class_id = $2) ORDER BY id", [roundId, classId])).rows;
// The office also sees hidden comments, and which paper to hide; the teacher sees only the rest.
const commentsOf = (questions: Question[], papers: any[], forOffice: boolean) =>
  questions.filter((item) => item.kind === "TEXT").map((item) => ({
    id: item.id, text: item.text,
    answers: papers.filter((paper) => paper.texts[item.id] && (forOffice || !paper.is_hidden)).map((paper) => ({ ...(forOffice ? { paperId: paper.id, isHidden: paper.is_hidden } : {}), text: paper.texts[item.id] as string })),
  }));

export const feedbackService = {
  async list(institutionId: string) {
    const { rows } = await postgresService.query(`${ROUND} WHERE r.institution_id = $1 ORDER BY r.created_at DESC`, [institutionId]);
    const { rows: sessions } = await postgresService.query("SELECT id, name, is_current FROM acad_sessions WHERE institution_id = $1 ORDER BY is_current DESC, starts_on DESC", [institutionId]);
    return { rounds: rows.map(fromRow), questions: READY_MADE, least: LEAST, sessions: sessions.map((row: any) => ({ id: row.id, name: row.name, isCurrent: row.is_current })) };
  },

  // Opens at once for every student in a class that has a teacher.
  async start(actor: Actor, body: any) {
    const inst = actor.institutionId, name = text(body?.name, "Name", 150, true), closesOn = date(body?.closesOn, "Last day", true) as string;
    if (closesOn < todayBd()) fail(400, "The last day is in the past.");
    const given: any[] = Array.isArray(body?.questions) ? body.questions : READY_MADE;
    if (given.length > 15) fail(400, "Ask at most 15 questions.");
    const questions: Question[] = given.map((item, index) => ({ id: `q${index + 1}`, text: text(item?.text, `Question ${index + 1}`, 300, true), kind: oneOf(item?.kind, `Kind of question ${index + 1}`, ["RATING", "TEXT"] as const, "RATING") }));
    if (!questions.some((item) => item.kind === "RATING")) fail(400, "Ask at least one question answered from 1 to 5.");
    const session = await one("SELECT id, name FROM acad_sessions WHERE institution_id = $1 AND id = $2", [inst, text(body?.sessionId, "Session", 64, true)], "Session not found.");
    const id = newId();
    await inTx(async (tx) => {
      await tx.query("INSERT INTO tch_feedback_rounds (id, institution_id, session_id, name, questions, closes_on, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)", [id, inst, session.id, name, JSON.stringify(questions), closesOn, actor.email]);
      const { rowCount } = await tx.query(
        `INSERT INTO tch_feedback_roll (round_id, class_id, student_id) SELECT $1::varchar, k.id, st.id FROM acad_classes k JOIN acad_sections s ON s.id = k.section_id JOIN acad_students st ON st.section_id = s.id AND st.status = 'ACTIVE'
         WHERE k.institution_id = $2 AND s.session_id = $3 AND k.teacher_id IS NOT NULL`, [id, inst, session.id]);
      if (!rowCount) fail(409, "No class of this session has both a teacher and students.");
      await audit(tx, actor, "teacher.feedback.start", "tch_feedback_round", id, `Started the feedback round "${name}" for ${session.name}, open until ${closesOn}.`);
    });
    const { rows: people } = await postgresService.query(
      `SELECT DISTINCT u.id, st.student_no FROM tch_feedback_roll x JOIN acad_students st ON st.id = x.student_id
       JOIN erp_users u ON u.institution_id = st.institution_id AND u.role = 'STUDENT' AND u.linked_type = 'STUDENT' AND LOWER(u.linked_id) = LOWER(st.student_no) WHERE x.round_id = $1`, [id]);
    await notificationService.send(people.map((row: any) => ({
      institutionId: inst, userId: row.id, kind: "FEEDBACK", title: `Tell us about your classes: ${name}`, body: `Your name is not kept with your answers. Open until ${closesOn}.`, studentNo: row.student_no, link: "/portal?tab=feedback", refKey: `feedback:${id}`,
    })));
    return fromRow(await roundOf(inst, id));
  },

  async close(actor: Actor, id: string) {
    const row = await roundOf(actor.institutionId, id);
    if (!isOpen(row)) fail(409, "This round is closed already.");
    await inTx(async (tx) => {
      await tx.query("UPDATE tch_feedback_rounds SET closed_at = NOW() WHERE id = $1", [id]);
      await audit(tx, actor, "teacher.feedback.close", "tch_feedback_round", id, `Closed the feedback round "${row.name}".`);
    });
    return fromRow(await roundOf(actor.institutionId, id));
  },

  // From now on each teacher sees the answers about their own classes.
  async share(actor: Actor, id: string) {
    const row = await roundOf(actor.institutionId, id);
    if (isOpen(row)) fail(409, "Close the round first.");
    if (row.shared_at) fail(409, "The teachers see this round already.");
    await inTx(async (tx) => {
      await tx.query("UPDATE tch_feedback_rounds SET shared_at = NOW() WHERE id = $1", [id]);
      await audit(tx, actor, "teacher.feedback.share", "tch_feedback_round", id, `Let each teacher see the answers about their own classes in "${row.name}".`);
    });
    const { rows: people } = await postgresService.query(
      `SELECT DISTINCT u.id FROM tch_feedback_papers f JOIN acad_teachers t ON t.id = f.teacher_id JOIN erp_users u ON u.institution_id = t.institution_id AND u.linked_type = 'TEACHER' AND LOWER(u.linked_id) = LOWER(t.employee_no) WHERE f.round_id = $1`, [id]);
    await notificationService.send(people.map((user: any) => ({
      institutionId: actor.institutionId, userId: user.id, kind: "FEEDBACK", title: `What your students said: ${row.name}`, body: "The answers about your own classes are ready.", link: "/admin/teacher/mine", refKey: `feedback-shared:${id}`,
    })));
    return fromRow(await roundOf(actor.institutionId, id));
  },

  // Every class of a round: how many answered and, once closed, the average.
  async round(institutionId: string, id: string) {
    const row = await roundOf(institutionId, id), questions = row.questions as Question[], open = isOpen(row);
    const { rows: classes } = await postgresService.query(
      `SELECT k.id, co.code, co.title, ${SECTION} AS section, COALESCE((SELECT t.full_name FROM tch_feedback_papers f JOIN acad_teachers t ON t.id = f.teacher_id WHERE f.round_id = $1 AND f.class_id = k.id LIMIT 1), n.full_name, 'No teacher') AS teacher, x.asked, x.answered
       ${CLASS} LEFT JOIN acad_teachers n ON n.id = k.teacher_id
       JOIN (SELECT class_id, COUNT(*)::int AS asked, COUNT(*) FILTER (WHERE has_answered)::int AS answered FROM tch_feedback_roll WHERE round_id = $1 GROUP BY class_id) x ON x.class_id = k.id ORDER BY teacher, co.code, section`, [id]);
    const papers = open ? [] : await papersOf(id);
    return {
      ...fromRow(row), least: LEAST, overall: open || papers.length < LEAST ? null : summary(questions, papers),
      classes: classes.map((klass: any) => {
        const mine = papers.filter((paper) => paper.class_id === klass.id), isShown = mine.length >= LEAST;
        return { id: klass.id, course: `${klass.code} ${klass.title}`, section: klass.section, teacher: klass.teacher, asked: klass.asked, answered: klass.answered, average: isShown ? summary(questions, mine).average : null, isShown };
      }),
    };
  },

  async classResult(institutionId: string, id: string, classId: string) {
    const row = await roundOf(institutionId, id);
    if (isOpen(row)) fail(409, "The answers are shown after the round is closed.");
    const papers = await papersOf(id, classId);
    if (!classId || papers.length < LEAST) fail(409, `Answers are shown only when at least ${LEAST} students of a class have answered.`);
    return { classId, answered: papers.length, ...summary(row.questions, papers), comments: commentsOf(row.questions, papers, true) };
  },

  // Takes an insulting comment out of what the teacher sees.
  async hide(actor: Actor, id: string, paperId: string, body: any) {
    const row = await roundOf(actor.institutionId, id), hidden = body?.hidden !== false;
    if (isOpen(row)) fail(409, "The answers are shown after the round is closed.");
    if (!/^[0-9a-f-]{36}$/i.test(paperId)) fail(404, "Comment not found.");
    await inTx(async (tx) => {
      const { rowCount } = await tx.query("UPDATE tch_feedback_papers SET is_hidden = $3 WHERE id = $1 AND round_id = $2", [paperId, id, hidden]);
      if (!rowCount) fail(404, "Comment not found.");
      await audit(tx, actor, hidden ? "teacher.feedback.hide" : "teacher.feedback.unhide", "tch_feedback_round", id, `${hidden ? "Hid" : "Showed again"} a student's comments in "${row.name}".`);
    });
    return { paperId, isHidden: hidden };
  },

  // A teacher's own classes in the rounds that were shared, beside the average of all classes.
  async ofTeacher(institutionId: string, teacherId: string) {
    const { rows } = await postgresService.query(
      `${ROUND} WHERE r.institution_id = $1 AND r.shared_at IS NOT NULL AND EXISTS (SELECT 1 FROM tch_feedback_papers f WHERE f.round_id = r.id AND f.teacher_id = $2) ORDER BY r.shared_at DESC LIMIT 10`, [institutionId, teacherId]);
    return Promise.all(rows.map(async (row: any) => {
      const papers = await papersOf(row.id), questions = row.questions as Question[], mine = papers.filter((paper) => paper.teacher_id === teacherId), all = summary(questions, papers);
      const { rows: classes } = await postgresService.query(`SELECT k.id, co.code, co.title, ${SECTION} AS section ${CLASS} WHERE k.id = ANY($1) ORDER BY co.code`, [[...new Set(mine.map((paper) => paper.class_id))]]);
      return {
        id: row.id, name: row.name, session: row.session, least: LEAST,
        // With too few classes the average of all would give away a colleague's.
        overall: new Set(papers.map((paper) => paper.teacher_id)).size >= 4 ? { average: all.average, ratings: all.ratings.map((item) => ({ id: item.id, average: item.average })) } : null,
        classes: classes.map((klass: any) => {
          const of = mine.filter((paper) => paper.class_id === klass.id), isShown = of.length >= LEAST;
          return { id: klass.id, course: `${klass.code} ${klass.title}`, section: klass.section, isShown, ...(isShown ? { answered: of.length, ...summary(questions, of), comments: commentsOf(questions, of, false) } : {}) };
        }),
      };
    }));
  },

  // ---- The student ----------------------------------------------------------------------

  async waiting(institutionId: string, studentNo: string) {
    const { rows } = await postgresService.query(
      `SELECT r.id, r.name, r.closes_on, r.questions, k.id AS class_id, co.code, co.title, t.full_name AS teacher, x.has_answered
       ${CLASS} JOIN tch_feedback_roll x ON x.class_id = k.id JOIN tch_feedback_rounds r ON r.id = x.round_id JOIN acad_students st ON st.id = x.student_id JOIN acad_teachers t ON t.id = k.teacher_id
       WHERE r.institution_id = $1 AND LOWER(st.student_no) = LOWER($2) AND r.closed_at IS NULL AND r.closes_on >= $3::date ORDER BY r.closes_on, co.code`, [institutionId, studentNo, todayBd()]);
    return rows.map((row: any) => ({ roundId: row.id, round: row.name, closesOn: row.closes_on, questions: row.questions, classId: row.class_id, course: `${row.code} ${row.title}`, teacher: row.teacher, hasAnswered: row.has_answered }));
  },

  async answer(institutionId: string, studentNo: string, body: any) {
    const row = await roundOf(institutionId, text(body?.roundId, "Round", 64, true)), classId = text(body?.classId, "Class", 64, true);
    if (!isOpen(row)) fail(409, "This round is closed.");
    const ratings: Record<string, number> = {}, texts: Record<string, string> = {};
    for (const item of row.questions as Question[]) {
      if (item.kind === "RATING") {
        const value = Number(body?.ratings?.[item.id]);
        if (![1, 2, 3, 4, 5].includes(value)) fail(400, `Choose 1 to 5 for: ${item.text}`);
        ratings[item.id] = value;
      } else {
        const value = text(body?.texts?.[item.id], item.text.slice(0, 60), 1000);
        if (value) texts[item.id] = value;
      }
    }
    await inTx(async (tx) => {
      const { rowCount } = await tx.query(
        "UPDATE tch_feedback_roll SET has_answered = TRUE WHERE round_id = $1 AND class_id = $2 AND NOT has_answered AND student_id = (SELECT id FROM acad_students WHERE institution_id = $3 AND LOWER(student_no) = LOWER($4))",
        [row.id, classId, institutionId, studentNo]);
      if (!rowCount) fail(409, "You have answered about this class already, or it is not one of yours.");
      const { rows: [klass] } = await tx.query("SELECT teacher_id FROM acad_classes WHERE id = $1", [classId]);
      if (!klass?.teacher_id) fail(409, "This class has no teacher now.");
      await tx.query("INSERT INTO tch_feedback_papers (id, round_id, class_id, teacher_id, ratings, texts) VALUES ($1, $2, $3, $4, $5, $6)", [randomUUID(), row.id, classId, klass.teacher_id, JSON.stringify(ratings), JSON.stringify(texts)]);
    });
    return { saved: true };
  },
};
