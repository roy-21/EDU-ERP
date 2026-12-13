import { createHash, randomBytes } from "crypto";
import { Request } from "express";
import { postgresService } from "../../database/postgres";
import { cleanFileName } from "../hostel/hostel-documents.repository";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit, permissionsOfUser } from "../identity/identity.service";
import { actorOf } from "../identity/identity.controller";
import { fail, inTx, oneOf, text, whole } from "../academics/academics.common";
import { typeOf } from "../library/library-digital.service";

// Module 15, Research Management: research papers.
//
// Who may do what comes from two places:
// - Permissions, which the institution gives through roles or per-person overrides (a student can
//   be given them too): research.create posts one's own papers, research.read reads everyone's
//   posted papers, research.manage_papers hides or deletes any paper, research.manage_access gives
//   access and blocks people.
// - Blocks, set by people with research.manage_access: out of the whole module (ALL), out of
//   posting (POST), or out of reading others' papers (READ). A block wins over a permission.
//   People who run the module cannot be blocked; take their permission away first.
//
// An author may make a posted paper public: anyone with its link reads it without signing in.
// A link is random, so it cannot be guessed; the author can replace it to cut off old copies.

export const MAX_RESEARCH_FILE = Number(process.env.RESEARCH_MAX_FILE_MB || 50) * 1024 * 1024;
export const PAPER_TYPES = ["RESEARCH_PAPER", "JOURNAL_ARTICLE", "CONFERENCE_PAPER", "THESIS", "DISSERTATION", "REVIEW", "CASE_STUDY", "PREPRINT",
  "TECHNICAL_REPORT", "PROJECT_REPORT", "BOOK_CHAPTER", "POSTER", "OTHER"] as const;
const FILE_TYPES = new Set(["PDF", "DOCX", "PPTX"]);
const SCOPES = ["ALL", "POST", "READ"] as const;
type Scope = (typeof SCOPES)[number];

const token = () => randomBytes(16).toString("base64url");
const n = (value: unknown) => Number(value ?? 0);

// ---- Who the caller is, and what they may do ------------------------------------------

export type Researcher = {
  institutionId: string;
  userId: string;
  name: string;
  kind: "STUDENT" | "TEACHER" | "STAFF";
  actor: Actor;
  canRead: boolean;
  canPost: boolean;
  canManagePapers: boolean;
  canManageAccess: boolean;
  blocks: { scope: Scope; reason: string; at: string | null }[];
};

type Block = { scope: Scope; reason: string; at: string | null };
const blocksOf = async (userId: string): Promise<Block[]> =>
  (await postgresService.query("SELECT scope, reason, created_at FROM research_blocks WHERE user_id = $1 ORDER BY scope", [userId])).rows
    .map((row: any) => ({ scope: row.scope as Scope, reason: row.reason as string, at: toIso(row.created_at) }));

export const researcherOf = async (req: Request): Promise<Researcher> => {
  const held = new Set(req.user?.permissions || []);
  const blocks = await blocksOf(req.user!.userId);
  const blocked = (scope: Scope) => blocks.some((block) => block.scope === scope || block.scope === "ALL");
  const canManagePapers = held.has("research.manage_papers");
  const canManageAccess = held.has("research.manage_access");
  return {
    institutionId: req.institutionId as string,
    userId: req.user!.userId,
    name: req.user?.fullName || req.user?.email || "Unknown",
    kind: req.user?.linkedType === "STUDENT" ? "STUDENT" : req.user?.linkedType === "TEACHER" ? "TEACHER" : "STAFF",
    actor: actorOf(req),
    canRead: !blocked("READ") && (held.has("research.read") || canManagePapers),
    canPost: !blocked("POST") && held.has("research.create"),
    canManagePapers,
    canManageAccess,
    blocks,
  };
};

// Refuses anyone kept out of the module, saying why. Everyone else may at least see their own papers.
export const mustUse = (r: Researcher) => {
  const all = r.blocks.find((block) => block.scope === "ALL");
  if (all) fail(403, `You are blocked from the research module: ${all.reason}`);
};
const mustPost = (r: Researcher) => {
  mustUse(r);
  const block = r.blocks.find((b) => b.scope === "POST");
  if (block) fail(403, `You are blocked from posting research papers: ${block.reason}`);
  if (!r.canPost) fail(403, "You may not post research papers. Ask the institution for permission.");
};

// ---- Papers -------------------------------------------------------------------------------

const publicUrl = (tokenValue: string | null) => {
  const site = (process.env.APP_PUBLIC_URL || "http://localhost:3000").replace(/\/$/, "");
  return tokenValue ? `${site}/research/p/${tokenValue}` : null;
};

// Likes, ratings and comments of a paper `alias`, as columns.
const SOCIAL = (alias: string) => `
  (SELECT COUNT(*) FROM research_likes l WHERE l.paper_id = ${alias}.id) AS like_count,
  (SELECT ROUND(AVG(g.rating), 1) FROM research_ratings g WHERE g.paper_id = ${alias}.id) AS rating_avg,
  (SELECT COUNT(*) FROM research_ratings g WHERE g.paper_id = ${alias}.id) AS rating_count,
  (SELECT COUNT(*) FROM research_comments c WHERE c.paper_id = ${alias}.id AND c.status = 'VISIBLE') AS comment_count`;
