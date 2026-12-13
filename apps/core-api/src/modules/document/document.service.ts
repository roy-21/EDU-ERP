import { createHash } from "node:crypto";
import { postgresService } from "../../database/postgres";
import { date, fail, inTx, oneOf, text } from "../academics/academics.common";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { typeOf } from "../library/library-digital.service";

// Documents of students, teachers, departments and the office. A new file becomes a new version;
// old versions stay. Archived documents leave the lists but can be brought back.

export const MAX_DOCUMENT_FILE = 20 * 1024 * 1024;
const OWNERS = ["STUDENT", "TEACHER", "DEPARTMENT", "OFFICE"] as const;
type OwnerKind = (typeof OWNERS)[number];
const PEOPLE = ["STUDENT", "TEACHER"];
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// PDF, pictures, and Word, Excel or PowerPoint files, told by their own bytes.
const fileType = (content: Buffer): string | null => {
  const found = typeOf(content);
  if (found) return /pdf|image|word|presentation/.test(found.mime) ? found.mime : null;
  return content.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && content.includes(Buffer.from("xl/")) ? XLSX : null;
};

// What a person may see: `people` opens students' and teachers' personal documents; otherwise only
// departments' and office files, and what is shared with the teacher themself.
export type Looker = { institutionId: string; people: boolean; general: boolean; teacherId: string | null };
const SEES = `($2::boolean AND d.owner_kind IN ('STUDENT', 'TEACHER') OR $3::boolean AND d.owner_kind IN ('DEPARTMENT', 'OFFICE') OR d.teacher_id = $4 AND d.is_shared)`;
const keyOf = (who: Looker) => [who.institutionId, who.people, who.general, who.teacherId || ""];

const SELECT = `SELECT d.*, v.file_name, v.mime_type, v.size_bytes, v.uploaded_by, v.created_at AS version_at, st.full_name AS student_name, st.student_no, t.full_name AS teacher_name, t.employee_no, p.name AS department_name
  FROM doc_documents d JOIN doc_versions v ON v.document_id = d.id AND v.version_no = d.current_version
  LEFT JOIN acad_students st ON st.id = d.student_id LEFT JOIN acad_teachers t ON t.id = d.teacher_id LEFT JOIN acad_departments p ON p.id = d.department_id`;
const fromRow = (row: any) => ({
  id: row.id, ownerKind: row.owner_kind, ownerId: row.student_id || row.teacher_id || row.department_id, ownerName: row.student_name || row.teacher_name || row.department_name || "Office", ownerNo: row.student_no || row.employee_no || "",
  title: row.title, category: row.category, note: row.note, isShared: row.is_shared, expiresOn: row.expires_on, version: row.current_version, fileName: row.file_name, mimeType: row.mime_type, sizeBytes: row.size_bytes,
  uploadedBy: row.uploaded_by, updatedAt: toIso(row.version_at), archivedAt: toIso(row.archived_at), archivedBy: row.archived_by, archiveReason: row.archive_reason,
});

const detailsOf = (body: any) => [text(body?.title, "Title", 200, true), text(body?.category, "Kind", 60), text(body?.note, "Note", 1000), body?.isShared === true || body?.isShared === "true", date(body?.expiresOn, "Expiry date")];
const fileOf = (content: unknown, rawName: unknown) => {
  if (!Buffer.isBuffer(content) || !content.length) return fail(400, "Choose a file.");
  if (content.length > MAX_DOCUMENT_FILE) fail(413, "The file must be 20 MB or smaller.");
  const mime = fileType(content);
  if (!mime) fail(400, "Upload a PDF, a picture (JPG, PNG), or a Word, Excel or PowerPoint file.");
  let name = "document";
  try {
    name = decodeURIComponent(String(rawName || "document"));
  } catch {
    // A name that cannot be read is left out.
  }
  return { content, mime: mime as string, name: name.replace(/[\\/\u0000-\u001f]/g, "_").slice(-200), sha: createHash("sha256").update(content).digest("hex") };
};

