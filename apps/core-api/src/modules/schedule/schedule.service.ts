import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { date, fail, inTx, oneOf, text, todayBd } from "../academics/academics.common";

// Class routines and the academic calendar.
//
// A section's weekly routine is a list of slots: a weekday, a start and end time, and either one of
// the section's classes (a course with its teacher) or another activity named by a label (assembly,
// tiffin). Saving a routine replaces the section's whole week. Slots of one section may not overlap,
// and a teacher may not be in two sections at the same time.
//
// The calendar holds holidays (no classes), exam days and events, and the weekly off days (Friday
// unless the institution says otherwise). Attendance views read it to tell a class day from a holiday.

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const CALENDAR_KINDS = ["HOLIDAY", "EXAM", "EVENT"] as const;

const hhmm = (value: unknown, label: string) => {
  const raw = text(value, label, 8, true);
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) fail(400, `${label} must be a time like 09:30.`);
  return `${match![1].padStart(2, "0")}:${match![2]}`;
};
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const short = (time: string) => String(time).slice(0, 5);

export type RoutineSlot = {
  id: string; weekday: number; day: string; startsAt: string; endsAt: string; label: string; room: string;
  classId: string | null; courseCode: string | null; courseTitle: string | null; teacherId: string | null; teacherName: string | null;
  sectionId: string; section?: string;
};

const SLOTS = `SELECT r.*, c.code AS course_code, c.title AS course_title, t.id AS teacher_id, t.full_name AS teacher_name,
    s.name AS section_name, p.term_label, s.term_no, p.name AS program_name
  FROM acad_routine_slots r JOIN acad_sections s ON s.id = r.section_id JOIN acad_programs p ON p.id = s.program_id
  LEFT JOIN acad_classes k ON k.id = r.class_id LEFT JOIN acad_courses c ON c.id = k.course_id LEFT JOIN acad_teachers t ON t.id = k.teacher_id`;

const slotFromRow = (row: any): RoutineSlot => ({
  id: row.id, weekday: Number(row.weekday), day: WEEKDAYS[Number(row.weekday)], startsAt: short(row.starts_at), endsAt: short(row.ends_at),
  label: row.label, room: row.room, classId: row.class_id, courseCode: row.course_code || null, courseTitle: row.course_title || null,
  teacherId: row.teacher_id || null, teacherName: row.teacher_name || null, sectionId: row.section_id,
  section: `${row.program_name} · ${row.term_label} ${row.term_no} (${row.section_name})`,
});
const ORDER = "ORDER BY r.weekday, r.starts_at";

const loadSection = async (institutionId: string, sectionId: string) => {
  const row = (await postgresService.query(
    `SELECT s.*, p.name AS program_name, p.term_label, se.name AS session_name FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id
     JOIN acad_sessions se ON se.id = s.session_id WHERE s.institution_id = $1 AND s.id = $2`, [institutionId, String(sectionId)])).rows[0];
  if (!row) fail(404, "Section not found.");
  return row;
};

