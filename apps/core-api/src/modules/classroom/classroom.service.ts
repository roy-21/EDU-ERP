import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { cleanFileName, detectMimeType } from "../hostel/hostel-documents.repository";
import { audit } from "../identity/identity.service";
import { fail, inTx, oneOf, text } from "../academics/academics.common";

// Module 8: Digital Classroom & Learning Hub.
// Every class (a course taught to a section by a teacher) is a classroom. Its teacher, or anyone
// who manages classroom content, builds units of lessons; the students of its section (and of
// any section it is shared with) see what is published. Progress, discussion and AI help are kept
// per class. The AI work itself is done by ai-api, through classroom-ai.service.

type Db = PoolClient | typeof postgresService;

export type Viewer = {
  institutionId: string; userId: string; email: string; name: string; role: string; permissions: string[]; teacherId: string | null;
};

// ---- Classes and who may do what --------------------------------------------------------------

export const CLASS_SELECT = `
  SELECT k.id, k.institution_id, k.section_id, k.teacher_id, c.code AS course_code, c.title AS course_title, s.name AS section_name, s.term_no,
    p.code AS program_code, p.term_label, se.name AS session_name, se.is_current, t.full_name AS teacher_name
  FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id JOIN acad_sections s ON s.id = k.section_id
  JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id LEFT JOIN acad_teachers t ON t.id = k.teacher_id`;

export const classLabel = (row: any) => `${row.course_code} · ${row.course_title}`;
export const sectionLabel = (row: any) => `${row.program_code} ${row.term_label} ${row.term_no} (${row.section_name}), ${row.session_name}`;

export const loadClass = async (db: Db, institutionId: string, classId: string) => {
  const { rows } = await db.query(`${CLASS_SELECT} WHERE k.institution_id = $1 AND k.id = $2`, [institutionId, classId]);
  if (!rows[0]) fail(404, "Class not found.");
  return rows[0];
};

const isManager = (v: Viewer) => v.permissions.includes("classroom.manage_content");
export const canManage = (v: Viewer, cls: any) => isManager(v) || Boolean(v.teacherId && v.teacherId === cls.teacher_id);
const canModerate = (v: Viewer, cls: any) => canManage(v, cls) || v.permissions.includes("classroom.moderate");
const canAnalyse = (v: Viewer, cls: any) => canManage(v, cls) || v.permissions.includes("classroom.view_analytics");

const mustManage = (v: Viewer, cls: any) => {
  if (!canManage(v, cls)) fail(403, "Only this class's teacher, or someone who manages classroom content, can do this.");
};

// The class's students: its own section and every section it is shared with.
const ROSTER = `SELECT st.id, st.student_no, st.full_name FROM acad_students st
  WHERE st.status = 'ACTIVE' AND (st.section_id = $1 OR st.section_id IN (SELECT section_id FROM cls_shares WHERE class_id = $2))`;
export const roster = async (db: Db, cls: any) => (await db.query(`${ROSTER} ORDER BY st.full_name`, [cls.section_id, cls.id])).rows;

// The student record behind a portal account, if it may see this class.
export const studentInClass = async (db: Db, institutionId: string, studentNo: string, classId: string) => {
  const cls = await loadClass(db, institutionId, classId);
  const { rows } = await db.query(
    `SELECT st.id, st.student_no, st.full_name FROM acad_students st WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2) AND st.status = 'ACTIVE'
       AND (st.section_id = $3 OR st.section_id IN (SELECT section_id FROM cls_shares WHERE class_id = $4))`,
    [institutionId, studentNo, cls.section_id, cls.id]
  );
  if (!rows[0]) fail(403, "This class is not one of your classes.");
  return { cls, student: rows[0] };
};

// What students may see: published, and its time has come.
const VISIBLE_UNIT = "u.status = 'PUBLISHED' AND (u.publish_at IS NULL OR u.publish_at <= NOW())";
const VISIBLE_ITEM = "i.status = 'PUBLISHED' AND (i.publish_at IS NULL OR i.publish_at <= NOW())";
export const VISIBLE = `${VISIBLE_UNIT} AND ${VISIBLE_ITEM}`;

// ---- Values -------------------------------------------------------------------------------------

const STATUSES = ["DRAFT", "PUBLISHED"] as const;
const KINDS = ["VIDEO", "FILE", "LINK", "TEXT"] as const;
const MAX_FILE = 10 * 1024 * 1024;

const when = (value: unknown, label: string): string | null => {
  if (value === undefined || value === null || value === "") return null;
  const time = Date.parse(String(value));
  if (Number.isNaN(time)) fail(400, `${label} must be a date and time.`);
  return new Date(time).toISOString();
};

const webAddress = (value: unknown, label: string) => {
  const result = text(value, label, 1000, true);
  let parsed: URL;
  try {
    parsed = new URL(result);
  } catch {
    return fail(400, `${label} must be a web address starting with https://`);
  }
  if (!["https:", "http:"].includes(parsed.protocol)) fail(400, `${label} must be a web address starting with https://`);
  return parsed.toString();
};

// Material the AI can read: PDFs and typed text. Images, videos and links have no text to read.
const readable = (kind: string, mime: string | null) => kind === "TEXT" || (kind === "FILE" && mime === "application/pdf");

const unitFromRow = (row: any) => ({
  id: row.id, title: row.title, description: row.description, position: row.position, status: row.status, publishAt: toIso(row.publish_at),
  visible: row.status === "PUBLISHED" && (!row.publish_at || new Date(row.publish_at) <= new Date()),
});

const itemFromRow = (row: any, forStaff: boolean) => ({
  id: row.id, unitId: row.unit_id, kind: row.kind, title: row.title, description: row.description, url: row.url,
  body: row.kind === "TEXT" ? row.body : undefined,
  fileName: row.file_name, mimeType: row.mime_type, sizeBytes: row.size_bytes, minutes: row.minutes, position: row.position,
  allowDownload: row.allow_download,
  summary: forStaff ? (row.summary ? { ...row.summary, status: row.summary_status } : row.summary_status === "PENDING" ? { status: "PENDING" } : null)
    : row.summary_status === "PUBLISHED" ? row.summary : null,
  ...(forStaff ? {
    status: row.status, publishAt: toIso(row.publish_at), aiStatus: row.ai_status, aiError: row.ai_error, summaryStatus: row.summary_status,
    visible: row.status === "PUBLISHED" && (!row.publish_at || new Date(row.publish_at) <= new Date()),
    opens: Number(row.opens ?? 0), completed: Number(row.completed ?? 0),
  } : {}),
  updatedAt: toIso(row.updated_at),
});

