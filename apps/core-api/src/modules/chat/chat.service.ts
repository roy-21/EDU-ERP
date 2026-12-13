import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { fail } from "../academics/academics.common";
import { realtime } from "../../realtime/realtime";
import { notificationService } from "../notifications/notifications.service";

// Guardian ↔ teacher messages about one child. A guardian may write to the child's class teacher
// and the teachers of the child's current classes; a teacher may write to the guardians of the
// students they teach now. A conversation stays readable after that ends, but no new messages
// can be sent. Messages are sent over HTTP and arrive live over the WebSocket.

const MAX_LENGTH = 2000;
const PER_MINUTE = 20;
const PAGE = 100;

type Side = "GUARDIAN" | "TEACHER";
export type GuardianCaller = { institutionId: string; userId: string; fullName?: string };
export type TeacherCaller = { institutionId: string; userId: string; teacherId: string; fullName: string };

const messageFromRow = (row: any) => ({
  id: row.id, threadId: row.thread_id, senderRole: row.sender_role as Side, senderName: row.sender_name, body: row.body, createdAt: toIso(row.created_at),
});

const bodyOf = (value: unknown) => {
  const body = typeof value === "string" ? value.trim() : "";
  if (!body) fail(400, "Write a message first.");
  if (body.length > MAX_LENGTH) fail(400, `A message can be at most ${MAX_LENGTH} characters.`);
  return body;
};

const teacherUsers = async (institutionId: string, teacherId: string): Promise<string[]> =>
  (await postgresService.query(
    `SELECT u.id FROM erp_users u JOIN acad_teachers t ON t.institution_id = u.institution_id AND LOWER(t.employee_no) = LOWER(u.linked_id)
     WHERE u.institution_id = $1 AND u.linked_type = 'TEACHER' AND u.status = 'ACTIVE' AND t.id = $2`, [institutionId, teacherId])).rows.map((row: any) => row.id);

const studentOf = async (institutionId: string, studentNo: string) =>
  (await postgresService.query(
    `SELECT st.id, st.student_no, st.full_name, st.section_id, s.class_teacher_id,
       p.code AS program_code, p.term_label, s.term_no, s.name AS section_name
     FROM acad_students st LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_programs p ON p.id = s.program_id
     WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2)`, [institutionId, studentNo])).rows[0] || null;

type TeacherItem = { teacherId: string; name: string; designation: string; subjects: string[]; isClassTeacher: boolean };

// The child's teachers now: the class teacher and whoever teaches a class of the child's section.
const currentTeachers = async (institutionId: string, studentNo: string): Promise<Map<string, TeacherItem>> => {
  const student = await studentOf(institutionId, studentNo);
  if (!student?.section_id) return new Map<string, TeacherItem>();
  const { rows } = await postgresService.query(
    `SELECT t.id, t.full_name, t.designation, c.title FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id
     JOIN acad_teachers t ON t.id = k.teacher_id WHERE k.institution_id = $1 AND k.section_id = $2
     UNION ALL
     SELECT t.id, t.full_name, t.designation, NULL FROM acad_teachers t WHERE t.institution_id = $1 AND t.id = $3`,
    [institutionId, student.section_id, student.class_teacher_id || ""]);
  const teachers = new Map<string, TeacherItem>();
  for (const row of rows) {
    const item: TeacherItem = teachers.get(row.id) || { teacherId: row.id, name: row.full_name, designation: row.designation || "", subjects: [], isClassTeacher: false };
    if (row.title && !item.subjects.includes(row.title)) item.subjects.push(row.title);
    if (row.id === student.class_teacher_id) item.isClassTeacher = true;
    teachers.set(row.id, item);
  }
  return teachers;
};

// Whether this teacher teaches the student now (class teacher or a class of the section).
const teachesNow = async (institutionId: string, teacherId: string, studentNo: string) =>
  (await currentTeachers(institutionId, studentNo)).has(teacherId);

