import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { date, fail, inTx, one, text, todayBd } from "../academics/academics.common";
import { examsService } from "../academics/teaching.service";
import { newId, toIso } from "../hostel/hostel.common";
import { appUrl } from "../hostel/hostel-payment-links";
import { decryptSecret, encryptSecret, hasEncryptionKey } from "../hostel/hostel-secrets";
import { Actor, audit } from "../identity/identity.service";
import { qrSvg } from "../library/library-desk.service";
import { notificationService } from "../notifications/notifications.service";
import { finishRequest } from "../portal/student-requests.service";
import { fieldsIn } from "./certificate-setup.service";

// A certificate is prepared by the office, signed by the people named on it, and sealed at that
// moment with the institution's own key. Its code (and QR) lets anyone check it without signing in:
// the check works out the seal again, so a record changed later in the database no longer passes.

const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => [...randomBytes(12)].map((byte) => LETTERS[byte % LETTERS.length]).join("");
export const cleanCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
const showCode = (code: string) => code.replace(/(.{4})(?=.)/g, "$1-");
const niceDate = (value: string | null) => (value ? new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "");

const SELECT = `SELECT c.*, t.code AS institution_code, t.name AS institution_name, p.name AS template_name,
    (SELECT COUNT(*)::int FROM cert_checks k WHERE k.certificate_id = c.id) AS checks,
    (SELECT COALESCE(json_agg(json_build_object('position', s.position, 'name', s.name, 'designation', s.designation, 'onPaper', s.on_paper, 'signedAt', s.signed_at, 'signatoryId', s.signatory_id) ORDER BY s.position), '[]') FROM cert_signatures s WHERE s.certificate_id = c.id) AS signatures
  FROM cert_certificates c JOIN erp_tenants t ON t.id = c.institution_id LEFT JOIN cert_templates p ON p.id = c.template_id`;
const numberOf = (row: any) => `${row.institution_code}-${row.serial_year}-${String(row.serial_no).padStart(5, "0")}`;
const fromRow = (row: any) => ({
  id: row.id, number: numberOf(row), code: showCode(row.code), holderName: row.holder_name, holderNo: row.holder_no, title: row.title, templateName: row.template_name, issuedOn: row.issued_on,
  status: row.status, statusNote: row.status_note, checks: row.checks, createdBy: row.created_by, createdAt: toIso(row.created_at), issuedAt: toIso(row.issued_at),
  signatures: row.signatures.map((item: any) => ({ name: item.name, designation: item.designation, onPaper: item.onPaper, signedAt: toIso(item.signedAt) })),
});

// ---- The seal --------------------------------------------------------------------------

const sealedText = (row: any) => JSON.stringify([
  row.id, row.institution_id, row.serial_year, row.serial_no, row.code, row.holder_name, row.holder_no, row.title, row.body, row.issued_on,
  row.signatures.map((item: any) => [item.position, item.name, item.designation, item.onPaper, toIso(item.signedAt)]),
]);

// The institution's key. One that can no longer be opened (the server's secret changed) is retired.
const activeKey = async (tx: PoolClient, institutionId: string) => {
  if (!hasEncryptionKey()) fail(503, "Certificates cannot be sealed yet: HOSTEL_SECRET_KEY is not set on the server.");
  const { rows: [found] } = await tx.query("SELECT * FROM cert_keys WHERE institution_id = $1 AND retired_at IS NULL FOR UPDATE", [institutionId]);
  if (found) {
    try {
      return { id: found.id as string, privateKey: decryptSecret(found.private_key) };
    } catch {
      await tx.query("UPDATE cert_keys SET retired_at = NOW() WHERE id = $1", [found.id]);
    }
  }
  const pair = generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const id = newId();
  await tx.query("INSERT INTO cert_keys (id, institution_id, public_key, private_key) VALUES ($1, $2, $3, $4)", [id, institutionId, pair.publicKey, encryptSecret(pair.privateKey)]);
  return { id, privateKey: pair.privateKey as string };
};

const sealHolds = async (row: any) => {
  if (!row.seal || !row.key_id) return false;
  const { rows: [key] } = await postgresService.query("SELECT public_key FROM cert_keys WHERE id = $1 AND institution_id = $2", [row.key_id, row.institution_id]);
  return Boolean(key) && verify(null, Buffer.from(sealedText(row)), createPublicKey(key.public_key), Buffer.from(row.seal, "base64"));
};