export const documentService = {
  async list(who: Looker, filters: { ownerKind?: string; ownerId?: string; search?: string; category?: string; archived?: boolean; expiring?: boolean }) {
    const kind = filters.ownerKind ? oneOf(filters.ownerKind, "Kind", OWNERS) : "";
    const { rows } = await postgresService.query(
      `${SELECT} WHERE d.institution_id = $1 AND ${SEES} AND ($5 = '' OR d.owner_kind = $5) AND ($6 = '' OR $6 IN (d.student_id, d.teacher_id, d.department_id)) AND (d.archived_at IS NOT NULL) = $7
         AND ($8 = '' OR d.title ILIKE '%' || $8 || '%' OR v.file_name ILIKE '%' || $8 || '%' OR st.full_name ILIKE '%' || $8 || '%' OR st.student_no ILIKE $8 || '%' OR t.full_name ILIKE '%' || $8 || '%' OR p.name ILIKE '%' || $8 || '%')
         AND ($9 = '' OR d.category = $9) AND (NOT $10::boolean OR d.expires_on <= CURRENT_DATE + 30)
       ORDER BY v.created_at DESC LIMIT 300`,
      [...keyOf(who), kind, filters.ownerId || "", filters.archived === true, (filters.search || "").replace(/[%_\\]/g, "\\$&"), filters.category || "", filters.expiring === true]);
    return rows.map(fromRow);
  },

  async summary(who: Looker) {
    const { rows: [row] } = await postgresService.query(
      `SELECT COUNT(*) FILTER (WHERE d.archived_at IS NULL AND d.owner_kind = 'STUDENT')::int AS student, COUNT(*) FILTER (WHERE d.archived_at IS NULL AND d.owner_kind = 'TEACHER')::int AS teacher,
         COUNT(*) FILTER (WHERE d.archived_at IS NULL AND d.owner_kind = 'DEPARTMENT')::int AS department, COUNT(*) FILTER (WHERE d.archived_at IS NULL AND d.owner_kind = 'OFFICE')::int AS office,
         COUNT(*) FILTER (WHERE d.archived_at IS NOT NULL)::int AS archived, COUNT(*) FILTER (WHERE d.archived_at IS NULL AND d.expires_on <= CURRENT_DATE + 30)::int AS expiring,
         COALESCE(SUM((SELECT SUM(v.size_bytes) FROM doc_versions v WHERE v.document_id = d.id)), 0)::float AS bytes, COALESCE(SUM(d.current_version), 0)::int AS versions
       FROM doc_documents d WHERE d.institution_id = $1 AND ${SEES}`, keyOf(who));
    const { rows: categories } = await postgresService.query(`SELECT DISTINCT d.category FROM doc_documents d WHERE d.institution_id = $1 AND ${SEES} AND d.category <> '' ORDER BY 1`, keyOf(who));
    return { ...row, categories: categories.map((item: any) => item.category) };
  },

  // Who a document can belong to, for the upload form.
  async owners(institutionId: string, kind: string, search: string) {
    const like = search.replace(/[%_\\]/g, "\\$&");
    const sql = kind === "STUDENT" ? "SELECT id, full_name AS name, student_no AS no FROM acad_students WHERE institution_id = $1 AND (full_name ILIKE '%' || $2 || '%' OR student_no ILIKE $2 || '%') ORDER BY student_no LIMIT 20"
      : kind === "TEACHER" ? "SELECT id, full_name AS name, employee_no AS no FROM acad_teachers WHERE institution_id = $1 AND (full_name ILIKE '%' || $2 || '%' OR employee_no ILIKE $2 || '%') ORDER BY full_name LIMIT 20"
        : "SELECT id, name, code AS no FROM acad_departments WHERE institution_id = $1 AND (name ILIKE '%' || $2 || '%' OR code ILIKE $2 || '%') ORDER BY name LIMIT 100";
    return (await postgresService.query(sql, [institutionId, like])).rows;
  },

  async get(who: Looker, id: string) {
    const { rows: [row] } = await postgresService.query(`${SELECT} WHERE d.institution_id = $1 AND ${SEES} AND d.id = $5`, [...keyOf(who), id]);
    if (!row) return fail(404, "Document not found.");
    const { rows: versions } = await postgresService.query("SELECT version_no, file_name, size_bytes, sha256, note, uploaded_by, created_at FROM doc_versions WHERE document_id = $1 ORDER BY version_no DESC", [id]);
    return { ...fromRow(row), versions: versions.map((item: any) => ({ version: item.version_no, fileName: item.file_name, sizeBytes: item.size_bytes, sha256: item.sha256, note: item.note, uploadedBy: item.uploaded_by, at: toIso(item.created_at) })) };
  },

  async create(actor: Actor, who: Looker, query: any, content: unknown, fileName: unknown) {
    const kind = oneOf(query?.ownerKind, "Kind", OWNERS) as OwnerKind;
    if (PEOPLE.includes(kind) && !who.people) fail(403, "You do not have permission to keep people's documents.");
    const file = fileOf(content, fileName);
    const ownerId = text(query?.ownerId, "Owner", 64, kind !== "OFFICE");
    const details = detailsOf(query);
    const id = newId();
    await inTx(async (tx) => {
      const table = { STUDENT: "acad_students", TEACHER: "acad_teachers", DEPARTMENT: "acad_departments", OFFICE: "" }[kind];
      if (table && !(await tx.query(`SELECT 1 FROM ${table} WHERE institution_id = $1 AND id = $2`, [actor.institutionId, ownerId])).rows[0]) fail(400, "Choose whose document it is.");
      await tx.query(
        `INSERT INTO doc_documents (id, institution_id, owner_kind, student_id, teacher_id, department_id, title, category, note, is_shared, expires_on, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [id, actor.institutionId, kind, kind === "STUDENT" ? ownerId : null, kind === "TEACHER" ? ownerId : null, kind === "DEPARTMENT" ? ownerId : null, ...details, actor.email]);
      await tx.query("INSERT INTO doc_versions (document_id, version_no, institution_id, file_name, mime_type, size_bytes, sha256, content, uploaded_by) VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8)",
        [id, actor.institutionId, file.name, file.mime, file.content.length, file.sha, file.content, actor.email]);
      await audit(tx, actor, "Uploaded", "Document", id, `Added ${details[0]} (${file.name}).`);
    });
    return this.get(who, id);
  },

  async update(actor: Actor, who: Looker, id: string, body: any) {
    await this.get(who, id);
    const details = detailsOf(body);
    await postgresService.query("UPDATE doc_documents SET title = $2, category = $3, note = $4, is_shared = $5, expires_on = $6, updated_at = NOW() WHERE id = $1", [id, ...details]);
    await audit(postgresService, actor, "Updated", "Document", id, `Changed the details of ${details[0]}.`);
    return this.get(who, id);
  },

  async addVersion(actor: Actor, who: Looker, id: string, content: unknown, fileName: unknown, rawNote: unknown) {
    const before = await this.get(who, id);
    if (before.archivedAt) fail(409, "Bring the document back from the archive first.");
    const file = fileOf(content, fileName);
    if (before.versions[0].sha256 === file.sha) fail(409, "This is the same file as the current version.");
    await inTx(async (tx) => {
      const { rows: [row] } = await tx.query("UPDATE doc_documents SET current_version = (SELECT MAX(version_no) + 1 FROM doc_versions WHERE document_id = $1), updated_at = NOW() WHERE id = $1 RETURNING current_version", [id]);
      await tx.query("INSERT INTO doc_versions (document_id, version_no, institution_id, file_name, mime_type, size_bytes, sha256, content, note, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        [id, row.current_version, actor.institutionId, file.name, file.mime, file.content.length, file.sha, file.content, text(rawNote, "Note", 500), actor.email]);
      await audit(tx, actor, "Uploaded", "Document", id, `Added version ${row.current_version} of ${before.title}.`);
    });
    return this.get(who, id);
  },

  // An old version is copied to the top, so nothing is lost.
  async restore(actor: Actor, who: Looker, id: string, version: number) {
    const before = await this.get(who, id);
    if (version === before.version) fail(409, "That is the current version.");
    await inTx(async (tx) => {
      await tx.query("SELECT 1 FROM doc_documents WHERE id = $1 FOR UPDATE", [id]);
      const { rowCount } = await tx.query(
        `INSERT INTO doc_versions (document_id, version_no, institution_id, file_name, mime_type, size_bytes, sha256, content, note, uploaded_by)
         SELECT document_id, (SELECT MAX(version_no) + 1 FROM doc_versions WHERE document_id = $1), institution_id, file_name, mime_type, size_bytes, sha256, content, $3, $4 FROM doc_versions WHERE document_id = $1 AND version_no = $2`,
        [id, version, `Version ${version} again`, actor.email]);
      if (!rowCount) fail(404, "That version does not exist.");
      await tx.query("UPDATE doc_documents SET current_version = (SELECT MAX(version_no) FROM doc_versions WHERE document_id = $1), updated_at = NOW() WHERE id = $1", [id]);
      await audit(tx, actor, "Restored", "Document", id, `Brought back version ${version} of ${before.title}.`);
    });
    return this.get(who, id);
  },

  async archive(actor: Actor, who: Looker, id: string, body: any) {
    const before = await this.get(who, id);
    const away = body?.archived !== false;
    const reason = away ? text(body?.reason, "Reason", 500, true) : "";
    if (Boolean(before.archivedAt) === away) fail(409, away ? "It is in the archive already." : "It is not in the archive.");
    await postgresService.query("UPDATE doc_documents SET archived_at = $2, archived_by = $3, archive_reason = $4 WHERE id = $1", [id, away ? new Date() : null, away ? actor.email : "", reason]);
    await audit(postgresService, actor, away ? "Archived" : "Restored", "Document", id, away ? `Archived ${before.title}: ${reason}` : `Brought ${before.title} back from the archive.`);
    return this.get(who, id);
  },

  // For good, with every version. Only from the archive.
  async remove(actor: Actor, who: Looker, id: string) {
    const before = await this.get(who, id);
    if (!before.archivedAt) fail(409, "Archive the document first.");
    await postgresService.query("DELETE FROM doc_documents WHERE id = $1", [id]);
    await audit(postgresService, actor, "Deleted", "Document", id, `Deleted ${before.title} (${before.ownerName}) and its ${before.versions.length} version(s).`);
    return { deleted: true };
  },

  async file(actor: Actor, who: Looker, id: string, version: number | null) {
    const item = await this.get(who, id);
    const { rows: [row] } = await postgresService.query("SELECT file_name, mime_type, content FROM doc_versions WHERE document_id = $1 AND version_no = $2", [id, version || item.version]);
    if (!row) return fail(404, "That version does not exist.");
    // Looking at a person's document is written down.
    if (PEOPLE.includes(item.ownerKind)) await audit(postgresService, actor, "Viewed", "Document", id, `Opened ${item.title} of ${item.ownerName}.`);
    return { fileName: row.file_name, mimeType: row.mime_type, content: row.content as Buffer, download: !/pdf|image/.test(row.mime_type) };
  },

  // ---- The student in the portal ----

  async ofStudent(studentId: string) {
    const { rows } = await postgresService.query(`${SELECT} WHERE d.student_id = $1 AND d.is_shared AND d.archived_at IS NULL ORDER BY v.created_at DESC`, [studentId]);
    return rows.map((row: any) => ({ id: row.id, title: row.title, category: row.category, fileName: row.file_name, sizeBytes: row.size_bytes, expiresOn: row.expires_on, updatedAt: toIso(row.version_at) }));
  },
  async fileOfStudent(studentId: string, id: string) {
    const { rows: [row] } = await postgresService.query(
      "SELECT v.file_name, v.mime_type, v.content FROM doc_documents d JOIN doc_versions v ON v.document_id = d.id AND v.version_no = d.current_version WHERE d.id = $1 AND d.student_id = $2 AND d.is_shared AND d.archived_at IS NULL", [id, studentId]);
    if (!row) return fail(404, "Document not found.");
    return { fileName: row.file_name, mimeType: row.mime_type, content: row.content as Buffer, download: !/pdf|image/.test(row.mime_type) };
  },
};
