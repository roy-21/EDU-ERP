import { postgresService } from "../../database/postgres";
import { readDate, readTable, writeCsv, writeXlsx } from "../../utils/spreadsheet";
import { fail, oneOf, todayBd } from "../academics/academics.common";
import { studentsService, teachersService } from "../academics/people.service";
import { structureService } from "../academics/structure.service";
import { newId, toIso } from "../hostel/hostel.common";
import { employeesService } from "../hr/hr.service";
import { Actor, audit } from "../identity/identity.service";

// Module 30. A sheet is read, checked row by row and shown; only then is it carried out, through the
// same services the pages use, so the same rules apply. One bad row never stops the others.

type Mode = "CREATE" | "UPDATE";
type Field = { key: string; label: string; required?: boolean; type?: "date" | "number"; options?: string[]; sample: string; names?: string[]; note?: string; createOnly?: boolean; updateOnly?: boolean };
type Values = Record<string, string>;
type Lookups = { department: Map<string, string>; program: Map<string, string>; section: Map<string, string>; existing: Map<string, string> };
type Kind = {
  key: string; label: string; module: string; id: string; fields: Field[];
  existing: string; current: string;
  body: (values: Values, look: Lookups, problems: string[]) => any;
  create: (actor: Actor, body: any) => Promise<unknown>; update: (actor: Actor, id: string, body: any) => Promise<unknown>;
};
const MAX_IMPORT = 3000;
// A run that has not moved for this long was cut off, for example by a restart.
const STALE_SECONDS = 90;
const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9ঀ-৿]/g, "");

const department = (values: Values, look: Lookups, problems: string[]) => {
  if (values.department === undefined) return undefined;
  if (!values.department) return null;
  const id = look.department.get(norm(values.department));
  if (!id) problems.push(`There is no department "${values.department}".`);
  return id;
};
const given = (values: Values, keys: string[]) => Object.fromEntries(keys.filter((key) => values[key] !== undefined).map((key) => [key, values[key]]));
const CONTACT: Field[] = [{ key: "email", label: "Email", sample: "name@example.com" }, { key: "phone", label: "Phone", sample: "01711000000", names: ["mobile", "phone number", "contact"] }];
const STATE: Field = { key: "status", label: "Status", options: ["ACTIVE", "ON_LEAVE", "INACTIVE"], sample: "ACTIVE", updateOnly: true };

