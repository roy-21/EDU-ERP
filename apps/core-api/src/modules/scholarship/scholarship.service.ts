import { postgresService } from "../../database/postgres";
import { amount, date, email, fail, inTx, one, oneOf, phone, text, todayBd, whole } from "../academics/academics.common";
import { Standing, standingsOf } from "../academics/standing.service";
import { FEE_CATEGORIES } from "../finance/finance.categories";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { AWARD_TYPES, PAY_METHODS, awardOf, giveAward, taka, tellStudent } from "./awards.service";

// Scholarships: who gives the money (sponsors), what is offered (programs) and who qualifies. The
// rules of a program can refuse an application, but they never give an award: people decide that.

export const PROGRAM_KINDS = ["MERIT", "NEED", "GOVERNMENT", "NGO", "SPONSOR", "OTHER"] as const;
const SPONSOR_KINDS = ["GOVERNMENT", "NGO", "COMPANY", "TRUST", "PERSON", "ALUMNI", "OTHER"] as const;
const numberOrNull = (value: unknown) => (value === null || value === undefined || value === "" ? null : Number(value));
const escapeLike = (value: string) => value.replace(/[%_\\]/g, "\\$&");

// ---- Sponsors -------------------------------------------------------------------------

// What a sponsor's scholarships have cost: waivers on valid invoices, and money paid or still due.
const SPONSOR_SELECT = `SELECT s.*, COALESCE((SELECT SUM(f.amount) FROM sch_funds f WHERE f.sponsor_id = s.id AND f.cancelled_at IS NULL), 0) AS received,
    COALESCE((SELECT SUM(w.amount) FROM sch_waivers w JOIN sch_awards a ON a.id = w.award_id JOIN fin_invoices i ON i.id = w.invoice_id AND i.status = 'ISSUED' WHERE a.sponsor_id = s.id), 0) AS waived,
    COALESCE((SELECT SUM(y.amount) FROM sch_payments y JOIN sch_awards a ON a.id = y.award_id WHERE a.sponsor_id = s.id AND y.status = 'PAID'), 0) AS paid,
    COALESCE((SELECT SUM(y.amount) FROM sch_payments y JOIN sch_awards a ON a.id = y.award_id WHERE a.sponsor_id = s.id AND y.status = 'DUE'), 0) AS due,
    (SELECT COUNT(DISTINCT a.student_id)::int FROM sch_awards a WHERE a.sponsor_id = s.id AND a.status <> 'ENDED') AS students,
    (SELECT COUNT(*)::int FROM sch_programs p WHERE p.sponsor_id = s.id) AS programs
  FROM sch_sponsors s`;
const sponsorFromRow = (row: any) => {
  const [received, waived, paid, due] = [row.received, row.waived, row.paid, row.due].map(toMoney);
  return {
    id: row.id, name: row.name, kind: row.kind, contactName: row.contact_name, email: row.email || "", phone: row.phone || "", note: row.note, isActive: row.is_active,
    received, waived, paid, due, balance: Math.round((received - waived - paid - due) * 100) / 100, students: row.students, programs: row.programs,
  };
};

