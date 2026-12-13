import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { audit } from "../identity/identity.service";
import { fail, oneOf, text, whole } from "../academics/academics.common";
import { BorrowerType } from "./library.common";
import { bookImagesOf, booksService } from "./library.service";
import { bookImagesService } from "./library-images.service";
import { Reader, canSee, digitalService, keyOf } from "./library-digital.service";

// The platform-wide library and what readers do around a title.
//
// Who sees what:
// - An e-book or repository item the library made PUBLIC can be found and read by anyone, from any
//   institution or none. MEMBERS items stay with the institution's students and staff, STAFF items
//   with its staff. A licensed (LIMITED) e-book is lent to the owning institution's members only.
// - Printed books (with their pictures and where they are kept) are for signed-in readers only: the
//   institution's own members, and, if the institution shares its catalogue, signed-in readers of
//   other institutions. Never who borrowed them.
// - Any signed-in reader who can see a title may save it to their shelf and rate it. Printed books
//   are rated only by the institution's own members (they are the ones who can borrow them).
// - Signed-in readers see each reviewer's name, with "Student · <institution>". Without signing in,
//   only "Student · <institution>". Who saved a title (names and institutions) is listed to the
//   owning library's staff.

export type ItemKind = "BOOK" | "DIGITAL";
export const ITEM_KINDS = ["BOOK", "DIGITAL"] as const;

export type Viewer = {
  reader: Reader;
  // The library member behind the account, to mark a review of a printed book as from a borrower.
  borrower?: { type: BorrowerType; id: string } | null;
  // Library staff of their own institution (library.update): may hide reviews and see savers.
  canModerate?: boolean;
};

const READING_WINDOW = "90 seconds";
const column = (kind: ItemKind) => (kind === "BOOK" ? "book_id" : "digital_id");
const signedIn = (viewer: Viewer) => viewer.reader.kind !== "PUBLIC";
const roleOf = (reader: Reader) => (reader.kind === "STUDENT" ? "STUDENT" : "STAFF");
const ROLE_LABEL: Record<string, string> = { STUDENT: "Student", STAFF: "Teacher / staff" };
const n = (value: unknown) => Number(value ?? 0);

const LIBRARY_ON = `t.status = 'ACTIVE' AND EXISTS (SELECT 1 FROM erp_tenant_modules m WHERE m.tenant_id = t.id AND m.module_id = 'library' AND m.status = 'ACTIVE')`;

// What the public may see of an item: no reviewer email or review notes.
export const publicItem = (item: any) => {
  const { reviewNote, reviewedBy, reviewedAt, submitterType, activeLoans, ...rest } = item;
  return rest;
};

type Resolved = {
  kind: ItemKind;
  id: string;
  row: any;
  owner: { id: string; name: string; code: string };
  same: boolean; // the viewer belongs to the owning institution
  actingAs: Reader; // how the viewer is treated by the owning institution
  canSave: boolean;
  canReview: boolean;
};

// Finds a title anywhere on the platform and checks this viewer may see it.
const resolve = async (viewer: Viewer, kindValue: unknown, idValue: unknown): Promise<Resolved> => {
  const kind = oneOf(kindValue, "Kind", ITEM_KINDS) as ItemKind;
  const id = String(idValue || "").slice(0, 64);
  const reader = viewer.reader;
  if (kind === "DIGITAL") {
    const { rows } = await postgresService.query(
      `SELECT d.*, t.name AS owner_name, t.code AS owner_code FROM lib_digital_items d JOIN erp_tenants t ON t.id = d.institution_id
       WHERE d.id = $1 AND ${LIBRARY_ON}`, [id]);
    const row = rows[0];
    if (!row) fail(404, "Item not found.");
    const same = signedIn(viewer) && reader.institutionId === row.institution_id;
    const actingAs: Reader = same ? reader : { kind: "PUBLIC", institutionId: row.institution_id };
    if (!canSee(actingAs, row)) fail(404, "Item not found.");
    const open = row.status === "PUBLISHED" && signedIn(viewer);
    return { kind, id, row, owner: { id: row.institution_id, name: row.owner_name, code: row.owner_code }, same, actingAs, canSave: open, canReview: open };
  }
  if (!signedIn(viewer)) fail(401, "Sign in to see printed books.");
  const { rows } = await postgresService.query(
    `SELECT b.*, t.name AS owner_name, t.code AS owner_code, COALESCE(s.share_catalogue, FALSE) AS shared
     FROM lib_books b JOIN erp_tenants t ON t.id = b.institution_id LEFT JOIN lib_settings s ON s.institution_id = b.institution_id
     WHERE b.id = $1 AND ${LIBRARY_ON}`, [id]);
  const row = rows[0];
  const same = Boolean(row) && signedIn(viewer) && reader.institutionId === row.institution_id;
  if (!row || (!same && !row.shared)) fail(404, "Book not found.");
  const actingAs: Reader = same ? reader : { kind: "PUBLIC", institutionId: row.institution_id };
  return { kind, id, row, owner: { id: row.institution_id, name: row.owner_name, code: row.owner_code }, same, actingAs, canSave: signedIn(viewer), canReview: same };
};