export const KINDS: Kind[] = [
  {
    key: "students", label: "Students", module: "student", id: "studentNo",
    existing: "SELECT LOWER(student_no) AS k, id FROM acad_students WHERE institution_id = $1",
    current: `SELECT st.student_no AS "studentNo", st.full_name AS "fullName", COALESCE(i.name_bn, '') AS "nameBn", st.date_of_birth AS "dateOfBirth", st.gender, p.code AS program, CASE WHEN se.is_current THEN s.term_no::text END AS term, CASE WHEN se.is_current THEN s.name END AS section, st.roll_no AS "rollNo", st.admission_date AS "admissionDate", st.email, st.phone, st.address, st.guardian_name AS "guardianName", st.guardian_phone AS "guardianPhone", st.guardian_email AS "guardianEmail", st.guardian_relationship AS "guardianRelationship"
      FROM acad_students st JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_sessions se ON se.id = s.session_id LEFT JOIN student_identities i ON i.id = st.identity_id WHERE st.institution_id = $1 AND st.status = 'ACTIVE' ORDER BY st.student_no`,
    fields: [
      { key: "studentNo", label: "Student ID", sample: "", names: ["id", "student no", "registration"], note: "Leave empty to have one made" }, { key: "fullName", label: "Full name", required: true, sample: "Rina Akter", names: ["name", "student name"] }, { key: "nameBn", label: "Name in Bangla", sample: "রিনা আক্তার", names: ["bangla name"] },
      { key: "dateOfBirth", label: "Date of birth", type: "date", sample: "2010-05-21", names: ["dob", "birth date"] }, { key: "gender", label: "Gender", options: ["MALE", "FEMALE", "OTHER"], sample: "FEMALE", names: ["sex"] },
      { key: "program", label: "Program code", required: true, sample: "BSC", names: ["program", "class"] }, { key: "term", label: "Term", type: "number", sample: "1", names: ["semester", "year"], note: "Only used to find the section" }, { key: "section", label: "Section", sample: "A", note: "In the current session" }, { key: "rollNo", label: "Roll", sample: "12", names: ["roll number", "roll no"] },
      { key: "admissionDate", label: "Admission date", type: "date", sample: "2026-01-10", createOnly: true }, ...CONTACT, { key: "address", label: "Address", sample: "Mirpur, Dhaka" },
      { key: "guardianName", label: "Guardian name", sample: "Karim Uddin", names: ["father name", "guardian"] }, { key: "guardianPhone", label: "Guardian phone", sample: "01811000000" }, { key: "guardianEmail", label: "Guardian email", sample: "" }, { key: "guardianRelationship", label: "Guardian relationship", sample: "Father", names: ["relationship"] },
    ],
    body: (values, look, problems) => {
      const body: any = given(values, ["fullName", "nameBn", "dateOfBirth", "gender", "rollNo", "email", "phone", "address", "admissionDate"]);
      if (values.studentNo) body.studentNo = values.studentNo;
      const guardian = { name: values.guardianName, phone: values.guardianPhone, email: values.guardianEmail, relationship: values.guardianRelationship };
      if (Object.values(guardian).some((value) => value !== undefined)) body.guardian = guardian;
      if (values.program) {
        body.programId = look.program.get(norm(values.program));
        if (!body.programId) problems.push(`There is no program "${values.program}".`);
      }
      if (values.section) {
        if (!values.program || !values.term) problems.push("A section needs the program code and the term too.");
        else {
          body.sectionId = look.section.get(`${norm(values.program)}|${Number(values.term)}|${norm(values.section)}`);
          if (!body.sectionId) problems.push(`${values.program}, term ${values.term} has no section "${values.section}" in the current session.`);
        }
      }
      return body;
    },
    create: (actor, body) => studentsService.create(actor, body), update: (actor, id, body) => studentsService.update(actor, id, body),
  },
  {
    key: "teachers", label: "Teachers", module: "teacher", id: "employeeNo",
    existing: "SELECT LOWER(employee_no) AS k, id FROM acad_teachers WHERE institution_id = $1",
    current: `SELECT t.employee_no AS "employeeNo", t.full_name AS "fullName", d.code AS department, t.designation, t.qualification, t.joined_on AS "joinedOn", t.email, t.phone, t.status FROM acad_teachers t LEFT JOIN acad_departments d ON d.id = t.department_id WHERE t.institution_id = $1 ORDER BY t.employee_no`,
    fields: [{ key: "employeeNo", label: "Employee number", required: true, sample: "T-101", names: ["employee no", "teacher id", "id"] }, { key: "fullName", label: "Full name", required: true, sample: "Nusrat Jahan", names: ["name", "teacher name"] }, { key: "department", label: "Department code", sample: "CSE", names: ["department"] }, { key: "designation", label: "Post", sample: "Lecturer", names: ["designation"] }, { key: "qualification", label: "Qualification", sample: "MSc" }, { key: "joinedOn", label: "Joined on", type: "date", sample: "2020-07-01", names: ["joining date"] }, ...CONTACT, STATE],
    body: (values, look, problems) => ({ ...given(values, ["employeeNo", "fullName", "designation", "qualification", "joinedOn", "email", "phone", "status"]), ...(values.department === undefined ? {} : { departmentId: department(values, look, problems) }) }),
    create: (actor, body) => teachersService.create(actor, body), update: (actor, id, body) => teachersService.update(actor, id, body),
  },
  {
    key: "staff", label: "Staff", module: "hr", id: "employeeNo",
    existing: "SELECT LOWER(employee_no) AS k, id FROM hr_staff WHERE institution_id = $1",
    current: `SELECT employee_no AS "employeeNo", full_name AS "fullName", department, designation, joined_on AS "joinedOn", email, phone, status FROM hr_staff WHERE institution_id = $1 ORDER BY employee_no`,
    fields: [{ key: "employeeNo", label: "Employee number", required: true, sample: "S-11", names: ["employee no", "id"] }, { key: "fullName", label: "Full name", required: true, sample: "Kamal Hossain", names: ["name"] }, { key: "department", label: "Department", sample: "Accounts", names: ["office"] }, { key: "designation", label: "Post", sample: "Clerk", names: ["designation"] }, { key: "joinedOn", label: "Joined on", type: "date", sample: "2021-03-15", names: ["joining date"] }, ...CONTACT, STATE],
    body: (values) => given(values, ["employeeNo", "fullName", "department", "designation", "joinedOn", "email", "phone", "status"]),
    create: (actor, body) => employeesService.createStaff(actor, body), update: (actor, id, body) => employeesService.updateStaff(actor, id, body),
  },
  {
    key: "courses", label: "Courses", module: "institution", id: "code",
    existing: "SELECT LOWER(code) AS k, id FROM acad_courses WHERE institution_id = $1",
    current: `SELECT c.code, c.title, d.code AS department, c.credits::text AS credits, c.course_type AS "courseType", c.status FROM acad_courses c JOIN acad_departments d ON d.id = c.department_id WHERE c.institution_id = $1 ORDER BY c.code`,
    fields: [{ key: "code", label: "Course code", required: true, sample: "CSE101", names: ["code"] }, { key: "title", label: "Title", required: true, sample: "Structured Programming", names: ["course title", "name", "course name"] }, { key: "department", label: "Department code", required: true, sample: "CSE", names: ["department"] }, { key: "credits", label: "Credits", required: true, type: "number", sample: "3", names: ["credit"] }, { key: "courseType", label: "Type", sample: "THEORY", names: ["course type"] }, { key: "status", label: "Status", options: ["ACTIVE", "INACTIVE"], sample: "ACTIVE", updateOnly: true }],
    body: (values, look, problems) => ({ ...given(values, ["code", "title", "credits", "courseType", "status"]), ...(values.department === undefined ? {} : { departmentId: department(values, look, problems) }) }),
    create: (actor, body) => structureService.create(actor, "courses", body), update: (actor, id, body) => structureService.update(actor, "courses", id, body),
  },
];