export const sponsorsService = {
  async list(institutionId: string) {
    return (await postgresService.query(`${SPONSOR_SELECT} WHERE s.institution_id = $1 ORDER BY s.is_active DESC, s.name`, [institutionId])).rows.map(sponsorFromRow);
  },

  async get(institutionId: string, id: string) {
    const row = await one(`${SPONSOR_SELECT} WHERE s.institution_id = $1 AND s.id = $2`, [institutionId, id], "Sponsor not found.");
    const { rows: funds } = await postgresService.query("SELECT * FROM sch_funds WHERE sponsor_id = $1 ORDER BY received_on DESC, created_at DESC", [id]);
    return { ...sponsorFromRow(row), funds: funds.map((item: any) => ({ id: item.id, amount: toMoney(item.amount), receivedOn: item.received_on, method: item.method, reference: item.reference, note: item.note, recordedBy: item.recorded_by, cancelledAt: toIso(item.cancelled_at), cancelReason: item.cancel_reason })) };
  },

  async save(actor: Actor, id: string | null, body: any) {
    const values = [text(body?.name, "Name", 150, true), oneOf(body?.kind, "Kind", SPONSOR_KINDS, "OTHER"), text(body?.contactName, "Contact person", 150), email(body?.email), phone(body?.phone), text(body?.note, "Note", 1000), body?.isActive !== false];
    const { rows: [same] } = await postgresService.query("SELECT 1 FROM sch_sponsors WHERE institution_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3", [actor.institutionId, values[0], id || ""]);
    if (same) fail(409, "A sponsor with this name already exists.");
    const key = id || newId();
    if (id) {
      const done = await postgresService.query("UPDATE sch_sponsors SET name = $3, kind = $4, contact_name = $5, email = $6, phone = $7, note = $8, is_active = $9 WHERE institution_id = $1 AND id = $2", [actor.institutionId, id, ...values]);
      if (!done.rowCount) fail(404, "Sponsor not found.");
    } else {
      await postgresService.query("INSERT INTO sch_sponsors (institution_id, id, name, kind, contact_name, email, phone, note, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)", [actor.institutionId, key, ...values]);
    }
    await audit(postgresService, actor, "scholarship.sponsor", "sch_sponsor", key, `Saved sponsor ${values[0]}.`);
    return this.get(actor.institutionId, key);
  },

  async addFund(actor: Actor, id: string, body: any) {
    const sponsor = await one("SELECT name FROM sch_sponsors WHERE institution_id = $1 AND id = $2", [actor.institutionId, id], "Sponsor not found.");
    const value = amount(body?.amount, "Amount", 1, 10_000_000_000);
    const receivedOn = date(body?.receivedOn, "Received on") || todayBd();
    if (receivedOn > todayBd()) fail(400, "The date cannot be in the future.");
    const key = newId();
    await postgresService.query("INSERT INTO sch_funds (id, institution_id, sponsor_id, amount, received_on, method, reference, note, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [key, actor.institutionId, id, value, receivedOn, oneOf(body?.method, "Method", PAY_METHODS, "BANK"), text(body?.reference, "Reference", 100), text(body?.note, "Note", 500), actor.email]);
    await audit(postgresService, actor, "scholarship.fund", "sch_fund", key, `Received ${value} from ${sponsor.name}.`);
    return this.get(actor.institutionId, id);
  },

  async cancelFund(actor: Actor, id: string, fundId: string, body: any) {
    const reason = text(body?.reason, "Reason", 500, true);
    const done = await postgresService.query("UPDATE sch_funds SET cancelled_at = NOW(), cancel_reason = $4 WHERE institution_id = $1 AND sponsor_id = $2 AND id = $3 AND cancelled_at IS NULL RETURNING amount", [actor.institutionId, id, fundId, reason]);
    if (!done.rowCount) fail(404, "This entry was not found, or is already cancelled.");
    await audit(postgresService, actor, "scholarship.fund.cancel", "sch_fund", fundId, `Cancelled an entry of ${done.rows[0].amount}. Reason: ${reason}`);
    return this.get(actor.institutionId, id);
  },
};

// ---- Programs -------------------------------------------------------------------------

const PROGRAM_SELECT = `SELECT p.*, s.name AS sponsor_name,
    (SELECT COUNT(*)::int FROM sch_awards a WHERE a.program_id = p.id AND a.status <> 'ENDED') AS given,
    (SELECT COUNT(*)::int FROM student_requests r WHERE r.scholarship_id = p.id) AS applications,
    (SELECT COUNT(*)::int FROM student_requests r WHERE r.scholarship_id = p.id AND r.status = 'PENDING') AS waiting
  FROM sch_programs p LEFT JOIN sch_sponsors s ON s.id = p.sponsor_id`;
const stateOf = (row: any) => {
  if (row.status !== "OPEN") return row.status as string;
  const today = todayBd();
  return row.opens_on > today ? "SOON" : row.closes_on && row.closes_on < today ? "CLOSED" : "OPEN";
};
const programFromRow = (row: any) => ({
  id: row.id, name: row.name, kind: row.kind, sponsorId: row.sponsor_id, sponsorName: row.sponsor_name || "", description: row.description, awardType: row.award_type, awardValue: toMoney(row.award_value), instalments: row.instalments, covers: row.covers,
  seats: row.seats, opensOn: row.opens_on, closesOn: row.closes_on, minCgpa: numberOrNull(row.min_cgpa), minAttendance: numberOrNull(row.min_attendance), maxIncome: numberOrNull(row.max_income), studyIds: row.study_ids, onlyOne: row.only_one,
  status: row.status, state: stateOf(row), given: row.given, applications: row.applications, waiting: row.waiting,
});
export const awardText = (program: { awardType: string; awardValue: number; instalments: number; covers: string[] }) =>
  program.awardType === "PERCENT" ? `${program.awardValue}% off ${program.covers.length ? `${program.covers.join(", ").toLowerCase()} fees` : "fees"}`
    : program.awardType === "AMOUNT" ? `${taka(program.awardValue)} off fees` : program.instalments > 1 ? `${taka(program.awardValue)} a month for ${program.instalments} months` : taka(program.awardValue);

// ---- Who qualifies --------------------------------------------------------------------

export type Rule = { rule: string; needs: string; has: string; ok: boolean | null };
// ok: null means the records do not say, so a person has to look.
const rulesFor = (program: ReturnType<typeof programFromRow>, student: any, standing: Standing | undefined, income: number | null, scale: number): Rule[] => {
  const rules: Rule[] = [{ rule: "Enrolled now", needs: "Yes", has: student.status === "ACTIVE" ? "Yes" : student.status.toLowerCase(), ok: student.status === "ACTIVE" }];
  if (program.studyIds.length) rules.push({ rule: "Program", needs: "One of the chosen programs", has: student.study, ok: program.studyIds.includes(student.program_id) });
  const compare = (value: number | null | undefined, needed: number, fits: boolean) => (value === null || value === undefined || Number.isNaN(needed) ? null : fits);
  if (program.minCgpa !== null) rules.push({ rule: "CGPA", needs: `${program.minCgpa.toFixed(2)} of ${scale}`, has: standing?.cgpa?.toFixed(2) ?? "No published result", ok: compare(standing?.cgpa, program.minCgpa, (standing?.cgpa ?? 0) >= program.minCgpa) });
  if (program.minAttendance !== null) rules.push({ rule: "Attendance", needs: `${program.minAttendance}%`, has: standing?.attendancePercent === null || standing === undefined ? "Not taken yet" : `${standing.attendancePercent}%`, ok: compare(standing?.attendancePercent, program.minAttendance, (standing?.attendancePercent ?? 0) >= program.minAttendance) });
  if (program.maxIncome !== null) rules.push({ rule: "Family income a month", needs: `Up to ${taka(program.maxIncome)}`, has: income === null ? "Not stated" : taka(income), ok: compare(income, program.maxIncome, (income ?? 0) <= program.maxIncome) });
  return rules;
};

const STUDENT = `SELECT st.id, st.student_no, st.full_name, st.status, st.program_id, p.name AS study, s.term_no, s.name AS section, p.term_label
  FROM acad_students st JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections s ON s.id = st.section_id`;

export const programsService = {
  async list(institutionId: string) {
    return (await postgresService.query(`${PROGRAM_SELECT} WHERE p.institution_id = $1 ORDER BY (p.status = 'OPEN') DESC, p.created_at DESC`, [institutionId])).rows.map(programFromRow);
  },

  async row(institutionId: string, id: string) {
    return one(`${PROGRAM_SELECT} WHERE p.institution_id = $1 AND p.id = $2`, [institutionId, id], "Scholarship not found.");
  },
  async get(institutionId: string, id: string) {
    return programFromRow(await this.row(institutionId, id));
  },

  async save(actor: Actor, id: string | null, body: any) {
    const type = oneOf(body?.awardType, "Award", AWARD_TYPES);
    const list = (value: unknown) => (Array.isArray(value) ? [...new Set(value.map(String))] : []);
    const sponsorId = text(body?.sponsorId, "Sponsor", 64) || null;
    if (sponsorId) await one("SELECT 1 FROM sch_sponsors WHERE institution_id = $1 AND id = $2", [actor.institutionId, sponsorId], "Sponsor not found.");
    const studyIds = list(body?.studyIds);
    if (studyIds.length) {
      const { rows } = await postgresService.query("SELECT id FROM acad_programs WHERE institution_id = $1 AND id = ANY($2)", [actor.institutionId, studyIds]);
      if (rows.length !== studyIds.length) fail(400, "Some of the chosen programs do not exist.");
    }
    const covers = type === "PAYMENT" ? [] : list(body?.covers).map((item) => oneOf(item, "Fee", FEE_CATEGORIES));
    const opensOn = date(body?.opensOn, "Opens on") || todayBd();
    const closesOn = date(body?.closesOn, "Last day to apply");
    if (closesOn && closesOn < opensOn) fail(400, "The last day to apply cannot be before the opening day.");
    const empty = (value: unknown) => value === undefined || value === null || value === "";
    const minCgpa = empty(body?.minCgpa) ? null : amount(body.minCgpa, "Lowest CGPA", 0, 10);
    const values = {
      name: text(body?.name, "Name", 150, true), kind: oneOf(body?.kind, "Kind", PROGRAM_KINDS, "MERIT"), sponsor_id: sponsorId, description: text(body?.description, "Description", 2000),
      award_type: type, award_value: type === "PERCENT" ? whole(body?.awardValue, "Percentage", 1, 100) : amount(body?.awardValue, "Amount", 1), instalments: type === "PAYMENT" ? whole(body?.instalments || 1, "Instalments", 1, 24) : 1,
      covers, seats: empty(body?.seats) ? null : whole(body.seats, "Places", 1, 100000), opens_on: opensOn, closes_on: closesOn, min_cgpa: minCgpa,
      min_attendance: empty(body?.minAttendance) ? null : whole(body.minAttendance, "Lowest attendance", 1, 100), max_income: empty(body?.maxIncome) ? null : amount(body.maxIncome, "Highest family income", 0),
      study_ids: studyIds, only_one: body?.onlyOne === true, status: oneOf(body?.status, "Status", ["DRAFT", "OPEN", "CLOSED"] as const, "DRAFT"),
    };
    const key = id || newId();
    if (id) {
      const before = await this.row(actor.institutionId, id);
      if (values.seats && values.seats < before.given) fail(409, `${before.given} student(s) already have this scholarship, so it needs at least that many places.`);
    }
    const columns = Object.keys(values);
    await postgresService.query(id
      ? `UPDATE sch_programs SET ${columns.map((name, index) => `${name} = $${index + 3}`).join(", ")}, updated_at = NOW() WHERE institution_id = $1 AND id = $2`
      : `INSERT INTO sch_programs (institution_id, id, ${columns.join(", ")}) VALUES ($1, $2, ${columns.map((_, index) => `$${index + 3}`).join(", ")})`, [actor.institutionId, key, ...Object.values(values)]);
    await audit(postgresService, actor, "scholarship.program", "sch_program", key, `Saved ${values.name} (${values.status.toLowerCase()}).`);
    return this.get(actor.institutionId, key);
  },

  async remove(actor: Actor, id: string) {
    const row = await this.row(actor.institutionId, id);
    if (row.applications || row.given) fail(409, "Students have applied for this scholarship or have it. Close it instead.");
    await postgresService.query("DELETE FROM sch_programs WHERE id = $1", [id]);
    await audit(postgresService, actor, "scholarship.program.delete", "sch_program", id, `Deleted ${row.name}.`);
    return { deleted: true };
  },

  // Every student a program is for, with each rule checked, best results first.
  async candidates(institutionId: string, id: string, filters: { studyId?: string; search?: string }) {
    const program = await this.get(institutionId, id);
    const { rows: students } = await postgresService.query(
      `${STUDENT} WHERE st.institution_id = $1 AND st.status = 'ACTIVE' AND (CARDINALITY($2::text[]) = 0 OR st.program_id = ANY($2)) AND ($3 = '' OR st.program_id = $3)
         AND ($4 = '' OR st.full_name ILIKE '%' || $4 || '%' OR st.student_no ILIKE $4 || '%') ORDER BY st.student_no LIMIT 2000`,
      [institutionId, program.studyIds, filters.studyId || "", escapeLike(filters.search || "")]);
    const ids = students.map((row: any) => row.id);
    const { of, scale } = await standingsOf(institutionId, ids);
    const { rows: held } = await postgresService.query("SELECT student_id, program_id, program_name FROM sch_awards WHERE student_id = ANY($1) AND (status = 'ACTIVE' OR program_id = $2 AND status <> 'ENDED')", [ids, id]);
    // The last income a student stated in an application of the past year.
    const { rows: incomes } = await postgresService.query(
      `SELECT DISTINCT ON (LOWER(student_no)) LOWER(student_no) AS no, answers->>'income' AS income, id, status, scholarship_id = $2 AS here FROM student_requests
       WHERE institution_id = $1 AND kind = 'SCHOLARSHIP' AND status <> 'CANCELLED' AND created_at > NOW() - INTERVAL '1 year' ORDER BY LOWER(student_no), created_at DESC`, [institutionId, id]);
    const incomeOf = new Map<string, any>(incomes.map((row: any) => [row.no, row]));
    const rows = students.map((student: any) => {
      const stated = incomeOf.get(student.student_no.toLowerCase());
      const standing = of.get(student.id);
      const rules = rulesFor(program, student, standing, numberOrNull(stated?.income), scale);
      const mine = held.filter((row: any) => row.student_id === student.id);
      return {
        studentId: student.id, studentNo: student.student_no, name: student.full_name, study: student.study, term: student.term_no ? `${student.term_label} ${student.term_no}${student.section ? `, ${student.section}` : ""}` : "",
        cgpa: standing?.cgpa ?? null, attendancePercent: standing?.attendancePercent ?? null, income: numberOrNull(stated?.income), applied: Boolean(stated?.here), rules,
        qualifies: rules.some((rule) => rule.ok === false) ? "NO" : rules.some((rule) => rule.ok === null) ? "CHECK" : "YES",
        has: mine.find((row: any) => row.program_id === id)?.program_name || "", other: mine.find((row: any) => row.program_id !== id)?.program_name || "",
      };
    });
    const order = { YES: 0, CHECK: 1, NO: 2 } as Record<string, number>;
    rows.sort((a: any, b: any) => order[a.qualifies] - order[b.qualifies] || (b.cgpa ?? -1) - (a.cgpa ?? -1) || a.studentNo.localeCompare(b.studentNo));
    return { program, scale, students: rows };
  },

  // The rules for one student who applies or whose application is being decided.
  async check(institutionId: string, program: any, studentNo: string, income: number | null) {
    const { rows: [student] } = await postgresService.query(`${STUDENT} WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2)`, [institutionId, studentNo]);
    if (!student) return { student: null, rules: [] as Rule[] };
    const { of, scale } = await standingsOf(institutionId, [student.id]);
    return { student, rules: rulesFor(programFromRow(program), student, of.get(student.id), income, scale) };
  },

  // The committee gives the scholarship to chosen students, who need not have applied.
  async award(actor: Actor, id: string, body: any) {
    const program = await this.row(actor.institutionId, id);
    if (program.status === "DRAFT") fail(409, "Open this scholarship first.");
    const ids: string[] = Array.isArray(body?.studentIds) ? [...new Set<string>(body.studentIds.map(String))] : [];
    if (!ids.length || ids.length > 500) fail(400, "Choose 1 to 500 students.");
    const note = text(body?.note, "Note", 500);
    const { rows: students } = await postgresService.query("SELECT id, student_no, full_name, status FROM acad_students WHERE institution_id = $1 AND id = ANY($2) ORDER BY student_no", [actor.institutionId, ids]);
    if (students.length !== ids.length) fail(404, "Some of these students were not found.");
    const stopped = students.find((item: any) => item.status !== "ACTIVE");
    if (stopped) fail(409, `${stopped.full_name} is not enrolled now.`);
    const award = awardOf(body, program);
    const given = await inTx(async (tx) => {
      const list = [];
      for (const student of students) list.push({ student, ...(await giveAward(tx, actor, { program, name: program.name, student, award, note })) });
      return list;
    });
    for (const item of given) await tellStudent(actor.institutionId, item.student.id, `You have been given ${program.name}`, item.note, `scholarship:${item.awardId}`);
    return { given: given.length, total: Math.round(given.reduce((sum, item) => sum + item.total, 0) * 100) / 100, awards: given.map((item) => ({ id: item.awardId, studentNo: item.student.student_no, note: item.note })) };
  },

  // Applications for the programs, with the rules as they stood when the student applied.
  async applications(institutionId: string, filters: { programId?: string; status?: string; search?: string }) {
    const { rows } = await postgresService.query(
      `SELECT r.id, r.student_no, r.student_name, r.status, r.answers, r.eligibility, r.award, r.created_at, r.decided_by, r.decision_note, r.document_name, r.scholarship_id, p.name AS program_name, a.id AS application_id, a.reference_no,
         (SELECT s.label FROM app_steps s WHERE s.application_id = a.id AND s.status = 'PENDING' LIMIT 1) AS step
       FROM student_requests r LEFT JOIN sch_programs p ON p.id = r.scholarship_id LEFT JOIN app_applications a ON a.id = r.application_id
       WHERE r.institution_id = $1 AND r.kind = 'SCHOLARSHIP' AND ($2 = '' OR r.scholarship_id = $2) AND ($3 = '' OR r.status = $3)
         AND ($4 = '' OR r.student_name ILIKE '%' || $4 || '%' OR r.student_no ILIKE '%' || $4 || '%' OR a.reference_no ILIKE '%' || $4 || '%')
       ORDER BY (r.status = 'PENDING') DESC, r.created_at DESC LIMIT 500`, [institutionId, filters.programId || "", filters.status || "", escapeLike(filters.search || "")]);
    return rows.map((row: any) => ({
      id: row.id, applicationId: row.application_id, referenceNo: row.reference_no || "", studentNo: row.student_no, studentName: row.student_name, programId: row.scholarship_id, programName: row.program_name || row.answers?.scheme || "", status: row.status, step: row.step || "",
      income: numberOrNull(row.answers?.income), rules: row.eligibility || [], awarded: toMoney(row.award?.total), hasDocument: Boolean(row.document_name), decidedBy: row.decided_by, decisionNote: row.decision_note, createdAt: toIso(row.created_at),
    }));
  },

  async summary(institutionId: string) {
    const { rows: [row] } = await postgresService.query(
      `SELECT (SELECT COUNT(*)::int FROM sch_programs WHERE institution_id = $1 AND status = 'OPEN' AND opens_on <= $2::date AND (closes_on IS NULL OR closes_on >= $2::date)) AS open,
         (SELECT COUNT(*)::int FROM student_requests WHERE institution_id = $1 AND kind = 'SCHOLARSHIP' AND status = 'PENDING') AS waiting,
         (SELECT COUNT(DISTINCT student_id)::int FROM sch_awards WHERE institution_id = $1 AND status <> 'ENDED') AS students,
         (SELECT COALESCE(SUM(w.amount), 0) FROM sch_waivers w JOIN sch_awards a ON a.id = w.award_id JOIN fin_invoices i ON i.id = w.invoice_id AND i.status = 'ISSUED' WHERE a.institution_id = $1) AS waived,
         (SELECT COALESCE(SUM(amount), 0) FROM sch_payments WHERE institution_id = $1 AND status = 'PAID') AS paid,
         (SELECT COALESCE(SUM(amount), 0) FROM sch_payments WHERE institution_id = $1 AND status = 'DUE') AS due,
         (SELECT COALESCE(SUM(amount), 0) FROM sch_payments WHERE institution_id = $1 AND status = 'DUE' AND due_on <= $2::date) AS due_now,
         (SELECT COALESCE(SUM(amount), 0) FROM sch_funds WHERE institution_id = $1 AND cancelled_at IS NULL) AS received`, [institutionId, todayBd()]);
    const { rows: kinds } = await postgresService.query(
      `SELECT COALESCE(p.kind, 'OTHER') AS kind, COUNT(*)::int AS awards, COALESCE(SUM(v.amount), 0) AS amount FROM sch_awards a LEFT JOIN sch_programs p ON p.id = a.program_id
       LEFT JOIN LATERAL (SELECT COALESCE((SELECT SUM(w.amount) FROM sch_waivers w WHERE w.award_id = a.id), 0) + COALESCE((SELECT SUM(y.amount) FROM sch_payments y WHERE y.award_id = a.id AND y.status <> 'CANCELLED'), 0) AS amount) v ON TRUE
       WHERE a.institution_id = $1 AND a.status <> 'ENDED' GROUP BY 1 ORDER BY 3 DESC`, [institutionId]);
    return {
      open: row.open, waiting: row.waiting, students: row.students, waived: toMoney(row.waived), paid: toMoney(row.paid), due: toMoney(row.due), dueNow: toMoney(row.due_now), received: toMoney(row.received),
      kinds: kinds.map((item: any) => ({ kind: item.kind, awards: item.awards, amount: toMoney(item.amount) })),
    };
  },

  // For the portal: what is open now, and how the student stands against each rule.
  async open(institutionId: string, studentNo: string) {
    const { rows } = await postgresService.query(`${PROGRAM_SELECT} WHERE p.institution_id = $1 AND p.status = 'OPEN' AND p.opens_on <= $2::date AND (p.closes_on IS NULL OR p.closes_on >= $2::date) ORDER BY p.closes_on NULLS LAST, p.name`, [institutionId, todayBd()]);
    if (!rows.length) return [];
    const { rows: [student] } = await postgresService.query(`${STUDENT} WHERE st.institution_id = $1 AND LOWER(st.student_no) = LOWER($2)`, [institutionId, studentNo]);
    if (!student) return [];
    const { of, scale } = await standingsOf(institutionId, [student.id]);
    const { rows: sent } = await postgresService.query("SELECT scholarship_id, status FROM student_requests WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2) AND scholarship_id IS NOT NULL AND status <> 'CANCELLED' ORDER BY created_at", [institutionId, studentNo]);
    const { rows: held } = await postgresService.query("SELECT program_id FROM sch_awards WHERE student_id = $1 AND status <> 'ENDED'", [student.id]);
    return rows.map((row: any) => {
      const program = programFromRow(row);
      // The income is asked in the form, so that rule waits for the answer.
      const rules = rulesFor(program, student, of.get(student.id), null, scale).map((rule) => (rule.rule.startsWith("Family income") ? { ...rule, has: "You state it when you apply" } : rule));
      const mine = sent.filter((item: any) => item.scholarship_id === row.id).pop();
      return {
        id: program.id, name: program.name, kind: program.kind, sponsorName: program.sponsorName, description: program.description, award: awardText(program), seats: program.seats, left: program.seats ? Math.max(0, program.seats - program.given) : null,
        closesOn: program.closesOn, rules, sent: mine?.status || "", has: held.some((item: any) => item.program_id === row.id), canApply: !mine && !rules.some((rule) => rule.ok === false) && !held.some((item: any) => item.program_id === row.id),
      };
    });
  },
};

// For the application form: the program must be open and the student must not fail a rule.
export const programForApplication = async (institutionId: string, id: string, studentNo: string, income: number | null) => {
  const row = await programsService.row(institutionId, id);
  if (stateOf(row) !== "OPEN") fail(409, `${row.name} is not taking applications now.`);
  const { rules } = await programsService.check(institutionId, row, studentNo, income);
  if (!rules.length) fail(409, "Only enrolled students can apply for this scholarship.");
  const failed = rules.find((rule) => rule.ok === false);
  if (failed) fail(409, `This scholarship needs ${failed.rule.toLowerCase()}: ${failed.needs}. The record shows: ${failed.has}.`);
  return { row, rules };
};
