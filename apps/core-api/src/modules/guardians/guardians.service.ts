import { postgresService } from "../../database/postgres";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { fail, text } from "../academics/academics.common";
import { Actor, audit, usersService } from "../identity/identity.service";
import { studentsService } from "../academics/people.service";
import { notificationService } from "../notifications/notifications.service";
import { isDeliverableEmail } from "../applications/applications-notify.service";
import { isSmtpConfigured, renderEmailHtml, sendSmtpMail } from "../hostel/hostel-email.service";

// Guardian management for the office (module "guardian"): who the guardians are (with or without a
// portal account), which students each may see and what each link allows, and talking to them:
// messages to a group of guardians and parent-teacher meetings they answer in the portal.

const ENROLLED = "('ACTIVE', 'SUSPENDED')";
const CLASS_LABEL = `CASE WHEN s.id IS NULL THEN p.name ELSE p.term_label || ' ' || s.term_no || ' ' || s.name END`;
const appUrl = () => (process.env.APP_PUBLIC_URL || "").replace(/\/$/, "");

type Child = { studentId: string | null; studentNo: string; name: string; className: string; relationship: string; isPrimary: boolean; emergencyContact: boolean; canPickup: boolean };

const childOut = (row: any): Child => ({
  studentId: row.acad_id || null, studentNo: row.student_id, name: row.student_name || row.student_id, className: row.class_name || "",
  relationship: row.relationship || "", isPrimary: row.is_primary, emergencyContact: row.emergency_contact, canPickup: row.can_pickup,
});

const childrenOf = async (institutionId: string, userIds: string[]) => {
  const { rows } = await postgresService.query(
    `SELECT l.*, st.id AS acad_id, st.full_name AS student_name, ${CLASS_LABEL} AS class_name
     FROM erp_guardian_links l
     LEFT JOIN acad_students st ON st.institution_id = l.institution_id AND LOWER(st.student_no) = LOWER(l.student_id)
     LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_programs p ON p.id = st.program_id
     WHERE l.institution_id = $1 AND l.guardian_user_id = ANY($2) ORDER BY l.created_at`, [institutionId, userIds]);
  const byUser = new Map<string, Child[]>();
  for (const row of rows) byUser.set(row.guardian_user_id, [...(byUser.get(row.guardian_user_id) || []), childOut(row)]);
  return byUser;
};

const guardianAccount = async (institutionId: string, id: string) => {
  const user = await usersService.get(institutionId, id);
  if (user.role !== "GUARDIAN") fail(404, "Guardian not found.");
  return user;
};

// ---- Audience: which guardians a message or meeting goes to ----------------------------------

type Audience = { type: "ALL" | "PROGRAM" | "SECTION" | "STUDENTS"; programId?: string; sectionId?: string; studentNos?: string[] };
type Resolved = {
  audience: Audience;
  label: string;
  students: number;
  accounts: { userId: string; name: string; email: string; students: string[] }[];
  // Guardians on a student's record whose student has no guardian account: reachable by email only.
  emailOnly: { name: string; email: string; students: string[] }[];
};

const audienceOf = (value: any): Audience => {
  const type = value?.type;
  if (type === "ALL") return { type };
  if (type === "PROGRAM") return { type, programId: text(value.programId, "Program", 64, true) };
  if (type === "SECTION") return { type, sectionId: text(value.sectionId, "Class", 64, true) };
  if (type === "STUDENTS") {
    const list = Array.isArray(value.studentNos) ? value.studentNos.map((item: unknown) => text(item, "Student ID", 100, true)) : [];
    if (!list.length || list.length > 200) fail(400, "Choose between 1 and 200 students.");
    return { type, studentNos: [...new Set<string>(list.map((item: string) => item.toLowerCase()))] };
  }
  return fail(400, "Choose who it goes to: all guardians, a program, a class, or some students.");
};

