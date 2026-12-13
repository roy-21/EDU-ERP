import { postgresService } from "../../database/postgres";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { audit } from "../identity/identity.service";
import { fail, inTx, oneOf, text } from "../academics/academics.common";
import { CLASS_SELECT, classLabel, roster, sectionLabel, studentInClass, Viewer } from "../classroom/classroom.service";
import { Db, managedClass, number, photosToPdf, round2, seenClass, uploaded, when } from "./lms.common";

// Assignments: the teacher sets work on a class; students hand it in from the portal (files,
// photos of handwritten pages, typed text) or on paper; the teacher marks it, by rubric if wanted,
// and returns it. Late work follows the assignment's rule; a student can be given more time.

const TYPES = ["FILE", "TEXT", "PAPER"] as const;
const DAY = 86_400_000;
const MAX_FILES = 10;

// ---- Rubrics ----------------------------------------------------------------------------------

const rubricFromRow = (row: any) => ({
  id: row.id, title: row.title, description: row.description, criteria: row.criteria, totalPoints: toMoney(row.total_points),
  createdBy: row.created_by, mine: undefined as boolean | undefined, archived: row.archived, updatedAt: toIso(row.updated_at),
});

const criteriaOf = (raw: unknown) => {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 12) fail(400, "A rubric has 1 to 12 criteria.");
  return (raw as any[]).map((item, index) => {
    const name = `Criterion ${index + 1}`;
    const levels = Array.isArray(item?.levels) ? item.levels : [];
    if (levels.length < 2 || levels.length > 6) fail(400, `${name} needs 2 to 6 levels.`);
    return {
      id: typeof item?.id === "string" && /^[\w-]{1,40}$/.test(item.id) ? item.id : `c${index + 1}`,
      title: text(item?.title, `${name} title`, 150, true),
      description: text(item?.description, `${name} description`, 500),
      levels: levels.map((level: any, at: number) => ({
        label: text(level?.label, `${name}, level ${at + 1}`, 60, true),
        points: number(level?.points, `${name}, level ${at + 1} points`, 0, 1000),
        description: text(level?.description, `${name}, level ${at + 1} description`, 300),
      })),
    };
  });
};
const totalOf = (criteria: any[]) => round2(criteria.reduce((sum, c) => sum + Math.max(...c.levels.map((l: any) => l.points)), 0));

