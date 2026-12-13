import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit, usersService } from "../identity/identity.service";
import { validateAnswers } from "../forms/forms.service";
import { code, date, email, fail, inTx, oneOf, phone, text } from "./academics.common";
import { closeTerm, openTerm } from "./promotion.service";
import { transfersService } from "./transfer.service";
import { admissionSettingsService, checkRequired, logEvent, previousEducation, registry } from "./student-registry.service";

const TEACHER_STATUS = ["ACTIVE", "ON_LEAVE", "INACTIVE"] as const;
// Statuses set by hand. TRANSFERRED is set by a transfer (phase 3), never by hand.
const STUDENT_STATUS = ["ACTIVE", "SUSPENDED", "GRADUATED", "DROPPED", "ALUMNI"] as const;
// Statuses of someone no longer studying here: becoming active again is a re-admission.
const LEFT_STATUS = ["DROPPED", "GRADUATED", "ALUMNI", "TRANSFERRED"];

// ---- Teachers ----------------------------------------------------------------

const teacherFromRow = (row: any) => ({
  id: row.id,
  employeeNo: row.employee_no,
  fullName: row.full_name,
  email: row.email,
  phone: row.phone,
  departmentId: row.department_id,
  departmentName: row.department_name,
  designation: row.designation,
  qualification: row.qualification,
  joinedOn: row.joined_on,
  status: row.status,
  classes: Number(row.classes ?? 0),
  username: row.username || null,
  createdAt: toIso(row.created_at),
});

const TEACHER_SELECT = `
  SELECT t.*, d.name AS department_name,
    (SELECT COUNT(*) FROM acad_classes k JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id
       WHERE k.teacher_id = t.id AND se.is_current) AS classes,
    (SELECT u.username FROM erp_users u WHERE u.institution_id = t.institution_id AND u.linked_type = 'TEACHER' AND LOWER(u.linked_id) = LOWER(t.employee_no) LIMIT 1) AS username
  FROM acad_teachers t LEFT JOIN acad_departments d ON d.id = t.department_id`;

const department = async (tx: PoolClient, institutionId: string, id: unknown) => {
  if (id === undefined || id === null || id === "") return null;
  const { rows } = await tx.query("SELECT id FROM acad_departments WHERE institution_id = $1 AND id = $2", [institutionId, id]);
  if (!rows[0]) fail(400, "That department does not exist.");
  return rows[0].id as string;
};