const statsOf = async (it: Resolved) => {
  const col = column(it.kind);
  const ratings = (await postgresService.query(
    `SELECT rating, COUNT(*) AS n FROM lib_reviews WHERE ${col} = $1 AND status = 'VISIBLE' GROUP BY rating`, [it.id])).rows;
  const breakdown: Record<string, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  for (const row of ratings) breakdown[row.rating] = n(row.n);
  const count = Object.values(breakdown).reduce((a, b) => a + b, 0);
  const total = Object.entries(breakdown).reduce((sum, [stars, k]) => sum + Number(stars) * k, 0);
  const rating = { average: count ? Math.round((total / count) * 10) / 10 : null, count, breakdown };
  const saves = n((await postgresService.query(`SELECT COUNT(*) AS n FROM lib_saves WHERE ${col} = $1`, [it.id])).rows[0].n);
  if (it.kind === "DIGITAL") {
    const r = (await postgresService.query(
      `SELECT (SELECT COUNT(*) FROM lib_reading_sessions WHERE digital_id = $1 AND last_seen > NOW() - INTERVAL '${READING_WINDOW}') AS reading_now,
              (SELECT COUNT(DISTINCT reader_key) FROM lib_digital_events WHERE item_id = $1 AND reader_key <> 'public') AS readers`, [it.id])).rows[0];
    return { readingNow: n(r.reading_now), opens: n(it.row.views), downloads: n(it.row.downloads), reads: n(it.row.views) + n(it.row.downloads),
      readers: n(r.readers), borrowedNow: null, timesBorrowed: null, saves, rating };
  }
  const r = (await postgresService.query(
    `SELECT COUNT(*) FILTER (WHERE returned_on IS NULL) AS now, COUNT(*) AS total, COUNT(DISTINCT borrower_type || ':' || borrower_id) AS readers
     FROM lib_loans WHERE book_id = $1`, [it.id])).rows[0];
  return { readingNow: n(r.now), opens: null, downloads: null, reads: n(r.total), readers: n(r.readers), borrowedNow: n(r.now), timesBorrowed: n(r.total), saves, rating };
};