const ITEM_COLUMNS = `i.id, i.unit_id, i.kind, i.title, i.description, i.url, i.body, i.file_name, i.mime_type, i.size_bytes, i.minutes, i.position,
  i.status, i.publish_at, i.allow_download, i.ai_status, i.ai_error, i.summary, i.summary_status, i.updated_at`;

// ---- Staff: classes, units and lessons ----------------------------------------------------------------

export const classroomService = {
  // The classes this person teaches, or every class for someone who manages classroom content.
  async classes(v: Viewer) {
    const all = isManager(v) || v.permissions.includes("classroom.view_analytics");
    if (!all && !v.teacherId) return [];
    const { rows } = await postgresService.query(
      `${CLASS_SELECT.replace("SELECT k.id,", `SELECT
         (SELECT COUNT(*) FROM cls_units u WHERE u.class_id = k.id) AS units,
         (SELECT COUNT(*) FROM cls_items i JOIN cls_units u ON u.id = i.unit_id WHERE i.class_id = k.id AND ${VISIBLE}) AS published,
         (SELECT COUNT(*) FROM cls_items i WHERE i.class_id = k.id) AS items,
         (SELECT COUNT(*) FROM cls_threads th WHERE th.class_id = k.id AND th.status = 'OPEN' AND th.replies = 0) AS unanswered,
         (SELECT COUNT(*) FROM cls_ai_questions q WHERE q.class_id = k.id AND q.created_at > NOW() - INTERVAL '7 days') AS ai_week,
         (SELECT COUNT(DISTINCT p.student_id) FROM cls_progress p WHERE p.class_id = k.id AND p.last_opened_at > NOW() - INTERVAL '7 days') AS active_week,
         (SELECT COUNT(*) FROM acad_students st WHERE st.status = 'ACTIVE' AND (st.section_id = k.section_id OR st.section_id IN (SELECT section_id FROM cls_shares WHERE class_id = k.id))) AS students,
         k.id,`)}
       WHERE k.institution_id = $1 AND ($2::boolean OR k.teacher_id = $3)
       ORDER BY se.is_current DESC, c.code, s.name`,
      [v.institutionId, all, v.teacherId || ""]
    );
    return rows.map((row: any) => ({
      id: row.id, label: classLabel(row), section: sectionLabel(row), teacher: row.teacher_name || "No teacher", currentSession: row.is_current,
      units: Number(row.units), items: Number(row.items), published: Number(row.published), students: Number(row.students),
      activeThisWeek: Number(row.active_week), unanswered: Number(row.unanswered), aiQuestionsThisWeek: Number(row.ai_week),
      canManage: canManage(v, row),
    }));
  },

  async get(v: Viewer, classId: string) {
    const cls = await loadClass(postgresService, v.institutionId, classId);
    if (!canManage(v, cls) && !canAnalyse(v, cls) && !canModerate(v, cls)) fail(403, "This is not one of your classes.");
    const [units, items, shares, sections] = await Promise.all([
      postgresService.query("SELECT * FROM cls_units u WHERE u.class_id = $1 ORDER BY u.position, u.created_at", [classId]),
      postgresService.query(
        `SELECT ${ITEM_COLUMNS}, (SELECT COUNT(*) FROM cls_progress p WHERE p.item_id = i.id) AS opens,
           (SELECT COUNT(*) FROM cls_progress p WHERE p.item_id = i.id AND p.completed_at IS NOT NULL) AS completed
         FROM cls_items i WHERE i.class_id = $1 ORDER BY i.position, i.created_at`, [classId]),
      postgresService.query("SELECT section_id FROM cls_shares WHERE class_id = $1", [classId]),
      postgresService.query(
        `SELECT s.id, p.code AS program_code, p.term_label, s.term_no, s.name AS section_name, se.name AS session_name FROM acad_sections s
         JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id WHERE s.institution_id = $1 AND s.id <> $2
         ORDER BY se.starts_on DESC, p.code, s.term_no, s.name`, [v.institutionId, cls.section_id]),
    ]);
    return {
      class: { id: cls.id, label: classLabel(cls), section: sectionLabel(cls), teacher: cls.teacher_name || "No teacher" },
      can: { manage: canManage(v, cls), moderate: canModerate(v, cls), analyse: canAnalyse(v, cls) },
      units: units.rows.map((unit: any) => ({ ...unitFromRow(unit), items: items.rows.filter((item: any) => item.unit_id === unit.id).map((item: any) => itemFromRow(item, true)) })),
      sharedWith: shares.rows.map((row: any) => row.section_id),
      otherSections: sections.rows.map((row: any) => ({ id: row.id, label: sectionLabel(row) })),
      students: (await roster(postgresService, cls)).length,
    };
  },

  async saveUnit(v: Viewer, classId: string, body: any, unitId?: string) {
    const values = {
      title: text(body?.title, "Unit title", 200, true), description: text(body?.description, "Description", 2000),
      status: oneOf(body?.status, "Status", STATUSES, "DRAFT"), publishAt: when(body?.publishAt, "Publish time"),
      position: body?.position === undefined ? null : Math.max(0, Math.min(Number(body.position) || 0, 10_000)),
    };
    let id = unitId || newId();
    await inTx(async (tx) => {
      const cls = await loadClass(tx, v.institutionId, classId);
      mustManage(v, cls);
      if (unitId) {
        const { rowCount } = await tx.query(
          `UPDATE cls_units SET title = $3, description = $4, status = $5, publish_at = $6, position = COALESCE($7, position), updated_at = NOW()
           WHERE id = $1 AND class_id = $2`, [unitId, classId, values.title, values.description, values.status, values.publishAt, values.position]);
        if (!rowCount) fail(404, "Unit not found.");
      } else {
        const next = (await tx.query("SELECT COALESCE(MAX(position), 0) + 10 AS n FROM cls_units WHERE class_id = $1", [classId])).rows[0].n;
        await tx.query(
          `INSERT INTO cls_units (id, institution_id, class_id, title, description, status, publish_at, position, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [id, v.institutionId, classId, values.title, values.description, values.status, values.publishAt, values.position ?? next, v.email]);
      }
    });
    return this.get(v, classId);
  },

  async removeUnit(v: Viewer, unitId: string) {
    const unit = await unitOf(v, unitId);
    await postgresService.query("DELETE FROM cls_units WHERE id = $1", [unitId]);
    await audit(postgresService, v, "Deleted", "Classroom unit", unitId, `Deleted unit "${unit.title}" and its lessons.`);
    return this.get(v, unit.class_id);
  },

  async saveItem(v: Viewer, unitId: string, body: any, itemId?: string) {
    const unit = await unitOf(v, unitId);
    const kind = oneOf(body?.kind, "Kind", KINDS);
    const values: any = {
      kind, title: text(body?.title, "Title", 200, true), description: text(body?.description, "Description", 2000),
      status: oneOf(body?.status, "Status", STATUSES, "DRAFT"), publishAt: when(body?.publishAt, "Publish time"),
      allowDownload: body?.allowDownload !== false, minutes: body?.minutes ? Math.max(1, Math.min(Number(body.minutes) || 0, 1000)) : null,
      url: null, body: null, useForAi: body?.useForAi !== false,
    };
    if (kind === "VIDEO" || kind === "LINK") values.url = webAddress(body?.url, kind === "VIDEO" ? "Video link" : "Link");
    if (kind === "TEXT") values.body = text(body?.body, "Text", 100_000, true);
    let file: { name: string; mime: string; content: Buffer } | null = null;
    if (kind === "FILE" && body?.file?.contentBase64) {
      const content = Buffer.from(String(body.file.contentBase64), "base64");
      if (!content.length) fail(400, "The file is empty.");
      if (content.length > MAX_FILE) fail(400, "A file must be 10 MB or smaller. Put videos on YouTube or Google Drive and add the link.");
      const mime = detectMimeType(content);
      if (!mime) fail(400, "Only PDF, JPG and PNG files can be uploaded.");
      file = { name: cleanFileName(body.file.fileName), mime: mime as string, content };
    }
    let id = itemId || newId();
    await inTx(async (tx) => {
      let current: any = null;
      if (itemId) {
        current = (await tx.query("SELECT * FROM cls_items WHERE id = $1 AND unit_id = $2 FOR UPDATE", [itemId, unitId])).rows[0];
        if (!current) fail(404, "Lesson not found.");
        if (current.kind !== kind) fail(400, "A lesson keeps its kind. Add a new lesson for a different kind.");
      } else if (kind === "FILE" && !file) {
        fail(400, "Choose a file to upload.");
      }
      const mime = file?.mime || current?.mime_type || null;
      // New or changed readable material is read again for the AI; its old summary no longer fits.
      const changed = !current || Boolean(file) || (kind === "TEXT" && values.body !== current.body);
      const aiStatus = !values.useForAi || !readable(kind, mime) ? "NONE" : changed || current?.ai_status === "NONE" ? "PENDING" : current.ai_status;
      if (current) {
        await tx.query(
          `UPDATE cls_items SET title = $2, description = $3, url = $4, body = $5, minutes = $6, status = $7, publish_at = $8, allow_download = $9,
             file_name = COALESCE($10, file_name), mime_type = COALESCE($11, mime_type), size_bytes = COALESCE($12, size_bytes), content = COALESCE($13, content),
             ai_status = $14::varchar, ai_attempts = CASE WHEN $14::varchar = 'PENDING' THEN 0 ELSE ai_attempts END, ai_next_try_at = NOW(), ai_error = '',
             summary = CASE WHEN $15 THEN NULL ELSE summary END, summary_status = CASE WHEN $15 THEN 'NONE' ELSE summary_status END, updated_at = NOW()
           WHERE id = $1`,
          [itemId, values.title, values.description, values.url, values.body, values.minutes, values.status, values.publishAt, values.allowDownload,
            file?.name ?? null, file?.mime ?? null, file?.content.length ?? null, file?.content ?? null, aiStatus, changed && current.summary_status !== "NONE"]
        );
        if (aiStatus === "NONE") await tx.query("DELETE FROM cls_chunks WHERE item_id = $1", [itemId]);
      } else {
        const next = (await tx.query("SELECT COALESCE(MAX(position), 0) + 10 AS n FROM cls_items WHERE unit_id = $1", [unitId])).rows[0].n;
        await tx.query(
          `INSERT INTO cls_items (id, institution_id, class_id, unit_id, kind, title, description, url, body, file_name, mime_type, size_bytes, content, minutes,
             position, status, publish_at, allow_download, ai_status, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
          [id, v.institutionId, unit.class_id, unitId, kind, values.title, values.description, values.url, values.body, file?.name ?? null, file?.mime ?? null,
            file?.content.length ?? null, file?.content ?? null, values.minutes, next, values.status, values.publishAt, values.allowDownload, aiStatus, v.email]
        );
      }
    });
    return this.get(v, unit.class_id);
  },

  async removeItem(v: Viewer, itemId: string) {
    const item = await itemOf(v, itemId);
    await postgresService.query("DELETE FROM cls_items WHERE id = $1", [itemId]);
    await audit(postgresService, v, "Deleted", "Classroom lesson", itemId, `Deleted lesson "${item.title}".`);
    return this.get(v, item.class_id);
  },

  async file(institutionId: string, itemId: string) {
    const { rows } = await postgresService.query("SELECT file_name, mime_type, content FROM cls_items WHERE institution_id = $1 AND id = $2 AND kind = 'FILE'", [institutionId, itemId]);
    if (!rows[0]) fail(404, "File not found.");
    return { fileName: rows[0].file_name, mimeType: rows[0].mime_type, contentBase64: Buffer.from(rows[0].content).toString("base64") };
  },

  async share(v: Viewer, classId: string, body: any) {
    const ids = Array.isArray(body?.sectionIds) ? [...new Set(body.sectionIds.map(String))] : fail(400, "Send the sections to share with.");
    await inTx(async (tx) => {
      const cls = await loadClass(tx, v.institutionId, classId);
      mustManage(v, cls);
      const { rows } = await tx.query("SELECT id FROM acad_sections WHERE institution_id = $1 AND id = ANY($2)", [v.institutionId, ids]);
      if (rows.length !== ids.length) fail(400, "One of the sections does not exist.");
      await tx.query("DELETE FROM cls_shares WHERE class_id = $1", [classId]);
      for (const sectionId of ids.filter((id) => id !== cls.section_id)) {
        await tx.query("INSERT INTO cls_shares (class_id, section_id, institution_id, added_by) VALUES ($1, $2, $3, $4)", [classId, sectionId, v.institutionId, v.email]);
      }
      await audit(tx, v, "Shared", "Classroom", classId, `${classLabel(cls)} shared with ${ids.length} other section(s).`);
    });
    return this.get(v, classId);
  },

  // ---- Progress and analytics ----

  async progress(v: Viewer, classId: string) {
    const cls = await loadClass(postgresService, v.institutionId, classId);
    if (!canAnalyse(v, cls)) fail(403, "This is not one of your classes.");
    const students = await roster(postgresService, cls);
    const { rows: items } = await postgresService.query(
      `SELECT i.id, i.title, i.kind FROM cls_items i JOIN cls_units u ON u.id = i.unit_id WHERE i.class_id = $1 AND ${VISIBLE} ORDER BY u.position, i.position`, [classId]);
    const { rows: marks } = await postgresService.query("SELECT item_id, student_id, completed_at, last_opened_at FROM cls_progress WHERE class_id = $1", [classId]);
    const { rows: attendance } = await postgresService.query(
      `SELECT m.student_id, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE')) AS attended, COUNT(*) FILTER (WHERE m.status = 'ABSENT') AS absent
       FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id WHERE a.class_id = $1 GROUP BY m.student_id`, [classId]);
    const attendanceOf = new Map<string, number | null>(attendance.map((row: any): [string, number | null] => {
      const counted = Number(row.attended) + Number(row.absent);
      return [row.student_id, counted ? Math.round((Number(row.attended) / counted) * 100) : null];
    }));
    const now = Date.now();
    return {
      items: items.map((item: any) => ({ id: item.id, title: item.title, kind: item.kind })),
      students: students.map((student: any) => {
        const mine = marks.filter((mark: any) => mark.student_id === student.id && items.some((item: any) => item.id === mark.item_id));
        const done = mine.filter((mark: any) => mark.completed_at).length;
        const last = mine.reduce((latest: number, mark: any) => Math.max(latest, new Date(mark.last_opened_at).getTime()), 0);
        const percent = items.length ? Math.round((done / items.length) * 100) : null;
        const attendancePercent = attendanceOf.get(student.id) ?? null;
        const idleDays = last ? Math.floor((now - last) / 86_400_000) : null;
        // At risk: little of the class done, and either poor attendance or no visit for two weeks.
        const atRisk = items.length >= 3 && (percent ?? 0) < 30 && ((attendancePercent !== null && attendancePercent < 75) || idleDays === null || idleDays >= 14);
        return {
          id: student.id, studentNo: student.student_no, name: student.full_name, completed: done, percent, attendancePercent,
          lastActive: last ? new Date(last).toISOString() : null, idleDays, atRisk,
          items: Object.fromEntries(mine.map((mark: any) => [mark.item_id, mark.completed_at ? "DONE" : "OPENED"])),
        };
      }),
    };
  },

  async analytics(v: Viewer, classId: string) {
    const cls = await loadClass(postgresService, v.institutionId, classId);
    if (!canAnalyse(v, cls)) fail(403, "This is not one of your classes.");
    const progress = await this.progress(v, classId);
    const [items, ai, threads, practice] = await Promise.all([
      postgresService.query(
        `SELECT i.id, i.title, i.kind, COUNT(p.student_id) AS opens, COUNT(p.completed_at) AS completed FROM cls_items i JOIN cls_units u ON u.id = i.unit_id
         LEFT JOIN cls_progress p ON p.item_id = i.id WHERE i.class_id = $1 AND ${VISIBLE} GROUP BY i.id, i.title, i.kind, u.position, i.position ORDER BY u.position, i.position`, [classId]),
      postgresService.query(
        `SELECT COUNT(*) AS asked, COUNT(*) FILTER (WHERE status = 'ANSWERED') AS answered, COUNT(*) FILTER (WHERE status IN ('NOT_FOUND', 'FAILED')) AS to_teacher,
           COUNT(*) FILTER (WHERE helpful) AS helpful, COUNT(helpful) AS rated, AVG(took_ms) FILTER (WHERE status = 'ANSWERED') AS ms
         FROM cls_ai_questions WHERE class_id = $1`, [classId]),
      postgresService.query(
        `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'OPEN' AND replies = 0) AS unanswered, COUNT(*) FILTER (WHERE status = 'RESOLVED') AS resolved
         FROM cls_threads WHERE class_id = $1 AND status <> 'HIDDEN'`, [classId]),
      postgresService.query(
        `SELECT s.id, s.title, COUNT(a.id) AS attempts, AVG(a.score::float / NULLIF(a.out_of, 0)) AS average FROM cls_practice_sets s
         LEFT JOIN cls_practice_attempts a ON a.set_id = s.id WHERE s.class_id = $1 AND s.status = 'PUBLISHED' GROUP BY s.id, s.title ORDER BY s.created_at`, [classId]),
    ]);
    const students = progress.students;
    const percents = students.map((s: any) => s.percent).filter((p: any) => p !== null);
    const a = ai.rows[0];
    return {
      students: students.length,
      lessons: progress.items.length,
      averageCompletion: percents.length ? Math.round(percents.reduce((x: number, y: number) => x + y, 0) / percents.length) : null,
      activeThisWeek: students.filter((s: any) => s.idleDays !== null && s.idleDays < 7).length,
      neverOpened: students.filter((s: any) => s.lastActive === null).length,
      atRisk: students.filter((s: any) => s.atRisk).map((s: any) => ({ id: s.id, name: s.name, studentNo: s.studentNo, percent: s.percent, attendancePercent: s.attendancePercent, idleDays: s.idleDays })),
      lessonsByUse: items.rows.map((row: any) => ({ id: row.id, title: row.title, kind: row.kind, opened: Number(row.opens), completed: Number(row.completed) })),
      ai: {
        asked: Number(a.asked), answered: Number(a.answered), passedToTeacher: Number(a.to_teacher),
        helpfulPercent: Number(a.rated) ? Math.round((Number(a.helpful) / Number(a.rated)) * 100) : null,
        averageSeconds: a.ms === null ? null : Math.round(Number(a.ms) / 1000),
      },
      discussion: { threads: Number(threads.rows[0].total), unanswered: Number(threads.rows[0].unanswered), resolved: Number(threads.rows[0].resolved) },
      practice: practice.rows.map((row: any) => ({ id: row.id, title: row.title, attempts: Number(row.attempts), averagePercent: row.average === null ? null : Math.round(Number(row.average) * 100) })),
    };
  },

  // ---- AI requests (the work is queued; classroom-ai.service does it) ----

  async requestIndex(v: Viewer, itemId: string) {
    const item = await itemOf(v, itemId);
    if (!readable(item.kind, item.mime_type)) fail(400, "Only PDFs and typed text can be read by the AI.");
    await postgresService.query("UPDATE cls_items SET ai_status = 'PENDING', ai_attempts = 0, ai_error = '', ai_next_try_at = NOW() WHERE id = $1", [itemId]);
    return this.get(v, item.class_id);
  },

  async requestSummary(v: Viewer, itemId: string) {
    const item = await itemOf(v, itemId);
    if (item.ai_status !== "READY") fail(409, "The AI has not read this lesson yet. Wait until it shows \"Ready for AI\".");
    await postgresService.query("UPDATE cls_items SET summary_status = 'PENDING', ai_attempts = 0, ai_error = '', ai_next_try_at = NOW() WHERE id = $1", [itemId]);
    return this.get(v, item.class_id);
  },

  // The teacher checks the AI's summary, edits it if needed, and publishes or hides it.
  async saveSummary(v: Viewer, itemId: string, body: any) {
    const item = await itemOf(v, itemId);
    if (!item.summary) fail(409, "There is no summary yet.");
    const summary = { summary: text(body?.summary, "Summary", 3000, true), points: (Array.isArray(body?.points) ? body.points : []).map((p: unknown, i: number) => text(p, `Point ${i + 1}`, 300)).filter(Boolean).slice(0, 10) };
    const status = oneOf(body?.status, "Status", ["DRAFT", "PUBLISHED"] as const, "DRAFT");
    await postgresService.query("UPDATE cls_items SET summary = $2, summary_status = $3, updated_at = NOW() WHERE id = $1", [itemId, JSON.stringify({ ...item.summary, ...summary }), status]);
    return this.get(v, item.class_id);
  },

  async requestPractice(v: Viewer, classId: string, body: any) {
    const cls = await loadClass(postgresService, v.institutionId, classId);
    mustManage(v, cls);
    const { rows } = await postgresService.query("SELECT id, title, ai_status FROM cls_items WHERE id = $1 AND class_id = $2", [body?.itemId || "", classId]);
    if (!rows[0]) fail(400, "Choose the lesson to make questions from.");
    if (rows[0].ai_status !== "READY") fail(409, "The AI has not read this lesson yet. Wait until it shows \"Ready for AI\".");
    const count = Math.max(1, Math.min(Number(body?.count) || 5, 10));
    const id = newId();
    await postgresService.query(
      `INSERT INTO cls_practice_sets (id, institution_id, class_id, item_id, title, question_count, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, v.institutionId, classId, rows[0].id, text(body?.title, "Title", 200) || `Practice: ${rows[0].title}`, count, v.email]);
    return this.practiceSets(v, classId);
  },

  async practiceSets(v: Viewer, classId: string) {
    const cls = await loadClass(postgresService, v.institutionId, classId);
    if (!canManage(v, cls) && !canAnalyse(v, cls)) fail(403, "This is not one of your classes.");
    const { rows } = await postgresService.query(
      `SELECT s.*, i.title AS item_title, (SELECT COUNT(*) FROM cls_practice_attempts a WHERE a.set_id = s.id) AS attempts
       FROM cls_practice_sets s LEFT JOIN cls_items i ON i.id = s.item_id WHERE s.class_id = $1 ORDER BY s.created_at DESC`, [classId]);
    return rows.map((row: any) => ({
      id: row.id, title: row.title, itemId: row.item_id, itemTitle: row.item_title, status: row.status, error: row.error, questions: row.questions,
      questionCount: row.question_count, attempts: Number(row.attempts), createdBy: row.created_by, publishedBy: row.published_by, updatedAt: toIso(row.updated_at),
    }));
  },

  // The teacher reviews the questions (they may edit them) before students ever see them.
  async savePractice(v: Viewer, setId: string, body: any) {
    const { rows } = await postgresService.query("SELECT * FROM cls_practice_sets WHERE id = $1 AND institution_id = $2", [setId, v.institutionId]);
    const set = rows[0];
    if (!set) fail(404, "Practice set not found.");
    const cls = await loadClass(postgresService, v.institutionId, set.class_id);
    mustManage(v, cls);
    if (set.status === "PENDING") fail(409, "The AI is still making these questions.");
    const questions = body?.questions === undefined ? set.questions : cleanQuestions(body.questions);
    if (!questions.length) fail(400, "Keep at least one question.");
    const status = oneOf(body?.status, "Status", ["DRAFT", "PUBLISHED"] as const, set.status === "FAILED" ? "DRAFT" : set.status);
    await postgresService.query(
      "UPDATE cls_practice_sets SET title = $2, questions = $3, status = $4::varchar, published_by = CASE WHEN $4::varchar = 'PUBLISHED' THEN $5 ELSE published_by END, updated_at = NOW() WHERE id = $1",
      [setId, body?.title === undefined ? set.title : text(body.title, "Title", 200, true), JSON.stringify(questions), status, v.email]);
    return this.practiceSets(v, set.class_id);
  },

  async removePractice(v: Viewer, setId: string) {
    const { rows } = await postgresService.query("SELECT class_id FROM cls_practice_sets WHERE id = $1 AND institution_id = $2", [setId, v.institutionId]);
    if (!rows[0]) fail(404, "Practice set not found.");
    mustManage(v, await loadClass(postgresService, v.institutionId, rows[0].class_id));
    await postgresService.query("DELETE FROM cls_practice_sets WHERE id = $1", [setId]);
    return this.practiceSets(v, rows[0].class_id);
  },

  async aiQuestions(v: Viewer, classId: string) {
    const cls = await loadClass(postgresService, v.institutionId, classId);
    if (!canAnalyse(v, cls) && !canModerate(v, cls)) fail(403, "This is not one of your classes.");
    const { rows } = await postgresService.query("SELECT * FROM cls_ai_questions WHERE class_id = $1 ORDER BY created_at DESC LIMIT 200", [classId]);
    return rows.map(questionFromRow);
  },
};

const unitOf = async (v: Viewer, unitId: string) => {
  const { rows } = await postgresService.query("SELECT * FROM cls_units WHERE id = $1 AND institution_id = $2", [unitId, v.institutionId]);
  if (!rows[0]) fail(404, "Unit not found.");
  mustManage(v, await loadClass(postgresService, v.institutionId, rows[0].class_id));
  return rows[0];
};

const itemOf = async (v: Viewer, itemId: string) => {
  const { rows } = await postgresService.query("SELECT * FROM cls_items WHERE id = $1 AND institution_id = $2", [itemId, v.institutionId]);
  if (!rows[0]) fail(404, "Lesson not found.");
  mustManage(v, await loadClass(postgresService, v.institutionId, rows[0].class_id));
  return rows[0];
};

export const cleanQuestions = (raw: unknown) => {
  if (!Array.isArray(raw) || raw.length > 20) fail(400, "Questions must be a list of up to 20.");
  return (raw as any[]).map((item, index) => {
    const label = `Question ${index + 1}`;
    const options = Array.isArray(item?.options) ? item.options.map((o: unknown, i: number) => text(o, `${label}, option ${i + 1}`, 200, true)) : [];
    if (options.length !== 4) fail(400, `${label} needs exactly 4 options.`);
    const answer = Number(item?.answer);
    if (!Number.isInteger(answer) || answer < 0 || answer > 3) fail(400, `${label} needs the correct option.`);
    return { question: text(item?.question, label, 500, true), options, answer, explanation: text(item?.explanation, `${label} explanation`, 600) };
  });
};

export const questionFromRow = (row: any) => ({
  id: row.id, question: row.question, status: row.status, answer: row.answer, sources: row.sources || [], language: row.language,
  threadId: row.thread_id, helpful: row.helpful, askedBy: row.user_name, createdAt: toIso(row.created_at), answeredAt: toIso(row.answered_at),
  tookSeconds: row.took_ms === null || row.took_ms === undefined ? null : Math.round(row.took_ms / 1000),
});

// ---- Discussion (staff and students) ---------------------------------------------------------------

export type Poster = { institutionId: string; userId: string; name: string; role: string; moderator: boolean };

const threadFromRow = (row: any) => ({
  id: row.id, itemId: row.item_id, itemTitle: row.item_title || null, title: row.title, body: row.body, status: row.status, pinned: row.pinned,
  fromAi: row.from_ai, replies: Number(row.replies), author: row.author_name, authorRole: row.author_role, mine: undefined as boolean | undefined,
  createdAt: toIso(row.created_at), lastActivityAt: toIso(row.last_activity_at),
});

export const discussionService = {
  async list(poster: Poster, classId: string) {
    const { rows } = await postgresService.query(
      `SELECT th.*, i.title AS item_title FROM cls_threads th LEFT JOIN cls_items i ON i.id = th.item_id
       WHERE th.class_id = $1 AND th.institution_id = $2 AND (th.status <> 'HIDDEN' OR $3::boolean)
       ORDER BY th.pinned DESC, th.last_activity_at DESC LIMIT 300`, [classId, poster.institutionId, poster.moderator]);
    return rows.map((row: any) => ({ ...threadFromRow(row), mine: row.author_user_id === poster.userId }));
  },

  async get(poster: Poster, threadId: string) {
    const thread = await threadOf(poster, threadId);
    const { rows } = await postgresService.query(
      "SELECT * FROM cls_posts WHERE thread_id = $1 AND (NOT hidden OR $2::boolean) ORDER BY created_at", [threadId, poster.moderator]);
    return {
      ...threadFromRow(thread), mine: thread.author_user_id === poster.userId,
      posts: rows.map((row: any) => ({ id: row.id, body: row.body, author: row.author_name, authorRole: row.author_role, isAnswer: row.is_answer, hidden: row.hidden, mine: row.author_user_id === poster.userId, createdAt: toIso(row.created_at) })),
    };
  },

  async start(poster: Poster, classId: string, body: any, fromAi = false, db: Db = postgresService) {
    const title = text(body?.title, "Title", 200, true);
    const content = text(body?.body, "Question", 4000, true);
    let itemId: string | null = null;
    if (body?.itemId) {
      const { rows } = await db.query("SELECT id FROM cls_items WHERE id = $1 AND class_id = $2", [body.itemId, classId]);
      if (!rows[0]) fail(400, "That lesson is not in this class.");
      itemId = rows[0].id;
    }
    const id = newId();
    await db.query(
      `INSERT INTO cls_threads (id, institution_id, class_id, item_id, author_user_id, author_name, author_role, title, body, from_ai)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [id, poster.institutionId, classId, itemId, poster.userId, poster.name, poster.role, title, content, fromAi]);
    return id;
  },

  async reply(poster: Poster, threadId: string, body: any) {
    const thread = await threadOf(poster, threadId);
    if (thread.status === "HIDDEN") fail(409, "This discussion is hidden.");
    const content = text(body?.body, "Reply", 4000, true);
    await inTx(async (tx) => {
      await tx.query(
        "INSERT INTO cls_posts (id, thread_id, institution_id, author_user_id, author_name, author_role, body) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        [newId(), threadId, poster.institutionId, poster.userId, poster.name, poster.role, content]);
      await tx.query("UPDATE cls_threads SET replies = replies + 1, last_activity_at = NOW(), status = CASE WHEN status = 'RESOLVED' THEN 'OPEN' ELSE status END WHERE id = $1", [threadId]);
    });
    return this.get(poster, threadId);
  },

  // Pin, resolve or hide: moderators. Resolve: also the person who asked. Marking the answer: either.
  async update(poster: Poster, threadId: string, body: any) {
    const thread = await threadOf(poster, threadId);
    const own = thread.author_user_id === poster.userId;
    if (body?.pinned !== undefined || body?.status === "HIDDEN" || (thread.status === "HIDDEN" && body?.status)) {
      if (!poster.moderator) fail(403, "Only the teacher can pin or hide a discussion.");
    }
    if (body?.status !== undefined && !poster.moderator && !own) fail(403, "Only the teacher or the person who asked can close this.");
    const status = body?.status === undefined ? thread.status : oneOf(body.status, "Status", ["OPEN", "RESOLVED", "HIDDEN"] as const);
    await inTx(async (tx) => {
      await tx.query("UPDATE cls_threads SET status = $2, pinned = $3 WHERE id = $1", [threadId, status, body?.pinned === undefined ? thread.pinned : Boolean(body.pinned)]);
      if (body?.answerPostId) {
        if (!poster.moderator && !own) fail(403, "Only the teacher or the person who asked can choose the answer.");
        const { rowCount } = await tx.query("UPDATE cls_posts SET is_answer = (id = $2) WHERE thread_id = $1", [threadId, body.answerPostId]);
        if (!rowCount) fail(404, "Reply not found.");
        await tx.query("UPDATE cls_threads SET status = 'RESOLVED' WHERE id = $1 AND status = 'OPEN'", [threadId]);
      }
      if (body?.hidePostId) {
        if (!poster.moderator) fail(403, "Only the teacher can hide a reply.");
        await tx.query("UPDATE cls_posts SET hidden = NOT hidden WHERE id = $1 AND thread_id = $2", [body.hidePostId, threadId]);
      }
    });
    return this.get(poster, threadId);
  },
};

const threadOf = async (poster: Poster, threadId: string) => {
  const { rows } = await postgresService.query(
    "SELECT th.*, i.title AS item_title FROM cls_threads th LEFT JOIN cls_items i ON i.id = th.item_id WHERE th.id = $1 AND th.institution_id = $2", [threadId, poster.institutionId]);
  if (!rows[0] || (rows[0].status === "HIDDEN" && !poster.moderator)) fail(404, "Discussion not found.");
  return rows[0];
};

export const posterFromViewer = async (v: Viewer, classId: string): Promise<Poster> => {
  const cls = await loadClass(postgresService, v.institutionId, classId);
  if (!canModerate(v, cls) && !canAnalyse(v, cls)) fail(403, "This is not one of your classes.");
  return { institutionId: v.institutionId, userId: v.userId, name: v.name, role: v.teacherId === cls.teacher_id ? "TEACHER" : "STAFF", moderator: canModerate(v, cls) };
};

export const classOfThread = async (institutionId: string, threadId: string) => {
  const { rows } = await postgresService.query("SELECT class_id FROM cls_threads WHERE id = $1 AND institution_id = $2", [threadId, institutionId]);
  if (!rows[0]) fail(404, "Discussion not found.");
  return rows[0].class_id as string;
};

// ---- Students (portal) ---------------------------------------------------------------------------

export const learningService = {
  async myClasses(institutionId: string, studentNo: string) {
    const { rows: students } = await postgresService.query(
      "SELECT id, section_id FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND status = 'ACTIVE'", [institutionId, studentNo]);
    const student = students[0];
    if (!student) return [];
    const { rows } = await postgresService.query(
      `${CLASS_SELECT.replace("SELECT k.id,", `SELECT
         (SELECT COUNT(*) FROM cls_items i JOIN cls_units u ON u.id = i.unit_id WHERE i.class_id = k.id AND ${VISIBLE}) AS lessons,
         (SELECT COUNT(*) FROM cls_progress p JOIN cls_items i ON i.id = p.item_id JOIN cls_units u ON u.id = i.unit_id
            WHERE p.class_id = k.id AND p.student_id = $2 AND p.completed_at IS NOT NULL AND ${VISIBLE}) AS done,
         k.id,`)}
       WHERE k.institution_id = $1 AND (k.section_id = $3 OR k.id IN (SELECT class_id FROM cls_shares WHERE section_id = $3))
       ORDER BY c.code`, [institutionId, student.id, student.section_id]);
    return rows.map((row: any) => ({
      id: row.id, label: classLabel(row), teacher: row.teacher_name || "", section: sectionLabel(row),
      lessons: Number(row.lessons), done: Number(row.done), percent: Number(row.lessons) ? Math.round((Number(row.done) / Number(row.lessons)) * 100) : null,
    }));
  },

  async classView(institutionId: string, studentNo: string, classId: string) {
    const { cls, student } = await studentInClass(postgresService, institutionId, studentNo, classId);
    const [units, items, progress, practice] = await Promise.all([
      postgresService.query(`SELECT * FROM cls_units u WHERE u.class_id = $1 AND ${VISIBLE_UNIT} ORDER BY u.position, u.created_at`, [classId]),
      postgresService.query(`SELECT ${ITEM_COLUMNS} FROM cls_items i JOIN cls_units u ON u.id = i.unit_id WHERE i.class_id = $1 AND ${VISIBLE} ORDER BY i.position, i.created_at`, [classId]),
      postgresService.query("SELECT item_id, completed_at, last_opened_at FROM cls_progress WHERE class_id = $1 AND student_id = $2", [classId, student.id]),
      postgresService.query(
        `SELECT s.id, s.title, s.questions, (SELECT MAX(a.score::float / a.out_of) FROM cls_practice_attempts a WHERE a.set_id = s.id AND a.student_id = $2) AS best,
           (SELECT COUNT(*) FROM cls_practice_attempts a WHERE a.set_id = s.id AND a.student_id = $2) AS tries
         FROM cls_practice_sets s WHERE s.class_id = $1 AND s.status = 'PUBLISHED' ORDER BY s.created_at`, [classId, student.id]),
    ]);
    const mine = new Map(progress.rows.map((row: any) => [row.item_id, row]));
    const visibleItems = items.rows;
    return {
      class: { id: cls.id, label: classLabel(cls), teacher: cls.teacher_name || "", section: sectionLabel(cls) },
      units: units.rows.map((unit: any) => ({
        ...unitFromRow(unit),
        items: visibleItems.filter((item: any) => item.unit_id === unit.id).map((item: any) => {
          const mark: any = mine.get(item.id);
          return { ...itemFromRow(item, false), opened: Boolean(mark), completed: Boolean(mark?.completed_at) };
        }),
      })).filter((unit: any) => unit.items.length > 0),
      lessons: visibleItems.length,
      done: progress.rows.filter((row: any) => row.completed_at && visibleItems.some((item: any) => item.id === row.item_id)).length,
      practice: practice.rows.map((row: any) => ({
        id: row.id, title: row.title, questionCount: row.questions.length, tries: Number(row.tries), bestPercent: row.best === null ? null : Math.round(Number(row.best) * 100),
        questions: row.questions.map((q: any) => ({ question: q.question, options: q.options })),
      })),
    };
  },

  // Opening a lesson, and marking it done (or not done again).
  async mark(institutionId: string, studentNo: string, itemId: string, completed: boolean | null) {
    const { rows } = await postgresService.query(
      `SELECT i.id, i.class_id FROM cls_items i JOIN cls_units u ON u.id = i.unit_id WHERE i.id = $1 AND i.institution_id = $2 AND ${VISIBLE}`, [itemId, institutionId]);
    if (!rows[0]) fail(404, "Lesson not found.");
    const { student } = await studentInClass(postgresService, institutionId, studentNo, rows[0].class_id);
    await postgresService.query(
      `INSERT INTO cls_progress (item_id, student_id, institution_id, class_id, completed_at) VALUES ($1, $2, $3, $4, CASE WHEN $5::boolean THEN NOW() ELSE NULL END)
       ON CONFLICT (item_id, student_id) DO UPDATE SET opens = cls_progress.opens + (CASE WHEN $5::boolean IS NULL THEN 1 ELSE 0 END), last_opened_at = NOW(),
         completed_at = CASE WHEN $5::boolean IS NULL THEN cls_progress.completed_at WHEN $5::boolean THEN COALESCE(cls_progress.completed_at, NOW()) ELSE NULL END`,
      [itemId, student.id, institutionId, rows[0].class_id, completed]);
    return { itemId, completed: Boolean(completed) };
  },

  async file(institutionId: string, studentNo: string, itemId: string) {
    const { rows } = await postgresService.query(
      `SELECT i.class_id FROM cls_items i JOIN cls_units u ON u.id = i.unit_id WHERE i.id = $1 AND i.institution_id = $2 AND i.kind = 'FILE' AND ${VISIBLE}`, [itemId, institutionId]);
    if (!rows[0]) fail(404, "File not found.");
    await studentInClass(postgresService, institutionId, studentNo, rows[0].class_id);
    return classroomService.file(institutionId, itemId);
  },

  async attempt(institutionId: string, studentNo: string, setId: string, body: any) {
    const { rows } = await postgresService.query("SELECT * FROM cls_practice_sets WHERE id = $1 AND institution_id = $2 AND status = 'PUBLISHED'", [setId, institutionId]);
    const set = rows[0];
    if (!set) fail(404, "Practice set not found.");
    const { student } = await studentInClass(postgresService, institutionId, studentNo, set.class_id);
    const answers = Array.isArray(body?.answers) ? body.answers : [];
    if (answers.length !== set.questions.length) fail(400, "Answer every question.");
    const marked = set.questions.map((q: any, index: number) => ({
      question: q.question, options: q.options, chosen: Number.isInteger(answers[index]) ? answers[index] : null, answer: q.answer, explanation: q.explanation,
      correct: answers[index] === q.answer,
    }));
    const score = marked.filter((m: any) => m.correct).length;
    await postgresService.query(
      "INSERT INTO cls_practice_attempts (id, set_id, student_id, institution_id, answers, score, out_of) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [newId(), setId, student.id, institutionId, JSON.stringify(answers), score, marked.length]);
    return { score, outOf: marked.length, questions: marked };
  },

  async ask(institutionId: string, user: { userId: string; name: string }, studentNo: string, classId: string, body: any) {
    const { student } = await studentInClass(postgresService, institutionId, studentNo, classId);
    const question = text(body?.question, "Question", 2000, true);
    const today = Number((await postgresService.query(
      "SELECT COUNT(*) AS n FROM cls_ai_questions WHERE user_id = $1 AND created_at > NOW() - INTERVAL '1 day'", [user.userId])).rows[0].n);
    if (today >= 30) fail(429, "You have asked 30 questions today. Ask your teacher in the class discussion, or try again tomorrow.");
    const id = newId();
    await postgresService.query(
      "INSERT INTO cls_ai_questions (id, institution_id, class_id, user_id, user_name, student_id, question) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [id, institutionId, classId, user.userId, user.name, student.id, question]);
    return this.question(institutionId, user.userId, id);
  },

  async question(institutionId: string, userId: string, id: string) {
    const { rows } = await postgresService.query("SELECT * FROM cls_ai_questions WHERE id = $1 AND institution_id = $2 AND user_id = $3", [id, institutionId, userId]);
    if (!rows[0]) fail(404, "Question not found.");
    const waiting = rows[0].status === "PENDING"
      ? Number((await postgresService.query("SELECT COUNT(*) AS n FROM cls_ai_questions WHERE status = 'PENDING' AND created_at < $1", [rows[0].created_at])).rows[0].n)
      : 0;
    return { ...questionFromRow(rows[0]), aheadInLine: waiting };
  },

  async myQuestions(institutionId: string, userId: string, classId: string) {
    const { rows } = await postgresService.query(
      "SELECT * FROM cls_ai_questions WHERE institution_id = $1 AND user_id = $2 AND class_id = $3 ORDER BY created_at DESC LIMIT 30", [institutionId, userId, classId]);
    return rows.map(questionFromRow);
  },

  async rate(institutionId: string, userId: string, id: string, helpful: boolean) {
    const { rowCount } = await postgresService.query(
      "UPDATE cls_ai_questions SET helpful = $4 WHERE id = $1 AND institution_id = $2 AND user_id = $3 AND status = 'ANSWERED'", [id, institutionId, userId, helpful]);
    if (!rowCount) fail(404, "Question not found.");
    return { helpful };
  },
};
