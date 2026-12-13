import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { daysBetween, newId, toIso, toMoney } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { amount, date, fail, inTx, oneOf, text, todayBd, whole } from "../academics/academics.common";
import { STUDENT_SELECT, insertInvoice } from "../finance/finance.service";
import {
  BORROWER_TYPES, BorrowerType, COPY_SELECT, copyFromRow, findBorrower, findCopy, newTicket, nextAccessions, round2, settingsOf, shiftDate, syncCopyCount,
} from "./library.common";
import { fillHolds, holdFromRow } from "./library-holds.service";

// ---- Books ------------------------------------------------------------------------

const bookFromRow = (row: any) => ({
  id: row.id,
  isbn: row.isbn,
  title: row.title,
  author: row.author,
  publisher: row.publisher,
  category: row.category,
  edition: row.edition,
  shelf: row.shelf,
  callNumber: row.call_number,
  bookType: row.book_type,
  room: row.room,
  locker: row.locker,
  coverImageId: row.cover_image_id || null,
  imageCount: Number(row.image_count ?? 0),
  language: row.language,
  publishedYear: row.published_year === null ? null : Number(row.published_year),
  pages: row.pages === null ? null : Number(row.pages),
  price: row.price === null || row.price === undefined ? null : toMoney(row.price),
  keywords: row.keywords,
  summary: row.summary,
  totalCopies: Number(row.total_copies),
  onLoan: Number(row.on_loan ?? 0),
  available: Number(row.available ?? 0),
  waiting: Number(row.waiting ?? 0),
  createdAt: toIso(row.created_at),
});

export const BOOK_SELECT = `SELECT b.*,
  (SELECT COUNT(*) FROM lib_loans l WHERE l.book_id = b.id AND l.returned_on IS NULL) AS on_loan,
  (SELECT COUNT(*) FROM lib_copies c WHERE c.book_id = b.id AND c.status = 'AVAILABLE') AS available,
  (SELECT COUNT(*) FROM lib_holds h WHERE h.book_id = b.id AND h.status = 'WAITING') AS waiting,
  (SELECT i.id FROM lib_book_images i WHERE i.book_id = b.id ORDER BY (i.kind = 'COVER') DESC, i.position LIMIT 1) AS cover_image_id,
  (SELECT COUNT(*) FROM lib_book_images i WHERE i.book_id = b.id) AS image_count
  FROM lib_books b`;

// Shelf and locker numbers are codes: "l-12 " and "L-12" are the same locker.
const placeCode = (value: string) => value.trim().replace(/\s+/g, " ").toUpperCase();

// What kind of book a title is.
export const BOOK_TYPES = ["TEXTBOOK", "REFERENCE", "ACADEMIC", "RESEARCH", "FICTION", "NON_FICTION", "BIOGRAPHY", "CHILDREN", "RELIGIOUS",
  "DICTIONARY", "JOURNAL", "MAGAZINE", "THESIS", "OTHER"] as const;
// Accepts "Non-fiction", "non fiction" and the like from a spreadsheet.
const bookTypeOf = (value: unknown) => {
  if (value === undefined || value === null || value === "") return "OTHER";
  const clean = String(value).trim().toUpperCase().replace(/[\s-]+/g, "_");
  return oneOf(clean, "Type of book", BOOK_TYPES);
};

const optionalWhole = (value: unknown, label: string, min: number, max: number) =>
  value === undefined || value === null || value === "" ? null : whole(value, label, min, max);
const optionalAmount = (value: unknown, label: string) => (value === undefined || value === null || value === "" ? null : amount(value, label));

const bookInput = (body: any, existing?: any) => {
  const has = (key: string) => body?.[key] !== undefined || !existing;
  const pick = (key: string, column: string, label: string, max: number, required = false) =>
    has(key) ? text(body?.[key], label, max, required) : existing[column];
  const isbn = pick("isbn", "isbn", "ISBN", 20).replace(/[\s-]/g, "");
  if (isbn && !/^(\d{9}[\dX]|\d{13})$/i.test(isbn)) fail(400, "ISBN must have 10 or 13 digits.");
  return {
    isbn: isbn.toUpperCase(),
    title: pick("title", "title", "Title", 250, true),
    author: pick("author", "author", "Author", 200),
    publisher: pick("publisher", "publisher", "Publisher", 200),
    category: pick("category", "category", "Category", 100),
    edition: pick("edition", "edition", "Edition", 50),
    shelf: placeCode(pick("shelf", "shelf", "Shelf", 50)),
    room: pick("room", "room", "Room / section", 80).replace(/\s+/g, " "),
    locker: placeCode(pick("locker", "locker", "Locker / rack no.", 50)),
    bookType: has("bookType") ? bookTypeOf(body?.bookType) : existing.book_type,
    callNumber: pick("callNumber", "call_number", "Call number", 40),
    language: pick("language", "language", "Language", 40),
    keywords: pick("keywords", "keywords", "Keywords", 500),
    summary: has("summary") ? text(body?.summary, "Summary", 5000) : existing.summary,
    publishedYear: has("publishedYear") ? optionalWhole(body?.publishedYear, "Year", 1400, 2200) : existing.published_year,
    pages: has("pages") ? optionalWhole(body?.pages, "Pages", 1, 100000) : existing.pages,
    price: has("price") ? optionalAmount(body?.price, "Price") : existing.price,
    totalCopies: body?.totalCopies !== undefined || !existing ? whole(body?.totalCopies ?? 1, "Copies", 0, 10000) : Number(existing.total_copies),
  };
};

const COPY_SOURCES = ["PURCHASE", "DONATION", "GRANT", "OTHER"] as const;

