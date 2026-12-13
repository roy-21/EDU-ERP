import { randomInt } from "crypto";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { formsService, FormField, validateAnswers } from "../forms/forms.service";
import { HostelError, newId, toIso } from "../hostel/hostel.common";
import { cleanFileName, detectMimeType } from "../hostel/hostel-documents.repository";
import { Actor, audit } from "../identity/identity.service";
import { date, email, fail, inTx, oneOf, phone, text } from "./academics.common";

// The national student registry: one lifelong identity per person, shared by every institution.
// acad_students is that person's enrollment at one institution; personal details live here and
// are copied onto the enrollment so hostel, finance and the portal keep reading them as before.

type Db = PoolClient | typeof postgresService;

const failWith = (status: number, message: string, details: unknown): never => {
  const err = new HostelError(status, message);
  (err as any).details = details;
  throw err;
};

// ---- Permanent Student ID -------------------------------------------------------------
// BD-<year of first admission>-XXXX-XXXC: seven random characters and a check character, from an
// alphabet without I, L, O and U so it reads and types without mix-ups. The check character
// (Luhn mod 32) catches a mistyped character and most swapped pairs.

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const checkCharacter = (payload: string) => {
  let factor = 2;
  let sum = 0;
  for (let i = payload.length - 1; i >= 0; i -= 1) {
    let addend = factor * ALPHABET.indexOf(payload[i]);
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / 32) + (addend % 32);
    sum += addend;
  }
  return ALPHABET[(32 - (sum % 32)) % 32];
};

export const newStudentUid = (year: number) => {
  const body = Array.from({ length: 7 }, () => ALPHABET[randomInt(32)]).join("");
  return `BD-${year}-${body.slice(0, 4)}-${body.slice(4)}${checkCharacter(`${year}${body}`)}`;
};

