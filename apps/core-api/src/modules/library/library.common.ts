import { randomBytes } from "crypto";
import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { toMoney } from "../hostel/hostel.common";
import { fail, todayBd } from "../academics/academics.common";

// Shared rules for Module 9 (Library). Every physical copy has an accession number, printed as a
// QR label, and may carry an RFID tag. A borrower is a student or a teacher of the institution.

export type Db = PoolClient | typeof postgresService;
export type BorrowerType = "STUDENT" | "TEACHER";
export const BORROWER_TYPES = ["STUDENT", "TEACHER"] as const;

export const shiftDate = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const round2 = (value: number) => Math.round(value * 100) / 100;

// ---- Settings ---------------------------------------------------------------------

const DEFAULTS = {
  loan_days: 14, fine_per_day: 5, max_loans: 3, max_renewals: 1, hold_days: 2, max_holds: 3, lost_fee: 0,
  self_checkout: false, self_renew: true, reminders: true, ebook_loan_days: 14, accession_prefix: "ACC", share_catalogue: false,
};

export type LibrarySettings = {
  loanDays: number; finePerDay: number; maxLoans: number; maxRenewals: number; holdDays: number; maxHolds: number; lostFee: number;
  selfCheckout: boolean; selfRenew: boolean; reminders: boolean; ebookLoanDays: number; accessionPrefix: string; shareCatalogue: boolean;
};

export const settingsOf = async (db: Db, institutionId: string): Promise<LibrarySettings> => {
  const { rows } = await db.query("SELECT * FROM lib_settings WHERE institution_id = $1", [institutionId]);
  const row = { ...DEFAULTS, ...(rows[0] || {}) };
  return {
    loanDays: Number(row.loan_days), finePerDay: toMoney(row.fine_per_day), maxLoans: Number(row.max_loans), maxRenewals: Number(row.max_renewals),
    holdDays: Number(row.hold_days), maxHolds: Number(row.max_holds), lostFee: toMoney(row.lost_fee), selfCheckout: Boolean(row.self_checkout),
    selfRenew: Boolean(row.self_renew), reminders: Boolean(row.reminders), ebookLoanDays: Number(row.ebook_loan_days), accessionPrefix: row.accession_prefix,
    shareCatalogue: Boolean(row.share_catalogue),
  };
};

// ---- Tickets ----------------------------------------------------------------------
// A ticket is the reader's proof of an allocation (a reserved copy set aside for them) and of the
// loan that follows: "TK-" and six characters without look-alikes (no 0/O, 1/I). Random, so a
// ticket cannot be guessed from another; unique within the institution.
const TICKET_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const isTicket = (code: string) => /^TK-[A-Z0-9]{6,8}$/i.test(code.trim());
export const newTicket = async (db: Db, institutionId: string): Promise<string> => {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const bytes = randomBytes(6);
    const ticket = `TK-${[...bytes].map((b) => TICKET_LETTERS[b % TICKET_LETTERS.length]).join("")}`;
    const { rows } = await db.query(
      "SELECT EXISTS (SELECT 1 FROM lib_holds WHERE institution_id = $1 AND ticket_no = $2) OR EXISTS (SELECT 1 FROM lib_loans WHERE institution_id = $1 AND ticket_no = $2) AS taken",
      [institutionId, ticket]);
    if (!rows[0].taken) return ticket;
  }
  throw new Error("Could not make a unique ticket number.");
};

// The next n accession numbers, taken atomically from the institution's counter.
export const nextAccessions = async (tx: PoolClient, institutionId: string, n: number): Promise<string[]> => {
  const { rows } = await tx.query(
    `INSERT INTO lib_settings (institution_id, next_accession) VALUES ($1, $2 + 1)
     ON CONFLICT (institution_id) DO UPDATE SET next_accession = lib_settings.next_accession + $2
     RETURNING next_accession - $2 AS first, accession_prefix`, [institutionId, n]);
  const first = Number(rows[0].first);
  return Array.from({ length: n }, (_, i) => `${rows[0].accession_prefix}-${String(first + i).padStart(6, "0")}`);
};

// total_copies counts the copies the library still holds, so totals elsewhere stay right.
export const syncCopyCount = (db: Db, bookId: string) =>
  db.query(
    `UPDATE lib_books SET total_copies = (SELECT COUNT(*) FROM lib_copies WHERE book_id = $1 AND status NOT IN ('LOST', 'WITHDRAWN')) WHERE id = $1`,
    [bookId]);

// ---- Borrowers --------------------------------------------------------------------

export type Borrower = { id: string; no: string; full_name: string; status: string; email: string | null; type: BorrowerType };

