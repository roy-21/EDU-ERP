import { postgresService } from "../../database/postgres";
import { date, fail, inTx, oneOf, text } from "../academics/academics.common";
import { newId } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";

// Who may sign certificates, and the templates they are made from.

const MAX_SIGNATURE = 300 * 1024;
const SIGNATORY = `SELECT s.*, u.full_name AS account_name, u.status AS account_status FROM cert_signatories s LEFT JOIN erp_users u ON u.id = s.user_id`;
const imageOf = (row: any) => (row.signature ? `data:${row.signature_type};base64,${row.signature.toString("base64")}` : null);
const signatoryFromRow = (row: any) => ({
  id: row.id, name: row.name, designation: row.designation, userId: row.user_id, accountName: row.account_name, accountActive: row.account_status === "ACTIVE",
  signature: imageOf(row), validUntil: row.valid_until, isActive: row.is_active,
});

export const signatoriesService = {
  async list(institutionId: string) {
    return (await postgresService.query(`${SIGNATORY} WHERE s.institution_id = $1 ORDER BY s.is_active DESC, s.name`, [institutionId])).rows.map(signatoryFromRow);
  },

  // People with an account who could sign: everyone but students and guardians.
  async accounts(institutionId: string) {
    const { rows } = await postgresService.query(
      "SELECT id, full_name, username FROM erp_users WHERE institution_id = $1 AND status = 'ACTIVE' AND role NOT IN ('STUDENT', 'GUARDIAN', 'NOT_SYSTEM_USER') ORDER BY full_name LIMIT 1000", [institutionId]);
    return rows.map((row: any) => ({ id: row.id, name: row.full_name, username: row.username }));
  },

  async save(actor: Actor, id: string | null, body: any) {
    const userId = text(body?.userId, "Account", 64) || null;
    const values = [text(body?.name, "Name", 150, true), text(body?.designation, "Designation", 150, true), userId, date(body?.validUntil, "Valid until"), body?.isActive !== false];
    // undefined: keep the picture. null or "": remove it.
    let picture: { content: Buffer; type: string } | null | undefined;
    if (body?.signature !== undefined) {
      const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(body.signature || ""));
      if (body.signature && !match) fail(400, "The signature must be a PNG or JPG picture.");
      const content = match ? Buffer.from(match[2], "base64") : null;
      if (content && content.length > MAX_SIGNATURE) fail(400, "The signature picture must be 300 KB or smaller.");
      const real = content && (content[0] === 0x89 ? "image/png" : content[0] === 0xff && content[1] === 0xd8 ? "image/jpeg" : "");
      if (content && !real) fail(400, "The signature must be a PNG or JPG picture.");
      picture = content ? { content, type: real as string } : null;
    }
    const key = id || newId();
    await inTx(async (tx) => {
      if (userId && !(await tx.query("SELECT 1 FROM erp_users WHERE id = $1 AND institution_id = $2 AND role NOT IN ('STUDENT', 'GUARDIAN', 'NOT_SYSTEM_USER')", [userId, actor.institutionId])).rows[0]) fail(400, "Choose an account of your institution.");
      if (id) {
        const { rowCount } = await tx.query("UPDATE cert_signatories SET name = $3, designation = $4, user_id = $5, valid_until = $6, is_active = $7 WHERE institution_id = $1 AND id = $2", [actor.institutionId, id, ...values]);
        if (!rowCount) fail(404, "Signatory not found.");
      } else await tx.query("INSERT INTO cert_signatories (id, institution_id, name, designation, user_id, valid_until, is_active) VALUES ($2, $1, $3, $4, $5, $6, $7)", [actor.institutionId, key, ...values]);
      if (picture !== undefined) await tx.query("UPDATE cert_signatories SET signature = $2, signature_type = $3 WHERE id = $1", [key, picture?.content || null, picture?.type || ""]);
      await audit(tx, actor, id ? "Updated" : "Created", "Signatory", key, `${id ? "Changed" : "Added"} ${values[0]}, ${values[1]}, as a signatory of certificates.`);
    });
    return this.list(actor.institutionId);
  },
};

