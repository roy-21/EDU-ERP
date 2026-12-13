import { createHash } from "crypto";
import { postgresService } from "../../database/postgres";
import { cleanFileName } from "../hostel/hostel-documents.repository";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { date, fail, inTx, oneOf, text, todayBd, whole } from "../academics/academics.common";
import { settingsOf } from "./library.common";

// E-books and the institutional repository (theses, papers, question papers, syllabi...). Files
// are uploaded first (raw bytes), then described. Staff with the digital-library permission publish
// straight away; everyone else submits, and the library publishes or sends it back with a reason.

export type Reader =
  | { kind: "STAFF"; institutionId: string; userId: string; email: string; name: string; canManage: boolean; actor: Actor }
  | { kind: "STUDENT"; institutionId: string; studentId: string; studentNo: string; name: string; actor: Actor }
  | { kind: "PUBLIC"; institutionId: string };

export const keyOf = (r: Reader) => (r.kind === "STAFF" ? `user:${r.userId}` : r.kind === "STUDENT" ? `student:${r.studentId}` : "public");
const submitterRef = (r: Reader) => (r.kind === "STAFF" ? r.email : r.kind === "STUDENT" ? r.studentId : "");
const manages = (r: Reader) => r.kind === "STAFF" && r.canManage;

export const COLLECTIONS = ["EBOOK", "REPOSITORY"] as const;
export const ITEM_TYPES: Record<string, string[]> = {
  EBOOK: ["BOOK", "TEXTBOOK", "REFERENCE", "JOURNAL", "MAGAZINE", "AUDIOBOOK", "VIDEO", "OTHER"],
  REPOSITORY: ["THESIS", "DISSERTATION", "RESEARCH_PAPER", "JOURNAL_ARTICLE", "CONFERENCE_PAPER", "PROJECT_REPORT", "QUESTION_PAPER",
    "SYLLABUS", "LECTURE_NOTE", "REPORT", "POLICY", "OTHER"],
};

// ---- Files ------------------------------------------------------------------------

export const MAX_LIBRARY_FILE = Number(process.env.LIBRARY_MAX_FILE_MB || 50) * 1024 * 1024;

const zipHas = (content: Buffer, marker: string) => content.includes(Buffer.from(marker));

// The file's type, from its own bytes (the name is never trusted).
export const typeOf = (content: Buffer): { mime: string; label: string } | null => {
  const head = content.subarray(0, 64);
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") return { mime: "application/pdf", label: "PDF" };
  if (head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    if (head.subarray(30, 58).toString("latin1") === "mimetypeapplication/epub+zip") return { mime: "application/epub+zip", label: "EPUB" };
    if (zipHas(content, "word/")) return { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "DOCX" };
    if (zipHas(content, "ppt/")) return { mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", label: "PPTX" };
    return null;
  }
  if (head.subarray(0, 3).toString("latin1") === "ID3" || (head[0] === 0xff && [0xfb, 0xf3, 0xf2].includes(head[1]))) return { mime: "audio/mpeg", label: "MP3" };
  if (head.subarray(4, 8).toString("latin1") === "ftyp") return { mime: "video/mp4", label: "MP4" };
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mime: "image/jpeg", label: "JPG" };
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", label: "PNG" };
  return null;
};

export const formatOf = (mime: string) =>
  ({ "application/pdf": "PDF", "application/epub+zip": "EPUB", "audio/mpeg": "MP3", "video/mp4": "MP4", "image/jpeg": "JPG", "image/png": "PNG" } as Record<string, string>)[mime]
  || (mime.includes("word") ? "DOCX" : mime.includes("presentation") ? "PPTX" : "FILE");

