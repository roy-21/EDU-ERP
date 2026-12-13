import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { date, fail, inTx, oneOf, text } from "./academics.common";
import { studentTermRecord } from "./promotion.service";
import { logEvent } from "./student-registry.service";

// Module 03, phase 4: the lifelong record. Everything a student did at every institution, put
// together by the permanent identity: classes and results with rank, performance over time,
// attendance by month, fees and payments, and the health record.
//
// Who sees what:
//   - an institution sees its own enrollment in full; other institutions' classes and attendance
//     only with access (a grant from a transfer), and of their fees only what is still owed;
//   - the student or guardian (portal) sees all of it, at every institution;
//   - the health record needs the health permission; others see only the emergency card.

type Db = PoolClient | typeof postgresService;
const round2 = (value: number) => Math.round(value * 100) / 100;
const ENROLLED = ["ACTIVE", "SUSPENDED"];

export type Viewer = {
  institutionId: string;
  owner: boolean; // the student or guardian
  canHealth: boolean;
  canFinance: boolean;
  actor?: Actor;
  // One school's part of the record (its institution id); empty for every school at once.
  school?: string | null;
};

// ---- Health ------------------------------------------------------------------------------------

const SEVERITY = ["MILD", "MODERATE", "SEVERE"] as const;

const list = <T>(value: unknown, label: string, max: number, parse: (item: any, index: number) => T): T[] => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) fail(400, `${label} must be a list of up to ${max}.`);
  return (value as any[]).map(parse);
};

const number = (value: unknown, label: string, min: number, max: number) => {
  if (value === undefined || value === null || value === "") return null;
  const result = Number(value);
  if (!Number.isFinite(result) || result < min || result > max) fail(400, `${label} must be from ${min} to ${max}.`);
  return round2(result);
};

const bmiOf = (height: number | null, weight: number | null) => (height && weight ? round2(weight / ((height / 100) ** 2)) : null);

const profileFromRow = (row: any) => ({
  allergies: row?.allergies || [],
  conditions: row?.conditions || [],
  medications: row?.medications || "",
  emergencyInstructions: row?.emergency_instructions || "",
  disabilities: row?.disabilities || "",
  doctor: row?.doctor || "",
  updatedBy: row?.updated_by || "",
  updatedAt: toIso(row?.updated_at),
});

// The student's enrollment here, which must be current to change the health record.
const currentHere = async (tx: Db, actor: Actor, studentId: string) => {
  const { rows } = await tx.query("SELECT id, identity_id, status, full_name, student_no FROM acad_students WHERE institution_id = $1 AND id = $2", [actor.institutionId, studentId]);
  const student = rows[0];
  if (!student) fail(404, "Student not found.");
  if (!ENROLLED.includes(student.status)) fail(409, "Only the institution where the student studies now records their health.");
  return student;
};