// Words in double braces that a certificate fills in.
export const FIELDS: Record<string, string> = {
  name: "Name", studentId: "Student ID", program: "Program", department: "Department", section: "Class and section", session: "Session", guardian: "Guardian's name",
  dateOfBirth: "Date of birth", admitted: "Admission date", cgpa: "CGPA from published results", institution: "Institution", date: "Date on the certificate", purpose: "Purpose",
};
export const fieldsIn = (body: string): string[] => [...new Set([...body.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((match) => match[1]))];

const READY_MADE = [
  { name: "Studentship certificate", title: "Studentship Certificate", layout: "PORTRAIT", colour: "BLUE", body: "This is to certify that {{name}}, ID {{studentId}}, is a student of {{section}}, {{program}}, in the session {{session}} at {{institution}}.\n\nThis certificate is given for: {{purpose}}." },
  { name: "Character certificate", title: "Character Certificate", layout: "PORTRAIT", colour: "BLUE", body: "This is to certify that {{name}}, ID {{studentId}}, studied {{program}} at {{institution}}. To the best of our knowledge, {{name}} bears a good moral character and took no part in any activity against the rules of the institution.\n\nWe wish {{name}} every success in life." },
  { name: "Completion certificate", title: "Certificate of Completion", layout: "LANDSCAPE", colour: "GOLD", body: "This is to certify that {{name}}, ID {{studentId}}, has successfully completed the {{program}} program of {{institution}} with a CGPA of {{cgpa}}." },
  { name: "Certificate of achievement", title: "Certificate of Achievement", layout: "LANDSCAPE", colour: "GREEN", body: "This certificate is proudly presented to {{name}} for: {{purpose}}." },
];

const templateFromRow = (row: any) => ({ id: row.id, name: row.name, title: row.title, body: row.body, layout: row.layout, colour: row.colour, signatoryIds: row.signatory_ids as string[], isActive: row.is_active, fields: fieldsIn(row.body), issued: Number(row.issued ?? 0) });

export const templatesService = {
  async list(institutionId: string) {
    const { rows } = await postgresService.query(
      "SELECT t.*, (SELECT COUNT(*) FROM cert_certificates c WHERE c.template_id = t.id) AS issued FROM cert_templates t WHERE t.institution_id = $1 ORDER BY t.is_active DESC, t.name", [institutionId]);
    return { templates: rows.map(templateFromRow), fields: Object.entries(FIELDS).map(([key, label]) => ({ key, label })) };
  },

  async save(actor: Actor, id: string | null, body: any) {
    const words = text(body?.body, "Text", 3000, true);
    const unknown = fieldsIn(words).filter((field) => !FIELDS[field]);
    if (unknown.length) fail(400, `{{${unknown[0]}}} is not a word that can be filled in.`);
    const signers: string[] = Array.isArray(body?.signatoryIds) ? [...new Set<string>(body.signatoryIds.map(String))] : [];
    if (signers.length > 4) fail(400, "A certificate has room for four signatures.");
    const key = id || newId();
    const values = [text(body?.name, "Name", 100, true), text(body?.title, "Heading", 150, true), words, oneOf(body?.layout, "Layout", ["LANDSCAPE", "PORTRAIT"], "LANDSCAPE"),
      oneOf(body?.colour, "Colour", ["BLUE", "GREEN", "MAROON", "GOLD", "BLACK"], "BLUE"), JSON.stringify(signers), body?.isActive !== false, actor.email];
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT id FROM cert_signatories WHERE institution_id = $1 AND id = ANY($2)", [actor.institutionId, signers]);
      if (rows.length !== signers.length) fail(400, "A chosen signatory does not exist.");
      const twin = await tx.query("SELECT 1 FROM cert_templates WHERE institution_id = $1 AND LOWER(name) = LOWER($2) AND id <> $3", [actor.institutionId, values[0], key]);
      if (twin.rows[0]) fail(409, "A template with this name already exists.");
      if (id) {
        const { rowCount } = await tx.query(
          "UPDATE cert_templates SET name = $3, title = $4, body = $5, layout = $6, colour = $7, signatory_ids = $8, is_active = $9, updated_by = $10, updated_at = NOW() WHERE institution_id = $1 AND id = $2", [actor.institutionId, id, ...values]);
        if (!rowCount) fail(404, "Template not found.");
      } else await tx.query("INSERT INTO cert_templates (institution_id, id, name, title, body, layout, colour, signatory_ids, is_active, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)", [actor.institutionId, key, ...values]);
      await audit(tx, actor, id ? "Updated" : "Created", "Certificate Template", key, `${id ? "Changed" : "Added"} the certificate template ${values[0]}.`);
    });
    return this.list(actor.institutionId);
  },

  // Certificates made from it keep their own words.
  async remove(actor: Actor, id: string) {
    const { rows } = await postgresService.query("DELETE FROM cert_templates WHERE institution_id = $1 AND id = $2 RETURNING name", [actor.institutionId, id]);
    if (!rows[0]) fail(404, "Template not found.");
    await audit(postgresService, actor, "Deleted", "Certificate Template", id, `Deleted the certificate template ${rows[0].name}.`);
    return this.list(actor.institutionId);
  },

  async addReadyMade(actor: Actor) {
    const { templates } = await this.list(actor.institutionId);
    if (templates.length) fail(409, "You have templates already.");
    for (const item of READY_MADE) await this.save(actor, null, item);
    return this.list(actor.institutionId);
  },
};