// When the last person who signs here has signed: seal it, finish the request, tell the student.
const issueIfSigned = async (tx: PoolClient, actor: Actor, id: string): Promise<(() => Promise<unknown>) | null> => {
  const { rows: [row] } = await tx.query(`${SELECT} WHERE c.id = $1`, [id]);
  if (row.signatures.some((item: any) => !item.onPaper && !item.signedAt)) return null;
  const key = await activeKey(tx, row.institution_id);
  const seal = sign(null, Buffer.from(sealedText(row)), createPrivateKey(key.privateKey)).toString("base64");
  await tx.query("UPDATE cert_certificates SET status = 'ISSUED', seal = $2, key_id = $3, issued_at = NOW() WHERE id = $1", [id, seal, key.id]);
  await audit(tx, actor, "Issued", "Certificate", id, `Issued ${row.title} ${numberOf(row)} to ${row.holder_name}.`);
  if (row.request_id) await finishRequest(tx, actor, row.request_id, `${row.title} no. ${numberOf(row)} is ready. It is in your portal under Certificates and documents.`);
  if (!row.student_id) return null;
  return async () => {
    const { rows } = await postgresService.query(
      "SELECT u.id, u.linked_id FROM erp_users u JOIN acad_students s ON s.institution_id = u.institution_id AND LOWER(s.student_no) = LOWER(u.linked_id) WHERE s.id = $1 AND u.linked_type = 'STUDENT' AND u.status = 'ACTIVE'", [row.student_id]);
    await notificationService.send(rows.map((user: any) => ({ institutionId: row.institution_id, userId: user.id, kind: "CERTIFICATE", title: `Your ${row.title} is ready`, body: `Number ${numberOf(row)}. You can print it from your portal.`, studentNo: user.linked_id, link: "/portal?tab=certificates", refKey: `certificate:${id}` })));
  };
};

const askToSign = async (institutionId: string, ids: string[]) => {
  const { rows } = await postgresService.query(
    `SELECT g.user_id, COUNT(*)::int AS n, MAX(s.certificate_id) AS last FROM cert_signatures s JOIN cert_signatories g ON g.id = s.signatory_id
     WHERE s.certificate_id = ANY($1) AND s.signed_at IS NULL AND NOT s.on_paper AND g.user_id IS NOT NULL GROUP BY g.user_id`, [ids]);
  await notificationService.send(rows.map((row: any) => ({ institutionId, userId: row.user_id, kind: "CERTIFICATE", title: `${row.n} certificate(s) wait for your signature`, body: "Open Certificates, To sign.", link: "/admin/certificate/sign", refKey: `cert-sign:${row.last}` })));
};

// ---- Making them -----------------------------------------------------------------------

type Holder = { studentId: string | null; name: string; no: string; facts: Record<string, string> };

const holderOf = async (institutionId: string, studentId: string, fields: string[]): Promise<Holder> => {
  const row = await one(
    `SELECT st.*, p.name AS program, p.term_label, d.name AS department, s.name AS section_name, s.term_no, se.name AS session FROM acad_students st JOIN acad_programs p ON p.id = st.program_id
     LEFT JOIN acad_departments d ON d.id = p.department_id LEFT JOIN acad_sections s ON s.id = st.section_id LEFT JOIN acad_sessions se ON se.id = s.session_id
     WHERE st.institution_id = $1 AND st.id = $2`, [institutionId, studentId], "Student not found.");
  const cgpa = fields.includes("cgpa") ? (await examsService.transcript(institutionId, studentId)).cgpa : null;
  return {
    studentId, name: row.full_name, no: row.student_no,
    facts: {
      name: row.full_name, studentId: row.student_no, program: row.program, department: row.department || "", section: row.section_name ? `${row.term_label} ${row.term_no}, section ${row.section_name}` : "",
      session: row.session || "", guardian: row.guardian_name, dateOfBirth: niceDate(row.date_of_birth), admitted: niceDate(row.admission_date), cgpa: cgpa === null ? "" : cgpa.toFixed(2),
    },
  };
};