const threadById = async (institutionId: string, threadId: string) =>
  (await postgresService.query(
    `SELECT th.*, st.full_name AS student_name, t.full_name AS teacher_name, u.full_name AS guardian_name, l.relationship
     FROM chat_threads th JOIN acad_teachers t ON t.id = th.teacher_id JOIN erp_users u ON u.id = th.guardian_user_id
     LEFT JOIN acad_students st ON st.institution_id = th.institution_id AND LOWER(st.student_no) = LOWER(th.student_no)
     LEFT JOIN erp_guardian_links l ON l.guardian_user_id = th.guardian_user_id AND LOWER(l.student_id) = LOWER(th.student_no)
     WHERE th.institution_id = $1 AND th.id = $2`, [institutionId, threadId])).rows[0] || null;

const unreadFor = (side: Side) => `(SELECT COUNT(*)::int FROM chat_messages m WHERE m.thread_id = th.id AND m.sender_role <> '${side}'
  AND m.created_at > COALESCE(th.${side === "GUARDIAN" ? "guardian_read_at" : "teacher_read_at"}, 'epoch'))`;
const LAST = `(SELECT row_to_json(x) FROM (SELECT m.body, m.sender_role, m.created_at FROM chat_messages m WHERE m.thread_id = th.id ORDER BY m.created_at DESC LIMIT 1) x)`;
const lastOut = (last: any) => (last ? { body: String(last.body).slice(0, 160), senderRole: last.sender_role, at: toIso(last.created_at) } : null);

const rateCheck = async (userId: string) => {
  const { rows } = await postgresService.query(
    "SELECT COUNT(*)::int AS n FROM chat_messages WHERE sender_user_id = $1 AND created_at > NOW() - INTERVAL '1 minute'", [userId]);
  if (rows[0].n >= PER_MINUTE) fail(429, "You are sending messages too fast. Wait a minute and try again.");
};

const messagesOf = async (threadId: string, before?: unknown) => {
  const params: unknown[] = [threadId];
  let where = "thread_id = $1";
  if (typeof before === "string" && before) {
    params.push(before);
    where += " AND created_at < $2";
  }
  const { rows } = await postgresService.query(`SELECT * FROM chat_messages WHERE ${where} ORDER BY created_at DESC LIMIT ${PAGE + 1}`, params);
  return { messages: rows.slice(0, PAGE).reverse().map(messageFromRow), more: rows.length > PAGE };
};

// Saves a message, marks the sender's side read and tells both sides.
const post = async (thread: any, side: Side, sender: { userId: string; name: string }, body: string) => {
  await rateCheck(sender.userId);
  const id = newId();
  const { rows } = await postgresService.query(
    "INSERT INTO chat_messages (id, thread_id, sender_user_id, sender_role, sender_name, body) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *",
    [id, thread.id, sender.userId, side, sender.name.slice(0, 255), body]);
  await postgresService.query(
    `UPDATE chat_threads SET last_message_at = NOW(), ${side === "GUARDIAN" ? "guardian_read_at" : "teacher_read_at"} = NOW() WHERE id = $1`, [thread.id]);
  const message = messageFromRow(rows[0]);
  const teachers = await teacherUsers(thread.institution_id, thread.teacher_id);
  const event = { threadId: thread.id, teacherId: thread.teacher_id, studentNo: thread.student_no, message };
  realtime.toUsers([...teachers, thread.guardian_user_id], "chat.message", event);

  // A notice for the other side, one per conversation, so the bell shows it when they are away.
  const preview = body.length > 200 ? `${body.slice(0, 200)}…` : body;
  if (side === "GUARDIAN") {
    await notificationService.send(teachers.map((userId) => ({
      institutionId: thread.institution_id, userId, kind: "CHAT", refKey: `chat:${thread.id}`, studentNo: thread.student_no,
      title: `Message from ${sender.name}${thread.student_name ? ` (guardian of ${thread.student_name})` : ""}`, body: preview,
      link: `/admin/classroom/messages?thread=${thread.id}`, data: { threadId: thread.id },
    })));
  } else {
    await notificationService.send([{
      institutionId: thread.institution_id, userId: thread.guardian_user_id, kind: "CHAT", refKey: `chat:${thread.id}`, studentNo: thread.student_no,
      title: `Message from ${sender.name}${thread.student_name ? ` about ${thread.student_name}` : ""}`, body: preview,
      link: `/portal?student=${encodeURIComponent(thread.student_no)}&tab=messages&teacher=${thread.teacher_id}`, data: { threadId: thread.id, teacherId: thread.teacher_id },
    }]);
  }
  return message;
};

