import { postgresService } from "../../database/postgres";
import { date, fail, inTx, oneOf, text, todayBd, whole } from "../academics/academics.common";
import { daysInMonth, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { calendarService } from "../schedule/schedule.service";
import { EMPLOYEES } from "./hr.service";

// Attendance of teachers and staff. HR keeps the register; when the institution allows it, people sign
// in and out themselves from the office network. Holidays, weekly off days and leave come from the
// calendar and from HR leave, so nobody is "absent" on them.

export const MARKS = ["PRESENT", "LATE", "HALF_DAY", "ABSENT"] as const;
const PERSON_TYPES = ["TEACHER", "STAFF"] as const;
const clock = (value: unknown, label: string): string | null => {
  const given = text(value, label, 8);
  if (!given) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d(:\d\d)?$/.test(given)) fail(400, `${label} must be a time like 09:00.`);
  return given.slice(0, 5);
};
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const nowBd = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(11, 16);
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const monthOf = (value: unknown) => {
  const month = typeof value === "string" && value ? value : todayBd().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail(400, "Month must look like 2026-11.");
  return month;
};

const settingsFromRow = (row: any) => ({
  startsAt: row?.starts_at?.slice(0, 5) || "09:00", endsAt: row?.ends_at?.slice(0, 5) || "17:00", graceMinutes: row?.grace_minutes ?? 15,
  selfSignIn: row?.self_sign_in ?? false, officeIps: row?.office_ips || "", deductAbsence: row?.deduct_absence ?? false,
});
const recordFromRow = (row: any) => ({ status: row.status, inAt: row.in_at?.slice(0, 5) || null, outAt: row.out_at?.slice(0, 5) || null, note: row.note, source: row.source, markedBy: row.marked_by, updatedAt: toIso(row.updated_at) });

// Holidays and weekly off days of a range, as day → name.
const closedDays = async (institutionId: string, from: string, to: string): Promise<Map<string, string>> => {
  const { weeklyOff, days } = await calendarService.list(institutionId, from, to);
  const closed = new Map<string, string>();
  for (let day = from; day <= to; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
    const holiday = days.find((item: any) => item.kind === "HOLIDAY" && item.startsOn <= day && item.endsOn >= day);
    if (holiday) closed.set(day, holiday.title);
    else if (weeklyOff.includes(weekday(day))) closed.set(day, "Weekly off");
  }
  return closed;
};

// A month whose payroll is approved has been paid by these marks, so they stay.
const checkMonthOpen = async (institutionId: string, day: string) => {
  const { rows } = await postgresService.query("SELECT 1 FROM hr_payroll_runs WHERE institution_id = $1 AND month = DATE_TRUNC('month', $2::date) AND status <> 'DRAFT'", [institutionId, day]);
  if (rows[0]) fail(409, "The payroll of this month is already approved, so its attendance cannot change.");
};
const ipOf = (ip: string) => ip.replace(/^::ffff:/, "");