const WITH_SOCIAL = (alias: string) => `SELECT ${alias}.*, tn.name AS institution, ${SOCIAL(alias)} FROM research_papers ${alias} JOIN erp_tenants tn ON tn.id = ${alias}.institution_id`;
// A public paper is readable on the platform only while its institution is active and subscribed.
export const OWNER_OPEN = "tn.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM erp_tenant_modules m WHERE m.tenant_id = tn.id AND m.module_id = 'research' AND m.status = 'ACTIVE')";

export const paperFromRow = (row: any, r: Researcher | null) => {
  const mine = Boolean(r) && row.author_user_id === r!.userId;
  const live = row.status === "POSTED" && !row.blocked && row.visibility === "PUBLIC";
  const home = Boolean(r) && row.institution_id === r!.institutionId;
  // Moderation details are for the paper's own institution only.
  const manager = home && Boolean(r?.canManagePapers);
  return {
    id: row.id,
    institution: row.institution || null,
    fromMyInstitution: home,
    likes: n(row.like_count),
    rating: { average: row.rating_avg === null || row.rating_avg === undefined ? null : Number(row.rating_avg), count: n(row.rating_count) },
    comments: n(row.comment_count),
    title: row.title,
    authorName: row.author_name,
    authorKind: row.author_kind,
    coAuthors: row.co_authors,
    abstract: row.abstract,
    keywords: row.keywords,
    field: row.field,
    paperType: row.paper_type,
    venue: row.venue,
    publishedYear: row.published_year === null ? null : Number(row.published_year),
    doi: row.doi,
    language: row.language,
    status: row.status,
    visibility: row.visibility,
    // The link is the author's (and the managers'); readers only see that the paper is public.
    publicUrl: mine || manager ? (live ? publicUrl(row.public_token) : null) : undefined,
    allowDownload: row.allow_download,
    blocked: row.blocked,
    blockReason: mine || manager ? row.block_reason : undefined,
    blockedBy: manager ? row.blocked_by : undefined,
    blockedAt: toIso(row.blocked_at),
    fileName: row.file_name,
    mimeType: row.mime_type,
    format: row.mime_type ? (row.mime_type.includes("pdf") ? "PDF" : row.mime_type.includes("word") ? "DOCX" : row.mime_type.includes("presentation") ? "PPTX" : "FILE") : null,
    sizeBytes: n(row.size_bytes),
    views: n(row.views),
    publicViews: n(row.public_views),
    downloads: n(row.downloads),
    mine,
    postedAt: toIso(row.posted_at),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
};

const optionalYear = (value: unknown) => (value === undefined || value === null || value === "" ? null : whole(value, "Year", 1900, 2200));

const paperInput = (body: any, existing: any | null) => {
  const has = (key: string) => body?.[key] !== undefined || !existing;
  const str = (key: string, column: string, label: string, max: number, required = false) => (has(key) ? text(body?.[key], label, max, required) : existing[column]);
  const doi = str("doi", "doi", "DOI", 200);
  if (doi && !/^10\.\d{4,9}\/\S+$/.test(doi)) fail(400, "A DOI looks like 10.1234/abc.");
  return {
    title: str("title", "title", "Title", 300, true),
    coAuthors: str("coAuthors", "co_authors", "Co-authors", 500),
    abstract: has("abstract") ? text(body?.abstract, "Abstract", 10000) : existing.abstract,
    keywords: str("keywords", "keywords", "Keywords", 500),
    field: str("field", "field", "Field / subject", 150),
    paperType: has("paperType") ? oneOf(body?.paperType, "Type", PAPER_TYPES, "RESEARCH_PAPER") : existing.paper_type,
    venue: str("venue", "venue", "Journal or conference", 250),
    publishedYear: has("publishedYear") ? optionalYear(body?.publishedYear) : existing.published_year,
    doi,
    language: str("language", "language", "Language", 40),
    status: has("status") ? oneOf(body?.status, "Status", ["DRAFT", "POSTED"] as const, "POSTED") : existing.status,
    visibility: has("visibility") ? oneOf(body?.visibility, "Who can read it", ["INTERNAL", "PUBLIC"] as const, "INTERNAL") : existing.visibility,
    allowDownload: has("allowDownload") ? body?.allowDownload !== false && body?.allowDownload !== "false" : existing.allow_download,
  };
};

const loadPaper = async (db: any, institutionId: string, id: string, lock = false) => {
  const row = (await db.query(`SELECT * FROM research_papers WHERE institution_id = $1 AND id = $2${lock ? " FOR UPDATE" : ""}`, [institutionId, String(id)])).rows[0];
  if (!row) fail(404, "Paper not found.");
  return row;
};

// Whether this person may see this paper: their own always; others' when posted, readable to them,
// and not hidden (people who run the module see hidden ones too).
const canSee = (r: Researcher, row: any) =>
  row.author_user_id === r.userId || (row.status === "POSTED" && (r.canManagePapers || (r.canRead && !row.blocked)));

// A paper this person may see, wherever it is held: their own institution's (as canSee says), or
// another institution's public paper if they may read papers.
export const resolvePaper = async (r: Researcher, id: string) => {
  const row = (await postgresService.query(`${WITH_SOCIAL("x")} WHERE x.id = $1`, [String(id).slice(0, 64)])).rows[0];
  if (!row) fail(404, "Paper not found.");
  if (row.institution_id === r.institutionId) {
    if (!canSee(r, row)) fail(404, "Paper not found.");
    return row;
  }
  const open = r.canRead && row.status === "POSTED" && row.visibility === "PUBLIC" && !row.blocked
    && (await postgresService.query(`SELECT 1 FROM erp_tenants tn WHERE tn.id = $1 AND ${OWNER_OPEN}`, [row.institution_id])).rows[0];
  if (!open) fail(404, "Paper not found.");
  return row;
};

const claimFile = async (tx: any, r: Researcher, fileId: unknown) => {
  const { rows } = await tx.query(
    "UPDATE research_files SET attached = TRUE WHERE institution_id = $1 AND id = $2 AND attached = FALSE AND uploaded_by = $3 RETURNING id, file_name, mime_type, size_bytes",
    [r.institutionId, String(fileId || ""), r.userId]);
  if (!rows[0]) fail(400, "Upload the paper's file first (an upload can be used once).");
  return rows[0];
};

export const researchService = {
  async me(r: Researcher) {
    const author = (await postgresService.query("SELECT public_token, page_enabled, bio FROM research_authors WHERE user_id = $1", [r.userId])).rows[0];
    const counts = (await postgresService.query(
      `SELECT COUNT(*) AS papers, COUNT(*) FILTER (WHERE visibility = 'PUBLIC' AND status = 'POSTED' AND NOT blocked) AS public
       FROM research_papers WHERE author_user_id = $1`, [r.userId])).rows[0];
    const calls = (await postgresService.query("SELECT COUNT(*) AS c FROM research_calls WHERE user_id = $1", [r.userId])).rows[0];
    return {
      name: r.name, kind: r.kind,
      // Whether to show the module at all: blocked people are told why instead.
      canUse: !r.blocks.some((b) => b.scope === "ALL") && (r.canRead || r.canPost || r.canManagePapers || r.canManageAccess || n(counts.papers) > 0 || n(calls.c) > 0),
      blockedFromModule: r.blocks.some((b) => b.scope === "ALL"),
      canRead: r.canRead, canPost: r.canPost, canManagePapers: r.canManagePapers, canManageAccess: r.canManageAccess,
      blocks: r.blocks,
      myPapers: n(counts.papers), myPublic: n(counts.public), myCalls: n(calls.c),
      // Offered as the contact email when asking for collaborators.
      email: r.actor.email,
      authorPage: { enabled: Boolean(author?.page_enabled), url: author?.page_enabled ? `${(process.env.APP_PUBLIC_URL || "http://localhost:3000").replace(/\/$/, "")}/research/a/${author.public_token}` : null, bio: author?.bio || "" },
    };
  },

  async uploadFile(r: Researcher, content: unknown, rawName: unknown) {
    mustPost(r);
    if (!Buffer.isBuffer(content) || content.length === 0) fail(400, "The file is empty.");
    const bytes = content as Buffer;
    if (bytes.length > MAX_RESEARCH_FILE) fail(413, `The file must be ${Math.round(MAX_RESEARCH_FILE / 1048576)} MB or smaller.`);
    const type = typeOf(bytes);
    if (!type || !FILE_TYPES.has(type.label)) fail(400, "Upload the paper as a PDF, Word (.docx) or PowerPoint (.pptx) file.");
    let name = "paper";
    try {
      name = decodeURIComponent(String(rawName || "paper"));
    } catch {
      name = String(rawName || "paper");
    }
    const id = newId();
    const fileName = cleanFileName(name);
    await postgresService.query(
      "INSERT INTO research_files (id, institution_id, file_name, mime_type, size_bytes, sha256, content, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
      [id, r.institutionId, fileName, type!.mime, bytes.length, createHash("sha256").update(bytes).digest("hex"), bytes, r.userId]);
    return { fileId: id, fileName, mimeType: type!.mime, format: type!.label, sizeBytes: bytes.length };
  },

  // Papers this person may see. mine: only their own (drafts too). status BLOCKED: hidden papers (managers).
  async list(r: Researcher, filters: { search?: string; field?: string; type?: string; mine?: boolean; author?: string; status?: string; sort?: string } = {}) {
    mustUse(r);
    const search = (filters.search || "").trim().slice(0, 200);
    const mineOnly = Boolean(filters.mine);
    if (!mineOnly && !r.canRead && !r.canManagePapers) fail(403, r.blocks.some((b) => b.scope === "READ") ? "You are blocked from reading others' research papers." : "You may not read others' research papers.");
    const order = filters.sort === "VIEWED" ? "(x.views + x.public_views) DESC" : filters.sort === "TITLE" ? "x.title"
      : search ? "ts_rank(x.search, websearch_to_tsquery('simple', $5)) DESC" : "COALESCE(x.posted_at, x.created_at) DESC";
    const { rows } = await postgresService.query(
      `${WITH_SOCIAL("x")} WHERE x.institution_id = $1
         AND (CASE WHEN $2::boolean THEN x.author_user_id = $3
              ELSE x.author_user_id = $3 OR (x.status = 'POSTED' AND ($4::boolean OR NOT x.blocked)) END)
         AND ($5 = '' OR x.search @@ websearch_to_tsquery('simple', $5) OR x.title ILIKE '%' || $5 || '%' OR x.author_name ILIKE '%' || $5 || '%')
         AND ($6 = '' OR x.field ILIKE $6) AND ($7 = '' OR x.paper_type = $7) AND ($8 = '' OR x.author_user_id = $8)
         AND ($9 = '' OR ($9 = 'BLOCKED' AND x.blocked) OR ($9 = 'PUBLIC' AND x.visibility = 'PUBLIC') OR ($9 = 'DRAFT' AND x.status = 'DRAFT'))
       ORDER BY ${order} LIMIT 500`,
      [r.institutionId, mineOnly, r.userId, r.canManagePapers, search, filters.field || "", filters.type || "", filters.author || "", filters.status || ""]);
    return rows.map((row: any) => paperFromRow(row, r));
  },

  // One paper, with this person's own like and rating.
  async get(r: Researcher, id: string) {
    mustUse(r);
    const row = await resolvePaper(r, id);
    const [liked, rated] = await Promise.all([
      postgresService.query("SELECT 1 FROM research_likes WHERE paper_id = $1 AND user_id = $2", [row.id, r.userId]),
      postgresService.query("SELECT rating FROM research_ratings WHERE paper_id = $1 AND user_id = $2", [row.id, r.userId]),
    ]);
    return { ...paperFromRow(row, r), likedByMe: liked.rows.length > 0, myRating: rated.rows[0] ? Number(rated.rows[0].rating) : null };
  },

  // Public papers of every institution on the platform, for people who may read papers.
  async platform(r: Researcher, filters: { search?: string; type?: string; field?: string; institution?: string; sort?: string } = {}) {
    mustUse(r);
    if (!r.canRead) fail(403, r.blocks.some((b) => b.scope === "READ") ? "You are blocked from reading others' research papers." : "You may not read others' research papers.");
    const search = (filters.search || "").trim().slice(0, 200);
    const order = filters.sort === "LIKED" ? "like_count DESC, x.posted_at DESC" : filters.sort === "RATED" ? "rating_avg DESC NULLS LAST, rating_count DESC"
      : filters.sort === "VIEWED" ? "(x.views + x.public_views) DESC" : search ? "ts_rank(x.search, websearch_to_tsquery('simple', $1)) DESC" : "x.posted_at DESC";
    const { rows } = await postgresService.query(
      `SELECT * FROM (${WITH_SOCIAL("x")} WHERE x.status = 'POSTED' AND x.visibility = 'PUBLIC' AND NOT x.blocked AND ${OWNER_OPEN}
         AND ($1 = '' OR x.search @@ websearch_to_tsquery('simple', $1) OR x.title ILIKE '%' || $1 || '%' OR x.author_name ILIKE '%' || $1 || '%')
         AND ($2 = '' OR x.paper_type = $2) AND ($3 = '' OR x.field ILIKE $3) AND ($4 = '' OR LOWER(tn.code) = LOWER($4))) x
       ORDER BY ${order} LIMIT 300`,
      [search, filters.type || "", filters.field || "", filters.institution || ""]);
    return rows.map((row: any) => paperFromRow(row, r));
  },

  // Institutions with public papers, for the platform list's filter.
  async platformInstitutions(r: Researcher) {
    mustUse(r);
    const { rows } = await postgresService.query(
      `SELECT tn.code, tn.name, COUNT(*) AS papers FROM research_papers x JOIN erp_tenants tn ON tn.id = x.institution_id
       WHERE x.status = 'POSTED' AND x.visibility = 'PUBLIC' AND NOT x.blocked AND ${OWNER_OPEN} GROUP BY tn.code, tn.name ORDER BY COUNT(*) DESC, tn.name`);
    return rows.map((row: any) => ({ code: row.code, name: row.name, papers: n(row.papers), mine: false }));
  },

  async create(r: Researcher, body: any) {
    mustPost(r);
    const data = paperInput(body, null);
    const id = newId();
    await inTx(async (tx) => {
      const file = body?.fileId ? await claimFile(tx, r, body.fileId) : null;
      if (data.status === "POSTED" && !file) fail(400, "Attach the paper's file before posting it.");
      await tx.query(
        `INSERT INTO research_papers (id, institution_id, author_user_id, author_name, author_kind, title, co_authors, abstract, keywords, field, paper_type, venue,
           published_year, doi, language, status, visibility, public_token, allow_download, file_id, file_name, mime_type, size_bytes, posted_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::text, $17, $18, $19, $20, $21, $22, $23, CASE WHEN $16::text = 'POSTED' THEN NOW() END)`,
        [id, r.institutionId, r.userId, r.name, r.kind, data.title, data.coAuthors, data.abstract, data.keywords, data.field, data.paperType, data.venue,
          data.publishedYear, data.doi, data.language, data.status, data.visibility, data.visibility === "PUBLIC" ? token() : null, data.allowDownload,
          file?.id || null, file?.file_name || "", file?.mime_type || "", file?.size_bytes || 0]);
      await audit(tx, r.actor, `research.paper.${data.status === "POSTED" ? "post" : "draft"}`, "research_paper", id, `${data.status === "POSTED" ? "Posted" : "Saved a draft of"} "${data.title}".`);
    });
    return this.get(r, id);
  },

  // The author edits their own paper. A hidden paper stays hidden until the module's managers show it.
  async update(r: Researcher, id: string, body: any) {
    mustPost(r);
    await inTx(async (tx) => {
      const row = await loadPaper(tx, r.institutionId, id, true);
      if (row.author_user_id !== r.userId) fail(row.status === "POSTED" && (r.canRead || r.canManagePapers) ? 403 : 404, "Only the author can edit a paper.");
      const data = paperInput(body, row);
      let file = { id: row.file_id, file_name: row.file_name, mime_type: row.mime_type, size_bytes: row.size_bytes };
      if (body?.fileId) file = await claimFile(tx, r, body.fileId);
      if (data.status === "POSTED" && !file.id) fail(400, "Attach the paper's file before posting it.");
      const publicToken = data.visibility === "PUBLIC" ? row.public_token || token() : row.public_token;
      await tx.query(
        `UPDATE research_papers SET title = $3, co_authors = $4, abstract = $5, keywords = $6, field = $7, paper_type = $8, venue = $9, published_year = $10,
           doi = $11, language = $12, status = $13::text, visibility = $14, public_token = $15, allow_download = $16, file_id = $17, file_name = $18,
           mime_type = $19, size_bytes = $20, posted_at = CASE WHEN $13::text = 'POSTED' THEN COALESCE(posted_at, NOW()) ELSE posted_at END, updated_at = NOW()
         WHERE id = $1 AND institution_id = $2`,
        [id, r.institutionId, data.title, data.coAuthors, data.abstract, data.keywords, data.field, data.paperType, data.venue, data.publishedYear, data.doi,
          data.language, data.status, data.visibility, publicToken, data.allowDownload, file.id, file.file_name, file.mime_type, file.size_bytes]);
      if (file.id !== row.file_id && row.file_id) await tx.query("DELETE FROM research_files WHERE id = $1", [row.file_id]);
      await audit(tx, r.actor, "research.paper.update", "research_paper", id, `Edited "${data.title}".`);
    });
    return this.get(r, id);
  },

  // Public or not. Making it public needs it posted; the link stays the same unless replaced.
  async setVisibility(r: Researcher, id: string, body: any) {
    mustUse(r);
    const visibility = oneOf(body?.visibility, "Who can read it", ["INTERNAL", "PUBLIC"] as const);
    await inTx(async (tx) => {
      const row = await loadPaper(tx, r.institutionId, id, true);
      if (row.author_user_id !== r.userId) fail(404, "Paper not found.");
      if (visibility === "PUBLIC" && row.status !== "POSTED") fail(409, "Post the paper before making it public.");
      await tx.query("UPDATE research_papers SET visibility = $2, public_token = COALESCE(public_token, $3), updated_at = NOW() WHERE id = $1", [id, visibility, token()]);
      await audit(tx, r.actor, "research.paper.visibility", "research_paper", id, `"${row.title}" made ${visibility === "PUBLIC" ? "public" : "private"}.`);
    });
    return this.get(r, id);
  },

  // A new link for a public paper; the old one stops working at once.
  async newLink(r: Researcher, id: string) {
    mustUse(r);
    const row = await loadPaper(postgresService, r.institutionId, id);
    if (row.author_user_id !== r.userId) fail(404, "Paper not found.");
    await postgresService.query("UPDATE research_papers SET public_token = $2, updated_at = NOW() WHERE id = $1", [id, token()]);
    await audit(postgresService, r.actor, "research.paper.new_link", "research_paper", id, `Replaced the public link of "${row.title}".`);
    return this.get(r, id);
  },

  // Every posted paper of the author at once: all public, or all private.
  async setAllVisibility(r: Researcher, body: any) {
    mustUse(r);
    const visibility = oneOf(body?.visibility, "Who can read them", ["INTERNAL", "PUBLIC"] as const);
    const own = (await postgresService.query(
      "SELECT id, public_token FROM research_papers WHERE institution_id = $1 AND author_user_id = $2 AND status = 'POSTED' AND visibility <> $3",
      [r.institutionId, r.userId, visibility])).rows;
    await inTx(async (tx) => {
      for (const paper of own) {
        await tx.query("UPDATE research_papers SET visibility = $2, public_token = $3, updated_at = NOW() WHERE id = $1", [paper.id, visibility, paper.public_token || token()]);
      }
      await audit(tx, r.actor, "research.paper.visibility_all", "research_paper", r.userId, `Made ${own.length} papers ${visibility === "PUBLIC" ? "public" : "private"}.`);
    });
    return { changed: own.length, visibility };
  },

  // The author's public page, listing every paper of theirs that is public.
  async setAuthorPage(r: Researcher, body: any) {
    mustUse(r);
    const enabled = body?.enabled === true || body?.enabled === "true";
    const bio = text(body?.bio, "About you", 1000);
    await postgresService.query(
      `INSERT INTO research_authors (user_id, institution_id, public_token, page_enabled, bio) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET page_enabled = $4, bio = $5, updated_at = NOW()`, [r.userId, r.institutionId, token(), enabled, bio]);
    return (await this.me(r)).authorPage;
  },

  // The author deletes their own paper; the module's managers delete anyone's, with a reason.
  async remove(r: Researcher, id: string, body: any) {
    mustUse(r);
    await inTx(async (tx) => {
      const row = await loadPaper(tx, r.institutionId, id, true);
      const own = row.author_user_id === r.userId;
      if (!own && !r.canManagePapers) fail(404, "Paper not found.");
      const reason = own ? text(body?.reason, "Reason", 500) : text(body?.reason, "Reason", 500, true);
      await tx.query("DELETE FROM research_papers WHERE id = $1", [id]);
      if (row.file_id) await tx.query("DELETE FROM research_files WHERE id = $1", [row.file_id]);
      await audit(tx, r.actor, "research.paper.delete", "research_paper", id,
        own ? `Deleted own paper "${row.title}".` : `Deleted "${row.title}" by ${row.author_name}: ${reason}`);
    });
    return { id };
  },

  // Hide a paper from everyone but its author and the module's managers, with a reason the author
  // sees; or show it again. A hidden paper's public link stops working.
  async block(r: Researcher, id: string, body: any, blocked: boolean) {
    if (!r.canManagePapers) fail(403, "Only people who run the research module can hide papers.");
    const reason = blocked ? text(body?.reason, "Reason", 500, true) : "";
    await inTx(async (tx) => {
      const row = await loadPaper(tx, r.institutionId, id, true);
      if (row.blocked === blocked) fail(409, blocked ? "This paper is already hidden." : "This paper is not hidden.");
      await tx.query(
        "UPDATE research_papers SET blocked = $2, block_reason = $3, blocked_by = $4, blocked_at = CASE WHEN $2 THEN NOW() END, updated_at = NOW() WHERE id = $1",
        [id, blocked, reason, blocked ? r.actor.email : ""]);
      await audit(tx, r.actor, `research.paper.${blocked ? "block" : "unblock"}`, "research_paper", id,
        blocked ? `Hid "${row.title}" by ${row.author_name}: ${reason}` : `Showed "${row.title}" again.`);
    });
    return this.get(r, id);
  },

  // The file. Each opening by someone other than the author is counted.
  async open(r: Researcher, id: string, download: boolean) {
    mustUse(r);
    const row = await resolvePaper(r, id);
    const own = row.author_user_id === r.userId;
    const manager = r.canManagePapers && row.institution_id === r.institutionId;
    return sendFile(row, download, own ? null : download ? "downloads" : "views", download && !row.allow_download && !own && !manager);
  },

  async summary(r: Researcher) {
    mustUse(r);
    const row = (await postgresService.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'POSTED') AS posted, COUNT(*) FILTER (WHERE status = 'POSTED' AND visibility = 'PUBLIC' AND NOT blocked) AS public,
         COUNT(*) FILTER (WHERE blocked) AS blocked, COUNT(DISTINCT author_user_id) FILTER (WHERE status = 'POSTED') AS authors,
         COALESCE(SUM(views + public_views), 0) AS reads, COALESCE(SUM(downloads), 0) AS downloads
       FROM research_papers WHERE institution_id = $1`, [r.institutionId])).rows[0];
    const fields = (await postgresService.query(
      "SELECT field, COUNT(*) AS papers FROM research_papers WHERE institution_id = $1 AND status = 'POSTED' AND NOT blocked AND field <> '' GROUP BY field ORDER BY COUNT(*) DESC LIMIT 20",
      [r.institutionId])).rows.map((x: any) => ({ field: x.field, papers: n(x.papers) }));
    return { posted: n(row.posted), public: n(row.public), blocked: r.canManagePapers ? n(row.blocked) : undefined, authors: n(row.authors), reads: n(row.reads),
      downloads: n(row.downloads), fields };
  },

  async clearUnattached() {
    const { rowCount } = await postgresService.query("DELETE FROM research_files WHERE attached = FALSE AND created_at < NOW() - INTERVAL '1 day'");
    return rowCount || 0;
  },
};

// Reads the file and counts the opening in `counter` (null: not counted).
const sendFile = async (row: any, download: boolean, counter: "views" | "downloads" | "public_views" | null, refuse = false) => {
  if (refuse) fail(403, "The author lets this paper be read online only.");
  if (!row.file_id) fail(404, "This paper has no file.");
  const file = (await postgresService.query("SELECT file_name, mime_type, content FROM research_files WHERE id = $1", [row.file_id])).rows[0];
  if (!file) fail(404, "The file is missing.");
  if (counter) await postgresService.query(`UPDATE research_papers SET ${counter} = ${counter} + 1 WHERE id = $1`, [row.id]);
  return { fileName: file.file_name as string, mimeType: file.mime_type as string, content: file.content as Buffer, download };
};

// ---- Access: who may post and read, and blocks ---------------------------------------------

const KEYS = { read: "research.read", post: "research.create" };

export const accessService = {
  // People with an account here, with what they may do in the module and any blocks.
  async people(r: Researcher, filters: { search?: string; kind?: string } = {}) {
    if (!r.canManageAccess) fail(403, "Only people who manage research access can see this.");
    const search = (filters.search || "").trim().slice(0, 100);
    const { rows } = await postgresService.query(
      `SELECT u.id, u.full_name, u.username, u.email, u.role, u.linked_type, u.linked_id,
         (SELECT COUNT(*) FROM research_papers p WHERE p.author_user_id = u.id) AS papers
       FROM erp_users u WHERE u.institution_id = $1 AND u.status = 'ACTIVE' AND u.role NOT IN ('GUARDIAN', 'NOT_SYSTEM_USER')
         AND ($2 = '' OR u.full_name ILIKE '%' || $2 || '%' OR u.username ILIKE '%' || $2 || '%' OR COALESCE(u.linked_id, '') ILIKE '%' || $2 || '%')
         AND ($3 = '' OR ($3 = 'STUDENT' AND u.linked_type = 'STUDENT') OR ($3 = 'STAFF' AND COALESCE(u.linked_type, '') <> 'STUDENT'))
       ORDER BY u.full_name LIMIT 200`, [r.institutionId, search, filters.kind || ""]);
    const blocks = (await postgresService.query("SELECT user_id, scope, reason, blocked_by, created_at FROM research_blocks WHERE institution_id = $1", [r.institutionId])).rows;
    return Promise.all(rows.map(async (row: any) => {
      const held = new Set((await permissionsOfUser(r.institutionId, row.id)) || []);
      return {
        userId: row.id, name: row.full_name, username: row.username, role: row.role, kind: row.linked_type === "STUDENT" ? "STUDENT" : row.linked_type === "TEACHER" ? "TEACHER" : "STAFF",
        number: row.linked_id || "", papers: n(row.papers),
        mayRead: held.has(KEYS.read), mayPost: held.has(KEYS.post), runsModule: held.has("research.manage_papers") || held.has("research.manage_access"),
        blocks: blocks.filter((b: any) => b.user_id === row.id).map((b: any) => ({ scope: b.scope, reason: b.reason, by: b.blocked_by, at: toIso(b.created_at) })),
      };
    }));
  },

  // Gives or takes away reading and posting, through the person's permission overrides (the same
  // ones the users page shows). Taking away a right the role gives adds a DENY.
  async setRights(r: Researcher, body: any) {
    if (!r.canManageAccess) fail(403, "Only people who manage research access can change it.");
    const userIds: string[] = Array.isArray(body?.userIds) ? body.userIds.map(String).slice(0, 500) : [];
    const sectionId = typeof body?.sectionId === "string" ? body.sectionId : "";
    if (sectionId) {
      const { rows } = await postgresService.query(
        `SELECT u.id FROM erp_users u JOIN acad_students s ON s.institution_id = u.institution_id AND LOWER(s.student_no) = LOWER(u.linked_id)
         WHERE u.institution_id = $1 AND u.linked_type = 'STUDENT' AND u.status = 'ACTIVE' AND s.section_id = $2 AND s.status = 'ACTIVE'`, [r.institutionId, sectionId]);
      rows.forEach((row: any) => userIds.push(row.id));
    }
    if (!userIds.length) fail(400, sectionId ? "No student of that section has an account yet." : "Choose who to change.");
    const changes: [string, boolean | undefined][] = [[KEYS.read, body?.read], [KEYS.post, body?.post]];
    if (changes.every(([, value]) => value === undefined)) fail(400, "Say whether they may read, post, or both.");
    const who = (await postgresService.query("SELECT id, full_name FROM erp_users WHERE institution_id = $1 AND id = ANY($2) AND status = 'ACTIVE'", [r.institutionId, [...new Set(userIds)]])).rows;
    if (!who.length) fail(404, "Those people were not found.");
    await inTx(async (tx) => {
      for (const person of who) {
        for (const [key, value] of changes) {
          if (value === undefined) continue;
          await tx.query("DELETE FROM erp_user_permission_overrides WHERE user_id = $1 AND permission_key = $2", [person.id, key]);
          if (value === true) {
            await tx.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect, reason, created_by) VALUES ($1, $2, 'ALLOW', $3, $4)",
              [person.id, key, "Research access", r.actor.email]);
          }
        }
      }
    });
    // A right still held through the role after the override is gone is denied explicitly.
    for (const person of who) {
      const held = new Set((await permissionsOfUser(r.institutionId, person.id)) || []);
      for (const [key, value] of changes) {
        if (value === false && held.has(key)) {
          await postgresService.query("INSERT INTO erp_user_permission_overrides (user_id, permission_key, effect, reason, created_by) VALUES ($1, $2, 'DENY', $3, $4) ON CONFLICT DO NOTHING",
            [person.id, key, "Research access removed", r.actor.email]);
        }
      }
    }
    const said = changes.filter(([, v]) => v !== undefined).map(([key, v]) => `${v ? "may" : "may not"} ${key === KEYS.read ? "read" : "post"}`).join(", ");
    await audit(postgresService, r.actor, "research.access.rights", "research", r.institutionId, `${who.length} people ${said}.`);
    return { changed: who.length };
  },

  async block(r: Researcher, userId: string, body: any) {
    if (!r.canManageAccess) fail(403, "Only people who manage research access can block people.");
    const scope = oneOf(body?.scope, "What to block", SCOPES) as Scope;
    const reason = text(body?.reason, "Reason", 500, true);
    if (userId === r.userId) fail(409, "You cannot block yourself.");
    const person = (await postgresService.query("SELECT id, full_name FROM erp_users WHERE institution_id = $1 AND id = $2", [r.institutionId, userId])).rows[0];
    if (!person) fail(404, "Person not found.");
    const held = new Set((await permissionsOfUser(r.institutionId, userId)) || []);
    if (held.has("research.manage_papers") || held.has("research.manage_access")) fail(409, `${person.full_name} runs the research module. Take that permission away first.`);
    await postgresService.query(
      `INSERT INTO research_blocks (institution_id, user_id, scope, reason, blocked_by) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, scope) DO UPDATE SET reason = $4, blocked_by = $5, created_at = NOW()`, [r.institutionId, userId, scope, reason, r.actor.email]);
    await audit(postgresService, r.actor, "research.access.block", "user", userId, `Blocked ${person.full_name} from ${scope === "ALL" ? "the research module" : scope === "POST" ? "posting papers" : "reading papers"}: ${reason}`);
    return { userId, scope };
  },

  async unblock(r: Researcher, userId: string, scopeValue: string) {
    if (!r.canManageAccess) fail(403, "Only people who manage research access can unblock people.");
    const scope = oneOf(scopeValue, "What to unblock", SCOPES);
    const { rowCount } = await postgresService.query("DELETE FROM research_blocks WHERE institution_id = $1 AND user_id = $2 AND scope = $3", [r.institutionId, userId, scope]);
    if (!rowCount) fail(404, "There is no such block.");
    await audit(postgresService, r.actor, "research.access.unblock", "user", userId, `Lifted the ${scope.toLowerCase()} block.`);
    return { userId, scope };
  },
};

// ---- The public side: a paper's link, and an author's page -----------------------------------

const PUBLIC_PAPER = `SELECT p.*, t.name AS institution, t.code AS institution_code, ${SOCIAL("p")} FROM research_papers p JOIN erp_tenants t ON t.id = p.institution_id
  WHERE t.status = 'ACTIVE' AND p.status = 'POSTED' AND p.visibility = 'PUBLIC' AND NOT p.blocked
    AND EXISTS (SELECT 1 FROM erp_tenant_modules m WHERE m.tenant_id = t.id AND m.module_id = 'research' AND m.status = 'ACTIVE')`;

const publicView = (row: any) => ({
  title: row.title, authorName: row.author_name, coAuthors: row.co_authors, abstract: row.abstract, keywords: row.keywords, field: row.field,
  paperType: row.paper_type, venue: row.venue, publishedYear: row.published_year === null ? null : Number(row.published_year), doi: row.doi, language: row.language,
  institution: row.institution, allowDownload: row.allow_download, hasFile: Boolean(row.file_id), mimeType: row.mime_type, sizeBytes: n(row.size_bytes),
  reads: n(row.views) + n(row.public_views), downloads: n(row.downloads), postedAt: toIso(row.posted_at),
  // Counts only: who liked or commented is for signed-in readers.
  likes: n(row.like_count), comments: n(row.comment_count),
  rating: { average: row.rating_avg === null ? null : Number(row.rating_avg), count: n(row.rating_count) },
});

const validToken = (value: string) => {
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(value)) fail(404, "This link is not valid, or the paper is no longer public.");
  return value;
};

export const publicResearchService = {
  async paper(tokenValue: string) {
    const row = (await postgresService.query(`${PUBLIC_PAPER} AND p.public_token = $1`, [validToken(tokenValue)])).rows[0];
    if (!row) fail(404, "This link is not valid, or the paper is no longer public.");
    const author = (await postgresService.query("SELECT public_token FROM research_authors WHERE user_id = $1 AND page_enabled", [row.author_user_id])).rows[0];
    return { ...publicView(row), authorPage: author?.public_token || null };
  },

  async file(tokenValue: string, download: boolean) {
    const row = (await postgresService.query(`${PUBLIC_PAPER} AND p.public_token = $1`, [validToken(tokenValue)])).rows[0];
    if (!row) fail(404, "This link is not valid, or the paper is no longer public.");
    return sendFile(row, download, download ? "downloads" : "public_views", download && !row.allow_download);
  },

  async author(tokenValue: string) {
    const author = (await postgresService.query(
      `SELECT a.*, t.name AS institution FROM research_authors a JOIN erp_tenants t ON t.id = a.institution_id
       WHERE a.public_token = $1 AND a.page_enabled AND t.status = 'ACTIVE'`, [validToken(tokenValue)])).rows[0];
    if (!author) fail(404, "This page is not public.");
    const { rows } = await postgresService.query(`${PUBLIC_PAPER} AND p.author_user_id = $1 ORDER BY COALESCE(p.published_year, 0) DESC, p.posted_at DESC`, [author.user_id]);
    const name = rows[0]?.author_name || (await postgresService.query("SELECT full_name FROM erp_users WHERE id = $1", [author.user_id])).rows[0]?.full_name || "Researcher";
    return {
      name, institution: author.institution, bio: author.bio,
      papers: rows.map((row: any) => ({ token: row.public_token, title: row.title, coAuthors: row.co_authors, paperType: row.paper_type, venue: row.venue,
        publishedYear: row.published_year === null ? null : Number(row.published_year), field: row.field, reads: n(row.views) + n(row.public_views) })),
    };
  },
};