// Accepts what people type: lower case, spaces, and O/I/L for 0/1.
export const normalizeStudentUid = (value: unknown): string | null => {
  const raw = String(value || "").toUpperCase().replace(/\s+/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  const match = /^BD-?(\d{4})-?([0-9A-HJKMNP-TV-Z]{4})-?([0-9A-HJKMNP-TV-Z]{4})$/.exec(raw);
  if (!match) return null;
  const [, year, first, second] = match;
  if (checkCharacter(`${year}${first}${second.slice(0, 3)}`) !== second[3]) return null;
  return `BD-${year}-${first}-${second}`;
};

// ---- Admission form settings ------------------------------------------------------------

export const FIELD_MODES = ["REQUIRED", "OPTIONAL", "HIDDEN"] as const;
type Mode = (typeof FIELD_MODES)[number];

// Full name (English) and program are always asked. Fields with a document are uploads.
export const ADMISSION_FIELDS: { key: string; label: string; group: string; document?: string; sensitive?: boolean }[] = [
  { key: "nameBn", label: "Name in Bangla", group: "Personal" },
  { key: "dateOfBirth", label: "Date of birth", group: "Personal" },
  { key: "gender", label: "Gender", group: "Personal" },
  { key: "birthRegNo", label: "Birth registration number", group: "Personal", sensitive: true },
  { key: "nid", label: "National ID (NID)", group: "Personal", sensitive: true },
  { key: "photo", label: "Student photograph", group: "Personal", document: "STUDENT_PHOTO" },
  { key: "bloodGroup", label: "Blood group", group: "Personal" },
  { key: "nationality", label: "Nationality", group: "Personal" },
  { key: "religion", label: "Religion", group: "Personal" },
  { key: "presentAddress", label: "Present address", group: "Personal" },
  { key: "permanentAddress", label: "Permanent address", group: "Personal" },
  { key: "phone", label: "Phone", group: "Personal" },
  { key: "email", label: "Email", group: "Personal" },
  { key: "fatherName", label: "Father's full name", group: "Parents" },
  { key: "fatherNid", label: "Father's NID", group: "Parents", sensitive: true },
  { key: "fatherOccupation", label: "Father's occupation", group: "Parents" },
  { key: "fatherPhone", label: "Father's contact number", group: "Parents" },
  { key: "fatherPhoto", label: "Father's photograph", group: "Parents", document: "FATHER_PHOTO" },
  { key: "motherName", label: "Mother's full name", group: "Parents" },
  { key: "motherNid", label: "Mother's NID", group: "Parents", sensitive: true },
  { key: "motherOccupation", label: "Mother's occupation", group: "Parents" },
  { key: "motherPhone", label: "Mother's contact number", group: "Parents" },
  { key: "motherPhoto", label: "Mother's photograph", group: "Parents", document: "MOTHER_PHOTO" },
  { key: "guardian", label: "Guardian (name and phone)", group: "Parents" },
  { key: "rollNo", label: "Roll number", group: "Admission" },
  { key: "previousEducation", label: "Previous education", group: "Admission" },
  { key: "birthCertificate", label: "Birth certificate (copy)", group: "Admission", document: "BIRTH_CERTIFICATE" },
  { key: "previousCertificate", label: "Previous certificate or transcript", group: "Admission", document: "PREVIOUS_CERTIFICATE" },
  { key: "emergencyContact", label: "Emergency contact", group: "Additional" },
  { key: "medicalNotes", label: "Medical information", group: "Additional", sensitive: true },
  { key: "specialNeeds", label: "Special educational needs", group: "Additional", sensitive: true },
];

export const DOCUMENT_TYPES: Record<string, { label: string; photo?: boolean; sensitive?: boolean }> = {
  STUDENT_PHOTO: { label: "Student photograph", photo: true },
  FATHER_PHOTO: { label: "Father's photograph", photo: true },
  MOTHER_PHOTO: { label: "Mother's photograph", photo: true },
  BIRTH_CERTIFICATE: { label: "Birth certificate", sensitive: true },
  NID_COPY: { label: "NID copy", sensitive: true },
  PREVIOUS_CERTIFICATE: { label: "Previous certificate or transcript", sensitive: true },
  OTHER: { label: "Other admission document", sensitive: true },
  TRANSFER_CERTIFICATE: { label: "Transfer certificate" },
};

const ADMISSION_FORM_SLUG = "student-admission";

export const admissionSettingsService = {
  async modes(institutionId: string, db: Db = postgresService): Promise<Record<string, Mode>> {
    const { rows } = await db.query("SELECT fields FROM student_admission_settings WHERE institution_id = $1", [institutionId]);
    const saved = rows[0]?.fields || {};
    return Object.fromEntries(ADMISSION_FIELDS.map((field) => [field.key, (FIELD_MODES as readonly string[]).includes(saved[field.key]) ? saved[field.key] : "OPTIONAL"]));
  },

  // The institution's own extra fields, as published; null when it has none.
  async customForm(institutionId: string, db: Db = postgresService): Promise<{ formId: string; version: number; fields: FormField[] } | null> {
    const { rows } = await db.query(
      `SELECT f.id, f.published_version, v.fields FROM student_admission_settings s
       JOIN erp_forms f ON f.id = s.custom_form_id AND f.status = 'PUBLISHED'
       JOIN erp_form_versions v ON v.form_id = f.id AND v.version = f.published_version
       WHERE s.institution_id = $1`,
      [institutionId]
    );
    if (!rows[0] || !Array.isArray(rows[0].fields) || rows[0].fields.length === 0) return null;
    return { formId: rows[0].id, version: rows[0].published_version, fields: rows[0].fields };
  },

  async get(institutionId: string) {
    const [modes, custom] = await Promise.all([this.modes(institutionId), this.customForm(institutionId)]);
    return {
      fields: ADMISSION_FIELDS.map((field) => ({ ...field, mode: modes[field.key] })),
      alwaysRequired: ["Full name (English)", "Program"],
      customFields: custom?.fields || [],
      documentTypes: Object.entries(DOCUMENT_TYPES).map(([type, item]) => ({ type, ...item })),
    };
  },

  async save(actor: Actor, body: any) {
    const input = body?.fields && typeof body.fields === "object" ? body.fields : {};
    const current = await this.modes(actor.institutionId);
    const fields: Record<string, Mode> = {};
    for (const field of ADMISSION_FIELDS) fields[field.key] = oneOf(input[field.key], field.label, FIELD_MODES, current[field.key]);
    if (fields.birthRegNo === "HIDDEN" && fields.nid === "HIDDEN") fail(400, "Ask for at least one of the birth registration number and the NID: a student is verified by one of them.");

    let formId: string | null = null;
    const { rows } = await postgresService.query("SELECT custom_form_id FROM student_admission_settings WHERE institution_id = $1", [actor.institutionId]);
    formId = rows[0]?.custom_form_id || null;
    if (Array.isArray(body?.customFields) && body.customFields.length === 0) {
      // No extra fields: the form is detached (and kept, so earlier answers still have their questions).
      formId = null;
    } else if (Array.isArray(body?.customFields)) {
      // Saving the extra fields publishes them at once: admission uses the published version.
      if (formId) {
        await formsService.update(actor, formId, { fields: body.customFields, publish: true });
      } else {
        const existing = await postgresService.query("SELECT id FROM erp_forms WHERE institution_id = $1 AND slug = $2", [actor.institutionId, ADMISSION_FORM_SLUG]);
        const form = existing.rows[0]
          ? await formsService.update(actor, existing.rows[0].id, { fields: body.customFields, publish: true })
          : await formsService.create(actor, {
            title: "Student admission: extra fields", slug: ADMISSION_FORM_SLUG, purpose: "STUDENT_ADMISSION",
            description: "Fields this institution adds to the student admission form.", fields: body.customFields, publish: true,
          });
        formId = form.id;
      }
    }
    await inTx(async (tx) => {
      await tx.query(
        `INSERT INTO student_admission_settings (institution_id, fields, custom_form_id, updated_by, updated_at) VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (institution_id) DO UPDATE SET fields = EXCLUDED.fields, custom_form_id = EXCLUDED.custom_form_id, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [actor.institutionId, JSON.stringify(fields), formId, actor.email]
      );
      const required = ADMISSION_FIELDS.filter((field) => fields[field.key] === "REQUIRED").map((field) => field.label);
      await audit(tx, actor, "Updated", "Admission form", actor.institutionId, `Admission form saved. Required: ${required.join(", ") || "only name and program"}.`);
    });
    return this.get(actor.institutionId);
  },
};

// ---- Identity values ----------------------------------------------------------------------

const BLOOD_GROUPS = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
const GENDERS = ["", "MALE", "FEMALE", "OTHER"] as const;

const digits = (value: unknown, label: string, pattern: RegExp, hint: string): string | null => {
  const raw = text(value, label, 30).replace(/[\s-]/g, "");
  if (!raw) return null;
  if (!pattern.test(raw)) fail(400, `${label} ${hint}`);
  return raw;
};
const birthRegNo = (value: unknown) => digits(value, "Birth registration number", /^\d{17}$/, "must be the 17 digits on the birth certificate.");
const nidNo = (value: unknown, label = "NID") => digits(value, label, /^(\d{10}|\d{13}|\d{17})$/, "must have 10, 13 or 17 digits.");

const parent = (value: any, who: string) => ({
  name: text(value?.name, `${who}'s name`, 150),
  nid: nidNo(value?.nid, `${who}'s NID`) || "",
  occupation: text(value?.occupation, `${who}'s occupation`, 100),
  phone: phone(value?.phone, `${who}'s phone`) || "",
});

const emergency = (value: any) => ({
  name: text(value?.name, "Emergency contact name", 150),
  relationship: text(value?.relationship, "Emergency contact relationship", 50),
  phone: phone(value?.phone, "Emergency contact phone") || "",
});

export const previousEducation = (value: unknown) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 10) fail(400, "Previous education must be a list of up to 10 entries.");
  return (value as any[]).map((item, index) => ({
    institution: text(item?.institution, `Previous institution ${index + 1}`, 200, true),
    className: text(item?.className, `Class of previous institution ${index + 1}`, 60),
    year: text(item?.year, `Year of previous institution ${index + 1}`, 20),
    result: text(item?.result, `Result at previous institution ${index + 1}`, 60),
  }));
};

type IdentityValues = {
  name_en: string; name_bn: string; date_of_birth: string | null; gender: string; birth_reg_no: string | null; nid: string | null;
  blood_group: string; nationality: string; religion: string; present_address: string; permanent_address: string;
  phone: string | null; email: string | null; father: any; mother: any; emergency_contact: any; medical_notes: string; special_needs: string;
};

const SENSITIVE_COLUMNS: { key: string; column: keyof IdentityValues | "father.nid" | "mother.nid"; label: string }[] = [
  { key: "birthRegNo", column: "birth_reg_no", label: "Birth registration number" },
  { key: "nid", column: "nid", label: "NID" },
  { key: "fatherNid", column: "father.nid", label: "Father's NID" },
  { key: "motherNid", column: "mother.nid", label: "Mother's NID" },
  { key: "medicalNotes", column: "medical_notes", label: "Medical information" },
  { key: "specialNeeds", column: "special_needs", label: "Special educational needs" },
];

// The admission body merged over the current identity. A key that is not sent keeps its value.
// Without permission to see sensitive details, a sensitive value can be entered but not changed.
const identityValues = (body: any, current: any | null, canSeeSensitive: boolean): IdentityValues => {
  const pick = <T>(key: string, fallback: T, parse: (value: unknown) => T): T => (body?.[key] === undefined ? fallback : parse(body[key]));
  const values: IdentityValues = {
    name_en: pick("fullName", current?.name_en, (v) => text(v, "Full name", 150, true)),
    name_bn: pick("nameBn", current?.name_bn ?? "", (v) => text(v, "Name in Bangla", 150)),
    date_of_birth: pick("dateOfBirth", current?.date_of_birth ?? null, (v) => date(v, "Date of birth")),
    gender: pick("gender", current?.gender ?? "", (v) => oneOf(v ?? "", "Gender", GENDERS)),
    birth_reg_no: pick("birthRegNo", current?.birth_reg_no ?? null, birthRegNo),
    nid: pick("nid", current?.nid ?? null, (v) => nidNo(v)),
    blood_group: pick("bloodGroup", current?.blood_group ?? "", (v) => oneOf(v ?? "", "Blood group", BLOOD_GROUPS)),
    nationality: pick("nationality", current?.nationality ?? "", (v) => text(v, "Nationality", 60)),
    religion: pick("religion", current?.religion ?? "", (v) => text(v, "Religion", 40)),
    present_address: pick("address", current?.present_address ?? "", (v) => text(v, "Present address", 500)),
    permanent_address: pick("permanentAddress", current?.permanent_address ?? "", (v) => text(v, "Permanent address", 500)),
    phone: pick("phone", current?.phone ?? null, (v) => phone(v)),
    email: pick("email", current?.email ?? null, (v) => email(v)),
    father: body?.father === undefined ? current?.father || {} : parent({ ...(current?.father || {}), ...body.father }, "Father"),
    mother: body?.mother === undefined ? current?.mother || {} : parent({ ...(current?.mother || {}), ...body.mother }, "Mother"),
    emergency_contact: body?.emergencyContact === undefined ? current?.emergency_contact || {} : emergency(body.emergencyContact),
    medical_notes: pick("medicalNotes", current?.medical_notes ?? "", (v) => text(v, "Medical information", 2000)),
    special_needs: pick("specialNeeds", current?.special_needs ?? "", (v) => text(v, "Special educational needs", 2000)),
  };
  if (current && !canSeeSensitive) {
    const read = (source: any, column: string) => (column.includes(".") ? source?.[column.split(".")[0]]?.nid || "" : source?.[column] || "");
    for (const item of SENSITIVE_COLUMNS) {
      const before = read(current, item.column);
      const after = read(values, item.column);
      if (before && after !== before) fail(403, `${item.label} is already recorded. Changing it needs permission to see sensitive details.`);
    }
  }
  return values;
};

// What a required field holds, for the required-field check and for verification.
const filled = (key: string, v: IdentityValues, enrollment: { rollNo?: string; previousEducation?: any[]; guardian?: any }) => {
  switch (key) {
    case "nameBn": return Boolean(v.name_bn);
    case "dateOfBirth": return Boolean(v.date_of_birth);
    case "gender": return Boolean(v.gender);
    case "birthRegNo": return Boolean(v.birth_reg_no);
    case "nid": return Boolean(v.nid);
    case "bloodGroup": return Boolean(v.blood_group);
    case "nationality": return Boolean(v.nationality);
    case "religion": return Boolean(v.religion);
    case "presentAddress": return Boolean(v.present_address);
    case "permanentAddress": return Boolean(v.permanent_address);
    case "phone": return Boolean(v.phone);
    case "email": return Boolean(v.email);
    case "fatherName": return Boolean(v.father?.name);
    case "fatherNid": return Boolean(v.father?.nid);
    case "fatherOccupation": return Boolean(v.father?.occupation);
    case "fatherPhone": return Boolean(v.father?.phone);
    case "motherName": return Boolean(v.mother?.name);
    case "motherNid": return Boolean(v.mother?.nid);
    case "motherOccupation": return Boolean(v.mother?.occupation);
    case "motherPhone": return Boolean(v.mother?.phone);
    case "guardian": return Boolean(enrollment.guardian?.name && enrollment.guardian?.phone);
    case "rollNo": return Boolean(enrollment.rollNo);
    case "previousEducation": return (enrollment.previousEducation || []).length > 0;
    case "emergencyContact": return Boolean(v.emergency_contact?.name && v.emergency_contact?.phone);
    case "medicalNotes": return Boolean(v.medical_notes);
    case "specialNeeds": return Boolean(v.special_needs);
    default: return true;
  }
};

// Required fields that are typed in; only the ones being sent are checked when editing, so an
// edit is never blocked by a field the institution made required later.
export const checkRequired = (modes: Record<string, Mode>, v: IdentityValues, enrollment: any, sentKeys: Set<string> | null) => {
  const keyInBody: Record<string, string> = {
    fatherName: "father", fatherNid: "father", fatherOccupation: "father", fatherPhone: "father",
    motherName: "mother", motherNid: "mother", motherOccupation: "mother", motherPhone: "mother",
    presentAddress: "address", emergencyContact: "emergencyContact",
  };
  const missing = ADMISSION_FIELDS.filter((field) => !field.document && modes[field.key] === "REQUIRED"
    && (!sentKeys || sentKeys.has(keyInBody[field.key] || field.key)) && !filled(field.key, v, enrollment));
  if (missing.length) fail(400, `${missing.map((field) => field.label).join(", ")} ${missing.length === 1 ? "is" : "are"} required.`);
};

// ---- Duplicate detection --------------------------------------------------------------------

const nameKey = (name: string) =>
  String(name || "").toLowerCase().replace(/\b(mohammad|mohammed|muhammad|mohd|md)\b\.?/g, "md").replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/ee/g, "i").replace(/oo/g, "u").replace(/(\p{L})\1+/gu, "$1")
    .split(/\s+/).filter(Boolean).sort().join(" ");

const bigrams = (value: string) => {
  const result: string[] = [];
  for (let i = 0; i < value.length - 1; i += 1) result.push(value.slice(i, i + 2));
  return result;
};

export const nameSimilarity = (a: string, b: string) => {
  const [x, y] = [nameKey(a), nameKey(b)];
  if (!x || !y) return 0;
  if (x === y) return 1;
  const left = bigrams(x);
  const right = bigrams(y);
  let common = 0;
  const pool = [...right];
  for (const gram of left) {
    const at = pool.indexOf(gram);
    if (at >= 0) { common += 1; pool.splice(at, 1); }
  }
  return (2 * common) / (left.length + right.length || 1);
};

const mask = (value: string) => value.split(/\s+/).map((part) => (part ? `${part[0]}${"*".repeat(Math.max(part.length - 1, 2))}` : part)).join(" ");

// Who holds an identity here: this institution's enrollment of it, if any.
const enrollmentHere = async (db: Db, institutionId: string, identityId: string) =>
  (await db.query("SELECT id, student_no, full_name, status FROM acad_students WHERE institution_id = $1 AND identity_id = $2 ORDER BY created_at DESC LIMIT 1", [institutionId, identityId])).rows[0] || null;

// A birth registration number or NID already on file stops the admission. A close name (spelling
// variants such as Karim and Kareem count as the same) with the same date of birth is a possible duplicate the office must confirm is a different child.
export const findDuplicates = async (db: Db, institutionId: string, v: IdentityValues, excludeId: string | null, confirmNotDuplicate: boolean) => {
  for (const [column, label] of [["birth_reg_no", "birth registration number"], ["nid", "NID"]] as const) {
    if (!v[column]) continue;
    const { rows } = await db.query(`SELECT id FROM student_identities WHERE ${column} = $1 AND id <> $2`, [v[column], excludeId || ""]);
    if (!rows[0]) continue;
    const here = await enrollmentHere(db, institutionId, rows[0].id);
    if (here) failWith(409, `This ${label} belongs to ${here.full_name} (${here.student_no}), already admitted here.`, { code: "ALREADY_HERE", studentId: here.id, studentNo: here.student_no });
    failWith(409, `This ${label} belongs to a student registered at another institution. A student keeps one lifelong record: admit them by transfer with their permanent Student ID (Students → Transfers).`, { code: "EXISTS_ELSEWHERE" });
  }
  if (!v.date_of_birth || confirmNotDuplicate) return [];
  const { rows } = await db.query("SELECT id, name_en, name_bn, date_of_birth, father FROM student_identities WHERE date_of_birth = $1 AND id <> $2 LIMIT 200", [v.date_of_birth, excludeId || ""]);
  const candidates = [];
  for (const row of rows) {
    const score = Math.max(nameSimilarity(v.name_en, row.name_en), v.name_bn && row.name_bn ? nameSimilarity(v.name_bn, row.name_bn) : 0);
    if (score < 0.8) continue;
    const here = await enrollmentHere(db, institutionId, row.id);
    candidates.push(here
      ? { where: "THIS_INSTITUTION", studentId: here.id, studentNo: here.student_no, name: here.full_name, status: here.status, dateOfBirth: v.date_of_birth, fatherName: row.father?.name || "" }
      : { where: "ANOTHER_INSTITUTION", name: mask(row.name_en), dateOfBirth: v.date_of_birth, fatherName: row.father?.name ? mask(row.father.name) : "" });
    if (candidates.length >= 5) break;
  }
  if (candidates.length) {
    failWith(409, "A student with a very similar name and the same date of birth is already registered. Check it is not the same child; if it is a different child, confirm and save again.", { code: "POSSIBLE_DUPLICATE", candidates });
  }
  return [];
};

// ---- Identity records -------------------------------------------------------------------------

export const logEvent = (db: Db, identityId: string, actor: Pick<Actor, "institutionId" | "userId" | "email">, action: string, detail: string) =>
  db.query(
    "INSERT INTO student_identity_events (id, identity_id, institution_id, actor_id, actor_email, action, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [newId(), identityId, actor.institutionId, actor.userId || "", actor.email || "", action, detail.slice(0, 2000)]
  );

const INSERT_COLUMNS = ["name_en", "name_bn", "date_of_birth", "gender", "birth_reg_no", "nid", "blood_group", "nationality", "religion", "present_address",
  "permanent_address", "phone", "email", "father", "mother", "emergency_contact", "medical_notes", "special_needs"] as const;

const columnValues = (v: IdentityValues) => INSERT_COLUMNS.map((column) => (["father", "mother", "emergency_contact"].includes(column) ? JSON.stringify(v[column] || {}) : v[column]));

// Keeps the enrollment copies (used by hostel, finance and the portal) the same as the identity.
const mirror = (tx: PoolClient, identityId: string, v: IdentityValues) =>
  tx.query(
    `UPDATE acad_students SET full_name = $2, date_of_birth = $3, gender = $4, address = $5, phone = $6, email = $7, updated_at = NOW() WHERE identity_id = $1`,
    [identityId, v.name_en, v.date_of_birth, v.gender, v.present_address, v.phone, v.email]
  );

// Compares values the way they are stored: JSONB does not keep key order, and empty is empty.
const stable = (value: unknown): string => {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "object") return String(value);
  const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== "" && item !== null && item !== undefined).sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? JSON.stringify(entries) : "";
};