const resolveAudience = async (institutionId: string, raw: any): Promise<Resolved> => {
  const audience = audienceOf(raw);
  const params: unknown[] = [institutionId];
  let where = `st.institution_id = $1 AND st.status IN ${ENROLLED}`;
  let label = "All guardians";
  if (audience.type === "PROGRAM") {
    const program = (await postgresService.query("SELECT name FROM acad_programs WHERE institution_id = $1 AND id = $2", [institutionId, audience.programId])).rows[0];
    if (!program) fail(404, "Program not found.");
    params.push(audience.programId);
    where += ` AND st.program_id = $2`;
    label = `Guardians in ${program.name}`;
  } else if (audience.type === "SECTION") {
    const section = (await postgresService.query(
      `SELECT p.term_label || ' ' || s.term_no || ' ' || s.name AS label FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id
       WHERE s.institution_id = $1 AND s.id = $2`, [institutionId, audience.sectionId])).rows[0];
    if (!section) fail(404, "Class not found.");
    params.push(audience.sectionId);
    where += ` AND st.section_id = $2`;
    label = `Guardians of ${section.label}`;
  } else if (audience.type === "STUDENTS") {
    params.push(audience.studentNos);
    where += ` AND LOWER(st.student_no) = ANY($2)`;
  }
  const students = (await postgresService.query(
    `SELECT st.student_no, st.full_name, st.guardian_name, st.guardian_email FROM acad_students st WHERE ${where}`, params)).rows;
  if (audience.type === "STUDENTS") label = `Guardians of ${students.length} student${students.length === 1 ? "" : "s"}`;
  const numbers = students.map((row: any) => row.student_no.toLowerCase());
  const { rows: links } = await postgresService.query(
    `SELECT u.id, u.full_name, u.email, u.status, l.student_id FROM erp_guardian_links l JOIN erp_users u ON u.id = l.guardian_user_id
     WHERE l.institution_id = $1 AND LOWER(l.student_id) = ANY($2) AND u.role = 'GUARDIAN'`, [institutionId, numbers]);
  const nameOf = new Map<string, string>(students.map((row: any) => [row.student_no.toLowerCase(), row.full_name]));
  const accounts = new Map<string, Resolved["accounts"][number]>();
  const covered = new Set<string>();
  // A student with a guardian account is reached through it; a turned-off account gets nothing.
  for (const row of links) {
    covered.add(row.student_id.toLowerCase());
    if (row.status !== "ACTIVE") continue;
    const entry: Resolved["accounts"][number] = accounts.get(row.id) || { userId: row.id, name: row.full_name, email: row.email || "", students: [] };
    entry.students.push(nameOf.get(row.student_id.toLowerCase()) || row.student_id);
    accounts.set(row.id, entry);
  }
  const emailOnly = new Map<string, Resolved["emailOnly"][number]>();
  for (const row of students) {
    if (covered.has(row.student_no.toLowerCase()) || !row.guardian_email) continue;
    const key = row.guardian_email.toLowerCase();
    const entry: Resolved["emailOnly"][number] = emailOnly.get(key) || { name: row.guardian_name || "Guardian", email: row.guardian_email, students: [] };
    entry.students.push(row.full_name);
    emailOnly.set(key, entry);
  }
  // Names in one fixed order, whatever order the database returned the rows in.
  for (const entry of [...accounts.values(), ...emailOnly.values()]) entry.students.sort((a, b) => a.localeCompare(b));
  return { audience, label, students: students.length, accounts: [...accounts.values()], emailOnly: [...emailOnly.values()] };
};

// Sends one email to each address, after the answer has gone back, and keeps count on the row.
const emailEveryone = async (institutionId: string, table: "guardian_messages" | "guardian_meetings", id: string,
  people: { userId: string | null; name: string; email: string }[], content: { subject: string; title: string; body: string; rows: [string, string][]; path: string }) => {
  const brand = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [institutionId])).rows[0]?.name || "CERIMS";
  let sent = 0;
  let failed = 0;
  const seen = new Set<string>();
  for (const person of people) {
    const email = person.email.trim();
    if (!isDeliverableEmail(email) || seen.has(email.toLowerCase())) continue;
    seen.add(email.toLowerCase());
    let status = "SENT";
    let reason = "";
    try {
      const actionUrl = appUrl() ? `${appUrl()}${content.path}` : undefined;
      const body = `Hello ${person.name || ""},\n\n${content.body}`;
      await sendSmtpMail({
        brand, to: email, subject: content.subject,
        text: [body, "", ...content.rows.map(([label, value]) => `${label}: ${value}`), ...(actionUrl ? ["", actionUrl] : [])].join("\n"),
        html: renderEmailHtml({ brand, title: content.title, body, rows: content.rows, actionUrl, actionLabel: "Open the portal" }),
      });
      sent += 1;
    } catch (err: any) {
      status = "FAILED";
      reason = String(err?.message || "Sending failed.");
      failed += 1;
    }
    await postgresService.query(
      "INSERT INTO erp_email_log (id, institution_id, user_id, kind, recipient, status, error, sent_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [newId(), institutionId, person.userId, table === "guardian_messages" ? "GUARDIAN_MESSAGE" : "GUARDIAN_MEETING", email.slice(0, 255), status, reason.slice(0, 500), "Guardian Management"]);
  }
  if (table === "guardian_messages") {
    await postgresService.query("UPDATE guardian_messages SET emailed = $2, email_failed = $3, email_done_at = NOW() WHERE id = $1", [id, sent, failed]);
  }
};

const later = (what: string, work: () => Promise<unknown>) => {
  setImmediate(() => work().catch((err) => console.warn(`[Guardians] ${what}:`, err.message)));
};