export const staffAttendanceService = {
  async settings(institutionId: string) {
    return settingsFromRow((await postgresService.query("SELECT * FROM hr_work_settings WHERE institution_id = $1", [institutionId])).rows[0]);
  },

  async saveSettings(actor: Actor, body: any) {
    const startsAt = clock(body?.startsAt, "Work starts") || "09:00", endsAt = clock(body?.endsAt, "Work ends") || "17:00";
    if (minutes(endsAt) <= minutes(startsAt)) fail(400, "Work must end after it starts.");
    const ips = text(body?.officeIps, "Office addresses", 500).split(/[\s,;]+/).filter(Boolean);
    if (ips.some((ip) => !/^[0-9a-fA-F:.]{3,45}$/.test(ip))) fail(400, "Write the office internet addresses like 103.10.20.30, separated by commas.");
    await postgresService.query(
      `INSERT INTO hr_work_settings (institution_id, starts_at, ends_at, grace_minutes, self_sign_in, office_ips, deduct_absence) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (institution_id) DO UPDATE SET starts_at = $2, ends_at = $3, grace_minutes = $4, self_sign_in = $5, office_ips = $6, deduct_absence = $7`,
      [actor.institutionId, startsAt, endsAt, whole(body?.graceMinutes ?? 15, "Minutes of grace", 0, 240), body?.selfSignIn === true, ips.join(", "), body?.deductAbsence === true]);
    await audit(postgresService, actor, "hr.attendance.settings", "institution", actor.institutionId, `Working hours ${startsAt} to ${endsAt}; ${body?.deductAbsence === true ? "absence is cut from pay" : "absence is not cut from pay"}.`);
    return this.settings(actor.institutionId);
  },

  async day(institutionId: string, value: unknown) {
    const day = date(value || todayBd(), "Day", true) as string;
    const { rows } = await postgresService.query(
      `SELECT e.person_type, e.id, e.employee_no, e.full_name, e.department, e.designation, a.status, a.in_at, a.out_at, a.note, a.source, a.marked_by, a.updated_at,
         (SELECT t.name FROM hr_leave_requests r JOIN hr_leave_types t ON t.id = r.leave_type_id WHERE r.institution_id = e.institution_id AND r.person_type = e.person_type AND r.person_id = e.id AND r.status = 'APPROVED' AND $2::date BETWEEN r.from_date AND r.to_date LIMIT 1) AS on_leave
       FROM (${EMPLOYEES}) e LEFT JOIN hr_attendance a ON a.institution_id = e.institution_id AND a.person_type = e.person_type AND a.person_id = e.id AND a.day = $2
       WHERE e.institution_id = $1 AND (e.status <> 'INACTIVE' OR a.status IS NOT NULL) AND (e.joined_on IS NULL OR e.joined_on <= $2::date) ORDER BY e.department, e.full_name`, [institutionId, day]);
    return {
      day, closed: (await closedDays(institutionId, day, day)).get(day) || "", settings: await this.settings(institutionId),
      people: rows.map((row: any) => ({ personType: row.person_type, personId: row.id, employeeNo: row.employee_no, fullName: row.full_name, department: row.department, designation: row.designation, leave: row.on_leave || "", record: row.status ? recordFromRow(row) : null })),
    };
  },

  // Saves the rows that were sent; an empty status clears a row.
  async saveDay(actor: Actor, body: any) {
    const day = date(body?.day, "Day", true) as string;
    if (day > todayBd()) fail(400, "Attendance cannot be taken for a day that has not come.");
    if (!Array.isArray(body?.entries) || !body.entries.length || body.entries.length > 2000) fail(400, "Send the rows to save.");
    await checkMonthOpen(actor.institutionId, day);
    const settings = await this.settings(actor.institutionId);
    const { rows: people } = await postgresService.query(`SELECT person_type, id FROM (${EMPLOYEES}) e WHERE e.institution_id = $1`, [actor.institutionId]);
    const known = new Set(people.map((row: any) => `${row.person_type}:${row.id}`));
    await inTx(async (tx) => {
      for (const entry of body.entries) {
        const type = oneOf(entry?.personType, "Employee type", PERSON_TYPES);
        if (!known.has(`${type}:${entry?.personId}`)) fail(404, "Employee not found.");
        const key = [actor.institutionId, type, entry.personId, day];
        if (!entry.status) {
          await tx.query("DELETE FROM hr_attendance WHERE institution_id = $1 AND person_type = $2 AND person_id = $3 AND day = $4", key);
          continue;
        }
        let status = oneOf(entry.status, "Attendance", MARKS);
        const inAt = status === "ABSENT" ? null : clock(entry.inAt, "In"), outAt = status === "ABSENT" ? null : clock(entry.outAt, "Out");
        if (inAt && outAt && minutes(outAt) < minutes(inAt)) fail(400, "The time out cannot be before the time in.");
        if (status === "PRESENT" && inAt && minutes(inAt) > minutes(settings.startsAt) + settings.graceMinutes) status = "LATE";
        await tx.query(
          `INSERT INTO hr_attendance (institution_id, person_type, person_id, day, status, in_at, out_at, note, source, marked_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'OFFICE', $9)
           ON CONFLICT (institution_id, person_type, person_id, day) DO UPDATE SET status = $5, in_at = $6, out_at = $7, note = $8, source = 'OFFICE', marked_by = $9, updated_at = NOW()`,
          [...key, status, inAt, outAt, text(entry.note, "Note", 200), actor.email]);
      }
      await audit(tx, actor, "hr.attendance.save", "hr_attendance", day, `Saved attendance of ${body.entries.length} employee(s) for ${day}.`);
    });
    return this.day(actor.institutionId, day);
  },

  // Counts per person for a month, up to today.
  async month(institutionId: string, value: unknown, only?: { type: string; id: string }) {
    const month = monthOf(value), from = `${month}-01`, last = `${month}-${String(daysInMonth(from)).padStart(2, "0")}`, today = todayBd(), to = last < today ? last : today;
    if (from > today) fail(400, "This month has not started.");
    const closed = await closedDays(institutionId, from, to);
    const { rows: people } = await postgresService.query(`SELECT * FROM (${EMPLOYEES}) e WHERE e.institution_id = $1 AND ($2::text IS NULL OR (e.person_type = $2 AND e.id = $3)) ORDER BY e.full_name`, [institutionId, only?.type || null, only?.id || null]);
    const { rows: marks } = await postgresService.query("SELECT * FROM hr_attendance WHERE institution_id = $1 AND day BETWEEN $2 AND $3 AND ($4::text IS NULL OR (person_type = $4 AND person_id = $5)) ORDER BY day", [institutionId, from, to, only?.type || null, only?.id || null]);
    const { rows: leaves } = await postgresService.query("SELECT person_type, person_id, from_date, to_date FROM hr_leave_requests WHERE institution_id = $1 AND status = 'APPROVED' AND from_date <= $3 AND to_date >= $2", [institutionId, from, to]);
    const days: string[] = [];
    for (let n = 1; n <= Number(to.slice(8)); n += 1) days.push(`${month}-${String(n).padStart(2, "0")}`);
    const byPerson = new Map<string, any[]>();
    for (const mark of marks) (byPerson.get(`${mark.person_type}:${mark.person_id}`) || byPerson.set(`${mark.person_type}:${mark.person_id}`, []).get(`${mark.person_type}:${mark.person_id}`)!).push(mark);
    const list = people.filter((row: any) => row.status !== "INACTIVE" || byPerson.has(`${row.person_type}:${row.id}`)).map((row: any) => {
      const mine = new Map((byPerson.get(`${row.person_type}:${row.id}`) || []).map((mark) => [mark.day, mark]));
      const away = leaves.filter((item: any) => item.person_type === row.person_type && item.person_id === row.id);
      const count: Record<string, number> = { PRESENT: 0, LATE: 0, HALF_DAY: 0, ABSENT: 0, LEAVE: 0, UNMARKED: 0 };
      const detail = days.filter((day) => !row.joined_on || row.joined_on <= day).map((day) => {
        const mark: any = mine.get(day);
        const state = mark && mark.status !== "ABSENT" ? mark.status : away.some((item: any) => item.from_date <= day && item.to_date >= day) ? "LEAVE" : mark ? mark.status : closed.has(day) ? "CLOSED" : "UNMARKED";
        if (state !== "CLOSED") count[state] += 1;
        return { day, state, closed: closed.get(day) || "", ...(mark ? { inAt: mark.in_at?.slice(0, 5) || null, outAt: mark.out_at?.slice(0, 5) || null, note: mark.note } : {}) };
      });
      const counted = count.PRESENT + count.LATE + count.HALF_DAY + count.ABSENT;
      return {
        personType: row.person_type, personId: row.id, employeeNo: row.employee_no, fullName: row.full_name, department: row.department, designation: row.designation,
        present: count.PRESENT, late: count.LATE, halfDay: count.HALF_DAY, absent: count.ABSENT, leave: count.LEAVE, unmarked: count.UNMARKED,
        percent: counted ? Math.round(((counted - count.ABSENT - count.HALF_DAY / 2) / counted) * 1000) / 10 : null, ...(only ? { days: detail } : {}),
      };
    });
    return { month, to, workDays: days.length - closed.size, people: list };
  },

  async mine(institutionId: string, me: { type: string; id: string }, value: unknown, ip: string) {
    const settings = await this.settings(institutionId);
    const month = await this.month(institutionId, value, me);
    const { rows: [row] } = await postgresService.query("SELECT * FROM hr_attendance WHERE institution_id = $1 AND person_type = $2 AND person_id = $3 AND day = $4", [institutionId, me.type, me.id, todayBd()]);
    return {
      month: month.month, record: month.people[0] || null, today: row ? recordFromRow(row) : null, startsAt: settings.startsAt, endsAt: settings.endsAt, selfSignIn: settings.selfSignIn,
      atOffice: !settings.officeIps || settings.officeIps.split(", ").includes(ipOf(ip)),
    };
  },

  // First press signs in, the later ones move the time out.
  async sign(actor: Actor, me: { type: string; id: string }, ip: string) {
    const settings = await this.settings(actor.institutionId), today = todayBd(), now = nowBd();
    if (!settings.selfSignIn) fail(403, "Your office takes the attendance itself.");
    if (settings.officeIps && !settings.officeIps.split(", ").includes(ipOf(ip))) fail(403, "Sign in from the office network.");
    const late = minutes(now) > minutes(settings.startsAt) + settings.graceMinutes;
    const { rows: [row] } = await postgresService.query(
      `INSERT INTO hr_attendance (institution_id, person_type, person_id, day, status, in_at, source, marked_by) VALUES ($1, $2, $3, $4, $5, $6, 'SELF', $7)
       ON CONFLICT (institution_id, person_type, person_id, day) DO UPDATE SET out_at = $6, updated_at = NOW() WHERE hr_attendance.status <> 'ABSENT' RETURNING *`,
      [actor.institutionId, me.type, me.id, today, late ? "LATE" : "PRESENT", now, actor.email]);
    if (!row) fail(409, "HR marked you absent today. Talk to the office.");
    return recordFromRow(row);
  },
};