const UNIQUE_IDENTITY: Record<string, string> = {
  student_identities_birth_reg: "This birth registration number is already registered to another student.",
  student_identities_nid: "This NID is already registered to another student.",
};
const identityConflict = (err: any) => {
  if (err?.code === "23505" && UNIQUE_IDENTITY[err.constraint]) throw new HostelError(409, UNIQUE_IDENTITY[err.constraint]);
  throw err;
};

export const registry = {
  identityValues,

  async create(tx: PoolClient, actor: Actor, v: IdentityValues, confirmNotDuplicate: boolean) {
    const candidates = await findDuplicates(tx, actor.institutionId, v, null, confirmNotDuplicate);
    const id = newId();
    await tx.query("SAVEPOINT identity_insert");
    try {
      await tx.query(
        `INSERT INTO student_identities (id, ${INSERT_COLUMNS.join(", ")}, created_institution_id, created_by)
         VALUES ($1, ${INSERT_COLUMNS.map((_, i) => `$${i + 2}`).join(", ")}, $${INSERT_COLUMNS.length + 2}, $${INSERT_COLUMNS.length + 3})`,
        [id, ...columnValues(v), actor.institutionId, actor.email]
      );
    } catch (err) {
      await tx.query("ROLLBACK TO SAVEPOINT identity_insert");
      identityConflict(err);
    }
    await logEvent(tx, id, actor, "REGISTERED", `Registered at admission${confirmNotDuplicate ? "; the office confirmed this is not a student already on record" : ""}.`);
    return { id, candidates };
  },

  // Name, date of birth, gender, birth registration and NID of a verified identity are its proof:
  // only someone who may verify identities can correct them, and the correction is logged.
  async update(tx: PoolClient, actor: Actor, current: any, v: IdentityValues, canVerify: boolean) {
    const core: [keyof IdentityValues, string][] = [["name_en", "name"], ["date_of_birth", "date of birth"], ["gender", "gender"], ["birth_reg_no", "birth registration number"], ["nid", "NID"]];
    const changedCore = core.filter(([column]) => String(current[column] ?? "") !== String(v[column] ?? "")).map(([, label]) => label);
    if (current.status === "VERIFIED" && changedCore.length && !canVerify) {
      fail(403, `This student's identity is verified. Correcting the ${changedCore.join(", ")} needs permission to verify identities.`);
    }
    if (changedCore.some((label) => label === "birth registration number" || label === "NID" || label === "date of birth" || label === "name")) {
      await findDuplicates(tx, actor.institutionId, v, current.id, true);
    }
    await tx.query("SAVEPOINT identity_update");
    try {
      await tx.query(
        `UPDATE student_identities SET ${INSERT_COLUMNS.map((column, i) => `${column} = $${i + 2}`).join(", ")}, updated_at = NOW() WHERE id = $1`,
        [current.id, ...columnValues(v)]
      );
    } catch (err) {
      await tx.query("ROLLBACK TO SAVEPOINT identity_update");
      identityConflict(err);
    }
    const changed = INSERT_COLUMNS.filter((column) => stable(current[column]) !== stable(v[column]));
    if (changed.length || changedCore.length) {
      const fields = [...new Set([...changedCore, ...changed.map((column) => column.replace(/_/g, " "))])];
      await logEvent(tx, current.id, actor, current.status === "VERIFIED" && changedCore.length ? "CORRECTED" : "UPDATED", `Changed: ${fields.join(", ")}.`);
    }
    await mirror(tx, current.id, v);
  },

  mirror,

  async lockForStudent(tx: PoolClient, institutionId: string, studentId: string) {
    const { rows } = await tx.query(
      "SELECT i.* FROM acad_students st JOIN student_identities i ON i.id = st.identity_id WHERE st.institution_id = $1 AND st.id = $2 FOR UPDATE OF i",
      [institutionId, studentId]
    );
    return rows[0] || null;
  },
};