// The pictures of a title (without their bytes), cover first.
export const bookImagesOf = async (bookId: string) => {
  const { rows } = await postgresService.query(
    "SELECT id, kind, caption, position, mime_type, size_bytes FROM lib_book_images WHERE book_id = $1 ORDER BY (kind = 'COVER') DESC, position, created_at", [bookId]);
  return rows.map((row: any) => ({ id: row.id, kind: row.kind, caption: row.caption, position: Number(row.position), mimeType: row.mime_type, sizeBytes: Number(row.size_bytes) }));
};

// Adds n copies of a title with fresh accession numbers.
const addCopiesTx = async (tx: PoolClient, institutionId: string, bookId: string, n: number, extra: { price?: number | null; source?: string; acquiredOn?: string | null } = {}) => {
  if (n <= 0) return [];
  const numbers = await nextAccessions(tx, institutionId, n);
  for (const accession of numbers) {
    await tx.query(
      "INSERT INTO lib_copies (id, institution_id, book_id, accession_no, price, source, acquired_on) VALUES ($1, $2, $3, $4, $5, $6, $7)",
      [newId(), institutionId, bookId, accession, extra.price ?? null, extra.source || "PURCHASE", extra.acquiredOn || todayBd()]);
  }
  await syncCopyCount(tx, bookId);
  await fillHolds(tx, institutionId, bookId);
  return numbers;
};

