import { createHash, randomBytes } from "node:crypto";
import { postgresService } from "../../database/postgres";
import { date, email, fail, inTx, oneOf, phone, text, todayBd, whole } from "../academics/academics.common";
import { teachersService } from "../academics/people.service";
import { deliverMessage, isDeliverableEmail } from "../applications/applications-notify.service";
import { isSmtpConfigured } from "../hostel/hostel-email.service";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { tenantByCode } from "../library/library-digital.service";
import { employeesService } from "./hr.service";

// Recruitment. An open vacancy has a public page where anyone applies with a CV and later sees, with
// a private link, how far the application is. Applications are deleted a year after the vacancy closed.

const JOB_TYPES = ["FULL_TIME", "PART_TIME", "CONTRACT"] as const;
const STAGES = ["NEW", "SHORTLISTED", "INTERVIEW", "OFFERED", "REJECTED", "WITHDRAWN"] as const;
const MAX_CV = 5 * 1024 * 1024;
const KEEP_MONTHS = 12;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

const vacancyFromRow = (row: any) => ({
  id: row.id, title: row.title, personType: row.person_type, department: row.department, jobType: row.job_type, places: row.places, description: row.description, requirements: row.requirements, salary: row.salary, closesOn: row.closes_on, status: row.status, isOpen: row.status === "OPEN" && row.closes_on >= todayBd(), createdAt: toIso(row.created_at),
  candidates: Number(row.candidates || 0), fresh: Number(row.fresh || 0), interviews: Number(row.interviews || 0), hired: Number(row.hired || 0),
});
const VACANCY = `SELECT v.*, (SELECT COUNT(*) FROM hr_candidates c WHERE c.vacancy_id = v.id) AS candidates, (SELECT COUNT(*) FROM hr_candidates c WHERE c.vacancy_id = v.id AND c.stage = 'NEW') AS fresh,
  (SELECT COUNT(*) FROM hr_candidates c WHERE c.vacancy_id = v.id AND c.stage = 'INTERVIEW') AS interviews, (SELECT COUNT(*) FROM hr_candidates c WHERE c.vacancy_id = v.id AND c.stage = 'HIRED') AS hired FROM hr_vacancies v`;
const CANDIDATE_COLS = "c.id, c.vacancy_id, c.full_name, c.email, c.phone, c.cover, c.cv_name, c.stage, c.interview_at, c.interview_place, c.hired_no, c.source, c.created_at";
const candidateFromRow = (row: any) => ({
  id: row.id, vacancyId: row.vacancy_id, fullName: row.full_name, email: row.email, phone: row.phone || "", cover: row.cover, cvName: row.cv_name || "", stage: row.stage, interviewAt: toIso(row.interview_at), interviewPlace: row.interview_place, hiredNo: row.hired_no || "", source: row.source, createdAt: toIso(row.created_at),
  average: row.average === null || row.average === undefined ? null : Number(row.average),
});