const kindOf = (key: unknown): Kind => KINDS.find((item) => item.key === key) || fail(400, "Choose what the file holds.");
const allowed = (actor: Actor, kind: Kind, mode: Mode) => {
  // Courses belong to the academic structure, which the institution module guards.
  const key = `${kind.module}.${mode === "CREATE" ? "create" : "update"}`;
  if (!actor.permissions.includes(key)) fail(403, `You do not have permission to ${mode === "CREATE" ? "add" : "change"} ${kind.label.toLowerCase()}.`);
};
const fieldsFor = (kind: Kind, mode: Mode) => kind.fields.filter((field) => (mode === "CREATE" ? !field.updateOnly : !field.createOnly));
const lookups = async (institutionId: string, kind: Kind): Promise<Lookups> => {
  const q = async (sql: string) => (await postgresService.query(sql, [institutionId])).rows;
  const [departments, programs, sections, existing] = await Promise.all([
    q("SELECT id, code, name FROM acad_departments WHERE institution_id = $1"), q("SELECT id, code, name FROM acad_programs WHERE institution_id = $1"),
    q("SELECT s.id, s.name, s.term_no, p.code, p.name AS program FROM acad_sections s JOIN acad_programs p ON p.id = s.program_id JOIN acad_sessions se ON se.id = s.session_id WHERE s.institution_id = $1 AND se.is_current"), q(kind.existing),
  ]);
  const both = (rows: any[]) => new Map<string, string>(rows.flatMap((row) => [[norm(row.name), row.id], [norm(row.code), row.id]] as [string, string][]));
  return { department: both(departments), program: both(programs), section: new Map(sections.flatMap((row: any) => [[`${norm(row.code)}|${row.term_no}|${norm(row.name)}`, row.id], [`${norm(row.program)}|${row.term_no}|${norm(row.name)}`, row.id]] as [string, string][])), existing: new Map(existing.map((row: any) => [row.k, row.id])) };
};