// ---- What an institution sees of an identity ------------------------------------------------------

const last4 = (value: string | null | undefined) => (value ? `${"•".repeat(Math.max(value.length - 4, 0))}${value.slice(-4)}` : "");

export const identityView = (row: any, canSeeSensitive: boolean) => {
  const show = (value: string | null | undefined) => (canSeeSensitive ? value || "" : last4(value));
  return {
    id: row.id,
    permanentId: row.student_uid || null,
    status: row.status,
    verifiedAt: toIso(row.verified_at),
    verifiedBy: row.verified_by,
    nameEn: row.name_en,
    nameBn: row.name_bn,
    dateOfBirth: row.date_of_birth,
    gender: row.gender,
    birthRegNo: show(row.birth_reg_no),
    nid: show(row.nid),
    bloodGroup: row.blood_group,
    nationality: row.nationality,
    religion: row.religion,
    presentAddress: row.present_address,
    permanentAddress: row.permanent_address,
    phone: row.phone,
    email: row.email,
    father: { ...row.father, nid: show(row.father?.nid) },
    mother: { ...row.mother, nid: show(row.mother?.nid) },
    emergencyContact: row.emergency_contact || {},
    medicalNotes: canSeeSensitive ? row.medical_notes : "",
    specialNeeds: canSeeSensitive ? row.special_needs : "",
    hasMedicalNotes: Boolean(row.medical_notes),
    hasSpecialNeeds: Boolean(row.special_needs),
    sensitiveHidden: !canSeeSensitive,
    createdAt: toIso(row.created_at),
  };
};