export const routineService = {
  // A section's week, with the section's classes to choose from.
  async ofSection(institutionId: string, sectionId: string) {
    const section = await loadSection(institutionId, sectionId);
    const [{ rows: slots }, { rows: classes }] = await Promise.all([
      postgresService.query(`${SLOTS} WHERE r.institution_id = $1 AND r.section_id = $2 ${ORDER}`, [institutionId, section.id]),
      postgresService.query(
        `SELECT k.id, c.code, c.title, t.full_name AS teacher_name FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id
         LEFT JOIN acad_teachers t ON t.id = k.teacher_id WHERE k.institution_id = $1 AND k.section_id = $2 ORDER BY c.code`, [institutionId, section.id]),
    ]);
    return {
      section: { id: section.id, name: `${section.program_name} · ${section.term_label} ${section.term_no} (${section.name})`, session: section.session_name },
      classes: classes.map((row: any) => ({ id: row.id, courseCode: row.code, courseTitle: row.title, teacherName: row.teacher_name || null })),
      slots: slots.map(slotFromRow),
      weeklyOff: await calendarService.weeklyOff(institutionId),
    };
  },

  // Replaces the section's whole week.
  async save(actor: Actor, sectionId: string, body: any) {
    const institutionId = actor.institutionId;
    const section = await loadSection(institutionId, sectionId);
    const input: any[] = Array.isArray(body?.slots) ? body.slots : fail(400, "Send the routine as a list of slots.");
    if (input.length > 200) fail(400, "A week can have at most 200 slots.");
    const classes = new Map<string, any>((await postgresService.query(
      `SELECT k.id, k.teacher_id, c.code, t.full_name AS teacher_name FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id
       LEFT JOIN acad_teachers t ON t.id = k.teacher_id WHERE k.institution_id = $1 AND k.section_id = $2`, [institutionId, section.id])).rows
      .map((row: any) => [row.id, row]));
    const slots = input.map((raw, index) => {
      const where = `Slot ${index + 1}`;
      const weekday = Number(raw?.weekday);
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) fail(400, `${where}: choose a day.`);
      const startsAt = hhmm(raw?.startsAt, `${where} start`);
      const endsAt = hhmm(raw?.endsAt, `${where} end`);
      if (minutes(endsAt) <= minutes(startsAt)) fail(400, `${where} (${WEEKDAYS[weekday]} ${startsAt}): the end must be after the start.`);
      const classId = raw?.classId ? String(raw.classId) : null;
      if (classId && !classes.has(classId)) fail(400, `${where}: that class is not taught to this section.`);
      const label = text(raw?.label, `${where} label`, 100);
      if (!classId && !label) fail(400, `${where} (${WEEKDAYS[weekday]} ${startsAt}): choose a class, or name the activity (e.g. Tiffin break).`);
      return { weekday, startsAt, endsAt, classId, label, room: text(raw?.room, `${where} room`, 50), teacherId: classId ? classes.get(classId).teacher_id : null };
    });
    // No two slots of the section at the same time.
    const sorted = [...slots].sort((a, b) => a.weekday - b.weekday || minutes(a.startsAt) - minutes(b.startsAt));
    for (let i = 1; i < sorted.length; i += 1) {
      const [a, b] = [sorted[i - 1], sorted[i]];
      if (a.weekday === b.weekday && minutes(b.startsAt) < minutes(a.endsAt)) {
        fail(409, `${WEEKDAYS[a.weekday]}: ${a.startsAt}–${a.endsAt} and ${b.startsAt}–${b.endsAt} overlap.`);
      }
    }
    // A teacher cannot be in two sections at once.
    const { rows: others } = await postgresService.query(
      `${SLOTS} WHERE r.institution_id = $1 AND r.section_id <> $2 AND k.teacher_id IS NOT NULL`, [institutionId, section.id]);
    for (const slot of slots) {
      if (!slot.teacherId) continue;
      const clash = others.find((row: any) => row.teacher_id === slot.teacherId && Number(row.weekday) === slot.weekday
        && minutes(short(row.starts_at)) < minutes(slot.endsAt) && minutes(slot.startsAt) < minutes(short(row.ends_at)));
      if (clash) {
        fail(409, `${clash.teacher_name} already teaches ${clash.course_code} to ${clash.program_name} ${clash.term_label} ${clash.term_no} (${clash.section_name}) on ${WEEKDAYS[slot.weekday]} ${short(clash.starts_at)}–${short(clash.ends_at)}.`);
      }
    }
    await inTx(async (tx) => {
      await tx.query("DELETE FROM acad_routine_slots WHERE institution_id = $1 AND section_id = $2", [institutionId, section.id]);
      for (const slot of slots) {
        await tx.query(
          `INSERT INTO acad_routine_slots (id, institution_id, section_id, class_id, weekday, starts_at, ends_at, label, room, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [newId(), institutionId, section.id, slot.classId, slot.weekday, slot.startsAt, slot.endsAt, slot.label, slot.room, actor.email]);
      }
      await audit(tx, actor, "classroom.routine.save", "acad_section", section.id, `Saved the routine of ${section.program_name} ${section.term_label} ${section.term_no} (${section.name}): ${slots.length} slots.`);
    });
    return this.ofSection(institutionId, section.id);
  },

  // A teacher's own week across every section they teach.
  async ofTeacher(institutionId: string, teacherId: string) {
    const { rows } = await postgresService.query(`${SLOTS} WHERE r.institution_id = $1 AND k.teacher_id = $2 ${ORDER}`, [institutionId, teacherId]);
    return { slots: rows.map(slotFromRow), weeklyOff: await calendarService.weeklyOff(institutionId) };
  },

  // A student's week: their section's routine.
  async ofStudentSection(institutionId: string, sectionId: string | null) {
    if (!sectionId) return { slots: [], weeklyOff: await calendarService.weeklyOff(institutionId) };
    const { rows } = await postgresService.query(`${SLOTS} WHERE r.institution_id = $1 AND r.section_id = $2 ${ORDER}`, [institutionId, sectionId]);
    return { slots: rows.map(slotFromRow), weeklyOff: await calendarService.weeklyOff(institutionId) };
  },
};

const dayFromRow = (row: any) => ({
  id: row.id, startsOn: row.starts_on, endsOn: row.ends_on, kind: row.kind, title: row.title, note: row.note, createdBy: row.created_by, createdAt: toIso(row.created_at),
});

const dayInput = (body: any) => {
  const startsOn = date(body?.startsOn, "From", true) as string;
  const endsOn = (date(body?.endsOn || null, "To") as string | null) || startsOn;
  if (endsOn < startsOn) fail(400, "The last day cannot be before the first.");
  if (Date.parse(endsOn) - Date.parse(startsOn) > 366 * 86_400_000) fail(400, "One entry can cover at most a year.");
  return { startsOn, endsOn, kind: oneOf(body?.kind, "Kind", CALENDAR_KINDS, "HOLIDAY"), title: text(body?.title, "Title", 200, true), note: text(body?.note, "Note", 1000) };
};

export const calendarService = {
  async weeklyOff(institutionId: string): Promise<number[]> {
    const row = (await postgresService.query("SELECT weekly_off FROM acad_calendar_settings WHERE institution_id = $1", [institutionId])).rows[0];
    return row ? row.weekly_off.map(Number) : [5];
  },

  // Entries that touch the range, with the weekly off days.
  async list(institutionId: string, from?: string, to?: string) {
    const start = (date(from || null, "From") as string | null) || `${todayBd().slice(0, 4)}-01-01`;
    const end = (date(to || null, "To") as string | null) || `${todayBd().slice(0, 4)}-12-31`;
    const { rows } = await postgresService.query(
      "SELECT * FROM acad_calendar_days WHERE institution_id = $1 AND ends_on >= $2 AND starts_on <= $3 ORDER BY starts_on, kind", [institutionId, start, end]);
    return { from: start, to: end, weeklyOff: await this.weeklyOff(institutionId), days: rows.map(dayFromRow) };
  },

  async add(actor: Actor, body: any) {
    const data = dayInput(body);
    const id = newId();
    await postgresService.query(
      "INSERT INTO acad_calendar_days (id, institution_id, starts_on, ends_on, kind, title, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, actor.institutionId, data.startsOn, data.endsOn, data.kind, data.title, data.note, actor.email]);
    await audit(postgresService, actor, "attendance.calendar.add", "acad_calendar_day", id, `${data.kind} "${data.title}" ${data.startsOn}${data.endsOn !== data.startsOn ? ` to ${data.endsOn}` : ""}.`);
    return dayFromRow((await postgresService.query("SELECT * FROM acad_calendar_days WHERE id = $1", [id])).rows[0]);
  },

  async update(actor: Actor, id: string, body: any) {
    const data = dayInput(body);
    const { rows } = await postgresService.query(
      "UPDATE acad_calendar_days SET starts_on = $3, ends_on = $4, kind = $5, title = $6, note = $7 WHERE institution_id = $1 AND id = $2 RETURNING *",
      [actor.institutionId, String(id), data.startsOn, data.endsOn, data.kind, data.title, data.note]);
    if (!rows[0]) fail(404, "Calendar entry not found.");
    await audit(postgresService, actor, "attendance.calendar.update", "acad_calendar_day", id, `Changed "${data.title}".`);
    return dayFromRow(rows[0]);
  },

  async remove(actor: Actor, id: string) {
    const { rows } = await postgresService.query("DELETE FROM acad_calendar_days WHERE institution_id = $1 AND id = $2 RETURNING title", [actor.institutionId, String(id)]);
    if (!rows[0]) fail(404, "Calendar entry not found.");
    await audit(postgresService, actor, "attendance.calendar.delete", "acad_calendar_day", id, `Removed "${rows[0].title}".`);
    return { id };
  },

  async setWeeklyOff(actor: Actor, body: any) {
    const days: unknown[] = Array.isArray(body?.weeklyOff) ? body.weeklyOff : fail(400, "Choose the weekly off days.");
    const off = [...new Set(days.map(Number))].sort();
    if (off.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) fail(400, "Weekly off days are 0 (Sunday) to 6 (Saturday).");
    if (off.length > 3) fail(400, "At most three weekly off days.");
    await postgresService.query(
      `INSERT INTO acad_calendar_settings (institution_id, weekly_off, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (institution_id) DO UPDATE SET weekly_off = $2, updated_by = $3, updated_at = NOW()`, [actor.institutionId, off, actor.email]);
    await audit(postgresService, actor, "attendance.calendar.weekly_off", "institution", actor.institutionId, `Weekly off: ${off.map((d) => WEEKDAYS[d]).join(", ") || "none"}.`);
    return { weeklyOff: off };
  },
};