const reviewFromRow = (row: any, viewer: Viewer, moderator: boolean) => {
  const mine = signedIn(viewer) && row.reader_key === keyOf(viewer.reader);

  return {
    id: row.id,
    rating: Number(row.rating),
    body: row.body,
    verified: row.verified,
    author: signedIn(viewer) ? row.reader_name : null,
    authorLabel: `${ROLE_LABEL[row.reader_role] || "Reader"} · ${row.reader_institution}`,
    mine,
    status: row.status,
    hiddenReason: moderator || mine ? row.hidden_reason : undefined,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
};

const reviewsOf = async (it: Resolved, viewer: Viewer, moderator: boolean) => {
  const me = signedIn(viewer) ? keyOf(viewer.reader) : "";
  const { rows } = await postgresService.query(
    `SELECT r.*, t.name AS reader_institution FROM lib_reviews r JOIN erp_tenants t ON t.id = r.reader_institution_id
     WHERE r.${column(it.kind)} = $1 AND (r.status = 'VISIBLE' OR $2::boolean OR r.reader_key = $3)
     ORDER BY (r.reader_key = $3) DESC, r.updated_at DESC LIMIT 200`, [it.id, moderator, me]);
  return rows.map((row: any) => reviewFromRow(row, viewer, moderator));
};

// Who saved it, by name and institution: the owning institution's own members first.
const saversOf = async (it: Resolved) => {
  const { rows } = await postgresService.query(
    `SELECT s.reader_name, s.reader_role, s.reader_institution_id, s.created_at, t.name AS institution
     FROM lib_saves s JOIN erp_tenants t ON t.id = s.reader_institution_id WHERE s.${column(it.kind)} = $1 ORDER BY s.created_at DESC LIMIT 500`, [it.id]);
  const person = (row: any) => ({ name: row.reader_name, role: ROLE_LABEL[row.reader_role], institution: row.institution, savedAt: toIso(row.created_at) });
  return {
    members: rows.filter((row: any) => row.reader_institution_id === it.owner.id).map(person),
    others: rows.filter((row: any) => row.reader_institution_id !== it.owner.id).map(person),
  };
};

const itemOf = async (it: Resolved, viewer: Viewer) => {
  if (it.kind === "BOOK") {
    const { id, title, author, isbn, publisher, publishedYear, edition, category, bookType, callNumber, room, shelf, locker, language, pages, keywords, summary,
      totalCopies, available, onLoan, waiting, coverImageId } = await booksService.get(it.owner.id, it.id);
    return { id, title, author, isbn, publisher, publishedYear, edition, category, bookType, callNumber, room, shelf, locker, language, pages, keywords, summary,
      totalCopies, available, onLoan, waiting, coverImageId, images: await bookImagesOf(it.id) };
  }
  const item: any = await digitalService.get(it.actingAs, it.id);
  if (!it.same && signedIn(viewer) && item.access.needsLoan && !item.access.canOpen && !item.access.isOwner) {
    item.access = { ...item.access, reason: `Licensed copies are lent to members of ${it.owner.name} only.` };
  }
  return it.same ? item : publicItem(item);
};

const verifiedFor = async (it: Resolved, viewer: Viewer) => {
  if (it.kind === "DIGITAL") {
    const key = keyOf(viewer.reader);
    const { rows } = await postgresService.query(
      `SELECT EXISTS (SELECT 1 FROM lib_digital_events WHERE item_id = $1 AND reader_key = $2)
           OR EXISTS (SELECT 1 FROM lib_digital_loans WHERE item_id = $1 AND reader_key = $2) AS yes`, [it.id, key]);
    return Boolean(rows[0].yes);
  }
  if (!viewer.borrower) return false;
  const { rows } = await postgresService.query(
    "SELECT 1 FROM lib_loans WHERE book_id = $1 AND borrower_type = $2 AND borrower_id = $3 LIMIT 1", [it.id, viewer.borrower.type, viewer.borrower.id]);
  return Boolean(rows[0]);
};

export const engagementService = {
  resolve,

  // Everything the details page shows: the title, who owns it, live counts, ratings, reviews, and
  // what this viewer has done and may do.
  async view(viewer: Viewer, kind: unknown, id: unknown) {
    const it = await resolve(viewer, kind, id);
    const moderator = Boolean(viewer.canModerate) && it.same && viewer.reader.kind === "STAFF";
    const me = signedIn(viewer) ? keyOf(viewer.reader) : "";
    const col = column(it.kind);
    const [item, stats, reviews, saved] = await Promise.all([
      itemOf(it, viewer),
      statsOf(it),
      reviewsOf(it, viewer, moderator),
      me ? postgresService.query(`SELECT 1 FROM lib_saves WHERE ${col} = $1 AND reader_key = $2`, [it.id, me]) : Promise.resolve({ rows: [] as any[] }),
    ]);
    return {
      kind: it.kind,
      id: it.id,
      item,
      owner: { name: it.owner.name, code: it.owner.code },
      visibility: it.kind === "BOOK" ? (it.row.shared ? "SHARED_CATALOGUE" : "MEMBERS") : it.row.audience,
      fromMyInstitution: it.same,
      stats,
      reviews,
      mine: { saved: saved.rows.length > 0, review: reviews.find((r: any) => r.mine) || null },
      can: { save: it.canSave, review: it.canReview, moderate: moderator, open: it.kind === "DIGITAL" },
      savers: moderator ? await saversOf(it) : undefined,
    };
  },

  async stats(viewer: Viewer, kind: unknown, id: unknown) {
    return statsOf(await resolve(viewer, kind, id));
  },

  async save(viewer: Viewer, kind: unknown, id: unknown) {
    const it = await resolve(viewer, kind, id);
    if (!it.canSave) fail(signedIn(viewer) ? 409 : 401, signedIn(viewer) ? "This item cannot be saved yet." : "Sign in to save titles.");
    const reader = viewer.reader as Exclude<Reader, { kind: "PUBLIC" }>;
    await postgresService.query(
      `INSERT INTO lib_saves (id, ${column(it.kind)}, owner_institution_id, reader_institution_id, reader_key, reader_role, reader_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
      [newId(), it.id, it.owner.id, reader.institutionId, keyOf(reader), roleOf(reader), reader.name]);
    return { saved: true, stats: await statsOf(it) };
  },

  async unsave(viewer: Viewer, kind: unknown, id: unknown) {
    if (!signedIn(viewer)) fail(401, "Sign in first.");
    const k = oneOf(kind, "Kind", ITEM_KINDS) as ItemKind;
    await postgresService.query(`DELETE FROM lib_saves WHERE ${column(k)} = $1 AND reader_key = $2`, [String(id), keyOf(viewer.reader)]);
    return { saved: false };
  },

  // The reader's shelf: everything they saved, wherever it is held. Titles no longer visible to
  // them (withdrawn, made private) are left out.
  async shelf(viewer: Viewer) {
    if (!signedIn(viewer)) return [];
    const { rows } = await postgresService.query(
      `SELECT s.book_id, s.digital_id, s.created_at, t.name AS owner_name, t.code AS owner_code, s.owner_institution_id,
         COALESCE(b.title, d.title) AS title, COALESCE(b.author, d.authors) AS author, d.collection, d.item_type, d.status, d.audience,
         (SELECT COUNT(*) FROM lib_copies c WHERE c.book_id = b.id AND c.status = 'AVAILABLE') AS available,
         (SELECT ROUND(AVG(r.rating), 1) FROM lib_reviews r WHERE r.status = 'VISIBLE' AND (r.book_id = s.book_id OR r.digital_id = s.digital_id)) AS rating
       FROM lib_saves s JOIN erp_tenants t ON t.id = s.owner_institution_id
       LEFT JOIN lib_books b ON b.id = s.book_id LEFT JOIN lib_digital_items d ON d.id = s.digital_id
       WHERE s.reader_key = $1 ORDER BY s.created_at DESC LIMIT 500`, [keyOf(viewer.reader)]);
    const mine = viewer.reader.institutionId;
    return rows
      .filter((row: any) => row.book_id || (row.status === "PUBLISHED" && (row.audience === "PUBLIC" || (row.owner_institution_id === mine && (row.audience === "MEMBERS" || viewer.reader.kind === "STAFF")))))
      .map((row: any) => ({
        kind: row.book_id ? "BOOK" : "DIGITAL",
        id: row.book_id || row.digital_id,
        title: row.title,
        author: row.author,
        collection: row.collection || null,
        itemType: row.item_type || null,
        available: row.book_id ? n(row.available) : null,
        rating: row.rating === null ? null : Number(row.rating),
        owner: { name: row.owner_name, code: row.owner_code },
        fromMyInstitution: row.owner_institution_id === mine,
        savedAt: toIso(row.created_at),
      }));
  },

  // Rate (1 to 5) and optionally review a title. Saving again replaces the reader's earlier review.
  async review(viewer: Viewer, kind: unknown, id: unknown, body: any) {
    const it = await resolve(viewer, kind, id);
    if (!signedIn(viewer)) fail(401, "Sign in to rate titles.");
    if (!it.canReview) fail(403, it.kind === "BOOK" ? `Only members of ${it.owner.name} can rate its printed books.` : "This item cannot be rated yet.");
    const rating = whole(body?.rating, "Rating", 1, 5);
    const words = text(body?.body, "Review", 2000);
    const reader = viewer.reader as Exclude<Reader, { kind: "PUBLIC" }>;
    const verified = await verifiedFor(it, viewer);
    const col = column(it.kind);
    // A changed review goes back to visible; the library can hide it again if needed.
    await postgresService.query(
      `INSERT INTO lib_reviews (id, ${col}, owner_institution_id, reader_institution_id, reader_key, reader_role, reader_name, rating, body, verified)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (${col}, reader_key) WHERE ${col} IS NOT NULL
       DO UPDATE SET rating = EXCLUDED.rating, body = EXCLUDED.body, verified = EXCLUDED.verified, reader_name = EXCLUDED.reader_name,
         status = 'VISIBLE', hidden_reason = '', hidden_by = '', updated_at = NOW()`,
      [newId(), it.id, it.owner.id, reader.institutionId, keyOf(reader), roleOf(reader), reader.name, rating, words, verified]);
    return this.view(viewer, it.kind, it.id);
  },

  async removeReview(viewer: Viewer, kind: unknown, id: unknown) {
    if (!signedIn(viewer)) fail(401, "Sign in first.");
    const k = oneOf(kind, "Kind", ITEM_KINDS) as ItemKind;
    const { rowCount } = await postgresService.query(`DELETE FROM lib_reviews WHERE ${column(k)} = $1 AND reader_key = $2`, [String(id), keyOf(viewer.reader)]);
    if (!rowCount) fail(404, "You have not rated this title.");
    return this.view(viewer, k, id);
  },

  // The owning library's list of reviews, newest first, to keep an eye on them.
  async reviewsForLibrary(institutionId: string, filters: { status?: string } = {}) {
    const status = filters.status === "HIDDEN" || filters.status === "VISIBLE" ? filters.status : "";
    const { rows } = await postgresService.query(
      `SELECT r.*, t.name AS reader_institution, COALESCE(b.title, d.title) AS title
       FROM lib_reviews r JOIN erp_tenants t ON t.id = r.reader_institution_id
       LEFT JOIN lib_books b ON b.id = r.book_id LEFT JOIN lib_digital_items d ON d.id = r.digital_id
       WHERE r.owner_institution_id = $1 AND ($2 = '' OR r.status = $2) ORDER BY r.created_at DESC LIMIT 300`, [institutionId, status]);
    return rows.map((row: any) => ({
      id: row.id, kind: row.book_id ? "BOOK" : "DIGITAL", itemId: row.book_id || row.digital_id, title: row.title, rating: Number(row.rating), body: row.body,
      verified: row.verified, status: row.status, hiddenReason: row.hidden_reason, hiddenBy: row.hidden_by,
      author: row.reader_name,
      authorLabel: `${ROLE_LABEL[row.reader_role] || "Reader"} · ${row.reader_institution}`, createdAt: toIso(row.created_at), updatedAt: toIso(row.updated_at),
    }));
  },

  // Hide a review (with a reason the reviewer sees) or show it again.
  async moderate(viewer: Viewer, reviewId: string, body: any) {
    if (!viewer.canModerate || viewer.reader.kind !== "STAFF") fail(403, "Only the library can hide reviews.");
    const reader = viewer.reader as Extract<Reader, { kind: "STAFF" }>;
    const status = oneOf(body?.status, "Status", ["VISIBLE", "HIDDEN"] as const);
    const reason = text(body?.reason, "Reason", 300, status === "HIDDEN");
    const { rows } = await postgresService.query(
      `UPDATE lib_reviews SET status = $3, hidden_reason = $4, hidden_by = $5 WHERE id = $1 AND owner_institution_id = $2 RETURNING id`,
      [reviewId, reader.institutionId, status, status === "HIDDEN" ? reason : "", status === "HIDDEN" ? reader.email : ""]);
    if (!rows[0]) fail(404, "Review not found.");
    await audit(postgresService, reader.actor, `library.review.${status === "HIDDEN" ? "hide" : "show"}`, "library_review", reviewId,
      status === "HIDDEN" ? `Hid a review: ${reason}` : "Showed a review again.");
    return { id: reviewId, status };
  },

  // The reader's page checks in while an e-book is open, so the title can show who is reading now.
  async ping(viewer: Viewer, id: unknown, sessionValue: unknown, leaving = false) {
    const session = String(sessionValue || "");
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(session)) fail(400, "A reading session id is needed.");
    const it = await resolve(viewer, "DIGITAL", id);
    if (leaving) {
      await postgresService.query("DELETE FROM lib_reading_sessions WHERE digital_id = $1 AND session = $2", [it.id, session]);
    } else {
      await postgresService.query(
        `INSERT INTO lib_reading_sessions (digital_id, session, reader_key) VALUES ($1, $2, $3)
         ON CONFLICT (digital_id, session) DO UPDATE SET last_seen = NOW(), reader_key = EXCLUDED.reader_key`,
        [it.id, session, signedIn(viewer) ? keyOf(viewer.reader) : "public"]);
    }
    const r = (await postgresService.query(
      `SELECT COUNT(*) AS n FROM lib_reading_sessions WHERE digital_id = $1 AND last_seen > NOW() - INTERVAL '${READING_WINDOW}'`, [it.id])).rows[0];
    return { readingNow: n(r.n) };
  },

  // A signed-in reader of another institution opens a public item: counted as themselves.
  async open(viewer: Viewer, id: unknown, download: boolean) {
    const it = await resolve(viewer, "DIGITAL", id);
    return digitalService.open(it.actingAs, it.id, download, signedIn(viewer) ? keyOf(viewer.reader) : "public");
  },

  async borrow(viewer: Viewer, id: unknown, giveBack = false) {
    const it = await resolve(viewer, "DIGITAL", id);
    if (!it.same) fail(403, `Licensed copies are lent to members of ${it.owner.name} only.`);
    return giveBack ? digitalService.giveBack(viewer.reader, it.id) : digitalService.borrow(viewer.reader, it.id);
  },

  // A picture of a printed title, for a signed-in reader who may see the title.
  async bookImage(viewer: Viewer, bookId: unknown, imageId: string) {
    const it = await resolve(viewer, "BOOK", bookId);
    return bookImagesService.file(it.id, imageId);
  },

  async clearOldSessions() {
    const { rowCount } = await postgresService.query("DELETE FROM lib_reading_sessions WHERE last_seen < NOW() - INTERVAL '1 day'");
    return rowCount || 0;
  },
};

// ---- The platform-wide catalogue -----------------------------------------------------

const PAGE_SIZE = 30;
const pageOf = (value: unknown) => {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1;
};

export const platformService = {
  // Institutions with something on the platform: public digital items or a shared catalogue.
  async institutions() {
    const { rows } = await postgresService.query(
      `SELECT t.code, t.name,
         (SELECT COUNT(*) FROM lib_digital_items d WHERE d.institution_id = t.id AND d.status = 'PUBLISHED' AND d.audience = 'PUBLIC') AS items,
         COALESCE(s.share_catalogue, FALSE) AS shares_catalogue,
         CASE WHEN COALESCE(s.share_catalogue, FALSE) THEN (SELECT COUNT(*) FROM lib_books b WHERE b.institution_id = t.id) ELSE 0 END AS books
       FROM erp_tenants t LEFT JOIN lib_settings s ON s.institution_id = t.id
       WHERE ${LIBRARY_ON}`);
    return rows
      .map((row: any) => ({ code: row.code, name: row.name, items: n(row.items), books: n(row.books), sharesCatalogue: row.shares_catalogue }))
      .filter((row: any) => row.items > 0 || row.sharesCatalogue)
      .sort((a: any, b: any) => b.items - a.items || a.name.localeCompare(b.name));
  },

  // Public e-books and repository items of every institution.
  async items(filters: { search?: string; collection?: string; type?: string; institution?: string; sort?: string; page?: unknown } = {}) {
    const search = (filters.search || "").trim().slice(0, 200);
    const page = pageOf(filters.page);
    const order = ({
      READ: "(d.views + d.downloads) DESC, d.published_at DESC",
      RATED: "r.average DESC NULLS LAST, r.count DESC, d.published_at DESC",
      SAVED: "saves DESC, d.published_at DESC",
    } as Record<string, string>)[filters.sort || ""] || (search ? "ts_rank(d.search, websearch_to_tsquery('simple', $1)) DESC, d.published_at DESC" : "d.published_at DESC NULLS LAST");
    const { rows } = await postgresService.query(
      `SELECT d.*, t.name AS owner_name, t.code AS owner_code, r.average, r.count AS rating_count,
         (SELECT COUNT(*) FROM lib_saves s WHERE s.digital_id = d.id) AS saves,
         (SELECT COUNT(*) FROM lib_reading_sessions x WHERE x.digital_id = d.id AND x.last_seen > NOW() - INTERVAL '${READING_WINDOW}') AS reading_now,
         COUNT(*) OVER () AS total
       FROM lib_digital_items d JOIN erp_tenants t ON t.id = d.institution_id
       LEFT JOIN LATERAL (SELECT ROUND(AVG(rating), 1) AS average, COUNT(*) AS count FROM lib_reviews WHERE digital_id = d.id AND status = 'VISIBLE') r ON TRUE
       WHERE d.status = 'PUBLISHED' AND d.audience = 'PUBLIC' AND ${LIBRARY_ON}
         AND ($2 = '' OR d.collection = $2) AND ($3 = '' OR d.item_type = $3) AND ($4 = '' OR LOWER(t.code) = LOWER($4))
         AND ($1 = '' OR d.search @@ websearch_to_tsquery('simple', $1) OR d.title ILIKE '%' || $1 || '%' OR d.authors ILIKE '%' || $1 || '%')
       ORDER BY ${order} LIMIT ${PAGE_SIZE} OFFSET $5`,
      [search, filters.collection || "", filters.type || "", filters.institution || "", (page - 1) * PAGE_SIZE]);
    return {
      page, pageSize: PAGE_SIZE, total: rows[0] ? n(rows[0].total) : 0,
      items: rows.map((row: any) => ({
        id: row.id, collection: row.collection, itemType: row.item_type, title: row.title, authors: row.authors, publisher: row.publisher,
        publishedYear: row.published_year === null ? null : Number(row.published_year), subject: row.subject, language: row.language,
        abstract: String(row.abstract || "").slice(0, 300), lending: row.lending, embargoUntil: row.embargo_until,
        owner: { name: row.owner_name, code: row.owner_code },
        stats: { reads: n(row.views) + n(row.downloads), saves: n(row.saves), readingNow: n(row.reading_now) },
        rating: { average: row.average === null ? null : Number(row.average), count: n(row.rating_count) },
      })),
    };
  },

  // Printed books of the institutions that share their catalogue (signed-in readers only).
  async books(filters: { search?: string; institution?: string; bookType?: string; page?: unknown } = {}) {
    const search = (filters.search || "").trim().slice(0, 200);
    const page = pageOf(filters.page);
    const { rows } = await postgresService.query(
      `SELECT b.id, b.title, b.author, b.isbn, b.publisher, b.published_year, b.edition, b.category, b.language, b.total_copies, t.name AS owner_name, t.code AS owner_code,
         b.book_type, b.room, b.shelf, b.locker,
         (SELECT i.id FROM lib_book_images i WHERE i.book_id = b.id ORDER BY (i.kind = 'COVER') DESC, i.position LIMIT 1) AS cover_image_id,
         (SELECT COUNT(*) FROM lib_copies c WHERE c.book_id = b.id AND c.status = 'AVAILABLE') AS available,
         r.average, r.count AS rating_count, COUNT(*) OVER () AS total
       FROM lib_books b JOIN erp_tenants t ON t.id = b.institution_id JOIN lib_settings s ON s.institution_id = b.institution_id AND s.share_catalogue
       LEFT JOIN LATERAL (SELECT ROUND(AVG(rating), 1) AS average, COUNT(*) AS count FROM lib_reviews WHERE book_id = b.id AND status = 'VISIBLE') r ON TRUE
       WHERE ${LIBRARY_ON} AND b.total_copies > 0 AND ($2 = '' OR LOWER(t.code) = LOWER($2)) AND ($4 = '' OR b.book_type = $4)
         AND ($1 = '' OR b.title ILIKE '%' || $1 || '%' OR b.author ILIKE '%' || $1 || '%' OR b.isbn = REPLACE($1, '-', '') OR b.keywords ILIKE '%' || $1 || '%')
       ORDER BY b.title, t.name LIMIT ${PAGE_SIZE} OFFSET $3`,
      [search, filters.institution || "", (page - 1) * PAGE_SIZE, filters.bookType || ""]);
    return {
      page, pageSize: PAGE_SIZE, total: rows[0] ? n(rows[0].total) : 0,
      books: rows.map((row: any) => ({
        id: row.id, title: row.title, author: row.author, isbn: row.isbn, publisher: row.publisher, edition: row.edition, category: row.category, language: row.language,
        publishedYear: row.published_year === null ? null : Number(row.published_year), copies: n(row.total_copies), available: n(row.available),
        bookType: row.book_type, room: row.room, shelf: row.shelf, locker: row.locker, coverImageId: row.cover_image_id || null,
        owner: { name: row.owner_name, code: row.owner_code },
        rating: { average: row.average === null ? null : Number(row.average), count: n(row.rating_count) },
      })),
    };
  },
};