// ---- Documents ---------------------------------------------------------------------------------

const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

const studentIdentity = async (db: Db, institutionId: string, studentId: string) => {
  const { rows } = await db.query(
    "SELECT st.id AS student_id, st.student_no, st.full_name, i.* FROM acad_students st JOIN student_identities i ON i.id = st.identity_id WHERE st.institution_id = $1 AND (st.id = $2 OR LOWER(st.student_no) = LOWER($2))",
    [institutionId, studentId]
  );
  if (!rows[0]) fail(404, "Student not found.");
  return rows[0];
};

const documentMeta = (row: any) => ({
  id: row.id,
  type: row.document_type,
  typeLabel: DOCUMENT_TYPES[row.document_type]?.label || row.document_type,
  title: row.title,
  fileName: row.file_name,
  mimeType: row.mime_type,
  sizeBytes: row.size_bytes,
  uploadedBy: row.uploaded_by,
  fromElsewhere: Boolean(row.from_elsewhere),
  institution: row.institution || "",
  createdAt: toIso(row.created_at),
});

export const studentDocumentsService = {
  // Photos are for anyone who may see students; papers only with permission to see sensitive details.
  async list(institutionId: string, identityId: string, canSeeSensitive: boolean) {
    const { rows } = await postgresService.query(
      `SELECT d.id, d.document_type, d.title, d.file_name, d.mime_type, d.size_bytes, d.uploaded_by, d.created_at, d.institution_id <> $2 AS from_elsewhere, t.name AS institution
       FROM student_documents d LEFT JOIN erp_tenants t ON t.id = d.institution_id
       WHERE d.identity_id = $1 AND (d.institution_id = $2 OR EXISTS (SELECT 1 FROM student_access_grants g WHERE g.identity_id = d.identity_id AND g.institution_id = $2))
       ORDER BY d.document_type, d.created_at`,
      [identityId, institutionId]
    );
    const visible = rows.filter((row: any) => canSeeSensitive || !DOCUMENT_TYPES[row.document_type]?.sensitive);
    return { documents: visible.map(documentMeta), hiddenCount: rows.length - visible.length };
  },

  async upload(actor: Actor, studentId: string, body: any) {
    const type = oneOf(body?.documentType, "Document type", Object.keys(DOCUMENT_TYPES) as string[]);
    if (typeof body?.contentBase64 !== "string" || !body.contentBase64) fail(400, "The file is empty.");
    const content = Buffer.from(body.contentBase64, "base64");
    if (content.length === 0) fail(400, "The file is empty.");
    if (content.length > MAX_DOCUMENT_BYTES) fail(400, "The file must be 5 MB or smaller.");
    const mimeType = detectMimeType(content);
    if (!mimeType) fail(400, "Only JPG, PNG and PDF files are allowed.");
    if (DOCUMENT_TYPES[type].photo && mimeType === "application/pdf") fail(400, "A photograph must be a JPG or PNG image.");
    const title = text(body?.title, "Title", 150);
    if (type === "OTHER" && !title) fail(400, "Give the document a title.");
    const id = newId();
    await inTx(async (tx) => {
      const identity = await studentIdentity(tx, actor.institutionId, studentId);
      if (DOCUMENT_TYPES[type].photo) {
        await tx.query("DELETE FROM student_documents WHERE identity_id = $1 AND document_type = $2", [identity.id, type]);
      }
      await tx.query(
        `INSERT INTO student_documents (id, identity_id, institution_id, document_type, title, file_name, mime_type, size_bytes, content, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [id, identity.id, actor.institutionId, type, title, cleanFileName(body.fileName), mimeType, content.length, content, actor.email]
      );
      await logEvent(tx, identity.id, actor, "DOCUMENT_ADDED", `${DOCUMENT_TYPES[type].label}${title ? `: ${title}` : ""} uploaded.`);
      await audit(tx, actor, "Document", "Student", identity.student_id, `Uploaded ${DOCUMENT_TYPES[type].label} for ${identity.full_name} (${identity.student_no}).`);
    });
    return { id };
  },

  async read(actor: Actor, studentId: string, documentId: string, canSeeSensitive: boolean) {
    const identity = await studentIdentity(postgresService, actor.institutionId, studentId);
    const { rows } = await postgresService.query(
      `SELECT * FROM student_documents d WHERE d.id = $1 AND d.identity_id = $2
         AND (d.institution_id = $3 OR EXISTS (SELECT 1 FROM student_access_grants g WHERE g.identity_id = d.identity_id AND g.institution_id = $3))`,
      [documentId, identity.id, actor.institutionId]
    );
    const row = rows[0];
    if (!row) fail(404, "Document not found.");
    const sensitive = DOCUMENT_TYPES[row.document_type]?.sensitive;
    if (sensitive && !canSeeSensitive) fail(403, "Opening this document needs permission to see sensitive details.");
    if (sensitive) await logEvent(postgresService, identity.id, actor, "VIEWED_DOCUMENT", `Opened ${DOCUMENT_TYPES[row.document_type].label}${row.title ? `: ${row.title}` : ""}.`);
    return { ...documentMeta(row), contentBase64: Buffer.from(row.content).toString("base64") };
  },

  // Once the identity is verified its papers are evidence: removing one needs permission to verify.
  async remove(actor: Actor, studentId: string, documentId: string, canVerify: boolean) {
    await inTx(async (tx) => {
      const identity = await studentIdentity(tx, actor.institutionId, studentId);
      if (identity.status === "VERIFIED" && !canVerify) fail(403, "This identity is verified. Removing its documents needs permission to verify identities.");
      const { rows } = await tx.query(
        "DELETE FROM student_documents WHERE id = $1 AND identity_id = $2 AND institution_id = $3 RETURNING document_type, title",
        [documentId, identity.id, actor.institutionId]
      );
      if (!rows[0]) fail(404, "Document not found.");
      await logEvent(tx, identity.id, actor, "DOCUMENT_REMOVED", `${DOCUMENT_TYPES[rows[0].document_type]?.label || rows[0].document_type}${rows[0].title ? `: ${rows[0].title}` : ""} removed.`);
    });
    return { removed: true };
  },
};

// ---- Verification and the permanent ID ------------------------------------------------------------

const enrollmentOf = (row: any) => ({
  rollNo: row.roll_no,
  previousEducation: row.previous_education || [],
  guardian: { name: row.guardian_name, phone: row.guardian_phone },
});

// What still stands between this identity and its permanent ID.
export const verificationGaps = async (db: Db, institutionId: string, identity: any, enrollment: any) => {
  const modes = await admissionSettingsService.modes(institutionId, db);
  const missing: string[] = [];
  if (!identity.date_of_birth) missing.push("Date of birth");
  if (!identity.gender) missing.push("Gender");
  if (!identity.birth_reg_no && !identity.nid) missing.push("Birth registration number or NID");
  const { rows } = await db.query("SELECT DISTINCT document_type FROM student_documents WHERE identity_id = $1", [identity.id]);
  const docs = new Set(rows.map((row: any) => row.document_type));
  for (const field of ADMISSION_FIELDS) {
    if (modes[field.key] !== "REQUIRED" || ["dateOfBirth", "gender"].includes(field.key)) continue;
    const ok = field.document ? docs.has(field.document) : filled(field.key, identity, enrollmentOf(enrollment));
    if (!ok) missing.push(field.label);
  }
  return [...new Set(missing)];
};

export const verifyStudent = async (actor: Actor, studentId: string, body: any) => {
  const note = text(body?.note, "Note", 500);
  let issued = "";
  await inTx(async (tx) => {
    const { rows } = await tx.query("SELECT * FROM acad_students WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, studentId]);
    const enrollment = rows[0];
    if (!enrollment) fail(404, "Student not found.");
    const identity = await registry.lockForStudent(tx, actor.institutionId, studentId);
    if (identity.status === "VERIFIED") fail(409, `Already verified: the permanent Student ID is ${identity.student_uid}.`);
    const missing = await verificationGaps(tx, actor.institutionId, identity, enrollment);
    if (missing.length) failWith(400, `Before verifying, add: ${missing.join(", ")}.`, { code: "NOT_READY", missing });
    // The year is the year of the student's first admission anywhere.
    const { rows: first } = await tx.query("SELECT MIN(admission_date) AS first FROM acad_students WHERE identity_id = $1", [identity.id]);
    const year = new Date(first[0].first || Date.now()).getUTCFullYear();
    for (let attempt = 0; attempt < 5 && !issued; attempt += 1) {
      const uid = newStudentUid(year);
      await tx.query("SAVEPOINT issue_uid");
      try {
        await tx.query(
          "UPDATE student_identities SET student_uid = $2, status = 'VERIFIED', verified_at = NOW(), verified_by = $3, verified_institution_id = $4, updated_at = NOW() WHERE id = $1",
          [identity.id, uid, actor.email, actor.institutionId]
        );
        issued = uid;
      } catch (err: any) {
        await tx.query("ROLLBACK TO SAVEPOINT issue_uid");
        if (err.code !== "23505") throw err;
      }
    }
    if (!issued) fail(503, "Could not issue a Student ID just now. Please try again.");
    await logEvent(tx, identity.id, actor, "VERIFIED", `Identity verified and permanent Student ID ${issued} issued.${note ? ` ${note}` : ""}`);
    await audit(tx, actor, "Verified", "Student", studentId, `Verified ${enrollment.full_name} (${enrollment.student_no}); permanent Student ID ${issued}.`);
  });
  return { permanentId: issued };
};

// The identity's history, newest first. Looking at sensitive details is part of it.
export const identityEvents = async (identityId: string) => {
  const { rows } = await postgresService.query(
    `SELECT e.*, t.name AS institution_name FROM student_identity_events e LEFT JOIN erp_tenants t ON t.id = e.institution_id
     WHERE e.identity_id = $1 ORDER BY e.created_at DESC LIMIT 100`,
    [identityId]
  );
  return rows.map((row: any) => ({
    id: row.id, action: row.action, detail: row.detail, actorEmail: row.actor_email, institution: row.institution_name || "", createdAt: toIso(row.created_at),
  }));
};

// Records that someone saw the sensitive details, once an hour per person.
export const noteSensitiveView = async (actor: Actor, identityId: string) => {
  const { rows } = await postgresService.query(
    "SELECT 1 FROM student_identity_events WHERE identity_id = $1 AND actor_id = $2 AND action = 'VIEWED_SENSITIVE' AND created_at > NOW() - INTERVAL '1 hour' LIMIT 1",
    [identityId, actor.userId || ""]
  );
  if (!rows[0]) await logEvent(postgresService, identityId, actor, "VIEWED_SENSITIVE", "Viewed birth registration, NID and medical details.");
};

export { enrollmentOf };
export type { IdentityValues };