export const healthService = {
  // Blood group, allergies and what to do in an emergency: for any staff who look after the student.
  async emergencyCard(identityId: string) {
    const { rows } = await postgresService.query(
      `SELECT i.blood_group, i.emergency_contact, h.allergies, h.emergency_instructions, h.conditions
       FROM student_identities i LEFT JOIN student_health_profiles h ON h.identity_id = i.id WHERE i.id = $1`,
      [identityId]
    );
    const row = rows[0] || {};
    return {
      bloodGroup: row.blood_group || "",
      allergies: (row.allergies || []).map((item: any) => ({ name: item.name, severity: item.severity })),
      emergencyInstructions: row.emergency_instructions || "",
      emergencyContact: row.emergency_contact || {},
      hasConditions: (row.conditions || []).length > 0,
    };
  },

  async get(identityId: string) {
    const [profile, vaccinations, checkups, identity] = await Promise.all([
      postgresService.query(
        "SELECT h.*, t.name AS institution FROM student_health_profiles h LEFT JOIN erp_tenants t ON t.id = h.updated_institution_id WHERE h.identity_id = $1",
        [identityId]
      ),
      postgresService.query(
        "SELECT v.*, t.name AS institution FROM student_vaccinations v LEFT JOIN erp_tenants t ON t.id = v.institution_id WHERE v.identity_id = $1 ORDER BY v.given_on DESC, v.created_at DESC",
        [identityId]
      ),
      postgresService.query(
        "SELECT c.*, t.name AS institution FROM student_health_checkups c LEFT JOIN erp_tenants t ON t.id = c.institution_id WHERE c.identity_id = $1 ORDER BY c.checked_on DESC, c.created_at DESC",
        [identityId]
      ),
      postgresService.query("SELECT blood_group, medical_notes, special_needs FROM student_identities WHERE id = $1", [identityId]),
    ]);
    return {
      bloodGroup: identity.rows[0]?.blood_group || "",
      medicalNotes: identity.rows[0]?.medical_notes || "",
      specialNeeds: identity.rows[0]?.special_needs || "",
      profile: { ...profileFromRow(profile.rows[0]), institution: profile.rows[0]?.institution || "" },
      vaccinations: vaccinations.rows.map((row: any) => ({
        id: row.id, vaccine: row.vaccine, dose: row.dose, givenOn: row.given_on, givenBy: row.given_by, note: row.note,
        institution: row.institution || "", institutionId: row.institution_id, recordedBy: row.recorded_by,
      })),
      checkups: checkups.rows.map((row: any) => {
        const height = row.height_cm === null ? null : toMoney(row.height_cm);
        const weight = row.weight_kg === null ? null : toMoney(row.weight_kg);
        return {
          id: row.id, checkedOn: row.checked_on, heightCm: height, weightKg: weight, bmi: bmiOf(height, weight), vision: row.vision,
          bloodPressure: row.blood_pressure, dental: row.dental, findings: row.findings, advice: row.advice, checkedBy: row.checked_by,
          institution: row.institution || "", institutionId: row.institution_id, recordedBy: row.recorded_by,
        };
      }),
    };
  },

  async saveProfile(actor: Actor, studentId: string, body: any) {
    const allergies = list(body?.allergies, "Allergies", 30, (item, i) => ({
      name: text(item?.name, `Allergy ${i + 1}`, 100, true), severity: oneOf(item?.severity, `Severity of allergy ${i + 1}`, SEVERITY, "MILD"),
      reaction: text(item?.reaction, `Reaction to allergy ${i + 1}`, 200),
    }));
    const conditions = list(body?.conditions, "Conditions", 30, (item, i) => ({
      name: text(item?.name, `Condition ${i + 1}`, 120, true), since: text(item?.since, `Since (condition ${i + 1})`, 20), notes: text(item?.notes, `Notes (condition ${i + 1})`, 300),
    }));
    const values = [
      JSON.stringify(allergies), JSON.stringify(conditions), text(body?.medications, "Medicines", 1000), text(body?.emergencyInstructions, "Emergency instructions", 1000),
      text(body?.disabilities, "Disabilities", 1000), text(body?.doctor, "Doctor", 300),
    ];
    await inTx(async (tx) => {
      const student = await currentHere(tx, actor, studentId);
      await tx.query(
        `INSERT INTO student_health_profiles (identity_id, allergies, conditions, medications, emergency_instructions, disabilities, doctor, updated_institution_id, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
         ON CONFLICT (identity_id) DO UPDATE SET allergies = EXCLUDED.allergies, conditions = EXCLUDED.conditions, medications = EXCLUDED.medications,
           emergency_instructions = EXCLUDED.emergency_instructions, disabilities = EXCLUDED.disabilities, doctor = EXCLUDED.doctor,
           updated_institution_id = EXCLUDED.updated_institution_id, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [student.identity_id, ...values, actor.institutionId, actor.email]
      );
      await logEvent(tx, student.identity_id, actor, "HEALTH_UPDATED", `Health profile saved: ${allergies.length} allergy(ies), ${conditions.length} condition(s).`);
      await audit(tx, actor, "Health", "Student", student.id, `Updated the health profile of ${student.full_name} (${student.student_no}).`);
    });
    return { saved: true };
  },

  async addVaccination(actor: Actor, studentId: string, body: any) {
    const vaccine = text(body?.vaccine, "Vaccine", 120, true);
    const givenOn = date(body?.givenOn, "Date given", true) as string;
    if (givenOn > new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10)) fail(400, "The date given cannot be in the future.");
    const id = newId();
    await inTx(async (tx) => {
      const student = await currentHere(tx, actor, studentId);
      await tx.query(
        `INSERT INTO student_vaccinations (id, identity_id, institution_id, vaccine, dose, given_on, given_by, note, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [id, student.identity_id, actor.institutionId, vaccine, text(body?.dose, "Dose", 40), givenOn, text(body?.givenBy, "Given by", 200), text(body?.note, "Note", 500), actor.email]
      );
      await logEvent(tx, student.identity_id, actor, "HEALTH_UPDATED", `Vaccination recorded: ${vaccine}${body?.dose ? ` (${body.dose})` : ""}, ${givenOn}.`);
    });
    return { id };
  },

  async addCheckup(actor: Actor, studentId: string, body: any) {
    const checkedOn = date(body?.checkedOn, "Checkup date", true) as string;
    const values = {
      height: number(body?.heightCm, "Height (cm)", 30, 250), weight: number(body?.weightKg, "Weight (kg)", 2, 300),
      vision: text(body?.vision, "Vision", 40), bp: text(body?.bloodPressure, "Blood pressure", 20), dental: text(body?.dental, "Dental", 200),
      findings: text(body?.findings, "Findings", 1000), advice: text(body?.advice, "Advice", 1000), by: text(body?.checkedBy, "Checked by", 200),
    };
    if (!values.height && !values.weight && !values.vision && !values.bp && !values.dental && !values.findings) fail(400, "Record at least one measurement or finding.");
    const id = newId();
    await inTx(async (tx) => {
      const student = await currentHere(tx, actor, studentId);
      await tx.query(
        `INSERT INTO student_health_checkups (id, identity_id, institution_id, checked_on, height_cm, weight_kg, vision, blood_pressure, dental, findings, advice, checked_by, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [id, student.identity_id, actor.institutionId, checkedOn, values.height, values.weight, values.vision, values.bp, values.dental, values.findings, values.advice, values.by, actor.email]
      );
      await logEvent(tx, student.identity_id, actor, "HEALTH_UPDATED", `Health checkup recorded for ${checkedOn}.`);
    });
    return { id };
  },

  // A wrong entry is removed by the institution that recorded it, and the removal is logged.
  async remove(actor: Actor, studentId: string, kind: "vaccinations" | "checkups", entryId: string) {
    const table = kind === "vaccinations" ? "student_vaccinations" : "student_health_checkups";
    await inTx(async (tx) => {
      const student = await currentHere(tx, actor, studentId);
      const { rows } = await tx.query(`DELETE FROM ${table} WHERE id = $1 AND identity_id = $2 AND institution_id = $3 RETURNING *`, [entryId, student.identity_id, actor.institutionId]);
      if (!rows[0]) fail(404, "Entry not found, or it was recorded by another institution.");
      const what = kind === "vaccinations" ? `vaccination ${rows[0].vaccine} (${rows[0].given_on})` : `checkup of ${rows[0].checked_on}`;
      await logEvent(tx, student.identity_id, actor, "HEALTH_UPDATED", `Removed the ${what}.`);
    });
    return { removed: true };
  },
};

// Records that someone looked at the health record, once an hour per person.
export const noteHealthView = async (actor: Actor, identityId: string) => {
  const { rows } = await postgresService.query(
    "SELECT 1 FROM student_identity_events WHERE identity_id = $1 AND actor_id = $2 AND action = 'VIEWED_HEALTH' AND created_at > NOW() - INTERVAL '1 hour' LIMIT 1",
    [identityId, actor.userId || ""]
  );
  if (!rows[0]) await logEvent(postgresService, identityId, actor, "VIEWED_HEALTH", "Viewed the health record.");
};

// ---- The lifelong record -------------------------------------------------------------------------

const subjectKey = (title: string) => String(title || "").toLowerCase().replace(/\b(i{1,3}|iv|v|1st|2nd|3rd|\d+)\b/g, "").replace(/[^a-zঀ-৿]+/g, " ").trim();

export const lifelongService = {
  async record(identityId: string, viewer: Viewer) {
    const identity = (await postgresService.query("SELECT * FROM student_identities WHERE id = $1", [identityId])).rows[0];
    if (!identity) fail(404, "Student not found.");
    const granted = viewer.owner || Boolean((await postgresService.query(
      "SELECT 1 FROM student_access_grants WHERE identity_id = $1 AND institution_id = $2", [identityId, viewer.institutionId])).rows[0]);
    const { rows: enrollmentRows } = await postgresService.query(
      `SELECT st.id, st.student_no, st.status, st.status_reason, st.admission_date, st.institution_id, t.name AS institution, p.name AS program,
         (SELECT MAX(ended_on) FROM acad_student_terms x WHERE x.student_id = st.id) AS left_on
       FROM acad_students st JOIN erp_tenants t ON t.id = st.institution_id JOIN acad_programs p ON p.id = st.program_id
       WHERE st.identity_id = $1 ORDER BY st.admission_date, st.created_at`,
      [identityId]
    );
    // Which enrollments this viewer may look into.
    const allVisible = enrollmentRows.filter((row: any) => viewer.owner || row.institution_id === viewer.institutionId || granted);
    // The schools this viewer may pick, oldest first, and the one picked (if any).
    const schools: { key: string; name: string; from: string; to: string | null; current: boolean; programs: string[] }[] = [];
    for (const row of allVisible) {
      const left = ENROLLED.includes(row.status) ? null : row.left_on;
      const school = schools.find((item) => item.key === row.institution_id);
      if (!school) {
        schools.push({ key: row.institution_id, name: row.institution, from: row.admission_date, to: left, current: ENROLLED.includes(row.status), programs: [row.program] });
        continue;
      }
      if (!school.programs.includes(row.program)) school.programs.push(row.program);
      school.current = school.current || ENROLLED.includes(row.status);
      school.to = school.current ? null : [school.to, left].filter(Boolean).sort().pop() || null;
    }
    const school = viewer.school || null;
    if (school && !schools.some((item) => item.key === school)) fail(404, "There is no record at that school to show.");
    const visible = school ? allVisible.filter((row: any) => row.institution_id === school) : allVisible;
    const visibleIds = visible.map((row: any) => row.id);

    // Classes, with the rank in the section among those who finished it.
    const { rows: termRows } = await postgresService.query(
      `SELECT t.*, tn.name AS institution, s.name AS section_name, p.name AS program_name, p.term_label, se.name AS session_name, se.starts_on,
         CASE WHEN t.gpa IS NULL OR t.outcome IN ('IN_PROGRESS', 'MOVED') THEN NULL ELSE
           1 + (SELECT COUNT(*) FROM acad_student_terms o WHERE o.section_id = t.section_id AND o.gpa > t.gpa AND o.outcome NOT IN ('IN_PROGRESS', 'MOVED')) END AS position,
         (SELECT COUNT(*) FROM acad_student_terms o WHERE o.section_id = t.section_id AND o.gpa IS NOT NULL AND o.outcome NOT IN ('IN_PROGRESS', 'MOVED')) AS ranked
       FROM acad_student_terms t JOIN erp_tenants tn ON tn.id = t.institution_id JOIN acad_sections s ON s.id = t.section_id
       JOIN acad_programs p ON p.id = t.program_id JOIN acad_sessions se ON se.id = t.session_id
       WHERE t.student_id = ANY($1) ORDER BY t.started_on, t.created_at`,
      [visibleIds]
    );
    const terms: any[] = [];
    for (const row of termRows) {
      const live = row.outcome === "IN_PROGRESS" ? await studentTermRecord(row.institution_id, row.section_id, row.student_id) : null;
      const results = live ? live.courses : row.results || [];
      terms.push({
        id: row.id, institution: row.institution, session: row.session_name, program: row.program_name, term: `${row.term_label} ${row.term_no}`,
        section: row.section_name, rollNo: row.roll_no, startedOn: row.started_on, endedOn: row.ended_on, howStarted: row.how_started, outcome: row.outcome,
        gpa: live ? live.gpa : row.gpa === null ? null : toMoney(row.gpa),
        attendancePercent: live ? live.attendancePercent : row.attendance_percent === null ? null : toMoney(row.attendance_percent),
        failedCourses: live ? live.failed : row.failed_courses,
        position: row.position === null ? null : Number(row.position), ranked: Number(row.ranked),
        live: Boolean(live), results, note: row.note,
      });
    }

    // Performance over time, subjects, and improvement from one class to the next.
    const withGpa = terms.filter((term) => term.gpa !== null && term.results.some((course: any) => course.letter));
    const trend = withGpa.map((term, index) => ({
      label: `${term.term}, ${term.session}`, institution: term.institution, gpa: term.gpa, attendancePercent: term.attendancePercent,
      change: index === 0 ? null : round2((term.gpa as number) - (withGpa[index - 1].gpa as number)), live: term.live,
    }));
    const subjects = new Map<string, { subject: string; percents: number[]; failed: number; latest: string; latestTerm: string }>();
    for (const term of terms) {
      for (const course of term.results as any[]) {
        if (course.percent === null || course.percent === undefined) continue;
        const key = subjectKey(course.courseTitle) || course.courseTitle;
        const entry = subjects.get(key) || { subject: course.courseTitle, percents: [] as number[], failed: 0, latest: "", latestTerm: "" };
        entry.percents.push(Number(course.percent));
        if (course.passed === false) entry.failed += 1;
        entry.latest = course.letter;
        entry.latestTerm = term.term;
        subjects.set(key, entry);
      }
    }
    const subjectList = [...subjects.values()].map((entry) => ({
      subject: entry.subject, average: round2(entry.percents.reduce((a, b) => a + b, 0) / entry.percents.length), times: entry.percents.length,
      failed: entry.failed, latest: entry.latest, trend: entry.percents.length > 1 ? round2(entry.percents[entry.percents.length - 1] - entry.percents[0]) : null,
    })).sort((a, b) => b.average - a.average);
    const strengths = subjectList.filter((item) => item.failed === 0).slice(0, 3);
    const weaknesses = [...subjectList].reverse().filter((item) => !strengths.includes(item)).slice(0, 3);

    // Attendance by month, across every visible enrollment.
    const { rows: months } = await postgresService.query(
      `SELECT to_char(a.held_on, 'YYYY-MM') AS month, tn.name AS institution,
         COUNT(*) FILTER (WHERE m.status = 'PRESENT') AS present, COUNT(*) FILTER (WHERE m.status = 'LATE') AS late,
         COUNT(*) FILTER (WHERE m.status = 'ABSENT') AS absent, COUNT(*) FILTER (WHERE m.status = 'EXCUSED') AS excused
       FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id JOIN acad_students st ON st.id = m.student_id
       JOIN erp_tenants tn ON tn.id = st.institution_id WHERE m.student_id = ANY($1) GROUP BY 1, 2 ORDER BY 1`,
      [visibleIds]
    );
    const monthly = months.map((row: any) => {
      const [present, late, absent, excused] = [Number(row.present), Number(row.late), Number(row.absent), Number(row.excused)];
      const counted = present + late + absent;
      return { month: row.month, institution: row.institution, present, late, absent, excused, percent: counted ? round2(((present + late) / counted) * 100) : null };
    });
    const { rows: missed } = await postgresService.query(
      `SELECT a.held_on, m.status, m.note, c.title AS course, tn.name AS institution
       FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id JOIN acad_classes k ON k.id = a.class_id
       JOIN acad_courses c ON c.id = k.course_id JOIN acad_students st ON st.id = m.student_id JOIN erp_tenants tn ON tn.id = st.institution_id
       WHERE m.student_id = ANY($1) AND m.status IN ('ABSENT', 'LATE') ORDER BY a.held_on DESC LIMIT 30`,
      [visibleIds]
    );
    const totals = monthly.reduce((sum: any, item: any) => ({ present: sum.present + item.present, late: sum.late + item.late, absent: sum.absent + item.absent, excused: sum.excused + item.excused }), { present: 0, late: 0, absent: 0, excused: 0 });
    const counted = totals.present + totals.late + totals.absent;

    return {
      identity: {
        permanentId: identity.student_uid, nameEn: identity.name_en, nameBn: identity.name_bn, dateOfBirth: identity.date_of_birth, status: identity.status,
      },
      enrollments: enrollmentRows.map((row: any) => ({
        institution: row.institution, studentNo: row.student_no, program: row.program, admittedOn: row.admission_date, leftOn: ENROLLED.includes(row.status) ? null : row.left_on,
        status: row.status, statusReason: row.status_reason, here: row.institution_id === viewer.institutionId, visible: allVisible.includes(row),
        schoolKey: allVisible.includes(row) ? row.institution_id : null,
      })),
      hiddenInstitutions: enrollmentRows.length - allVisible.length,
      schools,
      school,
      terms,
      performance: {
        trend, subjects: subjectList, strengths, weaknesses,
        cgpa: withGpa.length ? round2(withGpa.reduce((sum, term) => sum + (term.gpa as number), 0) / withGpa.length) : null,
      },
      attendance: {
        monthly, recentMissed: missed.map((row: any) => ({ date: row.held_on, status: row.status, course: row.course, institution: row.institution, note: row.note })),
        totals: { ...totals, percent: counted ? round2(((totals.present + totals.late) / counted) * 100) : null },
      },
      finance: await finance(school ? enrollmentRows.filter((row: any) => row.institution_id === school) : enrollmentRows, viewer, granted),
      health: viewer.owner || viewer.canHealth ? await healthService.get(identityId) : null,
      emergency: await healthService.emergencyCard(identityId),
    };
  },
};

// Fees and payments. Detail for the student themselves, or for this institution's own enrollment
// with the finance permission; another institution's fees only as what is still owed.
// The calendar day in Bangladesh: a UTC date is the day before between midnight and 6 am.
const dhakaDay = (value: Date | string) => new Date(value).toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });

const finance = async (enrollments: any[], viewer: Viewer, granted: boolean) => {
  const detailed = enrollments.filter((row) => viewer.owner || (viewer.canFinance && row.institution_id === viewer.institutionId));
  // What is still owed elsewhere is also money: it needs the finance permission (or is the student's own).
  const owedOnly = enrollments.filter((row) => !detailed.includes(row) && viewer.canFinance && row.institution_id !== viewer.institutionId && granted);
  const ids = detailed.map((row) => row.id);
  const numbers = detailed.map((row) => [row.institution_id, row.student_no.toLowerCase()].join("|"));
  if (!detailed.length && !owedOnly.length) return null;
  const session = `(SELECT se.name FROM acad_sessions se WHERE se.institution_id = X.institution_id AND X.day BETWEEN se.starts_on AND se.ends_on ORDER BY se.starts_on DESC LIMIT 1)`;
  const [invoices, payments, adjustments, hostelInvoices, hostelPayments, owed] = await Promise.all([
    postgresService.query(
      `SELECT b.*, tn.name AS institution, ${session.replace(/X\./g, "b.").replace("b.day", "b.issued_on")} AS session
       FROM fin_invoice_balances b JOIN erp_tenants tn ON tn.id = b.institution_id WHERE b.student_id = ANY($1) AND b.status = 'ISSUED' ORDER BY b.issued_on`,
      [ids]
    ),
    postgresService.query(
      `SELECT p.*, i.title, i.invoice_number, tn.name AS institution, ${session.replace(/X\./g, "p.").replace("p.day", "p.paid_on")} AS session
       FROM fin_payments p JOIN fin_invoices i ON i.id = p.invoice_id JOIN erp_tenants tn ON tn.id = p.institution_id WHERE i.student_id = ANY($1) ORDER BY p.paid_on, p.created_at`,
      [ids]
    ),
    postgresService.query(
      `SELECT a.*, i.title, tn.name AS institution FROM fin_adjustments a JOIN fin_invoices i ON i.id = a.invoice_id JOIN erp_tenants tn ON tn.id = a.institution_id
       WHERE i.student_id = ANY($1) ORDER BY a.created_at`,
      [ids]
    ),
    postgresService.query(
      `SELECT b.*, tn.name AS institution FROM hostel_invoice_balances b JOIN erp_tenants tn ON tn.id = b.institution_id
       WHERE (b.institution_id || '|' || LOWER(b.student_id)) = ANY($1) ORDER BY b.billing_month`,
      [numbers]
    ),
    postgresService.query(
      `SELECT p.*, tn.name AS institution FROM hostel_payments p JOIN erp_tenants tn ON tn.id = p.institution_id
       WHERE (p.institution_id || '|' || LOWER(p.student_id)) = ANY($1) ORDER BY p.payment_date`,
      [numbers]
    ),
    postgresService.query(
      `SELECT tn.name AS institution, COALESCE(SUM(b.outstanding_amount), 0) AS owed FROM fin_invoice_balances b JOIN erp_tenants tn ON tn.id = b.institution_id
       WHERE b.student_id = ANY($1) AND b.status = 'ISSUED' GROUP BY tn.name`,
      [owedOnly.map((row) => row.id)]
    ),
  ]);
  const transactions = [
    ...invoices.rows.map((row: any) => ({ date: row.issued_on, kind: "CHARGE", purpose: row.title, reference: row.invoice_number, amount: toMoney(row.total_amount), method: "", receipt: "", status: "Billed", institution: row.institution, session: row.session || "" })),
    ...adjustments.rows.map((row: any) => ({ date: dhakaDay(row.created_at), kind: row.kind, purpose: `${row.title}: ${row.reason}`, reference: "", amount: toMoney(row.amount), method: "", receipt: "", status: "Applied", institution: row.institution, session: "" })),
    ...payments.rows.map((row: any) => ({ date: row.paid_on, kind: "PAYMENT", purpose: row.title, reference: row.reference || row.invoice_number, amount: toMoney(row.amount), method: row.method, receipt: row.receipt_number, status: row.status === "CONFIRMED" ? "Paid" : "Reversed", institution: row.institution, session: row.session || "" })),
    ...hostelInvoices.rows.map((row: any) => ({ date: String(row.billing_month).slice(0, 10), kind: "CHARGE", purpose: `Hostel rent ${String(row.billing_month).slice(0, 7)}`, reference: row.invoice_number, amount: toMoney(row.rent_amount), method: "", receipt: "", status: "Billed", institution: row.institution, session: "" })),
    ...hostelPayments.rows.map((row: any) => ({ date: row.payment_date, kind: "PAYMENT", purpose: "Hostel rent", reference: row.transaction_reference, amount: toMoney(row.amount), method: row.method, receipt: row.receipt_number, status: row.status === "Confirmed" ? "Paid" : "Reversed", institution: row.institution, session: "" })),
  ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const byInstitution = new Map<string, { institution: string; billed: number; waived: number; paid: number; outstanding: number }>();
  const bucket = (name: string) => byInstitution.get(name) || byInstitution.set(name, { institution: name, billed: 0, waived: 0, paid: 0, outstanding: 0 }).get(name)!;
  for (const row of invoices.rows) {
    const entry = bucket(row.institution);
    entry.billed += toMoney(row.total_amount);
    entry.waived -= Math.min(toMoney(row.adjustment_total), 0);
    entry.outstanding += toMoney(row.outstanding_amount);
  }
  for (const row of hostelInvoices.rows) {
    const entry = bucket(row.institution);
    entry.billed += toMoney(row.rent_amount);
    entry.outstanding += toMoney(row.outstanding_amount);
  }
  for (const item of transactions) if (item.kind === "PAYMENT" && item.status === "Paid") bucket(item.institution).paid += item.amount;
  const summary = [...byInstitution.values()].map((entry) => ({ ...entry, billed: round2(entry.billed), waived: round2(entry.waived), paid: round2(entry.paid), outstanding: round2(entry.outstanding) }));
  return {
    transactions,
    summary,
    elsewhereOwed: owed.rows.map((row: any) => ({ institution: row.institution, owed: toMoney(row.owed) })).filter((row: any) => row.owed > 0),
    totalOutstanding: round2(summary.reduce((sum, entry) => sum + entry.outstanding, 0)),
  };
};