const fillIn = (words: string, facts: Record<string, string>, label: string) => {
  const missing = fieldsIn(words).filter((field) => !facts[field]);
  if (missing.length) fail(400, `${label}: nothing is recorded for ${missing.map((field) => `{{${field}}}`).join(", ")}. Add it to the student's record, or change the text.`);
  return words.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (_, field) => facts[field]);
};

export const certificatesService = {
  async list(institutionId: string, filters: { status?: string; search?: string }) {
    const { rows } = await postgresService.query(
      `${SELECT} WHERE c.institution_id = $1 AND ($2 = '' OR c.status = $2)
         AND ($3 = '' OR c.holder_name ILIKE '%' || $3 || '%' OR c.holder_no ILIKE $3 || '%' OR c.title ILIKE '%' || $3 || '%' OR c.code = $4)
       ORDER BY c.created_at DESC LIMIT 300`, [institutionId, filters.status || "", (filters.search || "").replace(/[%_\\]/g, "\\$&"), cleanCode(filters.search || "")]);
    return rows.map(fromRow);
  },

  async summary(institutionId: string) {
    const [{ rows: [row] }, { rows: requests }, { rows: checks }] = await Promise.all([
      postgresService.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'ISSUED')::int AS issued, COUNT(*) FILTER (WHERE status = 'WAITING')::int AS waiting, COUNT(*) FILTER (WHERE status = 'REVOKED')::int AS revoked,
           (SELECT COUNT(*)::int FROM cert_checks k JOIN cert_certificates c ON c.id = k.certificate_id WHERE c.institution_id = $1 AND k.checked_at > NOW() - INTERVAL '30 days') AS checks
         FROM cert_certificates WHERE institution_id = $1`, [institutionId]),
      // Approved in Application Management, and not made yet.
      postgresService.query(
        `SELECT r.id, r.student_no, r.student_name, r.answers, r.decided_at, st.id AS student_id FROM student_requests r JOIN acad_students st ON st.institution_id = r.institution_id AND LOWER(st.student_no) = LOWER(r.student_no)
         WHERE r.institution_id = $1 AND r.kind = 'CERTIFICATE' AND r.status = 'APPROVED' AND NOT EXISTS (SELECT 1 FROM cert_certificates c WHERE c.request_id = r.id AND c.status IN ('WAITING', 'ISSUED'))
         ORDER BY r.decided_at LIMIT 100`, [institutionId]),
      postgresService.query(
        `SELECT k.checked_at, k.via, k.result, c.holder_name, c.title FROM cert_checks k JOIN cert_certificates c ON c.id = k.certificate_id WHERE c.institution_id = $1 ORDER BY k.checked_at DESC LIMIT 50`, [institutionId]),
    ]);
    return {
      ...row,
      requests: requests.map((item: any) => ({ id: item.id, studentId: item.student_id, studentNo: item.student_no, studentName: item.student_name, wanted: item.answers?.certificate || "", purpose: item.answers?.purpose || "", approvedAt: toIso(item.decided_at) })),
      recentChecks: checks.map((item: any) => ({ at: toIso(item.checked_at), via: item.via, result: item.result, holderName: item.holder_name, title: item.title })),
    };
  },

  // Students of a section, or found by name or ID, to make certificates for.
  async people(institutionId: string, filters: { sectionId?: string; search?: string }) {
    const { rows } = await postgresService.query(
      `SELECT st.id, st.student_no, st.full_name, st.status, p.name AS program FROM acad_students st JOIN acad_programs p ON p.id = st.program_id
       WHERE st.institution_id = $1 AND ($2 = '' OR st.section_id = $2) AND ($3 = '' OR st.student_no ILIKE $3 || '%' OR st.full_name ILIKE '%' || $3 || '%') ORDER BY st.student_no LIMIT 200`,
      [institutionId, filters.sectionId || "", (filters.search || "").replace(/[%_\\]/g, "\\$&")]);
    return rows.map((row: any) => ({ id: row.id, studentNo: row.student_no, fullName: row.full_name, status: row.status, program: row.program }));
  },

  // body: templateId, studentIds or holderName, issuedOn, purpose, words (for one holder), requestId, preview.
  async prepare(actor: Actor, body: any) {
    const template = await one("SELECT * FROM cert_templates WHERE institution_id = $1 AND id = $2 AND is_active", [actor.institutionId, String(body?.templateId || "")], "Choose a template that is in use.");
    const studentIds: string[] = Array.isArray(body?.studentIds) ? [...new Set<string>(body.studentIds.map(String))] : [];
    const guest = text(body?.holderName, "Name", 150);
    if (!studentIds.length && !guest) fail(400, "Choose at least one student, or write a name.");
    if (studentIds.length > 200) fail(400, "Make at most 200 certificates at a time.");
    const issuedOn = date(body?.issuedOn, "Date") || todayBd();
    const words = text(body?.words, "Text", 3000) || template.body;
    if (body?.words && studentIds.length > 1) fail(400, "The text can be changed only when making one certificate.");
    const institution = await one("SELECT name FROM erp_tenants WHERE id = $1", [actor.institutionId], "Institution not found.");
    const shared = { institution: institution.name as string, date: niceDate(issuedOn), purpose: text(body?.purpose, "Purpose", 300) };
    const fields = fieldsIn(words);
    const holders: Holder[] = guest && !studentIds.length ? [{ studentId: null, name: guest, no: "", facts: { name: guest } }] : [];
    for (const id of studentIds) holders.push(await holderOf(actor.institutionId, id, fields));
    const made = holders.map((holder) => ({ holder, body: fillIn(words, { ...holder.facts, ...shared }, holder.name) }));
    if (body?.preview === true) {
      const { rows } = await postgresService.query("SELECT id, name, designation FROM cert_signatories WHERE institution_id = $1 AND id = ANY($2)", [actor.institutionId, template.signatory_ids]);
      return {
        count: made.length, institution: shared.institution, preview: made.slice(0, 1).map((item) => ({ holderName: item.holder.name, title: template.title, body: item.body })),
        signatures: (template.signatory_ids as string[]).map((id) => rows.find((row: any) => row.id === id)).filter(Boolean).map((row: any) => ({ name: row.name, designation: row.designation })),
      };
    }

    const requestId = text(body?.requestId, "Request", 64) || null;
    const after: (() => Promise<unknown>)[] = [];
    const ids: string[] = [];
    await inTx(async (tx) => {
      // Numbers follow each other without gaps or twins.
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`certificates|${actor.institutionId}`]);
      if (requestId) {
        const { rows: [request] } = await tx.query("SELECT r.status, st.id AS student_id FROM student_requests r JOIN acad_students st ON st.institution_id = r.institution_id AND LOWER(st.student_no) = LOWER(r.student_no) WHERE r.institution_id = $1 AND r.id = $2 AND r.kind = 'CERTIFICATE' FOR UPDATE OF r", [actor.institutionId, requestId]);
        if (!request || request.status !== "APPROVED") fail(409, "That request is not waiting for a certificate.");
        if (holders.length !== 1 || holders[0].studentId !== request.student_id) fail(400, "The request is from another student.");
        if ((await tx.query("SELECT 1 FROM cert_certificates WHERE request_id = $1 AND status IN ('WAITING', 'ISSUED')", [requestId])).rows[0]) fail(409, "A certificate was made for this request already.");
      }
      const { rows: signers } = await tx.query("SELECT * FROM cert_signatories WHERE institution_id = $1 AND id = ANY($2)", [actor.institutionId, template.signatory_ids]);
      const ordered = (template.signatory_ids as string[]).map((id) => signers.find((item: any) => item.id === id)).filter(Boolean);
      const gone = ordered.find((item: any) => !item.is_active || (item.valid_until && item.valid_until < todayBd()));
      if (gone) fail(409, `${gone.name} no longer signs certificates. Choose other signatories in the template.`);
      const year = Number(issuedOn.slice(0, 4));
      const { rows: [last] } = await tx.query("SELECT COALESCE(MAX(serial_no), 0)::int AS n FROM cert_certificates WHERE institution_id = $1 AND serial_year = $2", [actor.institutionId, year]);
      for (const [index, item] of made.entries()) {
        const id = newId();
        ids.push(id);
        await tx.query(
          `INSERT INTO cert_certificates (id, institution_id, template_id, serial_year, serial_no, code, student_id, holder_name, holder_no, title, body, layout, colour, issued_on, request_id, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
          [id, actor.institutionId, template.id, year, last.n + index + 1, newCode(), item.holder.studentId, item.holder.name, item.holder.no, template.title, item.body, template.layout, template.colour, issuedOn, requestId, actor.email]);
        for (const [position, signer] of ordered.entries()) {
          await tx.query("INSERT INTO cert_signatures (certificate_id, position, signatory_id, name, designation, on_paper) VALUES ($1, $2, $3, $4, $5, $6)", [id, position + 1, signer.id, signer.name, signer.designation, !signer.user_id]);
        }
        const tell = await issueIfSigned(tx, actor, id);
        if (tell) after.push(tell);
      }
      await audit(tx, actor, "Created", "Certificate", ids[0], `Prepared ${made.length} ${template.title}.`);
    });
    for (const work of after) await work().catch((err) => console.error("[Certificates]", err?.message));
    await askToSign(actor.institutionId, ids);
    const { rows } = await postgresService.query(`${SELECT} WHERE c.id = ANY($1) ORDER BY c.serial_no`, [ids]);
    return { certificates: rows.map(fromRow) };
  },

  // ---- Signing ----

  async toSign(actor: Actor) {
    const { rows } = await postgresService.query(
      `${SELECT} WHERE c.institution_id = $1 AND c.status = 'WAITING' AND EXISTS (SELECT 1 FROM cert_signatures s JOIN cert_signatories g ON g.id = s.signatory_id WHERE s.certificate_id = c.id AND s.signed_at IS NULL AND g.user_id = $2)
       ORDER BY c.created_at LIMIT 300`, [actor.institutionId, actor.userId]);
    const { rows: done } = await postgresService.query(
      `SELECT s.signed_at, c.title, c.holder_name, c.status FROM cert_signatures s JOIN cert_signatories g ON g.id = s.signatory_id JOIN cert_certificates c ON c.id = s.certificate_id
       WHERE c.institution_id = $1 AND g.user_id = $2 AND s.signed_at IS NOT NULL ORDER BY s.signed_at DESC LIMIT 50`, [actor.institutionId, actor.userId]);
    const { rows: [me] } = await postgresService.query("SELECT COUNT(*)::int AS n FROM cert_signatories WHERE institution_id = $1 AND user_id = $2 AND is_active", [actor.institutionId, actor.userId]);
    return {
      isSignatory: me.n > 0, waiting: rows.map((row: any) => ({ ...fromRow(row), body: row.body })),
      signed: done.map((row: any) => ({ at: toIso(row.signed_at), title: row.title, holderName: row.holder_name, status: row.status })),
    };
  },

  async sign(actor: Actor, body: any) {
    const ids: string[] = Array.isArray(body?.ids) ? [...new Set<string>(body.ids.map(String))].slice(0, 300) : [];
    if (!ids.length) fail(400, "Choose the certificates to sign.");
    const after: (() => Promise<unknown>)[] = [];
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT id FROM cert_certificates WHERE institution_id = $1 AND id = ANY($2) AND status = 'WAITING' ORDER BY id FOR UPDATE", [actor.institutionId, ids]);
      let signed = 0;
      for (const { id } of rows) {
        const { rowCount } = await tx.query(
          `UPDATE cert_signatures s SET signed_at = date_trunc('milliseconds', NOW()) FROM cert_signatories g WHERE s.certificate_id = $1 AND s.signed_at IS NULL AND NOT s.on_paper AND g.id = s.signatory_id AND g.user_id = $2
             AND g.is_active AND (g.valid_until IS NULL OR g.valid_until >= $3)`, [id, actor.userId, todayBd()]);
        if (!rowCount) continue;
        signed += 1;
        const tell = await issueIfSigned(tx, actor, id);
        if (tell) after.push(tell);
      }
      if (!signed) fail(409, "None of these wait for your signature.");
      await audit(tx, actor, "Signed", "Certificate", rows[0].id, `Signed ${signed} certificate(s).`);
    });
    for (const work of after) await work().catch((err) => console.error("[Certificates]", err?.message));
    return this.toSign(actor);
  },

  // Before it is issued: the office takes it back, or a signatory will not sign it.
  async cancel(actor: Actor, id: string, body: any, mayManage: boolean) {
    const note = text(body?.reason, "Reason", 500, true);
    await inTx(async (tx) => {
      const { rows: [row] } = await tx.query("SELECT * FROM cert_certificates WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      if (!row) fail(404, "Certificate not found.");
      if (!mayManage && !(await tx.query("SELECT 1 FROM cert_signatures s JOIN cert_signatories g ON g.id = s.signatory_id WHERE s.certificate_id = $1 AND g.user_id = $2", [id, actor.userId])).rows[0]) fail(403, "Only the office or a signatory can do this.");
      if (row.status !== "WAITING") fail(409, row.status === "ISSUED" ? "It is issued. Revoke it instead." : "It is closed already.");
      await tx.query("UPDATE cert_certificates SET status = 'CANCELLED', status_note = $2 WHERE id = $1", [id, note]);
      await audit(tx, actor, "Cancelled", "Certificate", id, `Stopped ${row.title} of ${row.holder_name}: ${note}`);
    });
    return { cancelled: true };
  },

  async revoke(actor: Actor, id: string, body: any) {
    const note = text(body?.reason, "Reason", 500, true);
    const { rows: [row] } = await postgresService.query("UPDATE cert_certificates SET status = 'REVOKED', status_note = $3 WHERE institution_id = $1 AND id = $2 AND status = 'ISSUED' RETURNING *", [actor.institutionId, id, note]);
    if (!row) fail(409, "Only an issued certificate can be revoked.");
    await audit(postgresService, actor, "Revoked", "Certificate", id, `Revoked ${row.title} of ${row.holder_name}: ${note}`);
    return this.view(actor.institutionId, id);
  },

  // ---- Looking at one ----

  // Everything the printed page needs. studentId limits it to that student's own, once issued.
  async view(institutionId: string, id: string, studentId?: string) {
    const row = await one(`${SELECT} WHERE c.institution_id = $1 AND c.id = $2 AND ($3::text IS NULL OR (c.student_id = $3 AND c.status IN ('ISSUED', 'REVOKED')))`, [institutionId, id, studentId || null], "Certificate not found.");
    const { rows: pictures } = await postgresService.query(
      "SELECT s.position, g.signature, g.signature_type FROM cert_signatures s JOIN cert_signatories g ON g.id = s.signatory_id WHERE s.certificate_id = $1 AND s.signed_at IS NOT NULL AND g.signature IS NOT NULL", [id]);
    const url = `${appUrl()}/verify/${row.code}`;
    return {
      ...fromRow(row), body: row.body, layout: row.layout, colour: row.colour, institution: row.institution_name, verifyUrl: url, qr: row.status === "ISSUED" ? await qrSvg(`${url}?q=1`) : "",
      signatures: row.signatures.map((item: any) => {
        const picture = pictures.find((p: any) => p.position === item.position);
        return { name: item.name, designation: item.designation, onPaper: item.onPaper, signedAt: toIso(item.signedAt), picture: picture ? `data:${picture.signature_type};base64,${picture.signature.toString("base64")}` : null };
      }),
    };
  },

  async ofStudent(studentId: string) {
    const { rows } = await postgresService.query(`${SELECT} WHERE c.student_id = $1 AND c.status IN ('ISSUED', 'REVOKED') ORDER BY c.issued_at DESC`, [studentId]);
    return rows.map((row: any) => ({ id: row.id, number: numberOf(row), title: row.title, issuedOn: row.issued_on, status: row.status, code: showCode(row.code) }));
  },

  // The public check: only what is printed on the paper, and whether the record still matches its seal.
  async check(code: string, via: "QR" | "CODE") {
    const { rows: [row] } = await postgresService.query(`${SELECT} WHERE c.code = $1 AND c.status IN ('ISSUED', 'REVOKED')`, [cleanCode(code)]);
    if (!row) return fail(404, "No certificate has this code. Check the letters, or ask the institution.");
    const result = !(await sealHolds(row)) ? "CHANGED" : row.status === "REVOKED" ? "REVOKED" : "VALID";
    await postgresService.query("INSERT INTO cert_checks (certificate_id, via, result) VALUES ($1, $2, $3)", [row.id, via, result]);
    if (result === "CHANGED") return { result, number: numberOf(row), institution: row.institution_name };
    return {
      result, number: numberOf(row), institution: row.institution_name, holderName: row.holder_name, title: row.title, issuedOn: row.issued_on,
      signatures: row.signatures.map((item: any) => ({ name: item.name, designation: item.designation })),
    };
  },
};
