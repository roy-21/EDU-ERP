import { PoolClient } from "pg";
import { postgresService } from "../../database/postgres";
import { newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { fail, inTx, oneOf, todayBd } from "../academics/academics.common";
import { BORROWER_TYPES, BorrowerType, findBorrower, newTicket, settingsOf, shiftDate } from "./library.common";

// Reservations. A reader joins a queue for a title; when a copy comes back (or is added), it is set
// aside for the first reader in the queue for a few days. Every change to a title's copies and holds
// locks the title's row first, so two desks never hand the same copy to two people.

export const holdFromRow = (row: any) => ({
  id: row.id,
  bookId: row.book_id,
  bookTitle: row.book_title,
  borrowerType: row.borrower_type,
  borrowerId: row.borrower_id,
  borrowerNo: row.borrower_no,
  borrowerName: row.borrower_name,
  status: row.status,
  ticketNo: row.ticket_no || null,
  allocatedAt: toIso(row.allocated_at),
  copyId: row.copy_id,
  accessionNo: row.accession_no || null,
  readyUntil: row.ready_until,
  position: row.position === undefined || row.position === null ? null : Number(row.position),
  placedBy: row.placed_by,
  placedAt: toIso(row.placed_at),
  closedAt: toIso(row.closed_at),
});

const HOLD_SELECT = `SELECT h.*, b.title AS book_title, c.accession_no,
  CASE WHEN h.status = 'WAITING' THEN (SELECT COUNT(*) FROM lib_holds q WHERE q.book_id = h.book_id AND q.status = 'WAITING' AND q.placed_at <= h.placed_at) END AS position
  FROM lib_holds h JOIN lib_books b ON b.id = h.book_id LEFT JOIN lib_copies c ON c.id = h.copy_id`;

// Told when copies are allocated, so the readers hear at once (the library jobs register it).
let readyListener: ((institutionId: string) => void) | null = null;
export const onHoldsReady = (listener: (institutionId: string) => void) => { readyListener = listener; };

// Allocates free copies of a title to the readers waiting for it, first come first served: the copy
// is set aside, the reservation gets a ticket and the days to collect it. Returns the allocations,
// so the desk can say "put this copy on the reservation shelf".
export const fillHolds = async (tx: PoolClient, institutionId: string, bookId: string) => {
  const ready: any[] = [];
  const { holdDays } = await settingsOf(tx, institutionId);
  for (;;) {
    const copy = (await tx.query("SELECT id, accession_no FROM lib_copies WHERE book_id = $1 AND status = 'AVAILABLE' ORDER BY accession_no LIMIT 1 FOR UPDATE", [bookId])).rows[0];
    if (!copy) break;
    const hold = (await tx.query("SELECT * FROM lib_holds WHERE book_id = $1 AND status = 'WAITING' ORDER BY placed_at LIMIT 1 FOR UPDATE", [bookId])).rows[0];
    if (!hold) break;
    const until = shiftDate(todayBd(), holdDays);
    const ticket = await newTicket(tx, institutionId);
    await tx.query("UPDATE lib_copies SET status = 'ON_HOLD' WHERE id = $1", [copy.id]);
    await tx.query("UPDATE lib_holds SET status = 'READY', copy_id = $2, ready_until = $3, ticket_no = $4, allocated_at = NOW(), notified = FALSE WHERE id = $1",
      [hold.id, copy.id, until, ticket]);
    ready.push({ holdId: hold.id, borrowerName: hold.borrower_name, borrowerNo: hold.borrower_no, accessionNo: copy.accession_no, readyUntil: until, ticketNo: ticket });
  }
  if (ready.length) readyListener?.(institutionId);
  return ready;
};

// Ready holds nobody collected in time lapse, and their copies go to the next reader.
export const expireHolds = async (institutionId: string | null) => {
  const { rows } = await postgresService.query(
    `SELECT DISTINCT institution_id, book_id FROM lib_holds WHERE status = 'READY' AND ready_until < $1::date AND (($2::text IS NULL AND institution_id NOT LIKE 'test-%') OR institution_id = $2)`,
    [todayBd(), institutionId]);
  let expired = 0;
  for (const row of rows) {
    await postgresService.transaction(async (tx) => {
      await tx.query("SELECT id FROM lib_books WHERE id = $1 FOR UPDATE", [row.book_id]);
      const gone = await tx.query(
        `UPDATE lib_holds SET status = 'EXPIRED', closed_at = NOW() WHERE book_id = $1 AND status = 'READY' AND ready_until < $2::date RETURNING copy_id`,
        [row.book_id, todayBd()]);
      for (const hold of gone.rows) if (hold.copy_id) await tx.query("UPDATE lib_copies SET status = 'AVAILABLE' WHERE id = $1 AND status = 'ON_HOLD'", [hold.copy_id]);
      expired += gone.rows.length;
      await fillHolds(tx, row.institution_id, row.book_id);
    });
  }
  return expired;
};

export const holdsService = {
  async list(institutionId: string, filters: { status?: string; bookId?: string; borrowerType?: string; borrowerId?: string } = {}) {
    const status = filters.status || "OPEN";
    const { rows } = await postgresService.query(
      `${HOLD_SELECT} WHERE h.institution_id = $1
         AND ($2 = 'ALL' OR ($2 = 'OPEN' AND h.status IN ('WAITING', 'READY')) OR h.status = $2)
         AND ($3 = '' OR h.book_id = $3) AND ($4 = '' OR h.borrower_type = $4) AND ($5 = '' OR h.borrower_id = $5)
       ORDER BY CASE h.status WHEN 'READY' THEN 0 WHEN 'WAITING' THEN 1 ELSE 2 END, h.placed_at LIMIT 500`,
      [institutionId, status, filters.bookId || "", filters.borrowerType || "", filters.borrowerId || ""]);
    return rows.map(holdFromRow);
  },

  async get(institutionId: string, id: string) {
    const { rows } = await postgresService.query(`${HOLD_SELECT} WHERE h.institution_id = $1 AND h.id = $2`, [institutionId, id]);
    if (!rows[0]) fail(404, "Reservation not found.");
    return holdFromRow(rows[0]);
  },

  // A reservation for a title. If a copy is on the shelf it is set aside at once.
  async place(actor: Actor, body: any) {
    const type = oneOf(body?.borrowerType, "Borrower type", BORROWER_TYPES) as BorrowerType;
    const id = await inTx(async (tx) => {
      const settings = await settingsOf(tx, actor.institutionId);
      if (settings.maxHolds === 0) fail(409, "This library does not take reservations.");
      const book = (await tx.query("SELECT * FROM lib_books WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, body?.bookId])).rows[0];
      if (!book) fail(404, "Book not found.");
      if (Number(book.total_copies) === 0) fail(409, "The library holds no copies of this book.");
      const borrower = await findBorrower(tx, actor.institutionId, type, String(body?.borrower || ""));
      const mine = (await tx.query(
        `SELECT (SELECT COUNT(*) FROM lib_holds WHERE institution_id = $1 AND borrower_type = $2 AND borrower_id = $3 AND status IN ('WAITING', 'READY')) AS holds,
           (SELECT COUNT(*) FROM lib_loans WHERE book_id = $4 AND borrower_type = $2 AND borrower_id = $3 AND returned_on IS NULL) AS has_it`,
        [actor.institutionId, type, borrower.id, book.id])).rows[0];
      if (Number(mine.has_it) > 0) fail(409, "This reader already has a copy of this book.");
      if (Number(mine.holds) >= settings.maxHolds) fail(409, `This reader already has ${mine.holds} reservations, the most allowed.`);
      const holdId = newId();
      await tx.query(
        `INSERT INTO lib_holds (id, institution_id, book_id, borrower_type, borrower_id, borrower_no, borrower_name, placed_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [holdId, actor.institutionId, book.id, type, borrower.id, borrower.no, borrower.full_name, actor.email]);
      await fillHolds(tx, actor.institutionId, book.id);
      await audit(tx, actor, "library.hold.place", "hold", holdId, `Reserved "${book.title}" for ${borrower.no}.`);
      return holdId;
    });
    return this.get(actor.institutionId, id);
  },

  // Cancels an open reservation. Only the reader's own when `owner` is given.
  async cancel(actor: Actor, id: string, owner?: { type: BorrowerType; id: string }) {
    await inTx(async (tx) => {
      const found = (await tx.query("SELECT book_id FROM lib_holds WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
      if (!found) fail(404, "Reservation not found.");
      await tx.query("SELECT id FROM lib_books WHERE id = $1 FOR UPDATE", [found.book_id]);
      const hold = (await tx.query("SELECT * FROM lib_holds WHERE id = $1 FOR UPDATE", [id])).rows[0];
      if (owner && (hold.borrower_type !== owner.type || hold.borrower_id !== owner.id)) fail(404, "Reservation not found.");
      if (!["WAITING", "READY"].includes(hold.status)) fail(409, "This reservation is already closed.");
      await tx.query("UPDATE lib_holds SET status = 'CANCELLED', closed_at = NOW() WHERE id = $1", [id]);
      if (hold.copy_id) {
        await tx.query("UPDATE lib_copies SET status = 'AVAILABLE' WHERE id = $1 AND status = 'ON_HOLD'", [hold.copy_id]);
        await fillHolds(tx, actor.institutionId, hold.book_id);
      }
      await audit(tx, actor, "library.hold.cancel", "hold", id, `Reservation of ${hold.borrower_no} cancelled.`);
    });
    return this.get(actor.institutionId, id);
  },
};