// Days each person was absent in a month, for payroll; half days count half. Days on leave do not count.
export const absentDays = async (db: { query: (sql: string, params: unknown[]) => Promise<{ rows: any[] }> }, institutionId: string, from: string, to: string): Promise<Map<string, number>> => {
  const settings = settingsFromRow((await db.query("SELECT * FROM hr_work_settings WHERE institution_id = $1", [institutionId])).rows[0]);
  if (!settings.deductAbsence) return new Map();
  const { rows } = await db.query(
    `SELECT a.person_type, a.person_id, SUM(CASE a.status WHEN 'ABSENT' THEN 1 ELSE 0.5 END) AS days FROM hr_attendance a
     WHERE a.institution_id = $1 AND a.day BETWEEN $2 AND $3 AND a.status IN ('ABSENT', 'HALF_DAY')
       AND NOT EXISTS (SELECT 1 FROM hr_leave_requests r WHERE r.institution_id = a.institution_id AND r.person_type = a.person_type AND r.person_id = a.person_id AND r.status = 'APPROVED' AND a.day BETWEEN r.from_date AND r.to_date)
     GROUP BY a.person_type, a.person_id`, [institutionId, from, to]);
  return new Map(rows.map((row) => [`${row.person_type}:${row.person_id}`, Number(row.days)]));
};