const markRead = async (thread: any, side: Side, readerUserIds: string[]) => {
  const column = side === "GUARDIAN" ? "guardian_read_at" : "teacher_read_at";
  const { rows } = await postgresService.query(`UPDATE chat_threads SET ${column} = NOW() WHERE id = $1 RETURNING ${column} AS at`, [thread.id]);
  const others = side === "GUARDIAN" ? await teacherUsers(thread.institution_id, thread.teacher_id) : [thread.guardian_user_id];
  realtime.toUsers([...others, ...readerUserIds], "chat.read", { threadId: thread.id, by: side, at: toIso(rows[0].at) });
  for (const userId of readerUserIds) await notificationService.markReadByRef(userId, `chat:${thread.id}`);
};

export const chatService = {
  // ---- Guardian side (studentNo has already been checked as theirs) ----

  async guardianTeachers(caller: GuardianCaller, studentNo: string) {
    const teachers = await currentTeachers(caller.institutionId, studentNo);
    const { rows } = await postgresService.query(
      `SELECT th.id, th.teacher_id, th.last_message_at, th.teacher_read_at, t.full_name, t.designation, ${unreadFor("GUARDIAN")} AS unread, ${LAST} AS last
       FROM chat_threads th JOIN acad_teachers t ON t.id = th.teacher_id
       WHERE th.institution_id = $1 AND th.guardian_user_id = $2 AND LOWER(th.student_no) = LOWER($3)`,
      [caller.institutionId, caller.userId, studentNo]);
    const threads = new Map(rows.map((row: any) => [row.teacher_id, row]));
    const list = [...teachers.values()].map((t) => ({ ...t, current: true }));
    for (const row of rows) {
      if (!teachers.has(row.teacher_id)) list.push({ teacherId: row.teacher_id, name: row.full_name, designation: row.designation || "", subjects: [], isClassTeacher: false, current: false });
    }
    return {
      teachers: list.map((t) => {
        const th: any = threads.get(t.teacherId);
        return { ...t, threadId: th?.id || null, unread: th ? Number(th.unread) : 0, lastMessage: lastOut(th?.last), lastMessageAt: toIso(th?.last_message_at || null) };
      }).sort((a, b) => (b.lastMessageAt || "").localeCompare(a.lastMessageAt || "") || Number(b.isClassTeacher) - Number(a.isClassTeacher) || a.name.localeCompare(b.name)),
    };
  },

  async guardianThread(caller: GuardianCaller, studentNo: string, teacherId: string, before?: unknown) {
    const teachers = await currentTeachers(caller.institutionId, studentNo);
    const th = (await postgresService.query(
      "SELECT id FROM chat_threads WHERE institution_id = $1 AND guardian_user_id = $2 AND LOWER(student_no) = LOWER($3) AND teacher_id = $4",
      [caller.institutionId, caller.userId, studentNo, teacherId])).rows[0];
    if (!th && !teachers.has(teacherId)) fail(404, "This teacher does not teach your child.");
    const teacher = teachers.get(teacherId) || null;
    if (!th) return { threadId: null, teacher, canSend: true, teacherReadAt: null, messages: [], more: false };
    const thread = await threadById(caller.institutionId, th.id);
    const page = await messagesOf(th.id, before);
    if (!before) await markRead(thread, "GUARDIAN", [caller.userId]);
    return {
      threadId: th.id, teacher: teacher || { teacherId, name: thread.teacher_name, subjects: [], isClassTeacher: false },
      canSend: teachers.has(teacherId), teacherReadAt: toIso(thread.teacher_read_at), ...page,
    };
  },

  async guardianSend(caller: GuardianCaller, studentNo: string, teacherId: string, rawBody: unknown) {
    const body = bodyOf(rawBody);
    if (!(await teachesNow(caller.institutionId, teacherId, studentNo))) fail(403, "This teacher does not teach your child now, so new messages cannot be sent.");
    await postgresService.query(
      `INSERT INTO chat_threads (id, institution_id, student_no, guardian_user_id, teacher_id, started_by) VALUES ($1, $2, $3, $4, $5, 'GUARDIAN')
       ON CONFLICT (institution_id, LOWER(student_no), guardian_user_id, teacher_id) DO NOTHING`,
      [newId(), caller.institutionId, studentNo, caller.userId, teacherId]);
    const id = (await postgresService.query(
      "SELECT id FROM chat_threads WHERE institution_id = $1 AND guardian_user_id = $2 AND LOWER(student_no) = LOWER($3) AND teacher_id = $4",
      [caller.institutionId, caller.userId, studentNo, teacherId])).rows[0].id;
    const thread = await threadById(caller.institutionId, id);
    return { threadId: id, message: await post(thread, "GUARDIAN", { userId: caller.userId, name: caller.fullName || thread.guardian_name || "Guardian" }, body) };
  },

  // ---- Teacher side ----

  async teacherThreads(caller: TeacherCaller) {
    const { rows } = await postgresService.query(
      `SELECT th.*, st.full_name AS student_name, u.full_name AS guardian_name, l.relationship,
         p.code AS program_code, p.term_label, s.term_no, s.name AS section_name, s.class_teacher_id,
         ${unreadFor("TEACHER")} AS unread, ${LAST} AS last,
         (s.class_teacher_id = th.teacher_id OR EXISTS (SELECT 1 FROM acad_classes k WHERE k.section_id = st.section_id AND k.teacher_id = th.teacher_id)) AS can_send
       FROM chat_threads th JOIN erp_users u ON u.id = th.guardian_user_id
       LEFT JOIN acad_students st ON st.institution_id = th.institution_id AND LOWER(st.student_no) = LOWER(th.student_no)
       LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_programs p ON p.id = s.program_id
       LEFT JOIN erp_guardian_links l ON l.guardian_user_id = th.guardian_user_id AND LOWER(l.student_id) = LOWER(th.student_no)
       WHERE th.institution_id = $1 AND th.teacher_id = $2 AND th.last_message_at IS NOT NULL
       ORDER BY th.last_message_at DESC LIMIT 200`, [caller.institutionId, caller.teacherId]);
    return {
      threads: rows.map((row: any) => ({
        id: row.id, studentNo: row.student_no, studentName: row.student_name || row.student_no,
        section: row.section_name ? `${row.program_code} ${row.term_label} ${row.term_no} (${row.section_name})` : null,
        guardianName: row.guardian_name, relationship: row.relationship || "", unread: Number(row.unread),
        lastMessage: lastOut(row.last), lastMessageAt: toIso(row.last_message_at), canSend: Boolean(row.can_send),
      })),
      unread: rows.reduce((sum: number, row: any) => sum + Number(row.unread), 0),
    };
  },

  // Guardians the teacher may start a conversation with: those of the students they teach now.
  async teacherContacts(caller: TeacherCaller): Promise<{ students: { studentNo: string; studentName: string; section: string; isClassTeacher: boolean; guardianUserId: string; guardianName: string; relationship: string }[] }> {
    const { rows } = await postgresService.query(
      `SELECT st.student_no, st.full_name, p.code AS program_code, p.term_label, s.term_no, s.name AS section_name, s.class_teacher_id,
         l.guardian_user_id, l.relationship, u.full_name AS guardian_name
       FROM acad_students st JOIN acad_sections s ON s.id = st.section_id JOIN acad_programs p ON p.id = s.program_id
       JOIN erp_guardian_links l ON l.institution_id = st.institution_id AND LOWER(l.student_id) = LOWER(st.student_no)
       JOIN erp_users u ON u.id = l.guardian_user_id AND u.status = 'ACTIVE'
       WHERE st.institution_id = $1 AND st.status = 'ACTIVE'
         AND (s.class_teacher_id = $2 OR EXISTS (SELECT 1 FROM acad_classes k WHERE k.section_id = s.id AND k.teacher_id = $2))
       ORDER BY p.code, s.term_no, s.name, st.full_name`, [caller.institutionId, caller.teacherId]);
    return {
      students: rows.map((row: any) => ({
        studentNo: row.student_no, studentName: row.full_name, section: `${row.program_code} ${row.term_label} ${row.term_no} (${row.section_name})`,
        isClassTeacher: row.class_teacher_id === caller.teacherId, guardianUserId: row.guardian_user_id, guardianName: row.guardian_name, relationship: row.relationship || "",
      })),
    };
  },

  async teacherOpen(caller: TeacherCaller, body: any) {
    const studentNo = String(body?.studentNo || "");
    const guardianUserId = String(body?.guardianUserId || "");
    const allowed = (await this.teacherContacts(caller)).students.find((s) => s.studentNo.toLowerCase() === studentNo.toLowerCase() && s.guardianUserId === guardianUserId);
    if (!allowed) fail(404, "This guardian is not linked to a student you teach.");
    await postgresService.query(
      `INSERT INTO chat_threads (id, institution_id, student_no, guardian_user_id, teacher_id, started_by) VALUES ($1, $2, $3, $4, $5, 'TEACHER')
       ON CONFLICT (institution_id, LOWER(student_no), guardian_user_id, teacher_id) DO NOTHING`,
      [newId(), caller.institutionId, allowed!.studentNo, guardianUserId, caller.teacherId]);
    const id = (await postgresService.query(
      "SELECT id FROM chat_threads WHERE institution_id = $1 AND guardian_user_id = $2 AND LOWER(student_no) = LOWER($3) AND teacher_id = $4",
      [caller.institutionId, guardianUserId, allowed!.studentNo, caller.teacherId])).rows[0].id;
    return { threadId: id };
  },

  async teacherThread(caller: TeacherCaller, threadId: string, before?: unknown) {
    const thread = await threadById(caller.institutionId, threadId);
    if (!thread || thread.teacher_id !== caller.teacherId) fail(404, "Conversation not found.");
    const page = await messagesOf(threadId, before);
    if (!before) await markRead(thread, "TEACHER", await teacherUsers(caller.institutionId, caller.teacherId));
    return {
      threadId, studentNo: thread.student_no, studentName: thread.student_name || thread.student_no, guardianName: thread.guardian_name,
      relationship: thread.relationship || "", guardianReadAt: toIso(thread.guardian_read_at),
      canSend: await teachesNow(caller.institutionId, caller.teacherId, thread.student_no), ...page,
    };
  },

  async teacherSend(caller: TeacherCaller, threadId: string, rawBody: unknown) {
    const body = bodyOf(rawBody);
    const thread = await threadById(caller.institutionId, threadId);
    if (!thread || thread.teacher_id !== caller.teacherId) fail(404, "Conversation not found.");
    if (!(await teachesNow(caller.institutionId, caller.teacherId, thread.student_no))) fail(403, "You no longer teach this student, so new messages cannot be sent.");
    return { threadId, message: await post(thread, "TEACHER", { userId: caller.userId, name: caller.fullName }, body) };
  },

  // "Typing..." from one side, passed to the other if the sender belongs to the conversation.
  async typing(client: { userId: string; institutionId: string; role: string; linkedType?: string | null; linkedId?: string | null }, threadId: unknown) {
    if (typeof threadId !== "string") return;
    const thread = await threadById(client.institutionId, threadId);
    if (!thread) return;
    if (client.role === "GUARDIAN" && thread.guardian_user_id === client.userId) {
      realtime.toUsers(await teacherUsers(client.institutionId, thread.teacher_id), "chat.typing", { threadId, by: "GUARDIAN" });
      return;
    }
    if (client.linkedType === "TEACHER" && (await teacherUsers(client.institutionId, thread.teacher_id)).includes(client.userId)) {
      realtime.toUser(thread.guardian_user_id, "chat.typing", { threadId, by: "TEACHER", teacherId: thread.teacher_id });
    }
  },
};

realtime.onTyping((client, message) => chatService.typing(client, message?.threadId));