// Finds a student or teacher by their ID number or record id.
export const findBorrower = async (db: Db, institutionId: string, type: BorrowerType, who: string, mustBeActive = true): Promise<Borrower> => {
  const sql = type === "STUDENT"
    ? "SELECT id, student_no AS no, full_name, status, email FROM acad_students WHERE institution_id = $1 AND (id = $2 OR LOWER(student_no) = LOWER($2))"
    : "SELECT id, employee_no AS no, full_name, status, email FROM acad_teachers WHERE institution_id = $1 AND (id = $2 OR LOWER(employee_no) = LOWER($2))";
  const { rows } = await db.query(sql, [institutionId, who]);
  if (!rows[0]) fail(400, `No ${type.toLowerCase()} has that ID.`);
  if (mustBeActive && rows[0].status !== "ACTIVE") fail(409, `This ${type.toLowerCase()} is not active.`);
  return { ...rows[0], type };
};

// What a member card's QR holds: "S:<student ID>" or "T:<employee number>".
export const memberCode = (type: BorrowerType, no: string) => `${type === "STUDENT" ? "S" : "T"}:${no}`;

// ---- Scanned codes ----------------------------------------------------------------

export const COPY_SELECT = `SELECT c.*, b.title, b.author, b.isbn, b.shelf, b.call_number, b.price AS book_price FROM lib_copies c JOIN lib_books b ON b.id = c.book_id`;

export const copyFromRow = (row: any) => ({
  id: row.id,
  bookId: row.book_id,
  accessionNo: row.accession_no,
  rfidTag: row.rfid_tag,
  status: row.status,
  conditionNote: row.condition_note,
  price: row.price === null || row.price === undefined ? null : toMoney(row.price),
  source: row.source,
  acquiredOn: row.acquired_on,
  lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : null,
  title: row.title,
  author: row.author,
  shelf: row.shelf,
  callNumber: row.call_number,
});

// A copy by its accession number (the QR label), its RFID tag or its record id.
export const findCopy = async (db: Db, institutionId: string, code: string, lock = false) => {
  const value = code.trim();
  const { rows } = await db.query(
    `${COPY_SELECT} WHERE c.institution_id = $1 AND (UPPER(c.accession_no) = UPPER($2) OR c.rfid_tag = $2 OR c.id = $2) LIMIT 1${lock ? " FOR UPDATE OF c" : ""}`,
    [institutionId, value]);
  return rows[0] || null;
};

export type Resolved =
  | { kind: "COPY"; copy: any }
  | { kind: "MEMBER"; member: Borrower }
  | { kind: "BOOK"; book: any }
  | { kind: "UNKNOWN" };

// Works out what a scanned or typed code is: a copy, a member card, or a book's ISBN.
export const resolveCode = async (db: Db, institutionId: string, raw: unknown): Promise<Resolved> => {
  const code = typeof raw === "string" ? raw.trim() : "";
  if (!code || code.length > 80) fail(400, "Scan or type a code.");
  const card = /^([ST]):(.+)$/i.exec(code);
  if (card) {
    const type: BorrowerType = card[1].toUpperCase() === "S" ? "STUDENT" : "TEACHER";
    try {
      return { kind: "MEMBER", member: await findBorrower(db, institutionId, type, card[2], false) };
    } catch {
      return { kind: "UNKNOWN" };
    }
  }
  const copy = await findCopy(db, institutionId, code);
  if (copy) return { kind: "COPY", copy };
  // A good student ID card: its chip, or the link in its QR code.
  const { rows: [idCard] } = await db.query(
    "SELECT s.student_no FROM idc_cards c JOIN acad_students s ON s.id = c.student_id WHERE c.institution_id = $1 AND c.status = 'ISSUED' AND (c.chip_no = $2 OR c.token = $3)",
    [institutionId, code, code.split("/").pop()]);
  if (idCard) return { kind: "MEMBER", member: await findBorrower(db, institutionId, "STUDENT", idCard.student_no, false) };
  for (const type of BORROWER_TYPES) {
    try {
      return { kind: "MEMBER", member: await findBorrower(db, institutionId, type, code, false) };
    } catch {
      // not this kind of member
    }
  }
  const isbn = code.replace(/[\s-]/g, "").toUpperCase();
  if (/^(\d{9}[\dX]|\d{13})$/.test(isbn)) {
    const { rows } = await db.query("SELECT * FROM lib_books WHERE institution_id = $1 AND isbn = $2", [institutionId, isbn]);
    if (rows[0]) return { kind: "BOOK", book: rows[0] };
  }
  return { kind: "UNKNOWN" };
};

export const SCAN_SOURCES = ["QR", "RFID", "BARCODE", "MANUAL"] as const;
export const logScan = (db: Db, institutionId: string, entry: { code: string; source?: string; action: string; result: string; copyId?: string | null; message?: string; by?: string }) =>
  db.query(
    "INSERT INTO lib_scan_events (institution_id, code, source, action, result, copy_id, message, by_user) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
    [institutionId, entry.code.slice(0, 80), (SCAN_SOURCES as readonly string[]).includes(entry.source || "") ? entry.source : "MANUAL", entry.action, entry.result,
      entry.copyId || null, (entry.message || "").slice(0, 300), entry.by || ""]);