export const teachersService = {
  async list(institutionId: string, filters: { search?: string; departmentId?: string; status?: string } = {}) {
    const { rows } = await postgresService.query(
      `${TEACHER_SELECT} WHERE t.institution_id = $1
         AND ($2 = '' OR t.full_name ILIKE '%' || $2 || '%' OR t.employee_no ILIKE '%' || $2 || '%' OR t.email ILIKE '%' || $2 || '%')
         AND ($3 = '' OR t.department_id = $3) AND ($4 = '' OR t.status = $4)
       ORDER BY t.full_name`,
      [institutionId, filters.search?.trim() || "", filters.departmentId || "", filters.status || ""]
    );
    return rows.map(teacherFromRow);
  },

  async get(institutionId: string, id: string) {
    const { rows } = await postgresService.query(`${TEACHER_SELECT} WHERE t.institution_id = $1 AND t.id = $2`, [institutionId, id]);
    if (!rows[0]) fail(404, "Teacher not found.");
    return teacherFromRow(rows[0]);
  },

  async create(actor: Actor, body: any) {
    const id = newId();
    await inTx(async (tx) => {
      const values = {
        employee_no: code(body?.employeeNo, "Employee number", 40),
        full_name: text(body?.fullName, "Full name", 150, true),
        email: email(body?.email),
        phone: phone(body?.phone),
        department_id: await department(tx, actor.institutionId, body?.departmentId),
        designation: text(body?.designation, "Designation", 100),
        qualification: text(body?.qualification, "Qualification", 200),
        joined_on: date(body?.joinedOn, "Joining date"),
      };
      await tx.query(
        `INSERT INTO acad_teachers (id, institution_id, employee_no, full_name, email, phone, department_id, designation, qualification, joined_on, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, actor.institutionId, values.employee_no, values.full_name, values.email, values.phone, values.department_id, values.designation, values.qualification, values.joined_on, actor.email]
      );
      await audit(tx, actor, "Created", "Teacher", id, `Added teacher ${values.full_name} (${values.employee_no}).`);
    });
    return this.get(actor.institutionId, id);
  },

  // The employee number is fixed: the teacher's sign-in is linked to it.
  async update(actor: Actor, id: string, body: any) {
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT * FROM acad_teachers WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      const current = rows[0];
      if (!current) fail(404, "Teacher not found.");
      if (body?.employeeNo !== undefined && String(body.employeeNo).toUpperCase() !== current.employee_no) fail(409, "The employee number cannot change.");
      const pick = (key: string, fallback: unknown, parse: (value: unknown) => unknown) => (body?.[key] === undefined ? fallback : parse(body[key]));
      const status = oneOf(body?.status, "Status", TEACHER_STATUS, current.status);
      await tx.query(
        `UPDATE acad_teachers SET full_name = $3, email = $4, phone = $5, department_id = $6, designation = $7, qualification = $8,
           joined_on = $9, status = $10, updated_at = NOW() WHERE institution_id = $1 AND id = $2`,
        [actor.institutionId, id,
          pick("fullName", current.full_name, (v) => text(v, "Full name", 150, true)),
          pick("email", current.email, (v) => email(v)),
          pick("phone", current.phone, (v) => phone(v)),
          body?.departmentId === undefined ? current.department_id : await department(tx, actor.institutionId, body.departmentId),
          pick("designation", current.designation, (v) => text(v, "Designation", 100)),
          pick("qualification", current.qualification, (v) => text(v, "Qualification", 200)),
          pick("joinedOn", current.joined_on, (v) => date(v, "Joining date")),
          status]
      );
      await audit(tx, actor, "Updated", "Teacher", id, `Updated teacher ${current.full_name}${status !== current.status ? `: ${current.status} to ${status}` : ""}.`);
    });
    return this.get(actor.institutionId, id);
  },

  async createAccount(actor: Actor, id: string) {
    const teacher = await this.get(actor.institutionId, id);
    if (!teacher.email) fail(400, "Add the teacher's email first. The sign-in details are sent there.");
    const result = await usersService.create(actor, {
      fullName: teacher.fullName, email: teacher.email, phone: teacher.phone || undefined, role: "TEACHER", linkedType: "TEACHER", linkedId: teacher.employeeNo,
    });
    return { username: result.user.username, credentials: result.credentials };
  },
};

// ---- Students -------------------------------------------------------------------

const studentFromRow = (row: any) => ({
  id: row.id,
  studentNo: row.student_no,
  fullName: row.full_name,
  email: row.email,
  phone: row.phone,
  dateOfBirth: row.date_of_birth,
  gender: row.gender,
  address: row.address,
  programId: row.program_id,
  programCode: row.program_code,
  programName: row.program_name,
  termLabel: row.term_label,
  sectionId: row.section_id,
  sectionLabel: row.section_id ? `${row.term_label} ${row.term_no} (${row.section_name}), ${row.session_name}` : null,
  termNo: row.term_no,
  sessionName: row.session_name,
  admissionDate: row.admission_date,
  status: row.status,
  statusReason: row.status_reason,
  guardian: { name: row.guardian_name, phone: row.guardian_phone, email: row.guardian_email, relationship: row.guardian_relationship },
  identityId: row.identity_id,
  permanentId: row.student_uid || null,
  identityStatus: row.identity_status || "UNVERIFIED",
  nameBn: row.name_bn || "",
  rollNo: row.roll_no || "",
  username: row.username || null,
  hostelStatus: row.hostel_status || null,
  createdAt: toIso(row.created_at),
});

const STUDENT_SELECT = `
  SELECT st.*, i.student_uid, i.status AS identity_status, i.name_bn, p.code AS program_code, p.name AS program_name, p.term_label, s.name AS section_name, s.term_no, se.name AS session_name,
    (SELECT u.username FROM erp_users u WHERE u.institution_id = st.institution_id AND u.linked_type = 'STUDENT' AND LOWER(u.linked_id) = LOWER(st.student_no) LIMIT 1) AS username,
    (SELECT a.status FROM hostel_allocations a WHERE a.institution_id = st.institution_id AND LOWER(a.student_id) = LOWER(st.student_no)
       ORDER BY (a.status = 'Allocated') DESC, a.created_at DESC LIMIT 1) AS hostel_status
  FROM acad_students st JOIN acad_programs p ON p.id = st.program_id
  LEFT JOIN student_identities i ON i.id = st.identity_id
  LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_sessions se ON se.id = s.session_id`;

// A section must be in the student's program and have a free place.
const checkSection = async (tx: PoolClient, institutionId: string, programId: string, sectionId: unknown, ignoreStudents: string[] = []) => {
  if (sectionId === undefined || sectionId === null || sectionId === "") return null;
  const { rows } = await tx.query("SELECT * FROM acad_sections WHERE institution_id = $1 AND id = $2 FOR UPDATE", [institutionId, sectionId]);
  const section = rows[0];
  if (!section) fail(400, "That section does not exist.");
  if (section.program_id !== programId) fail(400, "The section belongs to another program.");
  const { rows: count } = await tx.query(
    "SELECT COUNT(*)::int AS n FROM acad_students WHERE section_id = $1 AND status = 'ACTIVE' AND NOT (id = ANY($2))",
    [section.id, ignoreStudents]
  );
  if (count[0].n + 1 > section.capacity) fail(409, `Section ${section.name} is full (${section.capacity} students).`);
  return section.id as string;
};

// A roll number is unique among the active students of a section.
const checkRoll = async (tx: PoolClient, sectionId: string | null, rollNo: string, studentId: string) => {
  if (!rollNo || !sectionId) return;
  const { rows } = await tx.query(
    "SELECT full_name FROM acad_students WHERE section_id = $1 AND LOWER(roll_no) = LOWER($2) AND status = 'ACTIVE' AND id <> $3 LIMIT 1",
    [sectionId, rollNo, studentId]
  );
  if (rows[0]) fail(409, `Roll ${rollNo} is already taken in this section by ${rows[0].full_name}.`);
};

// A student admitted some other way gets an identity from their record the first time it is needed.
const identityFor = async (tx: PoolClient, actor: Actor, student: any) => {
  const found = await registry.lockForStudent(tx, actor.institutionId, student.id);
  if (found) return found;
  const id = `sid-${student.id}`;
  await tx.query(
    `INSERT INTO student_identities (id, name_en, date_of_birth, gender, present_address, phone, email, created_institution_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING`,
    [id, student.full_name, student.date_of_birth, student.gender, student.address, student.phone, student.email, student.institution_id, student.created_by]
  );
  await tx.query("UPDATE acad_students SET identity_id = $2 WHERE id = $1", [student.id, id]);
  return registry.lockForStudent(tx, actor.institutionId, student.id);
};

const nextStudentNo = async (tx: PoolClient, institutionId: string, programCode: string) => {
  const year = new Date().getUTCFullYear();
  const prefix = `${programCode}-${year}-`;
  const { rows } = await tx.query(
    `SELECT COALESCE(MAX(NULLIF(REGEXP_REPLACE(SUBSTRING(student_no FROM $2::int), '[^0-9]', '', 'g'), '')::int), 0) + 1 AS next
     FROM acad_students WHERE institution_id = $1 AND student_no LIKE $3`,
    [institutionId, prefix.length + 1, `${prefix}%`]
  );
  return `${prefix}${String(rows[0].next).padStart(4, "0")}`;
};

export const studentsService = {
  identityFor,

  async list(institutionId: string, filters: { search?: string; programId?: string; sectionId?: string; status?: string; identity?: string } = {}) {
    const { rows } = await postgresService.query(
      `${STUDENT_SELECT} WHERE st.institution_id = $1
         AND ($2 = '' OR st.full_name ILIKE '%' || $2 || '%' OR st.student_no ILIKE '%' || $2 || '%' OR st.email ILIKE '%' || $2 || '%' OR st.phone ILIKE '%' || $2 || '%'
              OR i.name_bn ILIKE '%' || $2 || '%' OR i.student_uid ILIKE '%' || $2 || '%' OR i.birth_reg_no = $2 OR i.nid = $2 OR st.roll_no = $2)
         AND ($3 = '' OR st.program_id = $3) AND ($4 = '' OR st.section_id = $4) AND ($5 = '' OR st.status = $5)
         AND ($6 = '' OR COALESCE(i.status, 'UNVERIFIED') = $6)
       ORDER BY st.student_no LIMIT 1000`,
      [institutionId, filters.search?.trim() || "", filters.programId || "", filters.sectionId || "", filters.status || "", filters.identity || ""]
    );
    return rows.map(studentFromRow);
  },

  async get(institutionId: string, id: string) {
    const { rows } = await postgresService.query(`${STUDENT_SELECT} WHERE st.institution_id = $1 AND (st.id = $2 OR LOWER(st.student_no) = LOWER($2))`, [institutionId, id]);
    if (!rows[0]) fail(404, "Student not found.");
    return studentFromRow(rows[0]);
  },

  // Admission: the person goes into the national registry (or is stopped as a duplicate) and is
  // enrolled here. The permanent Student ID comes later, when the office verifies the identity.
  // With a permanentId it is admission by transfer: the existing identity is enrolled here as it is.
  async create(actor: Actor, body: any) {
    const id = await inTx((tx) => this.createIn(tx, actor, body));
    return this.get(actor.institutionId, id);
  },
  // The same inside someone else's transaction, such as the approval of an admission. Returns the new record's id.
  async createIn(tx: PoolClient, actor: Actor, body: any): Promise<string> {
    const id = newId();
    const [modes, custom] = await Promise.all([admissionSettingsService.modes(actor.institutionId), admissionSettingsService.customForm(actor.institutionId)]);
    const { rows } = await tx.query("SELECT * FROM acad_programs WHERE institution_id = $1 AND id = $2", [actor.institutionId, body?.programId || ""]);
    const program = rows[0];
    if (!program) fail(400, "Choose a program.");
    if (program.status !== "ACTIVE") fail(409, "This program is not taking students.");
    const joining = body?.permanentId ? await transfersService.identityForTransferIn(tx, actor, body.permanentId) : null;
    const before = joining ? await transfersService.previousInstitution(tx, joining.id, actor.institutionId) : null;
    const v = joining || registry.identityValues(body, null, true);
    const given = body?.guardian === undefined && before
      ? { name: before.guardian_name, phone: before.guardian_phone, email: before.guardian_email, relationship: before.guardian_relationship }
      : body?.guardian;
    const guardian = {
      name: text(given?.name, "Guardian name", 150), phone: phone(given?.phone, "Guardian phone") || "",
      email: email(given?.email, "Guardian email") || "", relationship: text(given?.relationship, "Relationship", 50),
    };
    const enrollment = { rollNo: text(body?.rollNo, "Roll number", 20), previousEducation: previousEducation(body?.previousEducation), guardian };
    // A transferred identity is already verified; only this institution's own fields are checked.
    checkRequired(modes, v, enrollment, joining ? new Set(["rollNo", "guardian", "previousEducation"]) : null);
    const customAnswers = custom ? validateAnswers(custom.fields, body?.customAnswers) : {};
    const sectionId = await checkSection(tx, actor.institutionId, program.id, body?.sectionId);
    await checkRoll(tx, sectionId, enrollment.rollNo, id);
    const studentNo = body?.studentNo ? code(body.studentNo, "Student ID", 40) : await nextStudentNo(tx, actor.institutionId, program.code);
    const identity = joining ? { id: joining.id as string } : await registry.create(tx, actor, v, body?.confirmNotDuplicate === true);
    await tx.query(
      `INSERT INTO acad_students (id, institution_id, student_no, full_name, email, phone, date_of_birth, gender, address, program_id, section_id,
         admission_date, guardian_name, guardian_phone, guardian_email, guardian_relationship, created_by,
         identity_id, roll_no, previous_education, custom_answers, custom_form_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
      [id, actor.institutionId, studentNo, v.name_en, v.email, v.phone, v.date_of_birth, v.gender, v.present_address, program.id, sectionId,
        date(body?.admissionDate, "Admission date") || new Date().toISOString().slice(0, 10),
        guardian.name, guardian.phone, guardian.email, guardian.relationship, actor.email,
        identity.id, enrollment.rollNo, JSON.stringify(enrollment.previousEducation), JSON.stringify(customAnswers), custom?.version ?? null]
    );
    if (sectionId) {
      await openTerm(tx, { id, institution_id: actor.institutionId, identity_id: identity.id, roll_no: enrollment.rollNo }, sectionId,
        joining ? "TRANSFERRED_IN" : "ADMITTED", joining && before ? `From ${before.name}` : "");
    }
    if (joining) await transfersService.completeTransferIn(tx, actor, joining, before?.name || "");
    await audit(tx, actor, "Created", "Student", id, `${joining ? "Admitted by transfer" : "Admitted"} ${v.name_en} (${studentNo}) to ${program.code}.`);
    return id;
  },

  // The student ID is fixed: hostel, portal and results all use it.
  async update(actor: Actor, id: string, body: any) {
    const [modes, custom] = await Promise.all([admissionSettingsService.modes(actor.institutionId), admissionSettingsService.customForm(actor.institutionId)]);
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT * FROM acad_students WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      const current = rows[0];
      if (!current) fail(404, "Student not found.");
      if (body?.studentNo !== undefined && String(body.studentNo).toUpperCase() !== current.student_no.toUpperCase()) fail(409, "The student ID cannot change.");
      const identity = await identityFor(tx, actor, current);
      if (LEFT_STATUS.includes(current.status)) {
        const { rows: elsewhere } = await tx.query(
          "SELECT 1 FROM acad_students WHERE identity_id = $1 AND institution_id <> $2 AND status IN ('ACTIVE', 'SUSPENDED') LIMIT 1", [identity.id, actor.institutionId]);
        if (elsewhere[0]) fail(403, "This student now studies at another institution; only it can change the record. Your old enrollment stays as it was.");
      }
      let programId = current.program_id;
      if (body?.programId !== undefined && body.programId !== current.program_id) {
        const { rows: found } = await tx.query("SELECT id FROM acad_programs WHERE institution_id = $1 AND id = $2", [actor.institutionId, body.programId]);
        if (!found[0]) fail(400, "That program does not exist.");
        programId = found[0].id;
      }
      const sectionChanged = body?.sectionId !== undefined && (body.sectionId || null) !== current.section_id;
      const sectionId = sectionChanged || programId !== current.program_id
        ? await checkSection(tx, actor.institutionId, programId, body?.sectionId === undefined ? current.section_id : body.sectionId, [id])
        : current.section_id;
      const g = body?.guardian || {};
      const guardian = {
        name: g.name === undefined ? current.guardian_name : text(g.name, "Guardian name", 150),
        phone: g.phone === undefined ? current.guardian_phone : phone(g.phone, "Guardian phone") || "",
        email: g.email === undefined ? current.guardian_email : email(g.email, "Guardian email") || "",
        relationship: g.relationship === undefined ? current.guardian_relationship : text(g.relationship, "Relationship", 50),
      };
      const enrollment = {
        rollNo: body?.rollNo === undefined ? current.roll_no : text(body.rollNo, "Roll number", 20),
        previousEducation: body?.previousEducation === undefined ? current.previous_education : previousEducation(body.previousEducation),
        guardian,
      };
      const v = registry.identityValues(body, identity, actor.permissions.includes("student.view_sensitive"));
      checkRequired(modes, v, enrollment, new Set(Object.keys(body || {})));
      let customAnswers = current.custom_answers;
      let customVersion = current.custom_form_version;
      if (body?.customAnswers !== undefined && custom) {
        customAnswers = validateAnswers(custom.fields, body.customAnswers);
        customVersion = custom.version;
      }
      await checkRoll(tx, sectionId, enrollment.rollNo, id);
      await registry.update(tx, actor, identity, v, actor.permissions.includes("student.verify"));
      await tx.query(
        `UPDATE acad_students SET program_id = $3, section_id = $4, guardian_name = $5, guardian_phone = $6, guardian_email = $7, guardian_relationship = $8,
           roll_no = $9, previous_education = $10, custom_answers = $11, custom_form_version = $12, updated_at = NOW()
         WHERE institution_id = $1 AND id = $2`,
        [actor.institutionId, id, programId, sectionId, guardian.name, guardian.phone, guardian.email, guardian.relationship,
          enrollment.rollNo, JSON.stringify(enrollment.previousEducation || []), JSON.stringify(customAnswers || {}), customVersion]
      );
      // A new section while enrolled closes the old placement and opens the new one; the roll follows.
      if (sectionId !== current.section_id && !LEFT_STATUS.includes(current.status)) {
        await closeTerm(tx, actor, id, "MOVED", "Moved to another section");
        if (sectionId) await openTerm(tx, { ...current, roll_no: enrollment.rollNo }, sectionId, "MOVED");
      } else {
        await tx.query("UPDATE acad_student_terms SET roll_no = $2 WHERE student_id = $1 AND outcome = 'IN_PROGRESS'", [id, enrollment.rollNo || ""]);
      }
      await audit(tx, actor, "Updated", "Student", id, `Updated ${v.name_en} (${current.student_no})${sectionId !== current.section_id ? ", moved section" : ""}.`);
    });
    return this.get(actor.institutionId, id);
  },

  // Leaving, finishing or a suspension also switches the student's sign-in off; coming back switches it on.
  // Leaving closes the student's placement with its results kept; becoming active again after leaving
  // is a re-admission, into the same section or another one (sectionId).
  async setStatus(actor: Actor, id: string, body: any) {
    const status = oneOf(body?.status, "Status", STUDENT_STATUS);
    const reason = text(body?.reason, "Reason", 500);
    if (status !== "ACTIVE" && !reason) fail(400, "Give a reason.");
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT * FROM acad_students WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      const current = rows[0];
      if (!current) fail(404, "Student not found.");
      if (status === current.status) fail(409, `${current.full_name} is already ${status.toLowerCase()}.`);
      if (status === "ALUMNI" && current.status !== "GRADUATED") fail(409, "Only a graduated student becomes an alumnus.");
      if (current.status === "TRANSFERRED" && status !== "ACTIVE") fail(409, "This student was transferred out; they can only be re-admitted.");
      const readmission = status === "ACTIVE" && LEFT_STATUS.includes(current.status);
      if (readmission && current.identity_id) {
        const { rows: elsewhere } = await tx.query(
          "SELECT 1 FROM acad_students WHERE identity_id = $1 AND institution_id <> $2 AND status IN ('ACTIVE', 'SUSPENDED') LIMIT 1", [current.identity_id, actor.institutionId]);
        if (elsewhere[0]) fail(409, "This student is enrolled at another institution now. That institution must release them on transfer first.");
        // Coming back before joining anywhere else: the transfer and its code end here.
        await tx.query("UPDATE student_transfers SET status = 'CANCELLED' WHERE identity_id = $1 AND from_institution_id = $2 AND status = 'RELEASED'", [current.identity_id, actor.institutionId]);
      }
      let sectionId = current.section_id;
      if (readmission && body?.sectionId !== undefined) sectionId = body.sectionId || null;
      if (status === "ACTIVE" && sectionId) sectionId = await checkSection(tx, actor.institutionId, current.program_id, sectionId, [id]);
      await tx.query("UPDATE acad_students SET status = $3, status_reason = $4, section_id = $5, updated_at = NOW() WHERE institution_id = $1 AND id = $2",
        [actor.institutionId, id, status, reason, sectionId]);
      if (status === "DROPPED" || status === "GRADUATED") await closeTerm(tx, actor, id, status === "GRADUATED" ? "GRADUATED" : "LEFT", reason);
      if (readmission) {
        await closeTerm(tx, actor, id, "LEFT", "Closed at re-admission");
        if (sectionId) await openTerm(tx, current, sectionId, "READMITTED", reason || "Re-admitted");
      }
      await tx.query(
        "UPDATE erp_users SET status = $3, updated_at = NOW() WHERE institution_id = $1 AND linked_type = 'STUDENT' AND LOWER(linked_id) = LOWER($2)",
        [actor.institutionId, current.student_no, ["ACTIVE", "GRADUATED", "ALUMNI"].includes(status) ? "ACTIVE" : "INACTIVE"]
      );
      if (current.identity_id) {
        await logEvent(tx, current.identity_id, actor, readmission ? "READMITTED" : `STATUS_${status}`,
          readmission ? `Re-admitted (was ${current.status.toLowerCase()}).${reason ? ` ${reason}` : ""}` : `${current.status.toLowerCase()} to ${status.toLowerCase()}. ${reason}`);
      }
      await audit(tx, actor, readmission ? "Re-admitted" : "Status", "Student", id, `${current.full_name} (${current.student_no}): ${current.status} to ${status}. ${reason}`);
    });
    return this.get(actor.institutionId, id);
  },

  // Moves chosen students to another section of the same program, for example the next term.
  async move(actor: Actor, body: any) {
    const ids = body?.studentIds;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500) fail(400, "Choose the students to move.");
    let moved = 0;
    await inTx(async (tx) => {
      const { rows: target } = await tx.query("SELECT * FROM acad_sections WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, body?.toSectionId || ""]);
      if (!target[0]) fail(400, "Choose the section to move them to.");
      const { rows: students } = await tx.query("SELECT * FROM acad_students WHERE institution_id = $1 AND id = ANY($2) FOR UPDATE", [actor.institutionId, ids]);
      if (students.length !== new Set(ids).size) fail(400, "One or more students were not found.");
      if (students.some((row: any) => row.program_id !== target[0].program_id)) fail(400, "All students must be in the section's program.");
      const { rows: count } = await tx.query("SELECT COUNT(*)::int AS n FROM acad_students WHERE section_id = $1 AND status = 'ACTIVE' AND NOT (id = ANY($2))", [target[0].id, ids]);
      const incoming = students.filter((row: any) => row.status === "ACTIVE").length;
      if (count[0].n + incoming > target[0].capacity) fail(409, `Section ${target[0].name} has room for ${target[0].capacity - count[0].n} more.`);
      await tx.query("UPDATE acad_students SET section_id = $2, updated_at = NOW() WHERE id = ANY($1)", [ids, target[0].id]);
      for (const student of students.filter((row: any) => row.section_id !== target[0].id && !LEFT_STATUS.includes(row.status))) {
        await closeTerm(tx, actor, student.id, "MOVED", `Moved to section ${target[0].name}`);
        await openTerm(tx, student, target[0].id, "MOVED");
      }
      moved = students.length;
      await audit(tx, actor, "Moved", "Student", target[0].id, `Moved ${moved} student(s) to section ${target[0].name}.`);
    });
    return { moved };
  },

  async createAccount(actor: Actor, id: string) {
    const student = await this.get(actor.institutionId, id);
    if (!student.email) fail(400, "Add the student's email first. The sign-in details are sent there.");
    const result = await usersService.create(actor, {
      fullName: student.fullName, email: student.email, phone: student.phone || undefined, role: "STUDENT", linkedType: "STUDENT", linkedId: student.studentNo,
    });
    return { username: result.user.username, credentials: result.credentials };
  },

  // Uses the guardian's existing account when the email already has one, and links this student to it.
  async createGuardianAccount(actor: Actor, id: string) {
    const student = await this.get(actor.institutionId, id);
    const guardian = student.guardian;
    if (!guardian.name || !guardian.email) fail(400, "Add the guardian's name and email first.");
    const [existing] = await usersService.lookup(actor.institutionId, { email: guardian.email });
    let account: { id: string; username: string };
    let credentials = null;
    if (existing) {
      if (existing.role !== "GUARDIAN") fail(409, `${guardian.email} already belongs to a ${existing.roleName} account.`);
      account = existing;
    } else {
      const made = await usersService.create(actor, { fullName: guardian.name, email: guardian.email, phone: guardian.phone || undefined, role: "GUARDIAN" });
      account = made.user;
      credentials = made.credentials;
    }
    const wards = await usersService.wards(actor.institutionId, account.id);
    if (!wards.some((item: any) => item.studentId.toLowerCase() === student.studentNo.toLowerCase())) {
      await usersService.setWards(actor, account.id, {
        wards: [...wards.map((item: any) => ({ studentId: item.studentId, relationship: item.relationship })), { studentId: student.studentNo, relationship: guardian.relationship }],
      });
    }
    return { username: account.username, existing: Boolean(existing), credentials };
  },

  async guardianAccounts(institutionId: string, studentNo: string) {
    const { rows } = await postgresService.query(
      `SELECT u.id, u.username, u.full_name, u.status FROM erp_guardian_links l JOIN erp_users u ON u.id = l.guardian_user_id
       WHERE l.institution_id = $1 AND LOWER(l.student_id) = LOWER($2)`,
      [institutionId, studentNo]
    );
    return rows.map((row: any) => ({ id: row.id, username: row.username, fullName: row.full_name, status: row.status }));
  },
};