const cvOf = (body: any) => {
  if (!body?.cvBase64) return null;
  const name = text(body.cvName, "File name", 200, true).replace(/[\\/]/g, "_");
  const content = Buffer.from(String(body.cvBase64), "base64");
  const pdf = /\.pdf$/i.test(name) && content.subarray(0, 5).toString("latin1") === "%PDF-", docx = /\.docx$/i.test(name) && content.subarray(0, 2).toString("latin1") === "PK";
  if (!pdf && !docx) fail(400, "The CV must be a PDF or a Word (.docx) file.");
  if (content.length > MAX_CV) fail(413, "The CV must be 5 MB or smaller.");
  return { name, mime: pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document", content };
};

const addCandidate = async (institutionId: string, vacancyId: string, body: any, source: "PUBLIC" | "OFFICE", by: string) => {
  const values = { name: text(body?.fullName, "Name", 150, true), email: email(body?.email) || fail(400, "Email is required."), phone: phone(body?.phone), cover: text(body?.cover, "Why you apply", 4000) };
  const cv = cvOf(body);
  if (source === "PUBLIC" && (!cv || !values.phone)) fail(400, "Add your phone number and your CV.");
  const id = newId(), token = randomBytes(24).toString("base64url");
  const { rows } = await postgresService.query(
    `INSERT INTO hr_candidates (id, vacancy_id, full_name, email, phone, cover, cv_name, cv_mime, cv, token_hash, source) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (vacancy_id, email) DO NOTHING RETURNING id`,
    [id, vacancyId, values.name, values.email, values.phone, values.cover, cv?.name || null, cv?.mime || null, cv?.content || null, hash(token), source]);
  if (!rows[0]) fail(409, "There is already an application for this post with this email.");
  await postgresService.query("INSERT INTO hr_candidate_notes (id, candidate_id, by_name, stage, note) VALUES ($1, $2, $3, 'NEW', '')", [newId(), id, by]);
  return { id, token };
};

export const recruitService = {
  async code(institutionId: string) {
    return ((await postgresService.query("SELECT code FROM erp_tenants WHERE id = $1", [institutionId])).rows[0]?.code || "").toLowerCase() as string;
  },
  async list(institutionId: string) {
    return (await postgresService.query(`${VACANCY} WHERE v.institution_id = $1 ORDER BY (v.status = 'CLOSED'), v.closes_on DESC`, [institutionId])).rows.map(vacancyFromRow);
  },
  async vacancy(institutionId: string, id: string) {
    const { rows: [row] } = await postgresService.query(`${VACANCY} WHERE v.institution_id = $1 AND v.id = $2`, [institutionId, id]);
    if (!row) return fail(404, "Vacancy not found.");
    const { rows } = await postgresService.query(`SELECT ${CANDIDATE_COLS}, (SELECT ROUND(AVG(n.score), 1) FROM hr_candidate_notes n WHERE n.candidate_id = c.id) AS average FROM hr_candidates c WHERE c.vacancy_id = $1 ORDER BY c.created_at`, [id]);
    return { ...vacancyFromRow(row), list: rows.map(candidateFromRow) };
  },

  async save(actor: Actor, id: string | null, body: any) {
    const values = {
      title: text(body?.title, "Post", 150, true), person_type: oneOf(body?.personType, "Kind of work", ["TEACHER", "STAFF"] as const, "STAFF"), department: text(body?.department, "Department", 100), job_type: oneOf(body?.jobType, "Job type", JOB_TYPES, "FULL_TIME"), places: whole(body?.places ?? 1, "Places", 1, 500),
      description: text(body?.description, "The work", 6000, true), requirements: text(body?.requirements, "What is needed", 6000), salary: text(body?.salary, "Pay", 120), closes_on: date(body?.closesOn, "Apply until", true), status: oneOf(body?.status, "State", ["DRAFT", "OPEN", "CLOSED"] as const, "DRAFT"),
    };
    if (values.status === "OPEN" && (values.closes_on as string) < todayBd()) fail(400, "\"Apply until\" is in the past.");
    const key = id || newId(), columns = Object.keys(values);
    const { rowCount } = await postgresService.query(id
      ? `UPDATE hr_vacancies SET ${columns.map((name, index) => `${name} = $${index + 3}`).join(", ")} WHERE institution_id = $1 AND id = $2`
      : `INSERT INTO hr_vacancies (institution_id, id, ${columns.join(", ")}) VALUES ($1, $2, ${columns.map((_, index) => `$${index + 3}`).join(", ")})`, [actor.institutionId, key, ...Object.values(values)]);
    if (!rowCount) fail(404, "Vacancy not found.");
    await audit(postgresService, actor, "hr.vacancy.save", "hr_vacancy", key, `Saved vacancy ${values.title} (${values.status.toLowerCase()}).`);
    return this.vacancy(actor.institutionId, key);
  },

  async addByOffice(actor: Actor, id: string, body: any) {
    const vacancy = await this.vacancy(actor.institutionId, id);
    if (vacancy.status === "CLOSED") fail(409, "This vacancy is closed.");
    await addCandidate(actor.institutionId, id, body, "OFFICE", actor.email);
    return this.vacancy(actor.institutionId, id);
  },

  async candidateRow(institutionId: string, id: string, extra = "") {
    const { rows: [row] } = await postgresService.query(`SELECT ${CANDIDATE_COLS}${extra}, v.title, v.person_type, v.department, v.status AS vacancy_status FROM hr_candidates c JOIN hr_vacancies v ON v.id = c.vacancy_id WHERE v.institution_id = $1 AND c.id = $2`, [institutionId, id]);
    return row || fail(404, "Application not found.");
  },
  async candidate(institutionId: string, id: string) {
    const row = await this.candidateRow(institutionId, id);
    const { rows } = await postgresService.query("SELECT * FROM hr_candidate_notes WHERE candidate_id = $1 ORDER BY created_at DESC", [id]);
    return { ...candidateFromRow(row), title: row.title, personType: row.person_type, department: row.department, canEmail: isSmtpConfigured() && isDeliverableEmail(row.email), notes: rows.map((note: any) => ({ id: note.id, by: note.by_name, stage: note.stage, score: note.score, note: note.note, emailed: note.emailed, at: toIso(note.created_at) })) };
  },
  async cv(institutionId: string, id: string) {
    const row = await this.candidateRow(institutionId, id, ", c.cv, c.cv_mime");
    if (!row.cv) fail(404, "No CV was given.");
    return { fileName: row.cv_name as string, mimeType: row.cv_mime as string, content: row.cv as Buffer, download: row.cv_mime !== "application/pdf" };
  },

  // A note, a score, or the next stage; the candidate hears by email when HR ticks it.
  async move(actor: Actor, id: string, body: any) {
    const row = await this.candidateRow(actor.institutionId, id);
    const stage = body?.stage ? oneOf(body.stage, "Stage", STAGES) : null;
    if (stage && row.stage === "HIRED") fail(409, "This person is already hired.");
    const note = text(body?.note, "Note", 2000), score = body?.score ? whole(body.score, "Score", 1, 10) : null;
    if (!stage && !note && score === null) fail(400, "Write a note, a score, or choose a stage.");
    const interview = stage === "INTERVIEW" ? { at: new Date(String(body?.interviewAt || "")), place: text(body?.interviewPlace, "Place or link", 300, true) } : null;
    if (interview && Number.isNaN(interview.at.getTime())) fail(400, "Give the date and time of the interview.");
    const message = text(body?.message, "Message", 3000);
    let emailed = false;
    if (body?.tell === true) {
      if (!message) fail(400, "Write the message for the candidate.");
      if (!isSmtpConfigured() || !isDeliverableEmail(row.email)) fail(409, "Email cannot be sent to this address. Save without the email and call the person.");
      const { rows: [tenant] } = await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [actor.institutionId]);
      const rows: [string, string][] = [["Post", row.title], ...(interview ? [["When", interview.at.toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "full", timeStyle: "short" })], ["Where", interview.place]] as [string, string][] : [])];
      await deliverMessage(actor.institutionId, { id: null as any, email: row.email, name: row.full_name, phone: "" }, { kind: "RECRUITMENT", sentBy: actor.email, brand: tenant.name, subject: `Your application: ${row.title}`, title: `Your application: ${row.title}`, body: message, rows });
      const { rows: [log] } = await postgresService.query("SELECT status FROM erp_email_log WHERE institution_id = $1 AND kind = 'RECRUITMENT' AND recipient = $2 ORDER BY created_at DESC LIMIT 1", [actor.institutionId, row.email]);
      if (log?.status !== "SENT") fail(502, "The email could not be sent, so nothing was changed. Try again, or save without the email.");
      emailed = true;
    }
    await inTx(async (tx) => {
      if (stage) await tx.query("UPDATE hr_candidates SET stage = $2, interview_at = COALESCE($3, interview_at), interview_place = COALESCE($4, interview_place) WHERE id = $1", [id, stage, interview?.at.toISOString() || null, interview?.place || null]);
      await tx.query("INSERT INTO hr_candidate_notes (id, candidate_id, by_name, stage, score, note, emailed) VALUES ($1, $2, $3, $4, $5, $6, $7)", [newId(), id, actor.email, stage, score, [note, emailed ? `Emailed: ${message}` : ""].filter(Boolean).join("\n"), emailed]);
      if (stage) await audit(tx, actor, "hr.candidate.stage", "hr_candidate", id, `${row.full_name} for ${row.title}: ${stage.toLowerCase()}.`);
    });
    return this.candidate(actor.institutionId, id);
  },

  // Makes the teacher or staff record from the application.
  async hire(actor: Actor, id: string, body: any) {
    const row = await this.candidateRow(actor.institutionId, id);
    if (row.stage === "HIRED") fail(409, "This person is already hired.");
    if (row.stage !== "OFFERED") fail(409, "Move the application to \"Offered\" first.");
    const input = { employeeNo: body?.employeeNo, fullName: row.full_name, email: row.email, phone: row.phone || "", designation: text(body?.designation, "Post", 100) || row.title, joinedOn: date(body?.joinedOn, "Joins on", true), status: "ACTIVE" };
    const person = row.person_type === "TEACHER" ? await teachersService.create(actor, { ...input, departmentId: body?.departmentId }) : await employeesService.createStaff(actor, { ...input, department: row.department });
    await postgresService.query("UPDATE hr_candidates SET stage = 'HIRED', hired_no = $2 WHERE id = $1", [id, person.employeeNo]);
    await postgresService.query("INSERT INTO hr_candidate_notes (id, candidate_id, by_name, stage, note) VALUES ($1, $2, $3, 'HIRED', $4)", [newId(), id, actor.email, `Employee number ${person.employeeNo}, joins ${input.joinedOn}`]);
    await audit(postgresService, actor, "hr.candidate.hire", "hr_candidate", id, `Hired ${row.full_name} as ${input.designation} (${person.employeeNo}).`);
    return this.candidate(actor.institutionId, id);
  },
  async remove(actor: Actor, id: string) {
    const row = await this.candidateRow(actor.institutionId, id);
    await postgresService.query("DELETE FROM hr_candidates WHERE id = $1", [id]);
    await audit(postgresService, actor, "hr.candidate.delete", "hr_candidate", id, `Deleted an application for ${row.title}.`);
    return { id };
  },
  async clearOld(): Promise<number> {
    return (await postgresService.query("DELETE FROM hr_candidates c USING hr_vacancies v WHERE v.id = c.vacancy_id AND c.stage <> 'HIRED' AND v.closes_on < CURRENT_DATE - MAKE_INTERVAL(months => $1) AND v.institution_id NOT LIKE 'test-%'", [KEEP_MONTHS])).rowCount || 0;
  },

  // ---- The public side ---------------------------------------------------------------
  async publicTenant(code: string) {
    const tenant = await tenantByCode(code);
    const { rows: [active] } = await postgresService.query("SELECT 1 FROM erp_tenant_modules WHERE tenant_id = $1 AND module_id = 'hr' AND status = 'ACTIVE'", [tenant.id]);
    if (!active) fail(404, "This institution has no careers page.");
    return tenant;
  },
  async publicList(code: string) {
    const tenant = await this.publicTenant(code);
    const { rows } = await postgresService.query("SELECT * FROM hr_vacancies WHERE institution_id = $1 AND status = 'OPEN' AND closes_on >= $2 ORDER BY closes_on", [tenant.id, todayBd()]);
    return { institution: tenant.name, vacancies: rows.map(vacancyFromRow).map(({ candidates, fresh, interviews, hired, status, isOpen, createdAt, ...item }: any) => item) };
  },
  async publicApply(code: string, id: string, body: any) {
    const tenant = await this.publicTenant(code);
    const { rows: [vacancy] } = await postgresService.query("SELECT id, title FROM hr_vacancies WHERE institution_id = $1 AND id = $2 AND status = 'OPEN' AND closes_on >= $3", [tenant.id, id, todayBd()]);
    if (!vacancy) fail(404, "This post is no longer open.");
    if (body?.agree !== true) fail(400, "Agree to your details being kept for this post.");
    // A field people do not see: only programs fill it.
    if (body?.website) return { token: randomBytes(24).toString("base64url"), title: vacancy.title };
    const { token } = await addCandidate(tenant.id, vacancy.id, body, "PUBLIC", "Candidate");
    return { token, title: vacancy.title };
  },
  async publicState(token: string) {
    const { rows: [row] } = await postgresService.query("SELECT c.full_name, c.stage, c.interview_at, c.interview_place, c.created_at, v.title, t.name AS institution FROM hr_candidates c JOIN hr_vacancies v ON v.id = c.vacancy_id JOIN erp_tenants t ON t.id = v.institution_id WHERE c.token_hash = $1", [hash(token)]);
    if (!row) return fail(404, "This link is not valid, or the application was deleted.");
    return { name: row.full_name, title: row.title, institution: row.institution, stage: row.stage === "SHORTLISTED" ? "NEW" : row.stage, sentAt: toIso(row.created_at), interviewAt: row.stage === "INTERVIEW" ? toIso(row.interview_at) : null, interviewPlace: row.stage === "INTERVIEW" ? row.interview_place : "" };
  },
  async publicWithdraw(token: string) {
    const { rowCount } = await postgresService.query("DELETE FROM hr_candidates WHERE token_hash = $1 AND stage <> 'HIRED'", [hash(token)]);
    if (!rowCount) fail(404, "This link is not valid, or the application was deleted.");
    return { deleted: true };
  },
};