// One row of the sheet: its values in order, and what is wrong with it.
const checkRow = (kind: Kind, mode: Mode, look: Lookups, raw: Values, seen: Set<string>) => {
  const problems: string[] = [], values: Values = {};
  for (const field of fieldsFor(kind, mode)) {
    let value = raw[field.key];
    if (value === undefined || value === "") {
      if (mode === "CREATE" && field.required) problems.push(`${field.label} is missing.`);
      continue;
    }
    if (field.type === "date") {
      const day = readDate(value);
      if (!day) problems.push(`${field.label} "${value}" is not a date. Write it like 2026-12-31 or 31/12/2026.`);
      value = day || value;
    } else if (field.type === "number" && !Number.isFinite(Number(value))) problems.push(`${field.label} "${value}" is not a number.`);
    else if (field.options) {
      const upper = value.toUpperCase().replace(/[ -]/g, "_"), match = field.options.find((item) => item === upper || (upper.length === 1 && item[0] === upper));
      if (!match) problems.push(`${field.label} must be one of ${field.options.join(", ")}.`);
      value = match || value;
    }
    values[field.key] = value;
  }
  const label = kind.fields.find((field) => field.key === kind.id)!.label, id = (values[kind.id] || "").toLowerCase();
  if (mode === "UPDATE" && !id) problems.push(`${label} is missing, so the record cannot be found.`);
  if (mode === "UPDATE" && id && !look.existing.has(id)) problems.push(`There is no record with ${label.toLowerCase()} ${values[kind.id]}.`);
  if (mode === "CREATE" && id && look.existing.has(id)) problems.push(`${label} ${values[kind.id]} already exists. Use "Change records" for it.`);
  if (id && seen.has(id)) problems.push(`${label} ${values[kind.id]} is in the file twice.`);
  if (id) seen.add(id);
  const body = kind.body(values, look, problems);
  if (mode === "UPDATE" && id && !problems.length && Object.keys(values).length < 2) problems.push("Nothing to change in this row.");
  return { values, problems, body };
};

const jobFromRow = (row: any, whole: boolean) => {
  const results: any[] = row.results;
  const stale = row.state === "RUNNING" && Date.now() - new Date(row.updated_at).getTime() > STALE_SECONDS * 1000;
  return {
    id: row.id, kind: row.kind, label: KINDS.find((item) => item.key === row.kind)?.label || row.kind, mode: row.mode, fileName: row.file_name, state: stale ? "STOPPED" : row.state, by: row.created_by, createdAt: toIso(row.created_at), finishedAt: toIso(row.finished_at),
    total: row.total, ready: row.ready, done: results.filter((item) => item?.ok).length, failed: results.filter((item) => item && !item.ok).length,
    ...(whole ? { columns: row.columns, rows: (row.rows as any[]).slice(0, 500).map((item, index) => ({ ...item, result: results[index] || null })), shown: Math.min(500, row.rows.length) } : {}),
  };
};
const running = new Set<string>();

