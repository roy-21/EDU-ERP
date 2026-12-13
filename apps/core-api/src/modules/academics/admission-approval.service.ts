import { postgresService } from "../../database/postgres";
import { newId } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { fail, inTx } from "../academics/academics.common";
import { createApplication, gateFor, registerApplicationType } from "../applications/applications.service";
import { studentsService } from "./people.service";

// Admission with approval first. Normally the office admits a student by saving the admission
// form. When an institution turns "approval first" on, saving the form sends it through the
// institution's steps instead, and the student is admitted when someone else approves it.
// The form itself is kept only until the request is closed.

const TYPE = "ADMISSION";

registerApplicationType(TYPE, {
  label: "New admission",
  group: "ADMISSION",
  decisionPermission: "student.approve",
  decisionLabel: "Admission decision",
  facts: [
    { key: "program", label: "Program code", type: "text" },
    { key: "joining", label: "Joining by transfer", type: "choice", options: ["Yes", "No"] },
    { key: "gender", label: "Gender", type: "choice", options: ["Male", "Female", "Other"] },
  ],
  gate: { label: "New admissions need approval first", about: "Off: saving the admission form admits the student at once. On: the form goes through the steps below, and the student is admitted when someone else approves it." },
  async onDecide(tx, actor, _name, application, decision) {
    if (decision === "REJECT") return;
    const body = application.payload;
    if (!body) fail(409, "The admission form of this request is no longer kept. Reject it and fill the form in again.");
    // All the checks run again: the seat, the roll number or the student ID may have been taken meanwhile.
    const id = await studentsService.createIn(tx, actor, body);
    const student = (await tx.query("SELECT student_no FROM acad_students WHERE id = $1", [id])).rows[0];
    await tx.query("UPDATE app_applications SET details = details || $2::jsonb WHERE id = $1", [application.id, JSON.stringify([["Admitted as", student.student_no]])]);
  },
});

const ask = (actor: Actor, body: any) => inTx(async (tx) => {
  // Admit and take it back: every check of the form runs before anyone is asked to approve it.
  await tx.query("SAVEPOINT trial");
  const id = await studentsService.createIn(tx, actor, body);
  const student = (await tx.query(
    `SELECT st.full_name, st.date_of_birth::text AS date_of_birth, st.gender, st.guardian_name, st.guardian_phone, p.code, p.name AS program, s.name AS section, s.term_no, p.term_label
     FROM acad_students st JOIN acad_programs p ON p.id = st.program_id LEFT JOIN acad_sections s ON s.id = st.section_id WHERE st.id = $1`, [id])).rows[0];
  await tx.query("ROLLBACK TO SAVEPOINT trial");
  const gender = student.gender ? `${student.gender[0].toUpperCase()}${student.gender.slice(1).toLowerCase()}` : "";
  const same = (await tx.query(
    `SELECT reference_no FROM app_applications WHERE institution_id = $1 AND application_type = $2 AND status = 'IN_PROGRESS' AND LOWER(facts->>'name') = LOWER($3) AND COALESCE(facts->>'born', '') = $4`,
    [actor.institutionId, TYPE, student.full_name, student.date_of_birth || ""])).rows[0];
  if (same) fail(409, `The admission of ${student.full_name} is already waiting for approval (${same.reference_no}).`);
  const applicant = (await tx.query("SELECT full_name FROM erp_users WHERE id = $1", [actor.userId])).rows[0]?.full_name || actor.email;
  const application = await createApplication(tx, {
    institutionId: actor.institutionId, type: TYPE, title: `Admission: ${student.full_name}`.slice(0, 200), applicantUserId: actor.userId, applicantName: applicant,
    summary: `${student.full_name} to ${student.program}${student.section ? `, ${student.term_label} ${student.term_no} (${student.section})` : ""}`,
    // Birth registration and NID numbers stay out of what signers see.
    details: [
      ["Student", student.full_name], ["Program", `${student.program} (${student.code})`],
      ["Class", student.section ? `${student.term_label} ${student.term_no} (${student.section})` : "Not placed yet"],
      ["Date of birth", student.date_of_birth || "Not given"], ["Gender", gender || "Not given"],
      ["Guardian", [student.guardian_name, student.guardian_phone].filter(Boolean).join(", ") || "Not given"],
      ["How", body?.permanentId ? "Joining by transfer" : "New admission"],
    ],
    sourceModule: "admission", sourceId: newId(), payload: body,
    facts: { program: student.code, joining: body?.permanentId ? "Yes" : "No", gender, name: student.full_name, born: student.date_of_birth || "" },
  });
  await audit(tx, actor, "Asked", "Student", application.id, `Sent the admission of ${student.full_name} to ${student.code} for approval (${application.referenceNo}).`);
  return { approval: { id: application.id, referenceNo: application.referenceNo, title: `Admission: ${student.full_name}` } };
});

export const admissionApproval = {
  needed: async (institutionId: string) => (await gateFor(postgresService, institutionId, TYPE)).enabled,
  async admit(actor: Actor, body: any) {
    return (await this.needed(actor.institutionId)) ? ask(actor, body) : studentsService.create(actor, body);
  },
};