export const rubricsService = {
  async list(v: Viewer) {
    const { rows } = await postgresService.query("SELECT * FROM lms_rubrics WHERE institution_id = $1 AND NOT archived ORDER BY title", [v.institutionId]);
    return rows.map((row: any) => ({ ...rubricFromRow(row), mine: row.created_by_user === v.userId }));
  },

  async save(v: Viewer, body: any, id?: string) {
    if (!v.teacherId && !v.permissions.includes("lms.manage_all")) fail(403, "Only teachers and those who manage assignments make rubrics.");
    const criteria = criteriaOf(body?.criteria);
    const total = totalOf(criteria);
    if (total <= 0) fail(400, "The best level of at least one criterion must be worth some points.");
    const values = [text(body?.title, "Rubric title", 200, true), text(body?.description, "Description", 1000), JSON.stringify(criteria), total];
    if (id) {
      const { rows } = await postgresService.query("SELECT created_by_user FROM lms_rubrics WHERE id = $1 AND institution_id = $2", [id, v.institutionId]);
      if (!rows[0]) fail(404, "Rubric not found.");
      if (rows[0].created_by_user !== v.userId && !v.permissions.includes("lms.manage_all")) fail(403, "Only the teacher who made this rubric can change it.");
      await postgresService.query("UPDATE lms_rubrics SET title = $2, description = $3, criteria = $4, total_points = $5, updated_at = NOW() WHERE id = $1", [id, ...values]);
    } else {
      id = newId();
      await postgresService.query(
        "INSERT INTO lms_rubrics (id, institution_id, title, description, criteria, total_points, created_by, created_by_user) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        [id, v.institutionId, ...values, v.email, v.userId]);
    }
    return (await this.list(v)).find((item: any) => item.id === id);
  },

  async archive(v: Viewer, id: string) {
    const { rows } = await postgresService.query("SELECT created_by_user FROM lms_rubrics WHERE id = $1 AND institution_id = $2", [id, v.institutionId]);
    if (!rows[0]) fail(404, "Rubric not found.");
    if (rows[0].created_by_user !== v.userId && !v.permissions.includes("lms.manage_all")) fail(403, "Only the teacher who made this rubric can remove it.");
    await postgresService.query("UPDATE lms_rubrics SET archived = TRUE WHERE id = $1", [id]);
    return { archived: true };
  },
};

// ---- Assignments: the teacher's side ------------------------------------------------------------

const assignmentFromRow = (row: any) => ({
  id: row.id, classId: row.class_id, title: row.title, instructions: row.instructions, submissionType: row.submission_type,
  maxMarks: toMoney(row.max_marks), opensAt: toIso(row.opens_at), dueAt: toIso(row.due_at), lateUntil: toIso(row.late_until),
  latePenalty: toMoney(row.late_penalty), allowResubmit: row.allow_resubmit, rubricId: row.rubric_id, fileName: row.file_name,
  status: row.status, similarityStatus: row.similarity_status, similarityCheckedAt: toIso(row.similarity_checked_at), updatedAt: toIso(row.updated_at),
});

const COUNTS = `
  (SELECT COUNT(*) FROM lms_submissions s WHERE s.assignment_id = a.id AND (s.submitted_at IS NOT NULL OR s.paper_received_at IS NOT NULL)) AS handed_in,
  (SELECT COUNT(*) FROM lms_submissions s WHERE s.assignment_id = a.id AND s.late_days > 0) AS late,
  (SELECT COUNT(*) FROM lms_submissions s WHERE s.assignment_id = a.id AND s.status <> 'SUBMITTED') AS graded,
  (SELECT COUNT(*) FROM lms_submissions s WHERE s.assignment_id = a.id AND s.status = 'RETURNED') AS returned`;

const withCounts = (row: any, students: number) => ({
  ...assignmentFromRow(row), students, handedIn: Number(row.handed_in), late: Number(row.late), graded: Number(row.graded), returned: Number(row.returned),
});

const submissionFromRow = (row: any, files: any[] = []) => ({
  id: row.id, studentId: row.student_id, body: row.body, submittedAt: toIso(row.submitted_at), paperReceivedAt: toIso(row.paper_received_at),
  versions: row.versions, lateDays: row.late_days, status: row.status, marks: row.marks === null ? null : toMoney(row.marks),
  penaltyPercent: toMoney(row.penalty_percent), finalMarks: row.final_marks === null ? null : toMoney(row.final_marks),
  rubricScores: row.rubric_scores, feedback: row.feedback, gradedBy: row.graded_by, gradedAt: toIso(row.graded_at), returnedAt: toIso(row.returned_at),
  files: files.filter((f) => f.submission_id === row.id).map((f) => ({ id: f.id, fileName: f.file_name, mimeType: f.mime_type, sizeBytes: f.size_bytes })),
});

const assignmentValues = (body: any, cls: any) => {
  const values = {
    title: text(body?.title, "Title", 200, true),
    instructions: text(body?.instructions, "Instructions", 20_000),
    type: oneOf(body?.submissionType, "How it is handed in", TYPES, "FILE"),
    maxMarks: number(body?.maxMarks, "Full marks", 0.5, 1000, 10),
    opensAt: when(body?.opensAt, "Open from"),
    dueAt: when(body?.dueAt, "Due", true) as string,
    lateUntil: when(body?.lateUntil, "Late work accepted until"),
    latePenalty: number(body?.latePenalty, "Late penalty per day", 0, 100, 0),
    allowResubmit: body?.allowResubmit !== false,
    rubricId: typeof body?.rubricId === "string" && body.rubricId ? body.rubricId : null,
    status: oneOf(body?.status, "Status", ["DRAFT", "PUBLISHED"] as const, "DRAFT"),
  };
  if (values.lateUntil && values.lateUntil < values.dueAt) fail(400, "Late work cannot close before the due time.");
  if (values.opensAt && values.opensAt > values.dueAt) fail(400, "The assignment must open before it is due.");
  void cls;
  return values;
};

const assignmentOf = async (db: Db, institutionId: string, id: string) => {
  const { rows } = await db.query("SELECT * FROM lms_assignments WHERE id = $1 AND institution_id = $2", [id, institutionId]);
  if (!rows[0]) fail(404, "Assignment not found.");
  return rows[0];
};

// The time a student's work is due, and the last moment it is accepted.
const deadlinesFor = (assignment: any, extension: any) => {
  const due = new Date(extension?.due_at || assignment.due_at).getTime();
  const late = assignment.late_until ? Math.max(new Date(assignment.late_until).getTime(), due) : due;
  return { due, last: late };
};
const lateDaysAt = (due: number, at: number) => (at > due ? Math.ceil((at - due) / DAY) : 0);

export const assignmentsService = {
  async forClass(v: Viewer, classId: string) {
    const cls = await seenClass(postgresService, v, classId);
    const students = (await roster(postgresService, cls)).length;
    const { rows } = await postgresService.query(`SELECT a.*, ${COUNTS} FROM lms_assignments a WHERE a.class_id = $1 ORDER BY a.due_at DESC`, [classId]);
    return rows.map((row: any) => withCounts(row, students));
  },

  // Every assignment of the classes this person can see, newest first: Module 7's own page.
  async everywhere(v: Viewer) {
    const all = v.permissions.includes("lms.manage_all") || v.permissions.includes("lms.view_all");
    if (!all && !v.teacherId) return [];
    const { rows } = await postgresService.query(
      `SELECT a.*, ${COUNTS}, cls.course_code, cls.course_title, cls.program_code, cls.term_label, cls.term_no, cls.section_name, cls.session_name,
         (SELECT COUNT(*) FROM acad_students st WHERE st.status = 'ACTIVE' AND (st.section_id = cls.section_id OR st.section_id IN (SELECT section_id FROM cls_shares WHERE class_id = cls.id))) AS students
       FROM lms_assignments a JOIN (${CLASS_SELECT}) cls ON cls.id = a.class_id
       WHERE a.institution_id = $1 AND ($2::boolean OR cls.teacher_id = $3) ORDER BY a.due_at DESC LIMIT 500`,
      [v.institutionId, all, v.teacherId || ""]);
    return rows.map((row: any) => ({ ...withCounts(row, Number(row.students)), classLabel: classLabel(row), section: sectionLabel(row) }));
  },

  async save(v: Viewer, classId: string, body: any, id?: string) {
    const file = body?.file?.contentBase64 ? uploaded(body.file, "The attached file") : null;
    await inTx(async (tx) => {
      const cls = await managedClass(tx, v, classId);
      const values = assignmentValues(body, cls);
      if (values.rubricId) {
        const { rows } = await tx.query("SELECT id FROM lms_rubrics WHERE id = $1 AND institution_id = $2 AND NOT archived", [values.rubricId, v.institutionId]);
        if (!rows[0]) fail(400, "That rubric does not exist.");
      }
      const columns = [values.title, values.instructions, values.type, values.maxMarks, values.opensAt, values.dueAt, values.lateUntil, values.latePenalty,
        values.allowResubmit, values.rubricId, values.status];
      if (id) {
        const current = await assignmentOf(tx, v.institutionId, id);
        if (current.class_id !== classId) fail(404, "Assignment not found.");
        const graded = Number((await tx.query("SELECT COUNT(*) AS n FROM lms_submissions WHERE assignment_id = $1 AND status <> 'SUBMITTED'", [id])).rows[0].n);
        if (graded && toMoney(current.max_marks) !== values.maxMarks) fail(409, "Some work is already marked, so the full marks cannot change.");
        await tx.query(
          `UPDATE lms_assignments SET title = $2, instructions = $3, submission_type = $4, max_marks = $5, opens_at = $6, due_at = $7, late_until = $8,
             late_penalty = $9, allow_resubmit = $10, rubric_id = $11, status = $12, file_name = COALESCE($13, file_name), mime_type = COALESCE($14, mime_type),
             size_bytes = COALESCE($15, size_bytes), content = COALESCE($16, content),
             reminded_at = CASE WHEN due_at <> $7 THEN NULL ELSE reminded_at END, updated_at = NOW() WHERE id = $1`,
          [id, ...columns, file?.name ?? null, file?.mime ?? null, file?.content.length ?? null, file?.content ?? null]);
      } else {
        id = newId();
        await tx.query(
          `INSERT INTO lms_assignments (id, institution_id, class_id, title, instructions, submission_type, max_marks, opens_at, due_at, late_until, late_penalty,
             allow_resubmit, rubric_id, status, file_name, mime_type, size_bytes, content, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
          [id, v.institutionId, classId, ...columns, file?.name ?? null, file?.mime ?? null, file?.content.length ?? null, file?.content ?? null, v.email]);
        await audit(tx, v, "Created", "Assignment", id, `Set "${values.title}" for ${classLabel(cls)}.`);
      }
    });
    return this.get(v, id as string);
  },

  async remove(v: Viewer, id: string) {
    const assignment = await assignmentOf(postgresService, v.institutionId, id);
    await managedClass(postgresService, v, assignment.class_id);
    const handed = Number((await postgresService.query("SELECT COUNT(*) AS n FROM lms_submissions WHERE assignment_id = $1", [id])).rows[0].n);
    if (handed) fail(409, `${handed} student(s) already handed this in. Set it back to draft to hide it instead.`);
    await postgresService.query("DELETE FROM lms_assignments WHERE id = $1", [id]);
    await audit(postgresService, v, "Deleted", "Assignment", id, `Deleted "${assignment.title}".`);
    return { removed: true };
  },

  // The assignment with every student of the class, handed in or not.
  async get(v: Viewer, id: string) {
    const assignment = await assignmentOf(postgresService, v.institutionId, id);
    const cls = await seenClass(postgresService, v, assignment.class_id);
    const [students, submissions, files, extensions, rubric, similar] = await Promise.all([
      roster(postgresService, cls),
      postgresService.query("SELECT * FROM lms_submissions WHERE assignment_id = $1", [id]),
      postgresService.query("SELECT f.id, f.submission_id, f.file_name, f.mime_type, f.size_bytes FROM lms_submission_files f JOIN lms_submissions s ON s.id = f.submission_id WHERE s.assignment_id = $1 ORDER BY f.created_at", [id]),
      postgresService.query("SELECT * FROM lms_extensions WHERE assignment_id = $1", [id]),
      assignment.rubric_id ? postgresService.query("SELECT * FROM lms_rubrics WHERE id = $1", [assignment.rubric_id]) : Promise.resolve({ rows: [] as any[] }),
      postgresService.query(
        `SELECT DISTINCT ON (m.submission_id) m.submission_id, m.overlap, m.meaning, st.full_name AS other_name FROM lms_similarity m
         JOIN lms_submissions o ON o.id = m.other_submission_id JOIN acad_students st ON st.id = o.student_id
         WHERE m.assignment_id = $1 ORDER BY m.submission_id, m.overlap DESC, m.meaning DESC NULLS LAST`, [id]),
    ]);
    const byStudent = new Map(submissions.rows.map((row: any) => [row.student_id, row]));
    const extensionOf = new Map(extensions.rows.map((row: any) => [row.student_id, row]));
    const similarOf = new Map(similar.rows.map((row: any) => [row.submission_id, row]));
    const jobs = (await postgresService.query("SELECT target_id, kind, status, error FROM lms_ai_jobs WHERE target_id = ANY($1) AND status = 'PENDING'",
      [[id, ...submissions.rows.map((row: any) => row.id)]])).rows;
    return {
      ...assignmentFromRow(assignment),
      class: { id: cls.id, label: classLabel(cls), section: sectionLabel(cls) },
      rubric: rubric.rows[0] ? rubricFromRow(rubric.rows[0]) : null,
      similarityPending: jobs.some((job: any) => job.kind === "SIMILARITY"),
      students: students.map((student: any) => {
        const row: any = byStudent.get(student.id);
        const extension: any = extensionOf.get(student.id);
        const match: any = row ? similarOf.get(row.id) : null;
        return {
          studentId: student.id, studentNo: student.student_no, name: student.full_name,
          extension: extension ? { dueAt: toIso(extension.due_at), reason: extension.reason } : null,
          submission: row ? {
            ...submissionFromRow(row, files.rows), aiStatus: row.ai_status, aiDraft: row.ai_draft,
            aiPending: jobs.some((job: any) => job.target_id === row.id),
            similarity: match ? { overlap: toMoney(match.overlap), meaning: match.meaning === null ? null : Number(match.meaning), withName: match.other_name } : null,
          } : null,
        };
      }),
    };
  },

  async attachment(institutionId: string, id: string, v?: Viewer) {
    if (v) await seenClass(postgresService, v, (await assignmentOf(postgresService, institutionId, id)).class_id);
    const { rows } = await postgresService.query("SELECT file_name, mime_type, content FROM lms_assignments WHERE id = $1 AND institution_id = $2 AND content IS NOT NULL", [id, institutionId]);
    if (!rows[0]) fail(404, "This assignment has no attached file.");
    return { fileName: rows[0].file_name, mimeType: rows[0].mime_type, contentBase64: Buffer.from(rows[0].content).toString("base64") };
  },

  async submissionFile(v: Viewer, fileId: string) {
    const { rows } = await postgresService.query(
      `SELECT f.file_name, f.mime_type, f.content, a.class_id FROM lms_submission_files f JOIN lms_submissions s ON s.id = f.submission_id
       JOIN lms_assignments a ON a.id = s.assignment_id WHERE f.id = $1 AND a.institution_id = $2`, [fileId, v.institutionId]);
    if (!rows[0]) fail(404, "File not found.");
    await seenClass(postgresService, v, rows[0].class_id);
    return { fileName: rows[0].file_name, mimeType: rows[0].mime_type, contentBase64: Buffer.from(rows[0].content).toString("base64") };
  },

  async extend(v: Viewer, id: string, studentId: string, body: any) {
    const assignment = await assignmentOf(postgresService, v.institutionId, id);
    const cls = await managedClass(postgresService, v, assignment.class_id);
    if (!(await roster(postgresService, cls)).some((s: any) => s.id === studentId)) fail(404, "That student is not in this class.");
    if (body?.dueAt === null) {
      await postgresService.query("DELETE FROM lms_extensions WHERE assignment_id = $1 AND student_id = $2", [id, studentId]);
    } else {
      const dueAt = when(body?.dueAt, "New due time", true) as string;
      if (dueAt <= toIso(assignment.due_at)!) fail(400, "More time means a due time after the usual one.");
      await postgresService.query(
        `INSERT INTO lms_extensions (assignment_id, student_id, due_at, reason, granted_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (assignment_id, student_id) DO UPDATE SET due_at = EXCLUDED.due_at, reason = EXCLUDED.reason, granted_by = EXCLUDED.granted_by`,
        [id, studentId, dueAt, text(body?.reason, "Reason", 500), v.email]);
    }
    return this.get(v, id);
  },

  // Work handed in on paper: the teacher records that it arrived, then marks it like the rest.
  async paperReceived(v: Viewer, id: string, studentId: string, body: any) {
    const assignment = await assignmentOf(postgresService, v.institutionId, id);
    const cls = await managedClass(postgresService, v, assignment.class_id);
    if (!(await roster(postgresService, cls)).some((s: any) => s.id === studentId)) fail(404, "That student is not in this class.");
    const at = when(body?.receivedAt, "Received at") || new Date().toISOString();
    const extension = (await postgresService.query("SELECT * FROM lms_extensions WHERE assignment_id = $1 AND student_id = $2", [id, studentId])).rows[0];
    const lateDays = lateDaysAt(deadlinesFor(assignment, extension).due, new Date(at).getTime());
    await postgresService.query(
      `INSERT INTO lms_submissions (id, institution_id, assignment_id, student_id, paper_received_at, late_days) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (assignment_id, student_id) DO UPDATE SET paper_received_at = EXCLUDED.paper_received_at,
         late_days = CASE WHEN lms_submissions.submitted_at IS NULL THEN EXCLUDED.late_days ELSE lms_submissions.late_days END`,
      [newId(), v.institutionId, id, studentId, at, lateDays]);
    return this.get(v, id);
  },

  // Marks, by rubric or directly, with feedback. "return" shows them to the student.
  async grade(v: Viewer, submissionId: string, body: any) {
    let assignmentId = "";
    await inTx(async (tx) => {
      const { rows } = await tx.query(
        `SELECT s.*, a.max_marks, a.rubric_id, a.class_id, a.late_penalty FROM lms_submissions s JOIN lms_assignments a ON a.id = s.assignment_id
         WHERE s.id = $1 AND s.institution_id = $2 FOR UPDATE OF s`, [submissionId, v.institutionId]);
      const row = rows[0];
      if (!row) fail(404, "Submission not found.");
      assignmentId = row.assignment_id;
      await managedClass(tx, v, row.class_id);
      const max = toMoney(row.max_marks);
      let marks: number;
      let rubricScores: any = null;
      if (row.rubric_id && body?.rubricScores) {
        const rubric = (await tx.query("SELECT criteria, total_points FROM lms_rubrics WHERE id = $1", [row.rubric_id])).rows[0];
        rubricScores = {};
        let points = 0;
        for (const criterion of rubric.criteria) {
          const level = Number(body.rubricScores[criterion.id]);
          if (!Number.isInteger(level) || !criterion.levels[level]) fail(400, `Choose a level for "${criterion.title}".`);
          rubricScores[criterion.id] = level;
          points += criterion.levels[level].points;
        }
        marks = round2((points / toMoney(rubric.total_points)) * max);
      } else {
        marks = number(body?.marks, "Marks", 0, max);
      }
      const penalty = body?.waivePenalty === true ? 0 : Math.min(100, row.late_days * toMoney(row.late_penalty));
      const finalMarks = round2(marks * (1 - penalty / 100));
      const status = body?.return === true ? "RETURNED" : "GRADED";
      await tx.query(
        `UPDATE lms_submissions SET marks = $2, rubric_scores = $3, penalty_percent = $4, final_marks = $5, feedback = $6, status = $7, graded_by = $8, graded_at = NOW(),
           returned_at = CASE WHEN $7::varchar = 'RETURNED' THEN NOW() ELSE returned_at END WHERE id = $1`,
        [submissionId, marks, rubricScores ? JSON.stringify(rubricScores) : null, penalty, finalMarks, text(body?.feedback, "Feedback", 10_000), status, v.email]);
    });
    return this.get(v, assignmentId);
  },

  async returnAll(v: Viewer, id: string) {
    const assignment = await assignmentOf(postgresService, v.institutionId, id);
    await managedClass(postgresService, v, assignment.class_id);
    const { rowCount } = await postgresService.query("UPDATE lms_submissions SET status = 'RETURNED', returned_at = NOW() WHERE assignment_id = $1 AND status = 'GRADED'", [id]);
    await audit(postgresService, v, "Returned", "Assignment", id, `Returned marks of "${assignment.title}" to ${rowCount} student(s).`);
    return this.get(v, id);
  },
};

// ---- Assignments: the student's side ----------------------------------------------------------------

const studentRow = async (institutionId: string, studentNo: string) => {
  const { rows } = await postgresService.query(
    "SELECT id, section_id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND status = 'ACTIVE'", [institutionId, studentNo]);
  return rows[0] || null;
};

const VISIBLE = "a.status = 'PUBLISHED' AND (a.opens_at IS NULL OR a.opens_at <= NOW())";

export const myAssignmentsService = {
  // Every published assignment of the student's classes, with where they stand on each.
  async list(institutionId: string, studentNo: string) {
    const student = await studentRow(institutionId, studentNo);
    if (!student) return [];
    const { rows } = await postgresService.query(
      `SELECT a.*, cls.course_code, cls.course_title, e.due_at AS extended_due, s.submitted_at, s.paper_received_at, s.status AS submission_status,
         s.final_marks, s.late_days
       FROM lms_assignments a JOIN (${CLASS_SELECT}) cls ON cls.id = a.class_id
       LEFT JOIN lms_extensions e ON e.assignment_id = a.id AND e.student_id = $2
       LEFT JOIN lms_submissions s ON s.assignment_id = a.id AND s.student_id = $2
       WHERE a.institution_id = $1 AND ${VISIBLE} AND (cls.section_id = $3 OR cls.id IN (SELECT class_id FROM cls_shares WHERE section_id = $3))
       ORDER BY COALESCE(e.due_at, a.due_at)`, [institutionId, student.id, student.section_id]);
    const now = Date.now();
    return rows.map((row: any) => {
      const { due, last } = deadlinesFor(row, row.extended_due ? { due_at: row.extended_due } : null);
      const handedIn = Boolean(row.submitted_at || row.paper_received_at);
      return {
        id: row.id, title: row.title, classLabel: `${row.course_code} · ${row.course_title}`, submissionType: row.submission_type,
        maxMarks: toMoney(row.max_marks), dueAt: new Date(due).toISOString(), extended: Boolean(row.extended_due),
        state: row.submission_status === "RETURNED" ? "RETURNED" : handedIn ? "HANDED_IN" : now > last ? "MISSED" : now > due ? "LATE_OPEN" : "TO_DO",
        finalMarks: row.submission_status === "RETURNED" && row.final_marks !== null ? toMoney(row.final_marks) : null,
        lateDays: row.late_days || 0,
      };
    });
  },

  async get(institutionId: string, studentNo: string, id: string) {
    const assignment = await assignmentOf(postgresService, institutionId, id);
    const { student } = await studentInClass(postgresService, institutionId, studentNo, assignment.class_id);
    if (assignment.status !== "PUBLISHED" || (assignment.opens_at && new Date(assignment.opens_at) > new Date())) fail(404, "Assignment not found.");
    const [extension, submission, rubric] = await Promise.all([
      postgresService.query("SELECT * FROM lms_extensions WHERE assignment_id = $1 AND student_id = $2", [id, student.id]),
      postgresService.query("SELECT * FROM lms_submissions WHERE assignment_id = $1 AND student_id = $2", [id, student.id]),
      assignment.rubric_id ? postgresService.query("SELECT * FROM lms_rubrics WHERE id = $1", [assignment.rubric_id]) : Promise.resolve({ rows: [] as any[] }),
    ]);
    const { due, last } = deadlinesFor(assignment, extension.rows[0]);
    const row = submission.rows[0];
    const files = row ? (await postgresService.query("SELECT id, submission_id, file_name, mime_type, size_bytes FROM lms_submission_files WHERE submission_id = $1 ORDER BY created_at", [row.id])).rows : [];
    const returned = row?.status === "RETURNED";
    const mine = row ? submissionFromRow(row, files) : null;
    const now = Date.now();
    return {
      ...assignmentFromRow(assignment), similarityStatus: undefined,
      dueAt: new Date(due).toISOString(), acceptedUntil: new Date(last).toISOString(), extended: Boolean(extension.rows[0]),
      rubric: rubric.rows[0] ? rubricFromRow(rubric.rows[0]) : null,
      canSubmit: assignment.submission_type !== "PAPER" && now <= last && (!row || (row.status === "SUBMITTED" && (assignment.allow_resubmit || !row.submitted_at))),
      wouldBeLate: now > due,
      submission: mine && {
        ...mine,
        // Marks and feedback only once the teacher returns them.
        marks: returned ? mine.marks : null, finalMarks: returned ? mine.finalMarks : null, penaltyPercent: returned ? mine.penaltyPercent : 0,
        feedback: returned ? mine.feedback : "", rubricScores: returned ? mine.rubricScores : null, gradedBy: returned ? mine.gradedBy : "",
      },
    };
  },

  // Handing in: typed text, or files (photos become one PDF). Again before the deadline replaces it.
  async submit(institutionId: string, studentNo: string, id: string, body: any) {
    const assignment = await assignmentOf(postgresService, institutionId, id);
    const { student } = await studentInClass(postgresService, institutionId, studentNo, assignment.class_id);
    if (assignment.status !== "PUBLISHED" || (assignment.opens_at && new Date(assignment.opens_at) > new Date())) fail(404, "Assignment not found.");
    if (assignment.submission_type === "PAPER") fail(409, "This assignment is handed in on paper, to your teacher.");
    let textBody: string | null = null;
    let files: { name: string; mime: string; content: Buffer }[] = [];
    if (assignment.submission_type === "TEXT") {
      textBody = text(body?.text, "Your answer", 50_000, true);
    } else {
      const list = Array.isArray(body?.files) ? body.files : [];
      if (!list.length) fail(400, "Choose the file(s) to hand in.");
      if (list.length > MAX_FILES) fail(400, `Hand in at most ${MAX_FILES} files.`);
      files = list.map((file: any, index: number) => uploaded(file, `File ${index + 1}`));
      if (files.reduce((sum, f) => sum + f.content.length, 0) > 25 * 1024 * 1024) fail(400, "All files together must be 25 MB or smaller.");
      const photos = files.filter((f) => f.mime.startsWith("image/"));
      if (photos.length > 1 || (photos.length === 1 && body?.combinePhotos === true)) {
        const pdf = await photosToPdf(photos);
        files = [{ name: "handwritten-pages.pdf", mime: "application/pdf", content: pdf }, ...files.filter((f) => !f.mime.startsWith("image/"))];
      }
    }
    await inTx(async (tx) => {
      const extension = (await tx.query("SELECT * FROM lms_extensions WHERE assignment_id = $1 AND student_id = $2", [id, student.id])).rows[0];
      const { due, last } = deadlinesFor(assignment, extension);
      const now = Date.now();
      if (now > last) fail(409, "This assignment is closed. Talk to your teacher.");
      const current = (await tx.query("SELECT * FROM lms_submissions WHERE assignment_id = $1 AND student_id = $2 FOR UPDATE", [id, student.id])).rows[0];
      if (current && current.status !== "SUBMITTED") fail(409, "Your teacher has already marked this work.");
      if (current?.submitted_at && !assignment.allow_resubmit) fail(409, "This assignment can be handed in only once.");
      const subId = current?.id || newId();
      const lateDays = lateDaysAt(due, now);
      if (current) {
        await tx.query("UPDATE lms_submissions SET body = $2, submitted_at = NOW(), versions = versions + 1, late_days = $3, text_for_ai = $4, ai_draft = NULL, ai_status = 'NONE' WHERE id = $1",
          [subId, textBody, lateDays, textBody]);
        await tx.query("DELETE FROM lms_submission_files WHERE submission_id = $1", [subId]);
      } else {
        await tx.query(
          "INSERT INTO lms_submissions (id, institution_id, assignment_id, student_id, body, submitted_at, versions, late_days, text_for_ai) VALUES ($1, $2, $3, $4, $5, NOW(), 1, $6, $7)",
          [subId, institutionId, id, student.id, textBody, lateDays, textBody]);
      }
      for (const file of files) {
        await tx.query("INSERT INTO lms_submission_files (id, submission_id, file_name, mime_type, size_bytes, content) VALUES ($1, $2, $3, $4, $5, $6)",
          [newId(), subId, file.name, file.mime, file.content.length, file.content]);
      }
    });
    return this.get(institutionId, studentNo, id);
  },

  async file(institutionId: string, studentNo: string, fileId: string) {
    const { rows } = await postgresService.query(
      `SELECT f.file_name, f.mime_type, f.content, s.student_id, a.class_id FROM lms_submission_files f JOIN lms_submissions s ON s.id = f.submission_id
       JOIN lms_assignments a ON a.id = s.assignment_id WHERE f.id = $1 AND a.institution_id = $2`, [fileId, institutionId]);
    if (!rows[0]) fail(404, "File not found.");
    const { student } = await studentInClass(postgresService, institutionId, studentNo, rows[0].class_id);
    if (student.id !== rows[0].student_id) fail(404, "File not found.");
    return { fileName: rows[0].file_name, mimeType: rows[0].mime_type, contentBase64: Buffer.from(rows[0].content).toString("base64") };
  },

  async attachment(institutionId: string, studentNo: string, id: string) {
    const assignment = await assignmentOf(postgresService, institutionId, id);
    await studentInClass(postgresService, institutionId, studentNo, assignment.class_id);
    if (assignment.status !== "PUBLISHED") fail(404, "Assignment not found.");
    return assignmentsService.attachment(institutionId, id);
  },
};

export { assignmentOf, deadlinesFor };