const insertBook = async (tx: PoolClient, actor: Actor, data: ReturnType<typeof bookInput>, copyExtra: { source?: string; acquiredOn?: string | null } = {}) => {
  const id = newId();
  await tx.query(
    `INSERT INTO lib_books (id, institution_id, isbn, title, author, publisher, category, edition, shelf, total_copies, call_number, language, keywords, summary, published_year, pages, price,
       book_type, room, locker)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
    [id, actor.institutionId, data.isbn, data.title, data.author, data.publisher, data.category, data.edition, data.shelf, data.callNumber, data.language,
      data.keywords, data.summary, data.publishedYear, data.pages, data.price, data.bookType, data.room, data.locker]);
  await addCopiesTx(tx, actor.institutionId, id, data.totalCopies, { price: data.price, ...copyExtra });
  return id;
};

export const booksService = {
  async list(institutionId: string, filters: { search?: string; category?: string; availability?: string; bookType?: string; room?: string; shelf?: string; locker?: string } = {}) {
    const { rows } = await postgresService.query(
      `SELECT * FROM (${BOOK_SELECT} WHERE b.institution_id = $1
         AND ($2 = '' OR b.title ILIKE '%' || $2 || '%' OR b.author ILIKE '%' || $2 || '%' OR b.isbn ILIKE '%' || $2 || '%'
              OR b.keywords ILIKE '%' || $2 || '%' OR b.call_number ILIKE '%' || $2 || '%' OR UPPER(b.locker) = UPPER($2)
              OR EXISTS (SELECT 1 FROM lib_copies c WHERE c.book_id = b.id AND UPPER(c.accession_no) = UPPER($2)))
         AND ($3 = '' OR b.category = $3) AND ($5 = '' OR b.book_type = $5)
         AND ($6::text IS NULL OR b.room = $6) AND ($7::text IS NULL OR b.shelf = $7) AND ($8::text IS NULL OR b.locker = $8)) x
       WHERE ($4 = '' OR ($4 = 'AVAILABLE' AND x.available > 0) OR ($4 = 'OUT' AND x.available = 0))
       ORDER BY x.title LIMIT 1000`,
      [institutionId, filters.search?.trim() || "", filters.category || "", filters.availability || "", filters.bookType || "",
        filters.room ?? null, filters.shelf === undefined ? null : placeCode(filters.shelf), filters.locker === undefined ? null : placeCode(filters.locker)]);
    return rows.map(bookFromRow);
  },

  // Every place books are kept (room, shelf, locker), with how many titles and copies each holds.
  // One locker usually holds many titles.
  async locations(institutionId: string) {
    const { rows } = await postgresService.query(
      `SELECT b.room, b.shelf, b.locker, COUNT(*) AS titles, SUM(b.total_copies) AS copies,
         SUM((SELECT COUNT(*) FROM lib_copies c WHERE c.book_id = b.id AND c.status = 'AVAILABLE')) AS available
       FROM lib_books b WHERE b.institution_id = $1 AND b.total_copies > 0
       GROUP BY b.room, b.shelf, b.locker ORDER BY (b.room = '' AND b.shelf = '' AND b.locker = ''), b.room, b.shelf, b.locker`, [institutionId]);
    return rows.map((row: any) => ({ room: row.room, shelf: row.shelf, locker: row.locker, titles: Number(row.titles), copies: Number(row.copies), available: Number(row.available) }));
  },

  async categories(institutionId: string) {
    const { rows } = await postgresService.query(
      "SELECT category, COUNT(*) AS titles FROM lib_books WHERE institution_id = $1 AND category <> '' GROUP BY category ORDER BY category", [institutionId]);
    return rows.map((row: any) => ({ category: row.category, titles: Number(row.titles) }));
  },

  async create(actor: Actor, body: any) {
    const data = bookInput(body);
    const source = oneOf(body?.source, "Source", COPY_SOURCES, "PURCHASE");
    const acquiredOn = date(body?.acquiredOn, "Date acquired");
    const id = await inTx(async (tx) => {
      const bookId = await insertBook(tx, actor, data, { source, acquiredOn });
      await audit(tx, actor, "library.book.create", "book", bookId, `Added "${data.title}" (${data.totalCopies} copies).`);
      return bookId;
    });
    return this.get(actor.institutionId, id);
  },

  async get(institutionId: string, id: string) {
    const { rows } = await postgresService.query(`${BOOK_SELECT} WHERE b.institution_id = $1 AND b.id = $2`, [institutionId, id]);
    if (!rows[0]) fail(404, "Book not found.");
    return bookFromRow(rows[0]);
  },

  // Everything about a title: its copies, reservations and the last loans.
  async detail(institutionId: string, id: string) {
    const book = await this.get(institutionId, id);
    const [copies, holds, loans, images] = await Promise.all([
      postgresService.query(
        `${COPY_SELECT} WHERE c.book_id = $1 ORDER BY c.accession_no`, [id]),
      postgresService.query(
        `SELECT h.*, b.title AS book_title, c.accession_no FROM lib_holds h JOIN lib_books b ON b.id = h.book_id LEFT JOIN lib_copies c ON c.id = h.copy_id
         WHERE h.book_id = $1 AND h.status IN ('WAITING', 'READY') ORDER BY h.placed_at`, [id]),
      postgresService.query(`${LOAN_SELECT} WHERE l.book_id = $1 ORDER BY l.created_at DESC LIMIT 20`, [id]),
      bookImagesOf(id),
    ]);
    const { finePerDay } = await settingsOf(postgresService, institutionId);
    const holder = new Map(loans.rows.filter((row: any) => !row.returned_on).map((row: any) => [row.copy_id, row]));
    return {
      ...book,
      images,
      copies: copies.rows.map((row: any) => ({ ...copyFromRow(row), borrowerName: (holder.get(row.id) as any)?.borrower_name || null, dueOn: (holder.get(row.id) as any)?.due_on || null })),
      holds: holds.rows.map((row: any, index: number) => ({ ...holdFromRow(row), position: row.status === "WAITING" ? index + 1 - holds.rows.filter((h: any) => h.status === "READY").length : null })),
      recentLoans: loans.rows.map((row: any) => loanFromRow(row, todayBd(), finePerDay)),
    };
  },

  async update(actor: Actor, id: string, body: any) {
    await inTx(async (tx) => {
      const { rows } = await tx.query("SELECT * FROM lib_books WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id]);
      if (!rows[0]) fail(404, "Book not found.");
      const data = bookInput(body, rows[0]);
      await tx.query(
        `UPDATE lib_books SET isbn = $3, title = $4, author = $5, publisher = $6, category = $7, edition = $8, shelf = $9, call_number = $10,
           language = $11, keywords = $12, summary = $13, published_year = $14, pages = $15, price = $16, book_type = $17, room = $18, locker = $19
         WHERE institution_id = $1 AND id = $2`,
        [actor.institutionId, id, data.isbn, data.title, data.author, data.publisher, data.category, data.edition, data.shelf, data.callNumber,
          data.language, data.keywords, data.summary, data.publishedYear, data.pages, data.price, data.bookType, data.room, data.locker]);
      // Changing the number of copies adds new ones, or withdraws copies that are on the shelf.
      const held = Number(rows[0].total_copies);
      if (data.totalCopies > held) await addCopiesTx(tx, actor.institutionId, id, data.totalCopies - held, { price: data.price });
      if (data.totalCopies < held) {
        const spare = (await tx.query(
          "SELECT id FROM lib_copies WHERE book_id = $1 AND status IN ('AVAILABLE', 'DAMAGED', 'MISSING') ORDER BY (status = 'AVAILABLE'), accession_no DESC LIMIT $2 FOR UPDATE",
          [id, held - data.totalCopies])).rows;
        if (spare.length < held - data.totalCopies) {
          const out = held - spare.length;
          fail(409, `${out} copies are on loan or reserved, so there cannot be fewer copies than that.`);
        }
        await tx.query("UPDATE lib_copies SET status = 'WITHDRAWN' WHERE id = ANY($1)", [spare.map((row: any) => row.id)]);
        await syncCopyCount(tx, id);
      }
      await audit(tx, actor, "library.book.update", "book", id, `Edited "${data.title}".`);
    });
    return this.get(actor.institutionId, id);
  },

  async remove(actor: Actor, id: string) {
    return inTx(async (tx) => {
      const { rows } = await tx.query("SELECT title FROM lib_books WHERE institution_id = $1 AND id = $2", [actor.institutionId, id]);
      if (!rows[0]) fail(404, "Book not found.");
      const loans = await tx.query("SELECT 1 FROM lib_loans WHERE book_id = $1 LIMIT 1", [id]);
      if (loans.rows[0]) fail(409, "This book has loan history. Set its copies to 0 instead of deleting it.");
      await tx.query("DELETE FROM lib_books WHERE id = $1", [id]);
      await audit(tx, actor, "library.book.delete", "book", id, `Deleted "${rows[0].title}".`);
      return { id };
    });
  },

  // Many titles at once, from a spreadsheet the page has read. A row whose ISBN is already in the
  // catalogue gets its copies added to that title instead of a second record.
  async importRows(actor: Actor, body: any) {
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    if (rows.length === 0 || rows.length > 2000) fail(400, "Send between 1 and 2000 rows.");
    const result = { created: 0, copiesAdded: 0, failed: [] as { row: number; title: string; reason: string }[] };
    for (const [index, row] of rows.entries()) {
      try {
        await inTx(async (tx) => {
          const data = bookInput(row);
          const existing = data.isbn
            ? (await tx.query("SELECT id FROM lib_books WHERE institution_id = $1 AND isbn = $2 FOR UPDATE", [actor.institutionId, data.isbn])).rows[0]
            : null;
          if (existing) {
            await addCopiesTx(tx, actor.institutionId, existing.id, data.totalCopies, { price: data.price });
            result.copiesAdded += data.totalCopies;
          } else {
            await insertBook(tx, actor, data);
            result.created += 1;
          }
        });
      } catch (err: any) {
        result.failed.push({ row: index + 1, title: String(row?.title || "").slice(0, 100), reason: err?.statusCode ? err.message : "Could not be saved." });
      }
    }
    await audit(postgresService, actor, "library.book.import", "library", actor.institutionId,
      `Imported ${result.created} titles and ${result.copiesAdded} more copies; ${result.failed.length} rows failed.`);
    return result;
  },
};

// ---- Copies -----------------------------------------------------------------------

// Statuses a librarian may set by hand. On loan, reserved and lost come from lending.
const SETTABLE = ["AVAILABLE", "DAMAGED", "MISSING", "WITHDRAWN"] as const;

export const copiesService = {
  async add(actor: Actor, bookId: string, body: any) {
    const count = whole(body?.count ?? 1, "Copies", 1, 500);
    const price = optionalAmount(body?.price, "Price");
    const source = oneOf(body?.source, "Source", COPY_SOURCES, "PURCHASE");
    const acquiredOn = date(body?.acquiredOn, "Date acquired");
    const numbers = await inTx(async (tx) => {
      const book = (await tx.query("SELECT * FROM lib_books WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, bookId])).rows[0];
      if (!book) fail(404, "Book not found.");
      const added = await addCopiesTx(tx, actor.institutionId, bookId, count, { price: price ?? book.price, source, acquiredOn });
      await audit(tx, actor, "library.copy.add", "book", bookId, `Added ${count} copies of "${book.title}" (${added[0]}${count > 1 ? ` to ${added[added.length - 1]}` : ""}).`);
      return added;
    });
    return { accessionNumbers: numbers, book: await booksService.get(actor.institutionId, bookId) };
  },

  async get(institutionId: string, code: string) {
    const copy = await findCopy(postgresService, institutionId, code);
    if (!copy) fail(404, "No copy has that code.");
    return copyFromRow(copy);
  },

  // Condition, price, RFID tag, and the hand-set statuses (back on the shelf, damaged, missing, withdrawn).
  async update(actor: Actor, id: string, body: any) {
    await inTx(async (tx) => {
      const found = (await tx.query("SELECT book_id FROM lib_copies WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
      if (!found) fail(404, "Copy not found.");
      await tx.query("SELECT id FROM lib_books WHERE id = $1 FOR UPDATE", [found.book_id]);
      const copy = (await tx.query("SELECT * FROM lib_copies WHERE id = $1 FOR UPDATE", [id])).rows[0];
      const sets: string[] = [];
      const values: unknown[] = [id];
      const set = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
      };
      if (body?.conditionNote !== undefined) set("condition_note", text(body.conditionNote, "Condition", 300));
      if (body?.price !== undefined) set("price", optionalAmount(body.price, "Price"));
      if (body?.rfidTag !== undefined) {
        const tag = text(body.rfidTag, "RFID tag", 64);
        if (tag && !/^[A-Za-z0-9:._-]+$/.test(tag)) fail(400, "An RFID tag may use letters, numbers, colons, dots and dashes.");
        set("rfid_tag", tag || null);
      }
      let status = copy.status;
      if (body?.status !== undefined && body.status !== copy.status) {
        status = oneOf(body.status, "Status", SETTABLE);
        if (["ON_LOAN", "ON_HOLD"].includes(copy.status)) fail(409, "This copy is on loan or reserved. Take it back or cancel the reservation first.");
        set("status", status);
      }
      if (!sets.length) return;
      await tx.query(`UPDATE lib_copies SET ${sets.join(", ")} WHERE id = $1`, values);
      await syncCopyCount(tx, copy.book_id);
      if (status === "AVAILABLE") await fillHolds(tx, actor.institutionId, copy.book_id);
      await audit(tx, actor, "library.copy.update", "copy", id, `Copy ${copy.accession_no}${status !== copy.status ? `: ${copy.status} → ${status}` : " edited"}.`);
    });
    const row = (await postgresService.query(`${COPY_SELECT} WHERE c.id = $1`, [id])).rows[0];
    return copyFromRow(row);
  },
};

// ---- Loans ------------------------------------------------------------------------

export const loanFromRow = (row: any, today = todayBd(), finePerDay = 0) => {
  const open = !row.returned_on;
  const lateDays = Math.max(0, daysBetween(row.due_on, row.returned_on || today));
  return {
    id: row.id,
    bookId: row.book_id,
    bookTitle: row.book_title,
    isbn: row.isbn,
    copyId: row.copy_id,
    accessionNo: row.accession_no || null,
    borrowerType: row.borrower_type,
    borrowerId: row.borrower_id,
    borrowerNo: row.borrower_no,
    borrowerName: row.borrower_name,
    issuedOn: row.issued_on,
    dueOn: row.due_on,
    renewals: Number(row.renewals),
    returnedOn: row.returned_on,
    ticketNo: row.ticket_no || null,
    outcome: row.outcome || null,
    channel: row.channel,
    state: open ? (lateDays > 0 ? "OVERDUE" : "ON_LOAN") : row.outcome === "LOST" ? "LOST" : "RETURNED",
    lateDays,
    // While a book is out, the fine so far is an estimate; it is fixed when the book comes back.
    lateFine: open ? round2(lateDays * finePerDay) : toMoney(row.late_fine),
    extraCharge: toMoney(row.extra_charge),
    chargeNote: row.charge_note,
    fineAmount: open ? round2(lateDays * finePerDay) : toMoney(row.fine_amount),
    fineStatus: open ? (lateDays > 0 ? "ACCRUING" : "NONE") : row.fine_status,
    fineNote: row.fine_note,
    invoiceId: row.invoice_id || null,
    issuedBy: row.issued_by,
    returnedBy: row.returned_by,
  };
};

export const LOAN_SELECT = `SELECT l.*, b.title AS book_title, b.isbn, c.accession_no FROM lib_loans l JOIN lib_books b ON b.id = l.book_id LEFT JOIN lib_copies c ON c.id = l.copy_id`;

type IssueOptions = { channel?: "DESK" | "SCAN" | "SELF" };

export const loansService = {
  settings: (institutionId: string) => settingsOf(postgresService, institutionId),

  async saveSettings(actor: Actor, body: any) {
    const current = await settingsOf(postgresService, actor.institutionId);
    const num = (key: keyof typeof current, label: string, min: number, max: number) =>
      body?.[key] !== undefined ? whole(body[key], label, min, max) : (current[key] as number);
    const flag = (key: keyof typeof current) => (body?.[key] !== undefined ? body[key] === true || body[key] === "true" : (current[key] as boolean));
    const prefix = body?.accessionPrefix !== undefined ? text(body.accessionPrefix, "Accession prefix", 10, true).toUpperCase() : current.accessionPrefix;
    if (!/^[A-Z0-9]{1,10}$/.test(prefix)) fail(400, "The accession prefix may use letters and numbers only.");
    const next = {
      loanDays: num("loanDays", "Loan days", 1, 365),
      finePerDay: body?.finePerDay !== undefined ? amount(body.finePerDay, "Fine per day", 0, 10000) : current.finePerDay,
      maxLoans: num("maxLoans", "Books per borrower", 1, 50),
      maxRenewals: num("maxRenewals", "Renewals", 0, 10),
      holdDays: num("holdDays", "Days a reserved copy is kept", 1, 30),
      maxHolds: num("maxHolds", "Reservations per reader", 0, 20),
      lostFee: body?.lostFee !== undefined ? amount(body.lostFee, "Lost book fee", 0, 100000) : current.lostFee,
      selfCheckout: flag("selfCheckout"),
      selfRenew: flag("selfRenew"),
      reminders: flag("reminders"),
      ebookLoanDays: num("ebookLoanDays", "E-book loan days", 1, 90),
      accessionPrefix: prefix,
      shareCatalogue: flag("shareCatalogue"),
    };
    await postgresService.query(
      `INSERT INTO lib_settings (institution_id, loan_days, fine_per_day, max_loans, max_renewals, hold_days, max_holds, lost_fee, self_checkout, self_renew, reminders, ebook_loan_days, accession_prefix, share_catalogue)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (institution_id) DO UPDATE SET loan_days = $2, fine_per_day = $3, max_loans = $4, max_renewals = $5, hold_days = $6, max_holds = $7,
         lost_fee = $8, self_checkout = $9, self_renew = $10, reminders = $11, ebook_loan_days = $12, accession_prefix = $13, share_catalogue = $14`,
      [actor.institutionId, next.loanDays, next.finePerDay, next.maxLoans, next.maxRenewals, next.holdDays, next.maxHolds, next.lostFee,
        next.selfCheckout, next.selfRenew, next.reminders, next.ebookLoanDays, next.accessionPrefix, next.shareCatalogue]);
    await audit(postgresService, actor, "library.settings", "library", actor.institutionId,
      `Loans ${next.loanDays} days, fine ${next.finePerDay}/day, ${next.maxLoans} books, ${next.maxRenewals} renewals, ${next.maxHolds} reservations kept ${next.holdDays} days.`);
    return next;
  },

  async list(institutionId: string, filters: { state?: string; search?: string; borrowerType?: string; borrowerId?: string } = {}) {
    const today = todayBd();
    const state = filters.state || "";
    const { rows } = await postgresService.query(
      `${LOAN_SELECT} WHERE l.institution_id = $1
         AND ($2 = '' OR ($2 = 'OPEN' AND l.returned_on IS NULL) OR ($2 = 'OVERDUE' AND l.returned_on IS NULL AND l.due_on < $3::date)
              OR ($2 = 'RETURNED' AND l.returned_on IS NOT NULL) OR ($2 = 'LOST' AND l.outcome = 'LOST') OR ($2 = 'FINES' AND l.fine_status = 'DUE')
              OR ($2 = 'SETTLED' AND l.fine_status IN ('PAID', 'WAIVED', 'INVOICED')))
         AND ($4 = '' OR l.borrower_name ILIKE '%' || $4 || '%' OR l.borrower_no ILIKE '%' || $4 || '%' OR b.title ILIKE '%' || $4 || '%' OR c.accession_no ILIKE '%' || $4 || '%' OR UPPER(l.ticket_no) = UPPER($4))
         AND ($5 = '' OR l.borrower_type = $5) AND ($6 = '' OR l.borrower_id = $6)
       ORDER BY (l.returned_on IS NULL) DESC, l.due_on, l.created_at DESC LIMIT 500`,
      [institutionId, state, today, filters.search?.trim() || "", filters.borrowerType || "", filters.borrowerId || ""]);
    const { finePerDay } = await settingsOf(postgresService, institutionId);
    return rows.map((row: any) => loanFromRow(row, today, finePerDay));
  },

  async get(institutionId: string, id: string) {
    const { rows } = await postgresService.query(`${LOAN_SELECT} WHERE l.institution_id = $1 AND l.id = $2`, [institutionId, id]);
    if (!rows[0]) fail(404, "Loan not found.");
    const { finePerDay } = await settingsOf(postgresService, institutionId);
    return loanFromRow(rows[0], todayBd(), finePerDay);
  },

  // Lends one copy: the scanned one (body.copy), or any free one of a title (body.bookId). A copy
  // set aside for a reservation goes only to that reader. The title's row is locked first, so two
  // desks cannot lend the last copy twice.
  async issue(actor: Actor, body: any, options: IssueOptions = {}) {
    const type = oneOf(body?.borrowerType, "Borrower type", BORROWER_TYPES) as BorrowerType;
    const who = text(body?.borrower, "Borrower ID", 64, true);
    const id = await inTx(async (tx) => {
      const settings = await settingsOf(tx, actor.institutionId);
      let bookId = body?.bookId;
      if (body?.copy) {
        const scanned = await findCopy(tx, actor.institutionId, String(body.copy));
        if (!scanned) fail(404, "No copy has that code.");
        bookId = scanned.book_id;
      }
      const book = (await tx.query("SELECT * FROM lib_books WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, bookId])).rows[0];
      if (!book) fail(404, "Book not found.");
      const borrower = await findBorrower(tx, actor.institutionId, type, who);
      const mine = (await tx.query(
        `SELECT COUNT(*) FILTER (WHERE returned_on IS NULL) AS open, COUNT(*) FILTER (WHERE returned_on IS NULL AND due_on < $4::date) AS overdue,
           COUNT(*) FILTER (WHERE fine_status = 'DUE') AS fines
         FROM lib_loans WHERE institution_id = $1 AND borrower_type = $2 AND borrower_id = $3`,
        [actor.institutionId, type, borrower.id, todayBd()])).rows[0];
      const myHold = (await tx.query(
        "SELECT * FROM lib_holds WHERE book_id = $1 AND borrower_type = $2 AND borrower_id = $3 AND status IN ('WAITING', 'READY') FOR UPDATE",
        [book.id, type, borrower.id])).rows[0];

      let copy: any;
      if (body?.copy) {
        copy = (await tx.query("SELECT * FROM lib_copies WHERE institution_id = $1 AND (UPPER(accession_no) = UPPER($2) OR rfid_tag = $2 OR id = $2) FOR UPDATE",
          [actor.institutionId, String(body.copy).trim()])).rows[0];
        if (copy.status === "ON_HOLD" && myHold?.copy_id !== copy.id) fail(409, "This copy is set aside for another reader's reservation.");
        if (!["AVAILABLE", "ON_HOLD"].includes(copy.status)) fail(409, `This copy cannot be lent: it is ${copy.status.toLowerCase().replace("_", " ")}.`);
      } else {
        copy = myHold?.status === "READY"
          ? (await tx.query("SELECT * FROM lib_copies WHERE id = $1 FOR UPDATE", [myHold.copy_id])).rows[0]
          : (await tx.query("SELECT * FROM lib_copies WHERE book_id = $1 AND status = 'AVAILABLE' ORDER BY accession_no LIMIT 1 FOR UPDATE", [book.id])).rows[0];
        if (!copy) {
          const waiting = Number((await tx.query("SELECT COUNT(*) AS n FROM lib_holds WHERE book_id = $1 AND status IN ('WAITING', 'READY')", [book.id])).rows[0].n);
          fail(409, waiting > 0 ? "No copies of this book are available; the free ones are reserved for others." : "No copies of this book are available.");
        }
      }
      if (Number(mine.overdue) > 0) fail(409, "This borrower has an overdue book. Return it first.");
      if (Number(mine.fines) > 0) fail(409, "This borrower has an unpaid library fine.");
      if (Number(mine.open) >= settings.maxLoans) fail(409, `This borrower already has ${mine.open} books, the most allowed.`);
      const issuedOn = todayBd();
      const dueOn = date(body?.dueOn, "Due date") || shiftDate(issuedOn, settings.loanDays);
      if (dueOn <= issuedOn) fail(400, "The due date must be after today.");
      const loanId = newId();
      // A collected allocation keeps its ticket; any other loan gets its own, for returning the book.
      const ticket = myHold?.status === "READY" && myHold.ticket_no ? myHold.ticket_no : await newTicket(tx, actor.institutionId);
      await tx.query(
        `INSERT INTO lib_loans (id, institution_id, book_id, copy_id, borrower_type, borrower_id, borrower_no, borrower_name, issued_on, due_on, issued_by, channel, ticket_no)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [loanId, actor.institutionId, book.id, copy.id, type, borrower.id, borrower.no, borrower.full_name, issuedOn, dueOn, actor.email, options.channel || "DESK", ticket]);
      await tx.query("UPDATE lib_copies SET status = 'ON_LOAN', last_seen_at = NOW() WHERE id = $1", [copy.id]);
      if (myHold) {
        await tx.query("UPDATE lib_holds SET status = 'FULFILLED', closed_at = NOW() WHERE id = $1", [myHold.id]);
        // The reader took another copy than the one set aside for them: it goes to the next in the queue.
        if (myHold.copy_id && myHold.copy_id !== copy.id) {
          await tx.query("UPDATE lib_copies SET status = 'AVAILABLE' WHERE id = $1 AND status = 'ON_HOLD'", [myHold.copy_id]);
          await fillHolds(tx, actor.institutionId, book.id);
        }
      }
      await audit(tx, actor, "library.loan.issue", "loan", loanId, `Lent "${book.title}" (${copy.accession_no}) to ${borrower.no} until ${dueOn}.`);
      return loanId;
    });
    return this.get(actor.institutionId, id);
  },

  // Renews a loan. Not when it is overdue, at the renewal limit, or someone is waiting for the title.
  async renew(actor: Actor, id: string, owner?: { type: BorrowerType; id: string }) {
    await inTx(async (tx) => {
      const settings = await settingsOf(tx, actor.institutionId);
      const loan = (await tx.query("SELECT * FROM lib_loans WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!loan || (owner && (loan.borrower_type !== owner.type || loan.borrower_id !== owner.id))) fail(404, "Loan not found.");
      if (loan.returned_on) fail(409, "This book is already returned.");
      if (loan.due_on < todayBd()) fail(409, "An overdue book cannot be renewed. Return it and settle the fine.");
      if (Number(loan.renewals) >= settings.maxRenewals) fail(409, "This loan cannot be renewed again.");
      const waiting = Number((await tx.query("SELECT COUNT(*) AS n FROM lib_holds WHERE book_id = $1 AND status = 'WAITING'", [loan.book_id])).rows[0].n);
      if (waiting > 0) fail(409, "Another reader is waiting for this book, so it cannot be renewed.");
      const dueOn = shiftDate(loan.due_on, settings.loanDays);
      await tx.query("UPDATE lib_loans SET due_on = $2, renewals = renewals + 1, reminded = '' WHERE id = $1", [id, dueOn]);
      await audit(tx, actor, "library.loan.renew", "loan", id, `Renewed loan for ${loan.borrower_no} until ${dueOn}.`);
    });
    return this.get(actor.institutionId, id);
  },

  // Takes a book back and fixes the fine at the day rate in force now. A damaged copy can carry a
  // charge and goes off the shelf; a good one goes to the next reservation, if any.
  async giveBack(actor: Actor, id: string, body: any = {}) {
    const condition = oneOf(body?.condition, "Condition", ["GOOD", "DAMAGED"] as const, "GOOD");
    const damageCharge = condition === "DAMAGED" ? optionalAmount(body?.damageCharge, "Damage charge") ?? 0 : 0;
    const note = text(body?.note, "Note", 300, condition === "DAMAGED");
    let setAside: any[] = [];
    await inTx(async (tx) => {
      const settings = await settingsOf(tx, actor.institutionId);
      const found = (await tx.query("SELECT book_id FROM lib_loans WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
      if (!found) fail(404, "Loan not found.");
      await tx.query("SELECT id FROM lib_books WHERE id = $1 FOR UPDATE", [found.book_id]);
      const loan = (await tx.query("SELECT * FROM lib_loans WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (loan.returned_on) fail(409, "This book is already returned.");
      const today = todayBd();
      const lateFine = round2(Math.max(0, daysBetween(loan.due_on, today)) * settings.finePerDay);
      const fine = round2(lateFine + damageCharge);
      await tx.query(
        `UPDATE lib_loans SET returned_on = $2, returned_by = $3, fine_amount = $4, fine_status = $5, outcome = 'RETURNED', late_fine = $6, extra_charge = $7, charge_note = $8
         WHERE id = $1`,
        [id, today, actor.email, fine, fine > 0 ? "DUE" : "NONE", lateFine, damageCharge, condition === "DAMAGED" ? `Damaged: ${note}` : ""]);
      if (loan.copy_id) {
        await tx.query("UPDATE lib_copies SET status = $2::text, condition_note = CASE WHEN $2::text = 'DAMAGED' THEN $3::text ELSE condition_note END, last_seen_at = NOW() WHERE id = $1",
          [loan.copy_id, condition === "DAMAGED" ? "DAMAGED" : "AVAILABLE", note]);
        await syncCopyCount(tx, loan.book_id);
        setAside = await fillHolds(tx, actor.institutionId, loan.book_id);
      }
      await audit(tx, actor, "library.loan.return", "loan", id,
        `Returned by ${loan.borrower_no}${condition === "DAMAGED" ? " damaged" : ""}.${fine > 0 ? ` Fine ${fine}.` : ""}`);
    });
    const loan = await this.get(actor.institutionId, id);
    return { ...loan, setAside: setAside[0] || null };
  },

  // The reader lost the book: the loan closes, the copy is written off, and the charge is the copy's
  // price (or the title's), plus the library's lost-book fee, plus any late fine so far.
  async markLost(actor: Actor, id: string, body: any = {}) {
    await inTx(async (tx) => {
      const settings = await settingsOf(tx, actor.institutionId);
      const found = (await tx.query("SELECT book_id FROM lib_loans WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
      if (!found) fail(404, "Loan not found.");
      const book = (await tx.query("SELECT * FROM lib_books WHERE id = $1 FOR UPDATE", [found.book_id])).rows[0];
      const loan = (await tx.query("SELECT * FROM lib_loans WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (loan.returned_on) fail(409, "This loan is already closed.");
      const copy = loan.copy_id ? (await tx.query("SELECT * FROM lib_copies WHERE id = $1 FOR UPDATE", [loan.copy_id])).rows[0] : null;
      const price = optionalAmount(body?.charge, "Replacement charge") ?? round2(toMoney(copy?.price ?? book.price ?? 0) + settings.lostFee);
      const today = todayBd();
      const lateFine = round2(Math.max(0, daysBetween(loan.due_on, today)) * settings.finePerDay);
      const fine = round2(price + lateFine);
      await tx.query(
        `UPDATE lib_loans SET returned_on = $2, returned_by = $3, fine_amount = $4, fine_status = $5, outcome = 'LOST', late_fine = $6, extra_charge = $7, charge_note = $8
         WHERE id = $1`,
        [id, today, actor.email, fine, fine > 0 ? "DUE" : "NONE", lateFine, price, "Lost: replacement charge"]);
      if (copy) await tx.query("UPDATE lib_copies SET status = 'LOST' WHERE id = $1", [copy.id]);
      await syncCopyCount(tx, book.id);
      await audit(tx, actor, "library.loan.lost", "loan", id, `"${book.title}"${copy ? ` (${copy.accession_no})` : ""} lost by ${loan.borrower_no}. Charge ${fine}.`);
    });
    return this.get(actor.institutionId, id);
  },

  // A fine is settled once: paid at the desk, waived with a reason, or sent to the student's fee
  // account, where Finance collects it like any other invoice.
  async settleFine(actor: Actor, id: string, body: any) {
    const action = oneOf(body?.action, "Action", ["PAID", "WAIVED", "INVOICED"] as const);
    const note = text(body?.note, "Note", 500, action === "WAIVED");
    await inTx(async (tx) => {
      const loan = (await tx.query(`${LOAN_SELECT} WHERE l.institution_id = $1 AND l.id = $2 FOR UPDATE OF l`, [actor.institutionId, id])).rows[0];
      if (!loan) fail(404, "Loan not found.");
      if (loan.fine_status !== "DUE") fail(409, "There is no unpaid fine on this loan.");
      let invoiceId: string | null = null;
      if (action === "INVOICED") {
        if (loan.borrower_type !== "STUDENT") fail(409, "Only a student's fine can go to a fee account.");
        const student = (await tx.query(`${STUDENT_SELECT} WHERE s.institution_id = $1 AND s.id = $2`, [actor.institutionId, loan.borrower_id])).rows[0];
        if (!student) fail(409, "This student's record is gone.");
        const issuedOn = todayBd();
        const made = await insertInvoice(tx, actor, student, {
          title: `Library fine: ${String(loan.book_title).slice(0, 100)} (${String(loan.accession_no || loan.id).slice(0, 20)})`,
          issuedOn, dueDate: shiftDate(issuedOn, 14),
          items: [{ feeHeadId: null, description: `Library ${loan.outcome === "LOST" ? "lost book" : "fine"}: ${String(loan.book_title).slice(0, 110)}`, amount: toMoney(loan.fine_amount) }],
        });
        invoiceId = made.id;
      }
      await tx.query(
        `UPDATE lib_loans SET fine_status = $2::text, fine_settled_by = $3, fine_note = $4, invoice_id = COALESCE($5, invoice_id),
           fine_paid_at = CASE WHEN $2::text = 'PAID' THEN NOW() ELSE fine_paid_at END WHERE id = $1`,
        [id, action, actor.email, note, invoiceId]);
      await audit(tx, actor, `library.fine.${action.toLowerCase()}`, "loan", id,
        `Fine ${toMoney(loan.fine_amount)} of ${loan.borrower_no} ${action === "INVOICED" ? "sent to the fee account" : action.toLowerCase()}.${note ? ` ${note}` : ""}`);
    });
    return this.get(actor.institutionId, id);
  },

  async summary(institutionId: string) {
    const today = todayBd();
    const { rows } = await postgresService.query(
      `SELECT (SELECT COUNT(*) FROM lib_books WHERE institution_id = $1) AS titles,
         (SELECT COALESCE(SUM(total_copies), 0) FROM lib_books WHERE institution_id = $1) AS copies,
         (SELECT COUNT(*) FROM lib_copies WHERE institution_id = $1 AND status = 'AVAILABLE') AS on_shelf,
         (SELECT COUNT(*) FROM lib_copies WHERE institution_id = $1 AND status IN ('MISSING', 'DAMAGED')) AS problems,
         (SELECT COUNT(*) FROM lib_holds WHERE institution_id = $1 AND status = 'WAITING') AS holds_waiting,
         (SELECT COUNT(*) FROM lib_holds WHERE institution_id = $1 AND status = 'READY') AS holds_ready,
         (SELECT COUNT(*) FROM lib_digital_items WHERE institution_id = $1 AND collection = 'EBOOK' AND status = 'PUBLISHED') AS ebooks,
         (SELECT COUNT(*) FROM lib_digital_items WHERE institution_id = $1 AND collection = 'REPOSITORY' AND status = 'PUBLISHED') AS repository,
         (SELECT COUNT(*) FROM lib_digital_items WHERE institution_id = $1 AND status = 'SUBMITTED') AS submissions,
         COUNT(*) FILTER (WHERE returned_on IS NULL) AS on_loan,
         COUNT(*) FILTER (WHERE returned_on IS NULL AND due_on < $2::date) AS overdue,
         COUNT(*) FILTER (WHERE issued_on = $2::date) AS issued_today,
         COUNT(*) FILTER (WHERE returned_on = $2::date) AS returned_today,
         COALESCE(SUM(fine_amount) FILTER (WHERE fine_status = 'DUE'), 0) AS fines_due,
         COALESCE(SUM(fine_amount) FILTER (WHERE fine_status = 'PAID'), 0) AS fines_paid,
         COALESCE(SUM(fine_amount) FILTER (WHERE fine_status = 'INVOICED'), 0) AS fines_invoiced
       FROM lib_loans WHERE institution_id = $1`,
      [institutionId, today]);
    const row = rows[0];
    return {
      titles: Number(row.titles), copies: Number(row.copies), onShelf: Number(row.on_shelf), problems: Number(row.problems),
      onLoan: Number(row.on_loan), overdue: Number(row.overdue), issuedToday: Number(row.issued_today), returnedToday: Number(row.returned_today),
      holdsWaiting: Number(row.holds_waiting), holdsReady: Number(row.holds_ready),
      ebooks: Number(row.ebooks), repository: Number(row.repository), submissions: Number(row.submissions),
      finesDue: toMoney(row.fines_due), finesPaid: toMoney(row.fines_paid), finesInvoiced: toMoney(row.fines_invoiced),
    };
  },

  // A student's or teacher's own loans, by their ID number.
  async ofPerson(institutionId: string, type: BorrowerType, number: string) {
    const table = type === "STUDENT" ? "acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)" : "acad_teachers WHERE institution_id = $1 AND LOWER(employee_no) = LOWER($2)";
    const { rows } = await postgresService.query(`SELECT id FROM ${table}`, [institutionId, number]);
    if (!rows[0]) return [];
    return this.list(institutionId, { borrowerType: type, borrowerId: rows[0].id });
  },
};
