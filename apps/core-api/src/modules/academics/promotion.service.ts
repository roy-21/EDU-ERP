import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { HostelError, newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { fail, inTx, text, todayBd } from "./academics.common";
import { logEvent } from "./student-registry.service";
import { computeClass } from "./teaching.service";

// Module 03, phase 2. A student's placements: one row per section they were in, closed (never
// edited) when they move on, keeping that term's results as they were. Promotion decides, from the
// institution's rules, who goes up a class, who goes up on condition, who repeats and who graduates.

type Db = PoolClient | typeof postgresService;
const round2 = (value: number) => Math.round(value * 100) / 100;

const failWith = (status: number, message: string, details: unknown): never => {
  const err = new HostelError(status, message);
  (err as any).details = details;
  throw err;
};

export const OUTCOMES = ["PROMOTED", "CONDITIONAL", "DETAINED", "GRADUATED"] as const;
type Outcome = (typeof OUTCOMES)[number];
const OUTCOME_LABEL: Record<string, string> = {
  PROMOTED: "Promoted", CONDITIONAL: "Promoted on condition", DETAINED: "Detained (repeats the class)", GRADUATED: "Graduated",
  MOVED: "Moved to another section", LEFT: "Left", IN_PROGRESS: "In progress",
};

// ---- Placements -------------------------------------------------------------------------------

// Opens the student's placement in a section. Any open placement must be closed first.
export const openTerm = async (tx: PoolClient, student: { id: string; institution_id: string; identity_id?: string | null; roll_no?: string }, sectionId: string, howStarted: string, note = "") => {
  const { rows } = await tx.query("SELECT id, program_id, session_id, term_no FROM acad_sections WHERE id = $1", [sectionId]);
  const section = rows[0];
  if (!section) return;
  await tx.query(
    `INSERT INTO acad_student_terms (id, institution_id, student_id, identity_id, section_id, program_id, session_id, term_no, roll_no, started_on, how_started, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [newId(), student.institution_id, student.id, student.identity_id || null, section.id, section.program_id, section.session_id, section.term_no,
      student.roll_no || "", todayBd(), howStarted, note.slice(0, 500)]
  );
};

// Closes the open placement with what happened, keeping the term's results as they are now.
export const closeTerm = async (tx: PoolClient, actor: Actor, studentId: string, outcome: string, note = "", record?: TermRecord) => {
  const { rows } = await tx.query("SELECT * FROM acad_student_terms WHERE student_id = $1 AND outcome = 'IN_PROGRESS' FOR UPDATE", [studentId]);
  const open = rows[0];
  if (!open) return null;
  const snapshot = record || (await studentTermRecord(open.institution_id, open.section_id, studentId));
  await tx.query(
    `UPDATE acad_student_terms SET outcome = $2, ended_on = $3, gpa = $4, attendance_percent = $5, failed_courses = $6, results = $7,
       note = CASE WHEN $8 = '' THEN note ELSE $8 END, decided_by = $9, decided_at = NOW() WHERE id = $1`,
    [open.id, outcome, todayBd(), snapshot.gpa, snapshot.attendancePercent, snapshot.failed, JSON.stringify(snapshot.courses), note.slice(0, 500), actor.email]
  );
  return open;
};

// ---- A term's results -------------------------------------------------------------------------

export type TermRecord = {
  courses: { courseCode: string; courseTitle: string; credits: number; published: boolean; complete: boolean; percent: number | null; letter: string | null; gradePoint: number | null; passed: boolean | null }[];
  gpa: number | null;
  failed: number;
  missing: number;
  attendancePercent: number | null;
};

// Every class of a section, computed once, and the attendance of each student in them.
const sectionResults = async (institutionId: string, sectionId: string) => {
  const { rows: classes } = await postgresService.query(
    `SELECT k.id, k.results_published_at, c.code, c.title, c.credits FROM acad_classes k JOIN acad_courses c ON c.id = k.course_id
     WHERE k.institution_id = $1 AND k.section_id = $2 ORDER BY c.code`,
    [institutionId, sectionId]
  );
  const computed: { klass: any; hasExams: boolean; byStudent: Map<string, any> }[] = [];
  for (const klass of classes) {
    const result = await computeClass(klass.id, institutionId);
    computed.push({ klass, hasExams: result.assessments.length > 0, byStudent: new Map(result.results.map((row: any) => [row.studentId, row])) });
  }
  const { rows: attendance } = await postgresService.query(
    `SELECT m.student_id, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE')) AS attended, COUNT(*) FILTER (WHERE m.status = 'ABSENT') AS absent
     FROM acad_attendance_marks m JOIN acad_attendance_sessions a ON a.id = m.session_id JOIN acad_classes k ON k.id = a.class_id
     WHERE k.section_id = $1 GROUP BY m.student_id`,
    [sectionId]
  );
  const attendanceOf = new Map<string, number | null>(attendance.map((row: any): [string, number | null] => {
    const counted = Number(row.attended) + Number(row.absent);
    return [row.student_id, counted ? round2((Number(row.attended) / counted) * 100) : null];
  }));
  const recordOf = (studentId: string): TermRecord => {
    let points = 0;
    let credits = 0;
    let failed = 0;
    let missing = 0;
    const courses = computed.map(({ klass, hasExams, byStudent }) => {
      const mine: any = byStudent.get(studentId);
      const complete = Boolean(hasExams && mine?.complete);
      const credit = toMoney(klass.credits);
      if (!complete) missing += 1;
      else {
        if (!mine.passed) failed += 1;
        points += mine.gradePoint * credit;
        credits += credit;
      }
      return {
        courseCode: klass.code, courseTitle: klass.title, credits: credit, published: Boolean(klass.results_published_at), complete,
        percent: complete ? mine.percent : null, letter: complete ? mine.letter : null, gradePoint: complete ? mine.gradePoint : null, passed: complete ? mine.passed : null,
      };
    });
    return { courses, gpa: credits ? round2(points / credits) : null, failed, missing, attendancePercent: attendanceOf.get(studentId) ?? null };
  };
  const unpublished = classes.filter((klass: any) => !klass.results_published_at).map((klass: any) => klass.code);
  return { recordOf, unpublished, classCount: classes.length };
};

export const studentTermRecord = async (institutionId: string, sectionId: string, studentId: string) =>
  (await sectionResults(institutionId, sectionId)).recordOf(studentId);

// ---- Rules ---------------------------------------------------------------------------------------

const ruleFromRow = (row: any, programId: string | null) => ({
  programId,
  minAttendance: row ? toMoney(row.min_attendance) : 0,
  minGpa: row?.min_gpa === null || row?.min_gpa === undefined ? null : toMoney(row.min_gpa),
  maxFailedToPromote: row ? Number(row.max_failed_to_promote) : 0,
  maxFailedConditional: row ? Number(row.max_failed_conditional) : 0,
  requirePublished: row ? row.require_published : true,
  custom: Boolean(row),
  updatedBy: row?.updated_by || "",
  updatedAt: toIso(row?.updated_at),
});

// A program's own rule, or the institution's default.
const ruleFor = async (db: Db, institutionId: string, programId: string) => {
  const { rows } = await db.query(
    "SELECT * FROM acad_promotion_rules WHERE institution_id = $1 AND program_key IN ($2, '') ORDER BY program_key DESC LIMIT 1",
    [institutionId, programId]
  );
  return ruleFromRow(rows[0], rows[0]?.program_key || null);
};

const number = (value: unknown, label: string, min: number, max: number, whole = false) => {
  const result = Number(value);
  if (value === "" || value === null || value === undefined || !Number.isFinite(result) || result < min || result > max || (whole && !Number.isInteger(result))) {
    fail(400, `${label} must be ${whole ? "a whole number" : "a number"} from ${min} to ${max}.`);
  }
  return result;
};

export const promotionRulesService = {
  async list(institutionId: string) {
    const { rows } = await postgresService.query(
      `SELECT r.*, p.code AS program_code, p.name AS program_name FROM acad_promotion_rules r
       LEFT JOIN acad_programs p ON p.id = r.program_key WHERE r.institution_id = $1 ORDER BY r.program_key`,
      [institutionId]
    );
    const fallback = rows.find((row: any) => row.program_key === "");
    return {
      default: ruleFromRow(fallback, null),
      programs: rows.filter((row: any) => row.program_key).map((row: any) => ({ ...ruleFromRow(row, row.program_key), programCode: row.program_code, programName: row.program_name })),
    };
  },

  async save(actor: Actor, body: any) {
    const programId = typeof body?.programId === "string" ? body.programId : "";
    if (programId) {
      const { rows } = await postgresService.query("SELECT id FROM acad_programs WHERE institution_id = $1 AND id = $2", [actor.institutionId, programId]);
      if (!rows[0]) fail(400, "That program does not exist.");
    }
    if (body?.remove === true) {
      if (!programId) fail(400, "The institution's default rule cannot be removed.");
      await postgresService.query("DELETE FROM acad_promotion_rules WHERE institution_id = $1 AND program_key = $2", [actor.institutionId, programId]);
      await audit(postgresService, actor, "Removed", "Promotion rule", programId, "Program now follows the default promotion rule.");
      return this.list(actor.institutionId);
    }
    const minAttendance = number(body?.minAttendance ?? 0, "Minimum attendance", 0, 100);
    const minGpa = body?.minGpa === null || body?.minGpa === "" || body?.minGpa === undefined ? null : number(body.minGpa, "Minimum GPA", 0, 10);
    const maxPromote = number(body?.maxFailedToPromote ?? 0, "Failed courses allowed for promotion", 0, 50, true);
    const maxConditional = number(body?.maxFailedConditional ?? 0, "Failed courses allowed for conditional promotion", 0, 50, true);
    if (maxConditional !== 0 && maxConditional < maxPromote) fail(400, "Conditional promotion must allow at least as many failed courses as promotion (or 0 for none).");
    await postgresService.query(
      `INSERT INTO acad_promotion_rules (institution_id, program_key, min_attendance, min_gpa, max_failed_to_promote, max_failed_conditional, require_published, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
       ON CONFLICT (institution_id, program_key) DO UPDATE SET min_attendance = EXCLUDED.min_attendance, min_gpa = EXCLUDED.min_gpa,
         max_failed_to_promote = EXCLUDED.max_failed_to_promote, max_failed_conditional = EXCLUDED.max_failed_conditional,
         require_published = EXCLUDED.require_published, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [actor.institutionId, programId, minAttendance, minGpa, maxPromote, maxConditional, body?.requirePublished !== false, actor.email]
    );
    await audit(postgresService, actor, "Updated", "Promotion rule", programId || actor.institutionId,
      `Promotion rule${programId ? "" : " (default)"}: attendance ≥ ${minAttendance}%, ${minGpa === null ? "no GPA floor" : `GPA ≥ ${minGpa}`}, up to ${maxPromote} failed to promote, ${maxConditional} on condition.`);
    return this.list(actor.institutionId);
  },
};

// ---- Suggestion -------------------------------------------------------------------------------------

type Rule = ReturnType<typeof ruleFromRow>;

export const suggest = (rule: Rule, record: TermRecord, isFinalTerm: boolean): { outcome: Outcome | null; reasons: string[] } => {
  if (record.missing > 0) return { outcome: null, reasons: [`${record.missing} course result(s) not complete`] };
  if (rule.minAttendance > 0 && record.attendancePercent !== null && record.attendancePercent < rule.minAttendance) {
    return { outcome: "DETAINED", reasons: [`attendance ${record.attendancePercent}% is below ${rule.minAttendance}%`] };
  }
  const gpaOk = rule.minGpa === null || (record.gpa !== null && record.gpa >= rule.minGpa);
  const gpaReason = rule.minGpa !== null && !gpaOk ? [`GPA ${record.gpa ?? "—"} is below ${rule.minGpa}`] : [];
  if (record.failed <= rule.maxFailedToPromote && gpaOk) {
    return { outcome: isFinalTerm ? "GRADUATED" : "PROMOTED", reasons: [record.failed ? `${record.failed} failed course(s), within the ${rule.maxFailedToPromote} allowed` : "passed every course"] };
  }
  if (record.failed <= rule.maxFailedConditional && gpaOk) {
    if (isFinalTerm) return { outcome: "DETAINED", reasons: [`${record.failed} failed course(s): cannot graduate with a failed course`] };
    return { outcome: "CONDITIONAL", reasons: [`${record.failed} failed course(s): promoted on condition of clearing them`] };
  }
  return { outcome: "DETAINED", reasons: [...gpaReason, ...(record.failed > rule.maxFailedConditional || record.failed > rule.maxFailedToPromote ? [`${record.failed} failed course(s)`] : [])] };
};

// ---- Preview and apply ----------------------------------------------------------------------------

const loadSection = async (db: Db, institutionId: string, sectionId: string, lock = false) => {
  const { rows } = await db.query(
    `SELECT s.*, p.code AS program_code, p.name AS program_name, p.term_label, p.term_count, se.name AS session_name, se.starts_on AS session_starts
     FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id
     WHERE s.institution_id = $1 AND s.id = $2${lock ? " FOR UPDATE OF s" : ""}`,
    [institutionId, sectionId]
  );
  if (!rows[0]) fail(404, "Section not found.");
  return rows[0];
};

const sectionLabel = (s: any) => `${s.program_code} ${s.term_label} ${s.term_no} (${s.name}), ${s.session_name}`;

const sectionOption = (row: any) => ({
  id: row.id, label: sectionLabel(row), termNo: row.term_no, sessionName: row.session_name,
  capacity: row.capacity, students: Number(row.students), free: row.capacity - Number(row.students),
});

const SECTION_OPTIONS = `
  SELECT s.*, p.code AS program_code, p.term_label, se.name AS session_name,
    (SELECT COUNT(*) FROM acad_students st WHERE st.section_id = s.id AND st.status = 'ACTIVE') AS students
  FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id`;

export const promotionService = {
  async preview(institutionId: string, sectionId: string) {
    const section = await loadSection(postgresService, institutionId, sectionId);
    const rule = await ruleFor(postgresService, institutionId, section.program_id);
    const results = await sectionResults(institutionId, sectionId);
    const { rows: students } = await postgresService.query(
      "SELECT id, student_no, full_name, roll_no FROM acad_students WHERE section_id = $1 AND status = 'ACTIVE' ORDER BY NULLIF(regexp_replace(roll_no, '[^0-9]', '', 'g'), '')::int NULLS LAST, student_no",
      [sectionId]
    );
    const isFinalTerm = section.term_no >= section.term_count;
    const { rows: next } = await postgresService.query(
      `${SECTION_OPTIONS} WHERE s.institution_id = $1 AND s.program_id = $2 AND s.term_no = $3 ORDER BY se.starts_on DESC, s.name`,
      [institutionId, section.program_id, section.term_no + 1]
    );
    const { rows: repeat } = await postgresService.query(
      `${SECTION_OPTIONS} WHERE s.institution_id = $1 AND s.program_id = $2 AND s.term_no = $3 AND s.id <> $4 ORDER BY se.starts_on DESC, s.name`,
      [institutionId, section.program_id, section.term_no, sectionId]
    );
    return {
      section: { id: section.id, label: sectionLabel(section), termNo: section.term_no, termLabel: section.term_label, termCount: section.term_count, isFinalTerm },
      rule,
      classCount: results.classCount,
      unpublished: results.unpublished,
      blocked: rule.requirePublished && results.unpublished.length > 0
        ? `Publish the results of ${results.unpublished.join(", ")} first, or change the promotion rule.`
        : results.classCount === 0 ? "This section has no classes, so there are no results to decide on." : null,
      promoteTo: next.map(sectionOption),
      repeatIn: repeat.map(sectionOption),
      students: students.map((student: any) => {
        const record = results.recordOf(student.id);
        const suggestion = suggest(rule, record, isFinalTerm);
        return {
          studentId: student.id, studentNo: student.student_no, fullName: student.full_name, rollNo: student.roll_no,
          gpa: record.gpa, failed: record.failed, missing: record.missing, attendancePercent: record.attendancePercent,
          courses: record.courses, suggested: suggestion.outcome, reasons: suggestion.reasons,
        };
      }),
    };
  },

  // Decisions for some or all of the section's students. A decision other than the suggestion needs a reason.
  async apply(actor: Actor, sectionId: string, body: any) {
    const decisions = Array.isArray(body?.decisions) ? body.decisions : [];
    if (decisions.length === 0 || decisions.length > 1000) fail(400, "Decide for at least one student.");
    const rolls = body?.rolls === "CLEAR" ? "CLEAR" : body?.rolls === "KEEP" ? "KEEP" : "BY_MERIT";
    const preview = await this.preview(actor.institutionId, sectionId);
    if (preview.blocked) fail(409, preview.blocked);
    const byId = new Map<string, any>(preview.students.map((student: any) => [student.studentId, student]));
    const chosen = decisions.map((item: any) => {
      const student = byId.get(item?.studentId);
      if (!student) fail(400, "A student in the list is not an active student of this section.");
      const outcome = item.outcome as Outcome;
      if (!OUTCOMES.includes(outcome)) fail(400, `Choose what happens to ${student!.fullName}.`);
      if (outcome === "GRADUATED" && !preview.section.isFinalTerm) fail(400, `${student!.fullName} cannot graduate from ${preview.section.termLabel} ${preview.section.termNo}; the program has ${preview.section.termCount}.`);
      if ((outcome === "PROMOTED" || outcome === "CONDITIONAL") && preview.section.isFinalTerm) fail(400, `This is the last ${preview.section.termLabel.toLowerCase()}: ${student!.fullName} graduates or repeats.`);
      const note = text(item.note, `Reason for ${student!.fullName}`, 500);
      if (outcome !== student!.suggested && !note) {
        failWith(400, `Give a reason for ${student!.fullName}: the rules suggest ${student!.suggested ? OUTCOME_LABEL[student!.suggested].toLowerCase() : "no result (results are incomplete)"}.`, { code: "REASON_NEEDED", studentId: student!.studentId });
      }
      if (outcome === "CONDITIONAL" && !note) fail(400, `Write the condition for ${student!.fullName}, for example which courses to clear.`);
      return { ...student!, outcome, note };
    });
    const goingUp = chosen.filter((item: any) => item.outcome === "PROMOTED" || item.outcome === "CONDITIONAL");
    const repeating = chosen.filter((item: any) => item.outcome === "DETAINED");
    const target = goingUp.length ? preview.promoteTo.find((option: any) => option.id === body?.promoteToSectionId) : null;
    if (goingUp.length && !target) fail(400, `Choose the ${preview.section.termLabel.toLowerCase()} ${preview.section.termNo + 1} section to promote them to.`);
    const repeatIn = repeating.length ? preview.repeatIn.find((option: any) => option.id === body?.repeatSectionId) : null;
    if (repeating.length && !repeatIn) fail(400, "Choose the section the detained students repeat in (the same class, usually next session).");

    let done = { promoted: 0, conditional: 0, detained: 0, graduated: 0 };
    await inTx(async (tx) => {
      await loadSection(tx, actor.institutionId, sectionId, true);
      for (const [section, list] of [[target, goingUp], [repeatIn, repeating]] as const) {
        if (!section || !list.length) continue;
        const { rows } = await tx.query("SELECT capacity, (SELECT COUNT(*)::int FROM acad_students WHERE section_id = $1 AND status = 'ACTIVE') AS n FROM acad_sections WHERE id = $1 FOR UPDATE", [section.id]);
        if (rows[0].n + list.length > rows[0].capacity) fail(409, `${section.label} has room for ${rows[0].capacity - rows[0].n} more, not ${list.length}.`);
      }
      // Rolls in the new section: by result (best first), after any rolls already given there.
      const rollFor = new Map<string, string>();
      for (const [section, list] of [[target, goingUp], [repeatIn, repeating]] as const) {
        if (!section || !list.length || rolls === "KEEP") continue;
        if (rolls === "CLEAR") { list.forEach((item: any) => rollFor.set(item.studentId, "")); continue; }
        const { rows } = await tx.query(
          "SELECT COALESCE(MAX(NULLIF(regexp_replace(roll_no, '[^0-9]', '', 'g'), '')::int), 0) AS top FROM acad_students WHERE section_id = $1 AND status = 'ACTIVE'",
          [section.id]
        );
        let roll = Number(rows[0].top);
        [...list].sort((a: any, b: any) => (b.gpa ?? -1) - (a.gpa ?? -1) || a.fullName.localeCompare(b.fullName)).forEach((item: any) => rollFor.set(item.studentId, String((roll += 1))));
      }
      for (const item of chosen) {
        const { rows } = await tx.query("SELECT * FROM acad_students WHERE id = $1 FOR UPDATE", [item.studentId]);
        const student = rows[0];
        if (student.status !== "ACTIVE" || student.section_id !== sectionId) fail(409, `${item.fullName} is no longer an active student of this section.`);
        await closeTerm(tx, actor, student.id, item.outcome, item.note, {
          courses: item.courses, gpa: item.gpa, failed: item.failed, missing: item.missing, attendancePercent: item.attendancePercent,
        });
        const summary = `${OUTCOME_LABEL[item.outcome]} from ${preview.section.label}${item.gpa !== null ? ` (GPA ${item.gpa})` : ""}${item.note ? `: ${item.note}` : ""}`;
        if (item.outcome === "GRADUATED") {
          await tx.query("UPDATE acad_students SET status = 'GRADUATED', status_reason = $2, updated_at = NOW() WHERE id = $1", [student.id, `Graduated from ${preview.section.label}.`]);
          done.graduated += 1;
        } else {
          const to = item.outcome === "DETAINED" ? repeatIn! : target!;
          const roll = rollFor.has(student.id) ? rollFor.get(student.id)! : student.roll_no;
          await tx.query("UPDATE acad_students SET section_id = $2, roll_no = $3, updated_at = NOW() WHERE id = $1", [student.id, to.id, roll]);
          await openTerm(tx, { ...student, roll_no: roll }, to.id, item.outcome === "DETAINED" ? "REPEATING" : item.outcome, item.outcome === "CONDITIONAL" ? `Condition: ${item.note}` : "");
          if (item.outcome === "DETAINED") done.detained += 1;
          else if (item.outcome === "CONDITIONAL") done.conditional += 1;
          else done.promoted += 1;
        }
        if (student.identity_id) await logEvent(tx, student.identity_id, actor, item.outcome, summary);
      }
      await audit(tx, actor, "Promotion", "Section", sectionId,
        `${preview.section.label}: ${done.promoted} promoted, ${done.conditional} on condition, ${done.detained} detained, ${done.graduated} graduated.`);
    });
    done = { ...done };
    return { ...done, section: preview.section.label, promotedTo: target?.label || null, repeatingIn: repeatIn?.label || null };
  },
};

// ---- A student's history ---------------------------------------------------------------------------

export const studentHistory = async (institutionId: string, studentId: string) => {
  const { rows } = await postgresService.query(
    `SELECT t.*, s.name AS section_name, p.code AS program_code, p.name AS program_name, p.term_label, se.name AS session_name
     FROM acad_student_terms t JOIN acad_sections s ON s.id = t.section_id JOIN acad_programs p ON p.id = t.program_id
     JOIN acad_sessions se ON se.id = t.session_id
     WHERE t.institution_id = $1 AND t.student_id = $2 ORDER BY t.started_on, t.created_at`,
    [institutionId, studentId]
  );
  return rows.map((row: any) => ({
    id: row.id,
    session: row.session_name,
    program: `${row.program_code} · ${row.program_name}`,
    term: `${row.term_label} ${row.term_no}`,
    section: row.section_name,
    rollNo: row.roll_no,
    startedOn: row.started_on,
    endedOn: row.ended_on,
    howStarted: row.how_started,
    outcome: row.outcome,
    outcomeLabel: OUTCOME_LABEL[row.outcome] || row.outcome,
    gpa: row.gpa === null ? null : toMoney(row.gpa),
    attendancePercent: row.attendance_percent === null ? null : toMoney(row.attendance_percent),
    failedCourses: row.failed_courses,
    results: row.results || [],
    note: row.note,
    decidedBy: row.decided_by,
    decidedAt: toIso(row.decided_at),
  }));
};