export const importsService = {
  kinds(actor: Actor) {
    const can = (kind: Kind, action: string) => actor.permissions.includes(`${kind.module}.${action}`);
    return KINDS.filter((kind) => can(kind, "create") || can(kind, "update")).map((kind) => ({ key: kind.key, label: kind.label, idLabel: kind.fields.find((field) => field.key === kind.id)!.label, canCreate: can(kind, "create"), canUpdate: can(kind, "update"), fields: kind.fields.map(({ names, ...field }) => field) }));
  },

  // An empty sheet with one example, or the present records to be changed and sent back.
  async template(actor: Actor, kindKey: string, modeValue: string, formatValue: string) {
    const kind = kindOf(kindKey), mode = oneOf(modeValue, "Kind of work", ["CREATE", "UPDATE"] as const, "CREATE"), format = oneOf(formatValue, "File", ["xlsx", "csv"] as const, "xlsx");
    allowed(actor, kind, mode);
    const fields = fieldsFor(kind, mode), columns = fields.map((field) => ({ label: field.label, type: field.type === "date" ? "date" : "text" }));
    const rows = mode === "CREATE" ? [fields.map((field) => field.sample)] : (await postgresService.query(kind.current, [actor.institutionId])).rows.map((row: any) => fields.map((field) => row[field.key] ?? ""));
    if (mode === "UPDATE") await audit(postgresService, actor, "import.download", "import", kind.key, `Downloaded ${rows.length} ${kind.label.toLowerCase()} to change them in a sheet.`);
    return { fileName: `${kind.key}-${mode === "CREATE" ? "template" : todayBd()}.${format}`, mimeType: format === "csv" ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", content: format === "csv" ? writeCsv(columns, rows) : writeXlsx(kind.label, columns, rows), download: true };
  },

  async check(actor: Actor, query: { kind: string; mode: string }, file: unknown, fileName: unknown) {
    const kind = kindOf(query.kind), mode = oneOf(query.mode, "Kind of work", ["CREATE", "UPDATE"] as const, "CREATE");
    allowed(actor, kind, mode);
    if (!Buffer.isBuffer(file)) return fail(400, "Choose a file.");
    const [header, ...lines] = readTable(file);
    if (!header || !lines.length) fail(400, "The file has no rows under its first line. The first line must hold the names of the columns.");
    if (lines.length > MAX_IMPORT) fail(413, `One file may have at most ${MAX_IMPORT} rows. Split it.`);
    const fields = fieldsFor(kind, mode), taken = new Set<string>();
    const columns = header.map((title) => {
      const field = fields.find((item) => !taken.has(item.key) && [item.label, item.key, ...(item.names || [])].some((name) => norm(name) === norm(title)));
      if (field) taken.add(field.key);
      return { title: title.slice(0, 80), field: field?.key || null, label: field?.label || null };
    });
    const missing = fields.filter((field) => (mode === "CREATE" ? field.required : field.key === kind.id) && !taken.has(field.key));
    if (missing.length) fail(400, `The file has no column for ${missing.map((field) => `"${field.label}"`).join(", ")}. Download the template to see the names.`);
    const look = await lookups(actor.institutionId, kind), seen = new Set<string>();
    const rows = lines.map((line, index) => {
      const raw: Values = {};
      columns.forEach((column, at) => { if (column.field) raw[column.field] = (line[at] || "").slice(0, 1000); });
      const { values, problems } = checkRow(kind, mode, look, raw, seen);
      return { line: index + 2, values, problems };
    });
    const id = newId();
    let name = "file";
    try { name = decodeURIComponent(String(fileName || "file")).slice(0, 200); } catch { /* an odd name is not a reason to stop */ }
    await postgresService.query("INSERT INTO imp_jobs (id, institution_id, kind, mode, file_name, columns, rows, total, ready, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
      [id, actor.institutionId, kind.key, mode, name, JSON.stringify(columns), JSON.stringify(rows), rows.length, rows.filter((row) => !row.problems.length).length, actor.email]);
    return this.get(actor, id);
  },

  async row(actor: Actor, id: string) {
    const { rows: [row] } = await postgresService.query("SELECT * FROM imp_jobs WHERE institution_id = $1 AND id = $2", [actor.institutionId, id]);
    return row || fail(404, "Import not found.");
  },
  async get(actor: Actor, id: string) {
    const row = await this.row(actor, id);
    allowed(actor, kindOf(row.kind), row.mode);
    return jobFromRow(row, true);
  },
  async list(actor: Actor) {
    const visible = this.kinds(actor).map((kind) => kind.key);
    const { rows } = await postgresService.query("SELECT id, kind, mode, file_name, state, created_by, created_at, finished_at, updated_at, total, ready, results FROM imp_jobs WHERE institution_id = $1 AND state <> 'CHECKED' AND kind = ANY($2) ORDER BY created_at DESC LIMIT 50", [actor.institutionId, visible]);
    return rows.map((row: any) => jobFromRow(row, false));
  },

  // Carries out the good rows in the background; the page asks how far it is.
  async start(actor: Actor, id: string) {
    const row = await this.row(actor, id), kind = kindOf(row.kind);
    allowed(actor, kind, row.mode);
    const state = jobFromRow(row, false).state;
    if (state === "DONE" || state === "RUNNING") fail(409, state === "DONE" ? "This import is already done." : "This import is running.");
    if (!row.ready) fail(409, "No row can be taken in. Correct the file and send it again.");
    const { rowCount } = await postgresService.query("UPDATE imp_jobs SET state = 'RUNNING', updated_at = NOW() WHERE id = $1 AND (state = 'CHECKED' OR updated_at = $2)", [id, row.updated_at]);
    if (!rowCount) fail(409, "This import is running.");
    await audit(postgresService, actor, "import.start", "import", id, `${row.mode === "CREATE" ? "Adds" : "Changes"} up to ${row.ready} ${kind.label.toLowerCase()} from ${row.file_name}.`);
    if (!running.has(id)) {
      running.add(id);
      this.work(actor, row, kind).catch((err: any) => console.error("[Import]", err?.message)).finally(() => running.delete(id));
    }
    return this.get(actor, id);
  },

  async work(actor: Actor, row: any, kind: Kind) {
    const results: any[] = row.results, look = await lookups(actor.institutionId, kind);
    const save = () => postgresService.query("UPDATE imp_jobs SET results = $2, updated_at = NOW() WHERE id = $1", [row.id, JSON.stringify(results)]);
    for (const [index, item] of (row.rows as any[]).entries()) {
      if (results[index] || item.problems.length) { results[index] = results[index] || null; continue; }
      try {
        const body = kind.body(item.values, look, []), key = (item.values[kind.id] || "").toLowerCase();
        const made: any = row.mode === "CREATE" ? await kind.create(actor, body) : await kind.update(actor, look.existing.get(key) as string, body);
        results[index] = { ok: true, text: made?.studentNo || made?.employeeNo || made?.code || "" };
      } catch (err: any) {
        // Only messages meant for people are kept; anything else is a fault of the system.
        const status = err?.status || err?.statusCode;
        if (!status || status >= 500) console.error("[Import]", err?.message);
        results[index] = { ok: false, text: status && status < 500 ? String(err.message).slice(0, 300) : "This row could not be saved because of a fault in the system." };
      }
      if (index % 20 === 19) await save();
    }
    await save();
    await postgresService.query("UPDATE imp_jobs SET state = 'DONE', finished_at = NOW(), updated_at = NOW() WHERE id = $1", [row.id]);
    await audit(postgresService, actor, "import.done", "import", row.id, `${results.filter((item) => item?.ok).length} ${kind.label.toLowerCase()} saved, ${results.filter((item) => item && !item.ok).length} refused.`);
  },

  // The rows that were not taken in, with the reason, ready to correct and send again.
  async leftovers(actor: Actor, id: string) {
    const row = await this.row(actor, id), kind = kindOf(row.kind);
    allowed(actor, kind, row.mode);
    const fields = fieldsFor(kind, row.mode).filter((field) => row.columns.some((column: any) => column.field === field.key));
    const rows = (row.rows as any[]).map((item, index) => ({ item, result: row.results[index] })).filter(({ item, result }) => item.problems.length || (result && !result.ok))
      .map(({ item, result }) => [...fields.map((field) => item.values[field.key] ?? ""), [...item.problems, result?.text].filter(Boolean).join(" ")]);
    return { fileName: `${kind.key}-to-correct.xlsx`, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", content: writeXlsx("To correct", [...fields.map((field) => ({ label: field.label, type: field.type === "date" ? "date" : "text" })), { label: "What is wrong" }], rows), download: true };
  },
};