export const filesService = {
  async upload(reader: Reader, content: unknown, rawName: unknown) {
    if (reader.kind === "PUBLIC") fail(403, "Sign in to upload.");
    if (!Buffer.isBuffer(content) || content.length === 0) fail(400, "The file is empty.");
    const bytes = content as Buffer;
    if (bytes.length > MAX_LIBRARY_FILE) fail(413, `The file must be ${Math.round(MAX_LIBRARY_FILE / 1048576)} MB or smaller.`);
    const type = typeOf(bytes);
    if (!type) fail(400, "Upload a PDF, EPUB, Word (.docx), PowerPoint (.pptx), MP3, MP4, JPG or PNG file.");
    let name = "file";
    try {
      name = decodeURIComponent(String(rawName || "file"));
    } catch {
      name = String(rawName || "file");
    }
    const id = newId();
    const fileName = cleanFileName(name);
    await postgresService.query(
      `INSERT INTO lib_files (id, institution_id, file_name, mime_type, size_bytes, sha256, content, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, reader.institutionId, fileName, type!.mime, bytes.length, createHash("sha256").update(bytes).digest("hex"), bytes, keyOf(reader)]);
    return { fileId: id, fileName, mimeType: type!.mime, format: type!.label, sizeBytes: bytes.length };
  },

  // Uploads never attached to an item are cleared after a day.
  async clearUnattached() {
    const { rowCount } = await postgresService.query("DELETE FROM lib_files WHERE attached = FALSE AND created_at < NOW() - INTERVAL '1 day'");
    return rowCount || 0;
  },
};

// ---- Items ------------------------------------------------------------------------

const itemFromRow = (row: any) => ({
  id: row.id,
  collection: row.collection,
  itemType: row.item_type,
  title: row.title,
  authors: row.authors,
  supervisor: row.supervisor,
  publisher: row.publisher,
  publishedYear: row.published_year === null ? null : Number(row.published_year),
  isbn: row.isbn,
  doi: row.doi,
  language: row.language,
  subject: row.subject,
  department: row.department,
  keywords: row.keywords,
  abstract: row.abstract,
  licence: row.licence,
  audience: row.audience,
  allowDownload: row.allow_download,
  lending: row.lending,
  copiesLicensed: row.copies_licensed === null ? null : Number(row.copies_licensed),
  embargoUntil: row.embargo_until,
  status: row.status,
  reviewNote: row.review_note,
  submitterType: row.submitter_type,
  submitterName: row.submitter_name,
  reviewedBy: row.reviewed_by,
  reviewedAt: toIso(row.reviewed_at),
  publishedAt: toIso(row.published_at),
  fileName: row.file_name,
  mimeType: row.mime_type,
  format: row.mime_type ? formatOf(row.mime_type) : null,
  sizeBytes: Number(row.size_bytes),
  views: Number(row.views),
  downloads: Number(row.downloads),
  activeLoans: row.active_loans === undefined ? undefined : Number(row.active_loans),
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

const ITEM_SELECT = `SELECT d.*, (SELECT COUNT(*) FROM lib_digital_loans x WHERE x.item_id = d.id AND x.returned_at IS NULL AND x.expires_at > NOW()) AS active_loans
  FROM lib_digital_items d`;

// Which items a reader may find. $2 = may manage, $3 = is staff, $4 = their submitter reference, $5 = public only.
const VISIBLE = `($2::boolean OR (d.status = 'PUBLISHED' AND (d.audience = 'PUBLIC' OR (NOT $5::boolean AND (d.audience = 'MEMBERS' OR $3::boolean))))
  OR (NOT $5::boolean AND d.submitter_ref = $4 AND $4 <> ''))`;
const visibleParams = (r: Reader) => [manages(r), r.kind === "STAFF", submitterRef(r), r.kind === "PUBLIC"];

const optionalYear = (value: unknown) => (value === undefined || value === null || value === "" ? null : whole(value, "Year", 1400, 2200));

const itemInput = (body: any, existing: any | null, reader: Reader) => {
  const has = (key: string) => body?.[key] !== undefined || !existing;
  const str = (key: string, column: string, label: string, max: number, required = false) => (has(key) ? text(body?.[key], label, max, required) : existing[column]);
  const collection = existing ? existing.collection : oneOf(body?.collection, "Collection", COLLECTIONS);
  if (reader.kind === "STUDENT" && collection !== "REPOSITORY") fail(403, "Students can submit to the repository only.");
  const itemType = has("itemType") ? oneOf(body?.itemType, "Type", ITEM_TYPES[collection]) : existing.item_type;
  const lending = collection === "EBOOK" && has("lending") ? oneOf(body?.lending, "Lending", ["OPEN", "LIMITED"] as const, "OPEN") : existing?.lending || "OPEN";
  const copiesLicensed = lending === "LIMITED"
    ? (has("copiesLicensed") ? whole(body?.copiesLicensed, "Licensed copies", 1, 10000) : Number(existing.copies_licensed))
    : null;
  const isbn = str("isbn", "isbn", "ISBN", 20).replace(/[\s-]/g, "").toUpperCase();
  if (isbn && !/^(\d{9}[\dX]|\d{13})$/.test(isbn)) fail(400, "ISBN must have 10 or 13 digits.");
  const doi = str("doi", "doi", "DOI", 200);
  if (doi && !/^10\.\d{4,9}\/\S+$/.test(doi)) fail(400, "A DOI looks like 10.1234/abc.");
  return {
    collection, itemType, lending, copiesLicensed, isbn, doi,
    title: str("title", "title", "Title", 300, true),
    authors: str("authors", "authors", "Authors", 500, collection === "REPOSITORY"),
    supervisor: str("supervisor", "supervisor", "Supervisor", 200),
    publisher: str("publisher", "publisher", "Publisher", 200),
    language: str("language", "language", "Language", 40),
    subject: str("subject", "subject", "Subject", 150),
    department: str("department", "department", "Department", 150),
    keywords: str("keywords", "keywords", "Keywords", 500),
    abstract: has("abstract") ? text(body?.abstract, "Abstract", 10000) : existing.abstract,
    licence: str("licence", "licence", "Licence", 60),
    publishedYear: has("publishedYear") ? optionalYear(body?.publishedYear) : existing.published_year,
    audience: has("audience") ? oneOf(body?.audience, "Who can read it", ["PUBLIC", "MEMBERS", "STAFF"] as const, "MEMBERS") : existing.audience,
    allowDownload: has("allowDownload") ? body?.allowDownload !== false && body?.allowDownload !== "false" : existing.allow_download,
    embargoUntil: has("embargoUntil") ? date(body?.embargoUntil, "Embargo until") : existing.embargo_until,
  };
};

// Takes an uploaded, not yet attached file of this reader.
const claimFile = async (tx: any, reader: Reader, fileId: unknown) => {
  const { rows } = await tx.query(
    "UPDATE lib_files SET attached = TRUE WHERE institution_id = $1 AND id = $2 AND attached = FALSE AND uploaded_by = $3 RETURNING id, file_name, mime_type, size_bytes",
    [reader.institutionId, String(fileId || ""), keyOf(reader)]);
  if (!rows[0]) fail(400, "Upload the file first (an upload can be used once).");
  return rows[0];
};

const loadItem = async (db: any, institutionId: string, id: string, lock = false) => {
  const { rows } = await db.query(`SELECT * FROM lib_digital_items WHERE institution_id = $1 AND id = $2${lock ? " FOR UPDATE" : ""}`, [institutionId, id]);
  if (!rows[0]) fail(404, "Item not found.");
  return rows[0];
};

const isOwner = (reader: Reader, row: any) => reader.kind !== "PUBLIC" && row.submitter_ref === submitterRef(reader) && Boolean(submitterRef(reader));
export const canSee = (reader: Reader, row: any) =>
  manages(reader) || isOwner(reader, row)
  || (row.status === "PUBLISHED" && (row.audience === "PUBLIC" || (reader.kind !== "PUBLIC" && (row.audience === "MEMBERS" || reader.kind === "STAFF"))));

const activeLoanOf = async (db: any, itemId: string, reader: Reader) =>
  reader.kind === "PUBLIC" ? null
    : (await db.query("SELECT * FROM lib_digital_loans WHERE item_id = $1 AND reader_key = $2 AND returned_at IS NULL AND expires_at > NOW()", [itemId, keyOf(reader)])).rows[0] || null;

// Whether this reader may open the file now, and why not.
const accessOf = async (reader: Reader, row: any) => {
  const owner = manages(reader) || isOwner(reader, row);
  const embargoed = Boolean(row.embargo_until && row.embargo_until > todayBd());
  const myLoan = row.lending === "LIMITED" ? await activeLoanOf(postgresService, row.id, reader) : null;
  const active = row.lending === "LIMITED"
    ? Number((await postgresService.query("SELECT COUNT(*) AS n FROM lib_digital_loans WHERE item_id = $1 AND returned_at IS NULL AND expires_at > NOW()", [row.id])).rows[0].n)
    : 0;
  let reason = "";
  if (!row.file_id) reason = "No file is attached.";
  else if (!owner && embargoed) reason = `Embargoed until ${row.embargo_until}.`;
  else if (!owner && row.lending === "LIMITED" && !myLoan) reason = reader.kind === "PUBLIC" ? "Sign in to borrow this e-book." : "Borrow this e-book to read it.";
  return {
    canOpen: !reason,
    reason,
    canDownload: !reason && (owner || row.allow_download),
    needsLoan: row.lending === "LIMITED" && !owner,
    myLoanExpiresAt: myLoan ? toIso(myLoan.expires_at) : null,
    copiesFree: row.lending === "LIMITED" ? Math.max(0, Number(row.copies_licensed) - active) : null,
    canManage: manages(reader),
    isOwner: isOwner(reader, row),
  };
};

export const digitalService = {
  async list(reader: Reader, filters: { collection?: string; search?: string; type?: string; status?: string; mine?: boolean; subject?: string } = {}) {
    const search = (filters.search || "").trim().slice(0, 200);
    const { rows } = await postgresService.query(
      `SELECT * FROM (${ITEM_SELECT} WHERE d.institution_id = $1 AND ${VISIBLE}
         AND ($6 = '' OR d.collection = $6) AND ($7 = '' OR d.item_type = $7) AND ($8 = '' OR d.status = $8)
         AND (NOT $9::boolean OR d.submitter_ref = $4) AND ($10 = '' OR d.subject ILIKE $10 OR d.department ILIKE $10)
         AND ($11 = '' OR d.search @@ websearch_to_tsquery('simple', $11) OR d.title ILIKE '%' || $11 || '%' OR d.authors ILIKE '%' || $11 || '%')) x
       ORDER BY CASE WHEN $11 = '' THEN 0 ELSE ts_rank(x.search, websearch_to_tsquery('simple', $11)) END DESC, COALESCE(x.published_at, x.created_at) DESC
       LIMIT 500`,
      [reader.institutionId, ...visibleParams(reader), filters.collection || "", filters.type || "", filters.status || "", Boolean(filters.mine),
        filters.subject || "", search]);
    return rows.map(itemFromRow);
  },

  async get(reader: Reader, id: string) {
    const { rows } = await postgresService.query(`${ITEM_SELECT} WHERE d.institution_id = $1 AND d.id = $2`, [reader.institutionId, id]);
    if (!rows[0] || !canSee(reader, rows[0])) fail(404, "Item not found.");
    return { ...itemFromRow(rows[0]), access: await accessOf(reader, rows[0]) };
  },

  async create(reader: Reader, body: any) {
    if (reader.kind === "PUBLIC") fail(403, "Sign in to add items.");
    const data = itemInput(body, null, reader);
    const id = newId();
    await inTx(async (tx) => {
      const file = await claimFile(tx, reader, body?.fileId);
      const publish = manages(reader) && body?.publish !== false;
      const actor = (reader as any).actor as Actor;
      await tx.query(
        `INSERT INTO lib_digital_items (id, institution_id, collection, item_type, title, authors, supervisor, publisher, published_year, isbn, doi, language, subject,
           department, keywords, abstract, licence, audience, allow_download, lending, copies_licensed, embargo_until, status, submitter_type, submitter_ref,
           submitter_name, reviewed_by, reviewed_at, published_at, file_id, file_name, mime_type, size_bytes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23::text, $24, $25, $26, $27,
           CASE WHEN $23::text = 'PUBLISHED' THEN NOW() END, CASE WHEN $23::text = 'PUBLISHED' THEN NOW() END, $28, $29, $30, $31)`,
        [id, reader.institutionId, data.collection, data.itemType, data.title, data.authors, data.supervisor, data.publisher, data.publishedYear, data.isbn, data.doi,
          data.language, data.subject, data.department, data.keywords, data.abstract, data.licence, data.audience, data.allowDownload, data.lending, data.copiesLicensed,
          data.embargoUntil, publish ? "PUBLISHED" : "SUBMITTED", reader.kind === "STUDENT" ? "STUDENT" : "STAFF", submitterRef(reader), (reader as any).name,
          publish ? reader.kind === "STAFF" ? reader.email : "" : "", file.id, file.file_name, file.mime_type, file.size_bytes]);
      await audit(tx, actor, `library.digital.${publish ? "publish" : "submit"}`, "digital_item", id,
        `${publish ? "Published" : "Submitted"} ${data.collection === "EBOOK" ? "e-book" : "repository item"} "${data.title}".`);
    });
    return this.get(reader, id);
  },

  // The library edits anything; a submitter may correct their own item until it is published, which
  // sends it back for review.
  async update(reader: Reader, id: string, body: any) {
    if (reader.kind === "PUBLIC") fail(403, "Sign in first.");
    await inTx(async (tx) => {
      const row = await loadItem(tx, reader.institutionId, id, true);
      const owner = isOwner(reader, row);
      if (!manages(reader) && !(owner && ["SUBMITTED", "REJECTED"].includes(row.status))) fail(owner ? 409 : 404, owner ? "A published item can only be changed by the library." : "Item not found.");
      const data = itemInput(body, row, reader);
      let file = { id: row.file_id, file_name: row.file_name, mime_type: row.mime_type, size_bytes: row.size_bytes };
      if (body?.fileId) {
        file = await claimFile(tx, reader, body.fileId);
      }
      const status = manages(reader) ? row.status : "SUBMITTED";
      await tx.query(
        `UPDATE lib_digital_items SET item_type = $3, title = $4, authors = $5, supervisor = $6, publisher = $7, published_year = $8, isbn = $9, doi = $10,
           language = $11, subject = $12, department = $13, keywords = $14, abstract = $15, licence = $16, audience = $17, allow_download = $18, lending = $19,
           copies_licensed = $20, embargo_until = $21, status = $22, file_id = $23, file_name = $24, mime_type = $25, size_bytes = $26, updated_at = NOW()
         WHERE institution_id = $1 AND id = $2`,
        [reader.institutionId, id, data.itemType, data.title, data.authors, data.supervisor, data.publisher, data.publishedYear, data.isbn, data.doi, data.language,
          data.subject, data.department, data.keywords, data.abstract, data.licence, data.audience, data.allowDownload, data.lending, data.copiesLicensed,
          data.embargoUntil, status, file.id, file.file_name, file.mime_type, file.size_bytes]);
      if (file.id !== row.file_id && row.file_id) await tx.query("DELETE FROM lib_files WHERE id = $1", [row.file_id]);
      await audit(tx, (reader as any).actor, "library.digital.update", "digital_item", id, `Edited "${data.title}".`);
    });
    return this.get(reader, id);
  },

  // Publish, send back with a reason, or withdraw (hide) an item.
  async review(reader: Reader, id: string, body: any) {
    if (!manages(reader)) fail(403, "Only the library can review items.");
    const decision = oneOf(body?.decision, "Decision", ["PUBLISH", "REJECT", "WITHDRAW"] as const);
    const note = text(body?.note, "Note", 500, decision === "REJECT");
    await inTx(async (tx) => {
      const row = await loadItem(tx, reader.institutionId, id, true);
      const status = decision === "PUBLISH" ? "PUBLISHED" : decision === "REJECT" ? "REJECTED" : "WITHDRAWN";
      if (row.status === status) fail(409, `This item is already ${status.toLowerCase()}.`);
      await tx.query(
        `UPDATE lib_digital_items SET status = $3::text, review_note = $4, reviewed_by = $5, reviewed_at = NOW(), updated_at = NOW(),
           published_at = CASE WHEN $3::text = 'PUBLISHED' THEN COALESCE(published_at, NOW()) ELSE published_at END
         WHERE institution_id = $1 AND id = $2`,
        [reader.institutionId, id, status, note, (reader as any).email]);
      await audit(tx, (reader as any).actor, `library.digital.${decision.toLowerCase()}`, "digital_item", id, `"${row.title}" ${status.toLowerCase()}.${note ? ` ${note}` : ""}`);
    });
    return this.get(reader, id);
  },

  // The library deletes anything; a submitter may take back their own item before it is published.
  async remove(reader: Reader, id: string) {
    if (reader.kind === "PUBLIC") fail(403, "Sign in first.");
    await inTx(async (tx) => {
      const row = await loadItem(tx, reader.institutionId, id, true);
      if (!manages(reader) && !(isOwner(reader, row) && row.status !== "PUBLISHED")) fail(404, "Item not found.");
      await tx.query("DELETE FROM lib_digital_items WHERE id = $1", [id]);
      if (row.file_id) await tx.query("DELETE FROM lib_files WHERE id = $1", [row.file_id]);
      await audit(tx, (reader as any).actor, "library.digital.delete", "digital_item", id, `Deleted "${row.title}".`);
    });
    return { id };
  },

  // Borrows a licensed e-book for the library's e-book loan period, if a licensed copy is free.
  async borrow(reader: Reader, id: string) {
    if (reader.kind === "PUBLIC") fail(403, "Sign in to borrow.");
    const { ebookLoanDays } = await settingsOf(postgresService, reader.institutionId);
    await inTx(async (tx) => {
      const row = await loadItem(tx, reader.institutionId, id, true);
      if (!canSee(reader, row) || row.status !== "PUBLISHED") fail(404, "Item not found.");
      if (row.lending !== "LIMITED") fail(409, "This item can be read without borrowing.");
      if (row.embargo_until && row.embargo_until > todayBd()) fail(409, `Embargoed until ${row.embargo_until}.`);
      const out = (await tx.query("SELECT MIN(expires_at) AS next_free, COUNT(*) AS n FROM lib_digital_loans WHERE item_id = $1 AND returned_at IS NULL AND expires_at > NOW()", [id])).rows[0];
      if (Number(out.n) >= Number(row.copies_licensed)) {
        fail(409, `All ${row.copies_licensed} licensed copies are out. The next is free on ${toIso(out.next_free)?.slice(0, 10)}.`);
      }
      // A lapsed loan of the same reader is closed so the new one can start.
      await tx.query("UPDATE lib_digital_loans SET returned_at = expires_at WHERE item_id = $1 AND reader_key = $2 AND returned_at IS NULL AND expires_at <= NOW()", [id, keyOf(reader)]);
      await tx.query(
        "INSERT INTO lib_digital_loans (id, institution_id, item_id, reader_key, reader_name, expires_at) VALUES ($1, $2, $3, $4, $5, NOW() + $6::int * INTERVAL '1 day')",
        [newId(), reader.institutionId, id, keyOf(reader), (reader as any).name, ebookLoanDays]);
    });
    return this.get(reader, id);
  },

  async giveBack(reader: Reader, id: string) {
    if (reader.kind === "PUBLIC") fail(403, "Sign in first.");
    const { rowCount } = await postgresService.query(
      "UPDATE lib_digital_loans SET returned_at = NOW() WHERE institution_id = $1 AND item_id = $2 AND reader_key = $3 AND returned_at IS NULL AND expires_at > NOW()",
      [reader.institutionId, id, keyOf(reader)]);
    if (!rowCount) fail(409, "You do not have this e-book.");
    return this.get(reader, id);
  },

  // The file itself. Each opening or download is counted for the usage report. A signed-in reader
  // of another institution opens a public item as the public would, but is counted as themselves.
  async open(reader: Reader, id: string, download: boolean, countAs = keyOf(reader)) {
    const row = await loadItem(postgresService, reader.institutionId, id);
    if (!canSee(reader, row)) fail(404, "Item not found.");
    const access = await accessOf(reader, row);
    if (!access.canOpen) fail(403, access.reason);
    if (download && !access.canDownload) fail(403, "This item can be read online only.");
    const file = (await postgresService.query("SELECT file_name, mime_type, content FROM lib_files WHERE id = $1", [row.file_id])).rows[0];
    if (!file) fail(404, "The file is missing.");
    const kind = download ? "DOWNLOAD" : "VIEW";
    await postgresService.query("INSERT INTO lib_digital_events (institution_id, item_id, reader_key, kind) VALUES ($1, $2, $3, $4)", [reader.institutionId, id, countAs, kind]);
    await postgresService.query(`UPDATE lib_digital_items SET ${download ? "downloads = downloads + 1" : "views = views + 1"} WHERE id = $1`, [id]);
    return { fileName: file.file_name as string, mimeType: file.mime_type as string, content: file.content as Buffer, download };
  },

  // A reader's own e-book loans.
  async myLoans(reader: Reader) {
    if (reader.kind === "PUBLIC") return [];
    const { rows } = await postgresService.query(
      `SELECT x.*, d.title, d.authors FROM lib_digital_loans x JOIN lib_digital_items d ON d.id = x.item_id
       WHERE x.institution_id = $1 AND x.reader_key = $2 AND x.returned_at IS NULL AND x.expires_at > NOW() ORDER BY x.expires_at`,
      [reader.institutionId, keyOf(reader)]);
    return rows.map((row: any) => ({ itemId: row.item_id, title: row.title, authors: row.authors, borrowedAt: toIso(row.borrowed_at), expiresAt: toIso(row.expires_at) }));
  },
};

// ---- Public access and OAI-PMH ----------------------------------------------------

export const tenantByCode = async (code: string) => {
  const { rows } = await postgresService.query("SELECT id, code, name FROM erp_tenants WHERE LOWER(code) = LOWER($1) AND status = 'ACTIVE'", [code]);
  if (!rows[0]) fail(404, "Institution not found.");
  return rows[0] as { id: string; code: string; name: string };
};

const xml = (value: unknown) => String(value ?? "").replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" } as Record<string, string>)[c]);
const PAGE = 100;
const DC_TYPE: Record<string, string> = { THESIS: "Thesis", DISSERTATION: "Thesis", RESEARCH_PAPER: "Text", JOURNAL_ARTICLE: "Article", CONFERENCE_PAPER: "Text",
  PROJECT_REPORT: "Report", REPORT: "Report", QUESTION_PAPER: "Text", SYLLABUS: "Text", LECTURE_NOTE: "Text", POLICY: "Text", BOOK: "Book", TEXTBOOK: "Book",
  REFERENCE: "Book", JOURNAL: "Text", MAGAZINE: "Text", AUDIOBOOK: "Sound", VIDEO: "MovingImage", OTHER: "Text" };

// OAI-PMH 2.0 with Dublin Core, so national aggregators and search engines can harvest the
// institution's public repository. Only published items open to the public are listed.
export const oaiService = {
  async handle(code: string, query: Record<string, string>, baseUrl: string, itemUrl: (id: string) => string) {
    const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
    const verb = query.verb || "";
    const requestAttrs = Object.entries(query).filter(([k]) => ["verb", "identifier", "metadataPrefix", "from", "until", "set", "resumptionToken"].includes(k))
      .map(([k, v]) => ` ${k}="${xml(v)}"`).join("");
    const wrap = (body: string) =>
      `<?xml version="1.0" encoding="UTF-8"?>\n<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" ` +
      `xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/ http://www.openarchives.org/OAI/2.0/OAI-PMH.xsd">` +
      `<responseDate>${now}</responseDate><request${requestAttrs}>${xml(baseUrl)}</request>${body}</OAI-PMH>`;
    const error = (codeName: string, message: string) => wrap(`<error code="${codeName}">${xml(message)}</error>`);
    let tenant: { id: string; code: string; name: string };
    try {
      tenant = await tenantByCode(code);
    } catch {
      return error("badArgument", "Unknown institution.");
    }
    const idOf = (itemId: string) => `oai:cerims:${tenant.code.toLowerCase()}:${itemId}`;
    const header = (row: any) => `<header><identifier>${idOf(row.id)}</identifier><datestamp>${toIso(row.updated_at)!.replace(/\.\d{3}Z$/, "Z")}</datestamp></header>`;
    const split = (value: string) => value.split(/[;,]/).map((part) => part.trim()).filter(Boolean);
    const record = (row: any) => {
      const dc = [
        ["title", row.title], ...split(row.authors).map((a) => ["creator", a]), ...split(row.supervisor).map((a) => ["contributor", a]),
        ...split(row.keywords).map((k) => ["subject", k]), ["subject", row.subject], ["description", row.abstract], ["publisher", row.publisher || tenant.name],
        ["date", row.published_year ? String(row.published_year) : toIso(row.published_at)?.slice(0, 10)], ["type", DC_TYPE[row.item_type] || "Text"],
        ["format", row.mime_type], ["identifier", itemUrl(row.id)], ["identifier", row.doi ? `https://doi.org/${row.doi}` : ""],
        ["identifier", row.isbn ? `ISBN:${row.isbn}` : ""], ["language", row.language], ["rights", row.licence],
      ].filter(([, value]) => value).map(([tag, value]) => `<dc:${tag}>${xml(value)}</dc:${tag}>`).join("");
      return `<record>${header(row)}<metadata><oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/" ` +
        `xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/oai_dc/ http://www.openarchives.org/OAI/2.0/oai_dc.xsd">${dc}</oai_dc:dc></metadata></record>`;
    };
    const PUBLIC_ITEMS = "FROM lib_digital_items WHERE institution_id = $1 AND status = 'PUBLISHED' AND audience = 'PUBLIC'";

    if (verb === "Identify") {
      const earliest = (await postgresService.query(`SELECT MIN(updated_at) AS t ${PUBLIC_ITEMS}`, [tenant.id])).rows[0].t;
      return wrap(`<Identify><repositoryName>${xml(tenant.name)} Repository</repositoryName><baseURL>${xml(baseUrl)}</baseURL><protocolVersion>2.0</protocolVersion>` +
        `<adminEmail>library@example.com</adminEmail><earliestDatestamp>${(toIso(earliest) || now).replace(/\.\d{3}Z$/, "Z")}</earliestDatestamp>` +
        `<deletedRecord>no</deletedRecord><granularity>YYYY-MM-DDThh:mm:ssZ</granularity></Identify>`);
    }
    if (verb === "ListMetadataFormats") {
      return wrap(`<ListMetadataFormats><metadataFormat><metadataPrefix>oai_dc</metadataPrefix><schema>http://www.openarchives.org/OAI/2.0/oai_dc.xsd</schema>` +
        `<metadataNamespace>http://www.openarchives.org/OAI/2.0/oai_dc/</metadataNamespace></metadataFormat></ListMetadataFormats>`);
    }
    if (verb === "ListSets") return error("noSetHierarchy", "This repository has no sets.");
    if (verb === "GetRecord") {
      if (query.metadataPrefix !== "oai_dc") return error("cannotDisseminateFormat", "Only oai_dc is offered.");
      const itemId = (query.identifier || "").split(":").pop() || "";
      const row = (await postgresService.query(`SELECT * ${PUBLIC_ITEMS} AND id = $2`, [tenant.id, itemId])).rows[0];
      if (!row || idOf(row.id) !== query.identifier) return error("idDoesNotExist", "No such record.");
      return wrap(`<GetRecord>${record(row)}</GetRecord>`);
    }
    if (verb === "ListRecords" || verb === "ListIdentifiers") {
      let offset = 0;
      let from = query.from || "";
      let until = query.until || "";
      if (query.resumptionToken) {
        const [o, f, u] = query.resumptionToken.split("|");
        offset = Number(o);
        from = f || "";
        until = u || "";
        if (!Number.isInteger(offset) || offset < 0) return error("badResumptionToken", "The resumption token is not valid.");
      } else if (query.metadataPrefix !== "oai_dc") return error(query.metadataPrefix ? "cannotDisseminateFormat" : "badArgument", "metadataPrefix=oai_dc is required.");
      if (query.set) return error("noSetHierarchy", "This repository has no sets.");
      const valid = (value: string) => !value || !Number.isNaN(Date.parse(value));
      if (!valid(from) || !valid(until)) return error("badArgument", "from and until must be dates.");
      const { rows } = await postgresService.query(
        `SELECT *, COUNT(*) OVER () AS total ${PUBLIC_ITEMS} AND ($2 = '' OR updated_at >= $2::timestamptz) AND ($3 = '' OR updated_at <= $3::timestamptz)
         ORDER BY updated_at, id OFFSET $4 LIMIT ${PAGE}`, [tenant.id, from, until, offset]);
      if (!rows.length) return error("noRecordsMatch", "No records match.");
      const total = Number(rows[0].total);
      const next = offset + rows.length < total
        ? `<resumptionToken completeListSize="${total}" cursor="${offset}">${offset + rows.length}|${xml(from)}|${xml(until)}</resumptionToken>`
        : `<resumptionToken completeListSize="${total}" cursor="${offset}"/>`;
      const body = rows.map((row: any) => (verb === "ListRecords" ? record(row) : header(row))).join("");
      return wrap(`<${verb}>${body}${next}</${verb}>`);
    }
    return error("badVerb", "Unknown or missing verb.");
  },
};