const DHAKA = "+06:00";
const dhakaDate = (iso: Date) => new Date(iso.getTime() + 6 * 3_600_000).toISOString();
const whenText = (startsAt: Date) => {
  const local = dhakaDate(startsAt);
  const date = new Date(`${local.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return `${date}, ${local.slice(11, 16)}`;
};

const meetingOut = (row: any) => ({
  id: row.id, title: row.title, agenda: row.agenda, startsAt: toIso(row.starts_at), endsAt: toIso(row.ends_at), when: whenText(new Date(row.starts_at)),
  venue: row.venue, audienceLabel: row.audience_label, createdBy: row.created_by_name, cancelled: Boolean(row.cancelled_at), cancelReason: row.cancel_reason,
  past: new Date(row.ends_at || row.starts_at).getTime() < Date.now(), createdAt: toIso(row.created_at),
});

export const guardiansService = {
  // ---- Directory ------------------------------------------------------------------------------

  async directory(institutionId: string, query: any) {
    const { rows: accounts } = await postgresService.query(
      `SELECT u.id, u.username, u.full_name, u.email, u.phone, u.status, u.last_login_at, u.credentials_sent_at, u.created_at
       FROM erp_users u WHERE u.institution_id = $1 AND u.role = 'GUARDIAN' ORDER BY u.full_name`, [institutionId]);
    const children = await childrenOf(institutionId, accounts.map((row: any) => row.id));
    const list: any[] = accounts.map((row: any) => ({
      key: `user:${row.id}`, id: row.id, fullName: row.full_name, email: row.email || "", phone: row.phone || "", username: row.username,
      status: row.status, hasAccount: true, lastLoginAt: toIso(row.last_login_at), credentialsSentAt: toIso(row.credentials_sent_at),
      createdAt: toIso(row.created_at), children: children.get(row.id) || [],
    }));
    // Guardians written on a student's record whose student has no guardian account yet.
    const { rows: recorded } = await postgresService.query(
      `SELECT st.id AS acad_id, st.student_no, st.full_name, st.guardian_name, st.guardian_phone, st.guardian_email, st.guardian_relationship, ${CLASS_LABEL} AS class_name
       FROM acad_students st LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_programs p ON p.id = st.program_id
       WHERE st.institution_id = $1 AND st.status IN ${ENROLLED} AND st.guardian_name <> ''
         AND NOT EXISTS (SELECT 1 FROM erp_guardian_links l JOIN erp_users u ON u.id = l.guardian_user_id
                         WHERE l.institution_id = st.institution_id AND LOWER(l.student_id) = LOWER(st.student_no))
       ORDER BY st.guardian_name`, [institutionId]);
    const pending = new Map<string, any>();
    for (const row of recorded) {
      const key = `record:${(row.guardian_email || row.guardian_phone || `${row.guardian_name}|${row.student_no}`).toLowerCase()}`;
      const entry = pending.get(key) || {
        key, id: null, fullName: row.guardian_name, email: row.guardian_email || "", phone: row.guardian_phone || "", username: "", status: "NO_ACCOUNT",
        hasAccount: false, lastLoginAt: null, credentialsSentAt: null, createdAt: null, children: [],
      };
      entry.children.push({ studentId: row.acad_id, studentNo: row.student_no, name: row.full_name, className: row.class_name || "", relationship: row.guardian_relationship || "",
        isPrimary: false, emergencyContact: false, canPickup: false });
      pending.set(key, entry);
    }
    const everyone = [...list, ...pending.values()];
    const { rows: [gaps] } = await postgresService.query(
      `SELECT COUNT(*)::int AS n FROM acad_students st WHERE st.institution_id = $1 AND st.status IN ${ENROLLED} AND st.guardian_name = ''
         AND NOT EXISTS (SELECT 1 FROM erp_guardian_links l WHERE l.institution_id = st.institution_id AND LOWER(l.student_id) = LOWER(st.student_no))`, [institutionId]);
    const counts = {
      accounts: list.length,
      active: list.filter((item) => item.status === "ACTIVE").length,
      neverSignedIn: list.filter((item) => item.status === "ACTIVE" && !item.lastLoginAt).length,
      withoutAccount: pending.size,
      studentsWithoutGuardian: gaps.n,
    };
    const search = typeof query?.search === "string" ? query.search.trim().toLowerCase() : "";
    const filtered = everyone.filter((item) => {
      if (query?.account === "yes" && !item.hasAccount) return false;
      if (query?.account === "no" && item.hasAccount) return false;
      if (query?.account === "inactive" && item.status !== "INACTIVE") return false;
      if (query?.account === "never" && !(item.hasAccount && item.status === "ACTIVE" && !item.lastLoginAt)) return false;
      if (!search) return true;
      return [item.fullName, item.email, item.phone, item.username, ...item.children.flatMap((c: Child) => [c.name, c.studentNo])]
        .some((value) => String(value || "").toLowerCase().includes(search));
    });
    return { counts, guardians: filtered };
  },

  async profile(institutionId: string, id: string) {
    const user = await guardianAccount(institutionId, id);
    const children = (await childrenOf(institutionId, [id])).get(id) || [];
    const [complaints, chats, payments, meetings] = await Promise.all([
      postgresService.query(
        `SELECT id, reference_no, subject, status, student_name, created_at FROM cmp_complaints WHERE institution_id = $1 AND raised_by_user_id = $2 ORDER BY created_at DESC LIMIT 5`,
        [institutionId, id]),
      postgresService.query(
        `SELECT COUNT(DISTINCT th.id)::int AS threads, COUNT(m.id)::int AS messages, MAX(m.created_at) AS last_at
         FROM chat_threads th LEFT JOIN chat_messages m ON m.thread_id = th.id WHERE th.institution_id = $1 AND th.guardian_user_id = $2`, [institutionId, id]),
      postgresService.query(
        `SELECT COUNT(*)::int AS n, COALESCE(SUM(amount), 0) AS total FROM fin_online_payments WHERE institution_id = $1 AND payer_user_id = $2 AND status = 'Completed'`,
        [institutionId, id]),
      postgresService.query(
        `SELECT i.response, COUNT(*)::int AS n FROM guardian_meeting_invites i JOIN guardian_meetings g ON g.id = i.meeting_id
         WHERE g.institution_id = $1 AND i.user_id = $2 GROUP BY i.response`, [institutionId, id]),
    ]);
    const meetingCounts: Record<string, number> = { PENDING: 0, YES: 0, NO: 0, MAYBE: 0 };
    for (const row of meetings.rows) meetingCounts[row.response] = row.n;
    return {
      guardian: {
        id: user.id, fullName: user.fullName, email: user.email || "", phone: user.phone || "", username: user.username, status: user.status,
        isLocked: user.isLocked, mustChangePassword: user.mustChangePassword, lastLoginAt: user.lastLoginAt, credentialsSentAt: user.credentialsSentAt, createdAt: user.createdAt,
      },
      children,
      activity: {
        complaints: complaints.rows.map((row: any) => ({ id: row.id, referenceNo: row.reference_no, subject: row.subject, status: row.status, studentName: row.student_name, createdAt: toIso(row.created_at) })),
        chat: { threads: chats.rows[0].threads, messages: chats.rows[0].messages, lastAt: toIso(chats.rows[0].last_at) },
        onlinePayments: { count: payments.rows[0].n, total: toMoney(payments.rows[0].total) },
        meetings: meetingCounts,
      },
    };
  },

  async update(actor: Actor, id: string, body: any) {
    await guardianAccount(actor.institutionId, id);
    const allowed: any = {};
    for (const key of ["fullName", "phone", "email", "status"]) if (body?.[key] !== undefined) allowed[key] = body[key];
    await usersService.update(actor, id, allowed);
    return this.profile(actor.institutionId, id);
  },

  async sendSignIn(actor: Actor, id: string) {
    await guardianAccount(actor.institutionId, id);
    return usersService.resetPassword(actor, id);
  },

  // A portal account for the guardian written on a student's record (or that student linked to the
  // guardian's existing account), with the sign-in details sent by email.
  async createAccount(actor: Actor, studentId: unknown) {
    const id = text(studentId, "Student", 64, true);
    return studentsService.createGuardianAccount(actor, id);
  },

  // ---- Links between a guardian and students ----------------------------------------------------

  async studentSearch(institutionId: string, value: unknown) {
    const search = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (search.length < 2) return { students: [] };
    const { rows } = await postgresService.query(
      `SELECT st.id, st.student_no, st.full_name, st.guardian_name, ${CLASS_LABEL} AS class_name
       FROM acad_students st LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_programs p ON p.id = st.program_id
       WHERE st.institution_id = $1 AND st.status IN ${ENROLLED}
         AND (POSITION($2 IN LOWER(st.full_name)) > 0 OR POSITION($2 IN LOWER(st.student_no)) > 0 OR POSITION($2 IN LOWER(st.guardian_name)) > 0)
       ORDER BY st.full_name LIMIT 20`, [institutionId, search]);
    return { students: rows.map((row: any) => ({ id: row.id, studentNo: row.student_no, name: row.full_name, className: row.class_name || "", guardianName: row.guardian_name })) };
  },

  async addLink(actor: Actor, id: string, body: any) {
    const user = await guardianAccount(actor.institutionId, id);
    const studentNo = text(body?.studentNo, "Student", 100, true);
    const relationship = text(body?.relationship, "Relationship", 100);
    const student = (await postgresService.query(
      `SELECT student_no, full_name FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND status IN ${ENROLLED}`,
      [actor.institutionId, studentNo])).rows[0];
    if (!student) fail(404, "No current student with that ID.");
    const count = (await postgresService.query("SELECT COUNT(*)::int AS n FROM erp_guardian_links WHERE guardian_user_id = $1", [id])).rows[0].n;
    if (count >= 20) fail(400, "A guardian can be linked to at most 20 students.");
    const added = await postgresService.query(
      `INSERT INTO erp_guardian_links (guardian_user_id, institution_id, student_id, relationship, created_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (guardian_user_id, student_id) DO NOTHING RETURNING 1`,
      [id, actor.institutionId, student.student_no, relationship, actor.email]);
    if (!added.rowCount) fail(409, `${student.full_name} is already linked to ${user.fullName}.`);
    await audit(postgresService, actor, "Linked", "User", id, `${user.username} may now see ${student.full_name} (${student.student_no})${relationship ? ` as ${relationship}` : ""}.`);
    return { children: (await childrenOf(actor.institutionId, [id])).get(id) || [] };
  },

  async updateLink(actor: Actor, id: string, studentNo: string, body: any) {
    const user = await guardianAccount(actor.institutionId, id);
    const link = (await postgresService.query(
      "SELECT * FROM erp_guardian_links WHERE guardian_user_id = $1 AND LOWER(student_id) = LOWER($2)", [id, studentNo])).rows[0];
    if (!link) fail(404, "This student is not linked to this guardian.");
    const flag = (value: unknown, label: string, current: boolean) => {
      if (value === undefined) return current;
      if (typeof value !== "boolean") fail(400, `${label} must be true or false.`);
      return value as boolean;
    };
    const next = {
      relationship: body?.relationship === undefined ? link.relationship : text(body.relationship, "Relationship", 100),
      isPrimary: flag(body?.isPrimary, "Primary guardian", link.is_primary),
      emergencyContact: flag(body?.emergencyContact, "Emergency contact", link.emergency_contact),
      canPickup: flag(body?.canPickup, "May pick up", link.can_pickup),
    };
    await postgresService.transaction(async (tx) => {
      // One primary guardian per student.
      if (next.isPrimary && !link.is_primary) {
        await tx.query("UPDATE erp_guardian_links SET is_primary = FALSE WHERE institution_id = $1 AND LOWER(student_id) = LOWER($2)", [actor.institutionId, link.student_id]);
      }
      await tx.query(
        `UPDATE erp_guardian_links SET relationship = $3, is_primary = $4, emergency_contact = $5, can_pickup = $6 WHERE guardian_user_id = $1 AND student_id = $2`,
        [id, link.student_id, next.relationship, next.isPrimary, next.emergencyContact, next.canPickup]);
      const changes = [
        next.relationship !== link.relationship && `relationship ${next.relationship || "(none)"}`,
        next.isPrimary !== link.is_primary && (next.isPrimary ? "primary guardian" : "no longer primary"),
        next.emergencyContact !== link.emergency_contact && (next.emergencyContact ? "emergency contact" : "not an emergency contact"),
        next.canPickup !== link.can_pickup && (next.canPickup ? "may pick up" : "may not pick up"),
      ].filter(Boolean);
      if (changes.length) await audit(tx, actor, "Updated", "User", id, `${user.username} for ${link.student_id}: ${changes.join(", ")}.`);
    });
    return { children: (await childrenOf(actor.institutionId, [id])).get(id) || [] };
  },

  async removeLink(actor: Actor, id: string, studentNo: string) {
    const user = await guardianAccount(actor.institutionId, id);
    const removed = await postgresService.query(
      "DELETE FROM erp_guardian_links WHERE guardian_user_id = $1 AND LOWER(student_id) = LOWER($2) RETURNING student_id", [id, studentNo]);
    if (!removed.rowCount) fail(404, "This student is not linked to this guardian.");
    await audit(postgresService, actor, "Unlinked", "User", id, `${user.username} may no longer see ${removed.rows[0].student_id}.`);
    return { children: (await childrenOf(actor.institutionId, [id])).get(id) || [] };
  },

  // A student's guardians, primary first: for pickup checks at the gate and emergencies.
  async ofStudent(institutionId: string, studentNo: string) {
    const { rows } = await postgresService.query(
      `SELECT u.id, u.full_name, u.phone, u.email, u.status, l.relationship, l.is_primary, l.emergency_contact, l.can_pickup
       FROM erp_guardian_links l JOIN erp_users u ON u.id = l.guardian_user_id
       WHERE l.institution_id = $1 AND LOWER(l.student_id) = LOWER($2) ORDER BY l.is_primary DESC, l.emergency_contact DESC, u.full_name`, [institutionId, studentNo]);
    return {
      guardians: rows.map((row: any) => ({
        id: row.id, fullName: row.full_name, phone: row.phone || "", email: row.email || "", status: row.status, relationship: row.relationship,
        isPrimary: row.is_primary, emergencyContact: row.emergency_contact, canPickup: row.can_pickup,
      })),
    };
  },

  // ---- Talking to guardians -------------------------------------------------------------------

  async audienceOptions(institutionId: string) {
    const [programs, sections] = await Promise.all([
      postgresService.query(
        `SELECT p.id, p.name, COUNT(st.id)::int AS students FROM acad_programs p JOIN acad_students st ON st.program_id = p.id AND st.status IN ${ENROLLED}
         WHERE p.institution_id = $1 GROUP BY p.id ORDER BY p.name`, [institutionId]),
      postgresService.query(
        `SELECT s.id, p.term_label || ' ' || s.term_no || ' ' || s.name AS label, COUNT(st.id)::int AS students
         FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id JOIN acad_students st ON st.section_id = s.id AND st.status IN ${ENROLLED}
         WHERE s.institution_id = $1 GROUP BY s.id, p.term_label, s.term_no, s.name ORDER BY s.term_no, s.name`, [institutionId]),
    ]);
    return { programs: programs.rows, sections: sections.rows, emailConfigured: isSmtpConfigured() };
  },

  async preview(institutionId: string, audience: any) {
    const resolved = await resolveAudience(institutionId, audience);
    return {
      label: resolved.label, students: resolved.students, withAccount: resolved.accounts.length,
      emailOnly: resolved.emailOnly.filter((item) => isDeliverableEmail(item.email)).length,
      withEmail: resolved.accounts.filter((item) => isDeliverableEmail(item.email)).length,
    };
  },

  async sendMessage(actor: Actor & { name: string }, body: any) {
    const subject = text(body?.subject, "Subject", 200, true);
    const message = text(body?.body, "Message", 5000, true);
    if (message.length < 5) fail(400, "Write the message first.");
    const byEmail = body?.byEmail === true;
    const resolved = await resolveAudience(actor.institutionId, body?.audience);
    const emailPeople = byEmail ? [...resolved.accounts.map((a) => ({ userId: a.userId, name: a.name, email: a.email })), ...resolved.emailOnly.map((e) => ({ userId: null, name: e.name, email: e.email }))] : [];
    const emailCount = emailPeople.filter((p) => isDeliverableEmail(p.email)).length;
    if (!resolved.accounts.length && !emailCount) fail(400, "Nobody to send it to: none of these guardians has a portal account or an email address.");
    if (byEmail && !isSmtpConfigured()) fail(409, "Email is not set up on this server. Send it in the portal only.");
    const id = newId();
    await postgresService.query(
      `INSERT INTO guardian_messages (id, institution_id, subject, body, audience, audience_label, by_email, in_app_count, email_count, sent_by_user_id, sent_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [id, actor.institutionId, subject, message, JSON.stringify(resolved.audience), resolved.label, byEmail, resolved.accounts.length, emailCount, actor.userId, actor.name]);
    await notificationService.send(resolved.accounts.map((a) => ({
      institutionId: actor.institutionId, userId: a.userId, kind: "SCHOOL_MESSAGE", refKey: `gmsg:${id}`, title: subject,
      body: message.slice(0, 1000), link: `/portal?tab=school&message=${id}`, data: { messageId: id },
    })));
    await audit(postgresService, actor, "Sent", "GuardianMessage", id, `Message "${subject}" to ${resolved.label}: ${resolved.accounts.length} in the portal${byEmail ? `, ${emailCount} by email` : ""}.`);
    if (byEmail && emailCount) {
      later("message email", () => emailEveryone(actor.institutionId, "guardian_messages", id, emailPeople, {
        subject, title: subject, body: message, rows: [["From", actor.name], ["To", resolved.label]], path: "/portal",
      }));
    } else {
      await postgresService.query("UPDATE guardian_messages SET email_done_at = NOW() WHERE id = $1", [id]);
    }
    return (await this.messages(actor.institutionId)).messages.find((item: { id: string }) => item.id === id);
  },

  async messages(institutionId: string) {
    const { rows } = await postgresService.query(
      `SELECT g.*, (SELECT COUNT(*)::int FROM erp_user_notifications n WHERE n.institution_id = g.institution_id AND n.ref_key = 'gmsg:' || g.id AND n.read_at IS NOT NULL) AS read_count
       FROM guardian_messages g WHERE g.institution_id = $1 ORDER BY g.created_at DESC LIMIT 100`, [institutionId]);
    return {
      messages: rows.map((row: any) => ({
        id: row.id, subject: row.subject, body: row.body, audienceLabel: row.audience_label, byEmail: row.by_email,
        inApp: row.in_app_count, read: row.read_count, emailCount: row.email_count, emailed: row.emailed, emailFailed: row.email_failed,
        emailDone: Boolean(row.email_done_at), sentBy: row.sent_by_name, createdAt: toIso(row.created_at),
      })),
    };
  },

  async createMeeting(actor: Actor & { name: string }, body: any) {
    const title = text(body?.title, "Title", 200, true);
    const agenda = text(body?.agenda, "Agenda", 4000);
    const venue = text(body?.venue, "Venue", 300, true);
    const date = text(body?.date, "Date", 10, true);
    const time = text(body?.time, "Time", 5, true);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) fail(400, "Give the date as YYYY-MM-DD and the time as HH:MM.");
    const startsAt = new Date(`${date}T${time}:00${DHAKA}`);
    if (Number.isNaN(startsAt.getTime())) fail(400, "That date or time does not exist.");
    if (startsAt.getTime() < Date.now() + 10 * 60_000) fail(400, "The meeting must start at least 10 minutes from now.");
    const minutes = body?.durationMinutes === undefined || body?.durationMinutes === "" ? 60 : Number(body.durationMinutes);
    if (!Number.isInteger(minutes) || minutes < 10 || minutes > 600) fail(400, "Length must be 10 to 600 minutes.");
    const endsAt = new Date(startsAt.getTime() + minutes * 60_000);
    const byEmail = body?.byEmail === true;
    if (byEmail && !isSmtpConfigured()) fail(409, "Email is not set up on this server. Invite in the portal only.");
    const resolved = await resolveAudience(actor.institutionId, body?.audience);
    if (!resolved.accounts.length) fail(400, "None of these guardians has a portal account to answer the invitation.");
    const id = newId();
    await postgresService.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO guardian_meetings (id, institution_id, title, agenda, starts_at, ends_at, venue, audience, audience_label, created_by_user_id, created_by_name)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, actor.institutionId, title, agenda, startsAt, endsAt, venue, JSON.stringify(resolved.audience), resolved.label, actor.userId, actor.name]);
      for (const a of resolved.accounts) {
        await tx.query("INSERT INTO guardian_meeting_invites (meeting_id, user_id, students) VALUES ($1, $2, $3)", [id, a.userId, a.students.join(", ").slice(0, 1000)]);
      }
      await audit(tx, actor, "Created", "GuardianMeeting", id, `Meeting "${title}" on ${date} ${time} at ${venue}, ${resolved.accounts.length} guardians invited (${resolved.label}).`);
    });
    const when = whenText(startsAt);
    await notificationService.send(resolved.accounts.map((a) => ({
      institutionId: actor.institutionId, userId: a.userId, kind: "MEETING", refKey: `meeting:${id}`, title: `Meeting: ${title}`,
      body: `${when} at ${venue}. Please tell us if you can come.`, link: `/portal?tab=school&meeting=${id}`, data: { meetingId: id },
    })));
    if (byEmail) {
      later("meeting email", () => emailEveryone(actor.institutionId, "guardian_meetings", id, resolved.accounts.map((a) => ({ userId: a.userId, name: a.name, email: a.email })), {
        subject: `Invitation: ${title}, ${when}`, title: `You are invited: ${title}`,
        body: `${agenda ? `${agenda}\n\n` : ""}Please open the portal and tell us whether you can come.`,
        rows: [["When", when], ["Where", venue]], path: "/portal",
      }));
    }
    return this.meeting(actor.institutionId, id);
  },

  async meetings(institutionId: string) {
    const { rows } = await postgresService.query(
      `SELECT g.*, COUNT(i.user_id)::int AS invited,
         COUNT(*) FILTER (WHERE i.response = 'YES')::int AS yes, COUNT(*) FILTER (WHERE i.response = 'NO')::int AS no,
         COUNT(*) FILTER (WHERE i.response = 'MAYBE')::int AS maybe
       FROM guardian_meetings g LEFT JOIN guardian_meeting_invites i ON i.meeting_id = g.id
       WHERE g.institution_id = $1 GROUP BY g.id ORDER BY (g.starts_at >= NOW()) DESC, ABS(EXTRACT(EPOCH FROM g.starts_at - NOW())) LIMIT 100`, [institutionId]);
    return { meetings: rows.map((row: any) => ({ ...meetingOut(row), invited: row.invited, answers: { YES: row.yes, NO: row.no, MAYBE: row.maybe, PENDING: row.invited - row.yes - row.no - row.maybe } })) };
  },

  async meeting(institutionId: string, id: string) {
    const row = (await postgresService.query("SELECT * FROM guardian_meetings WHERE institution_id = $1 AND id = $2", [institutionId, id])).rows[0];
    if (!row) fail(404, "Meeting not found.");
    const { rows } = await postgresService.query(
      `SELECT i.*, u.full_name, u.phone, u.email FROM guardian_meeting_invites i JOIN erp_users u ON u.id = i.user_id
       WHERE i.meeting_id = $1 ORDER BY CASE i.response WHEN 'YES' THEN 0 WHEN 'MAYBE' THEN 1 WHEN 'NO' THEN 2 ELSE 3 END, u.full_name`, [id]);
    const answers: Record<string, number> = { YES: 0, NO: 0, MAYBE: 0, PENDING: 0 };
    for (const item of rows) answers[item.response] += 1;
    return {
      meeting: { ...meetingOut(row), invited: rows.length, answers },
      invites: rows.map((item: any) => ({
        userId: item.user_id, name: item.full_name, phone: item.phone || "", students: item.students, response: item.response, note: item.note, respondedAt: toIso(item.responded_at),
      })),
    };
  },

  async cancelMeeting(actor: Actor, id: string, reasonValue: unknown) {
    const reason = text(reasonValue, "Reason", 500, true);
    const row = (await postgresService.query("SELECT * FROM guardian_meetings WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
    if (!row) fail(404, "Meeting not found.");
    if (row.cancelled_at) fail(409, "This meeting is already cancelled.");
    await postgresService.query("UPDATE guardian_meetings SET cancelled_at = NOW(), cancel_reason = $2, updated_at = NOW() WHERE id = $1", [id, reason]);
    await audit(postgresService, actor, "Cancelled", "GuardianMeeting", id, `Cancelled meeting "${row.title}": ${reason}`);
    const invited = (await postgresService.query("SELECT user_id FROM guardian_meeting_invites WHERE meeting_id = $1", [id])).rows;
    await notificationService.send(invited.map((item: any) => ({
      institutionId: actor.institutionId, userId: item.user_id, kind: "MEETING", refKey: `meeting:${id}`, title: `Cancelled: ${row.title}`,
      body: `The meeting on ${whenText(new Date(row.starts_at))} is cancelled. ${reason}`, link: `/portal?tab=school&meeting=${id}`, data: { meetingId: id },
    })));
    return this.meeting(actor.institutionId, id);
  },

  // ---- The guardian's side (portal) -----------------------------------------------------------

  async inbox(institutionId: string, userId: string) {
    const [messages, meetings] = await Promise.all([
      postgresService.query(
        `SELECT g.id, g.subject, g.body, g.sent_by_name, g.created_at, n.read_at FROM erp_user_notifications n
         JOIN guardian_messages g ON 'gmsg:' || g.id = n.ref_key WHERE n.user_id = $1 AND g.institution_id = $2 ORDER BY g.created_at DESC LIMIT 30`,
        [userId, institutionId]),
      postgresService.query(
        `SELECT g.*, i.response, i.note, i.students FROM guardian_meeting_invites i JOIN guardian_meetings g ON g.id = i.meeting_id
         WHERE i.user_id = $1 AND g.institution_id = $2 AND g.starts_at > NOW() - INTERVAL '30 days' ORDER BY g.starts_at`, [userId, institutionId]),
    ]);
    return {
      messages: messages.rows.map((row: any) => ({ id: row.id, subject: row.subject, body: row.body, from: row.sent_by_name, read: Boolean(row.read_at), createdAt: toIso(row.created_at) })),
      meetings: meetings.rows.map((row: any) => ({ ...meetingOut(row), students: row.students, response: row.response, note: row.note })),
    };
  },

  async readMessage(institutionId: string, userId: string, id: string) {
    await notificationService.markReadByRef(userId, `gmsg:${id}`);
    return this.inbox(institutionId, userId);
  },

  async answer(institutionId: string, userId: string, id: string, body: any) {
    const response = body?.response;
    if (!["YES", "NO", "MAYBE"].includes(response)) fail(400, "Answer yes, no or maybe.");
    const note = text(body?.note, "Note", 500);
    const row = (await postgresService.query(
      `SELECT g.* FROM guardian_meeting_invites i JOIN guardian_meetings g ON g.id = i.meeting_id WHERE i.meeting_id = $1 AND i.user_id = $2 AND g.institution_id = $3`,
      [id, userId, institutionId])).rows[0];
    if (!row) fail(404, "Meeting not found.");
    if (row.cancelled_at) fail(409, "This meeting is cancelled.");
    if (new Date(row.starts_at).getTime() < Date.now()) fail(409, "This meeting has already started.");
    await postgresService.query(
      "UPDATE guardian_meeting_invites SET response = $3, note = $4, responded_at = NOW() WHERE meeting_id = $1 AND user_id = $2", [id, userId, response, note]);
    await notificationService.markReadByRef(userId, `meeting:${id}`);
    return this.inbox(institutionId, userId);
  },
};
