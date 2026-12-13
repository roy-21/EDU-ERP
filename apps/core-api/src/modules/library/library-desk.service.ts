import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { postgresService } from "../../database/postgres";
import { HostelError, newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { fail, inTx, oneOf, text, todayBd } from "../academics/academics.common";
import { BorrowerType, COPY_SELECT, copyFromRow, findBorrower, isTicket, logScan, memberCode, resolveCode, settingsOf, syncCopyCount } from "./library.common";
import { fillHolds, holdFromRow, holdsService } from "./library-holds.service";
import { LOAN_SELECT, loanFromRow, loansService } from "./library.service";

// The circulation desk, the security gate and stock checks. A code can come from a QR label, an
// RFID reader or a barcode scanner (all of which type the code like a keyboard), or be typed.

// A member's library picture: loans, reservations, fines, and how many more books they may take.
export const memberSnapshot = async (institutionId: string, type: BorrowerType, who: string) => {
  const member = await findBorrower(postgresService, institutionId, type, who, false);
  const [loans, holds, settings] = await Promise.all([
    loansService.list(institutionId, { borrowerType: type, borrowerId: member.id }),
    holdsService.list(institutionId, { borrowerType: type, borrowerId: member.id }),
    settingsOf(postgresService, institutionId),
  ]);
  const open = loans.filter((loan: any) => !loan.returnedOn);
  const overdue = open.filter((loan: any) => loan.state === "OVERDUE").length;
  const finesDue = loans.filter((loan: any) => loan.fineStatus === "DUE").reduce((sum: number, loan: any) => sum + loan.fineAmount, 0);
  const blockers = [
    member.status !== "ACTIVE" ? "Not active" : "",
    overdue ? `${overdue} overdue` : "",
    finesDue > 0 ? `Unpaid fine ${finesDue}` : "",
    open.length >= settings.maxLoans ? `Has ${open.length} books, the most allowed` : "",
  ].filter(Boolean);
  return {
    type, id: member.id, no: member.no, name: member.full_name, status: member.status, code: memberCode(type, member.no),
    open, history: loans.filter((loan: any) => loan.returnedOn).slice(0, 10), holds,
    finesDue, canBorrow: blockers.length === 0, blockers, maxLoans: settings.maxLoans,
  };
};

const copyLoan = async (institutionId: string, copyId: string) => {
  const { rows } = await postgresService.query(`${LOAN_SELECT} WHERE l.copy_id = $1 AND l.returned_on IS NULL`, [copyId]);
  if (!rows[0]) return null;
  const { finePerDay } = await settingsOf(postgresService, institutionId);
  return loanFromRow(rows[0], todayBd(), finePerDay);
};

const copyHold = async (copyId: string) =>
  (await postgresService.query("SELECT borrower_name, borrower_no, ready_until FROM lib_holds WHERE copy_id = $1 AND status = 'READY'", [copyId])).rows[0] || null;

const DESK_ACTIONS = ["ISSUE", "RETURN", "LOOKUP"] as const;

// ---- Tickets ------------------------------------------------------------------------
// A reader shows their ticket at the desk. COLLECT: an allocated copy waits for them (until the
// collection date); the desk confirms and hands it over, and the loan keeps the ticket. RETURN: the
// book is out on that ticket; the desk takes it back, with a fine if it is late.

const ticketNo = (raw: unknown) => {
  const no = String(raw || "").trim().toUpperCase();
  if (!isTicket(no)) fail(400, "A ticket number looks like TK-7KQ4MX.");
  return no;
};

const STAGE_TEXT: Record<string, string> = {
  COLLECT: "Allocated and waiting: confirm and hand the book over.",
  RETURN: "On loan: take the book back with this ticket.",
  RETURNED: "This book was already returned.",
  EXPIRED: "The allocation was not collected in time and is cancelled.",
  CANCELLED: "The reservation was cancelled.",
  CLOSED: "This ticket is closed.",
};

export const ticketsService = {
  async view(institutionId: string, raw: unknown) {
    const no = ticketNo(raw);
    const today = todayBd();
    const [loanRow, holdRow] = await Promise.all([
      postgresService.query(`${LOAN_SELECT} WHERE l.institution_id = $1 AND l.ticket_no = $2`, [institutionId, no]).then((r) => r.rows[0]),
      postgresService.query(
        `SELECT h.*, b.title AS book_title, c.accession_no FROM lib_holds h JOIN lib_books b ON b.id = h.book_id LEFT JOIN lib_copies c ON c.id = h.copy_id
         WHERE h.institution_id = $1 AND h.ticket_no = $2`, [institutionId, no]).then((r) => r.rows[0]),
    ]);
    if (!loanRow && !holdRow) fail(404, "No ticket has this number.");
    const { finePerDay } = await settingsOf(postgresService, institutionId);
    const loan = loanRow ? loanFromRow(loanRow, today, finePerDay) : null;
    const hold = holdRow ? holdFromRow(holdRow) : null;
    let stage = "CLOSED";
    if (loan) stage = loan.returnedOn ? "RETURNED" : "RETURN";
    else if (hold?.status === "READY") stage = hold.readyUntil < today ? "EXPIRED" : "COLLECT";
    else if (hold?.status === "EXPIRED" || hold?.status === "CANCELLED") stage = hold.status;
    const bookId = loanRow?.book_id || holdRow.book_id;
    const book = (await postgresService.query("SELECT id, title, author, room, shelf, locker, call_number FROM lib_books WHERE id = $1", [bookId])).rows[0];
    const person = loanRow || holdRow;
    const member = await memberSnapshot(institutionId, person.borrower_type, person.borrower_id).catch(() => null);
    return {
      ticketNo: no, stage, message: STAGE_TEXT[stage],
      book: { id: book.id, title: book.title, author: book.author, room: book.room, shelf: book.shelf, locker: book.locker, callNumber: book.call_number,
        accessionNo: loan?.accessionNo || hold?.accessionNo || null },
      hold, loan, member,
    };
  },

  // The reader came within the collection days: the allocated copy is lent to them.
  async collect(actor: Actor, raw: unknown, expected?: { type: string; id: string }) {
    const ticket = await this.view(actor.institutionId, raw);
    if (ticket.stage !== "COLLECT") fail(409, ticket.stage === "RETURN" ? "This ticket's book is already lent out." : STAGE_TEXT[ticket.stage]);
    const hold = ticket.hold!;
    if (expected && (expected.type !== hold.borrowerType || expected.id !== hold.borrowerId)) {
      fail(409, `This ticket belongs to ${hold.borrowerName} (${hold.borrowerNo}), not to the reader at the desk.`);
    }
    await loansService.issue(actor, { borrowerType: hold.borrowerType, borrower: hold.borrowerId, copy: hold.accessionNo }, { channel: "DESK" });
    return this.view(actor.institutionId, ticket.ticketNo);
  },

  // The book comes back on its ticket. A late book gets its fine; a damaged one its charge.
  async giveBack(actor: Actor, raw: unknown, body: any = {}) {
    const ticket = await this.view(actor.institutionId, raw);
    if (ticket.stage !== "RETURN") fail(409, ticket.stage === "COLLECT" ? "This book has not been collected yet." : STAGE_TEXT[ticket.stage]);
    const loan = await loansService.giveBack(actor, ticket.loan!.id, { condition: body?.condition, damageCharge: body?.damageCharge, note: body?.note });
    return { ...(await this.view(actor.institutionId, ticket.ticketNo)), setAside: (loan as any).setAside || null };
  },
};

export const deskService = {
  // One scan at the desk. With a borrower chosen, a copy is lent to them; otherwise a copy on loan
  // comes back. A member card picks the borrower. Business refusals come back as REFUSED with the
  // reason (not as an error), so the desk can keep scanning.
  async scan(actor: Actor, body: any) {
    const action = oneOf(body?.action, "Action", DESK_ACTIONS, "LOOKUP");
    const code = text(body?.code, "Code", 80, true);
    const source = typeof body?.source === "string" ? body.source : "MANUAL";
    const log = (result: string, message: string, copyId?: string) =>
      logScan(postgresService, actor.institutionId, { code, source, action, result, copyId, message, by: actor.email });

    // A reader's ticket: look it up, hand over the allocated book, or take the book back.
    if (isTicket(code)) {
      try {
        if (action === "ISSUE") {
          const expected = body?.borrower ? await findBorrower(postgresService, actor.institutionId, oneOf(body?.borrowerType, "Borrower type", ["STUDENT", "TEACHER"] as const), String(body.borrower), false) : null;
          const ticket = await ticketsService.collect(actor, code, expected ? { type: expected.type, id: expected.id } : undefined);
          await log("OK", `Ticket ${ticket.ticketNo} collected by ${ticket.loan?.borrowerNo}`);
          return { result: "OK", kind: "TICKET", ticket, loan: ticket.loan, member: ticket.member,
            message: `Ticket ${ticket.ticketNo}: lent "${ticket.book.title}" (${ticket.book.accessionNo}) to ${ticket.loan?.borrowerName}, due ${ticket.loan?.dueOn}.` };
        }
        if (action === "RETURN") {
          const ticket = await ticketsService.giveBack(actor, code, body);
          await log("OK", `Ticket ${ticket.ticketNo} returned`);
          const parts = [`Ticket ${ticket.ticketNo}: "${ticket.book.title}" returned by ${ticket.loan?.borrowerName}.`];
          if ((ticket.loan?.fineAmount || 0) > 0) parts.push(`Fine due: ${ticket.loan!.fineAmount}.`);
          if (ticket.setAside) parts.push(`Put it on the reservation shelf for ${ticket.setAside.borrowerName} (${ticket.setAside.borrowerNo}), ticket ${ticket.setAside.ticketNo}.`);
          return { result: (ticket.loan?.fineAmount || 0) > 0 || ticket.setAside ? "ALERT" : "OK", kind: "TICKET", ticket, loan: ticket.loan, message: parts.join(" ") };
        }
        const ticket = await ticketsService.view(actor.institutionId, code);
        await log("OK", `Ticket ${ticket.ticketNo}: ${ticket.stage}`);
        return { result: ["COLLECT", "RETURN"].includes(ticket.stage) ? "OK" : "ALERT", kind: "TICKET", ticket, member: ticket.member,
          message: `Ticket ${ticket.ticketNo} — "${ticket.book.title}": ${ticket.message}` };
      } catch (err: any) {
        if (!(err instanceof HostelError) || err.statusCode >= 500) throw err;
        await log("REFUSED", err.message);
        return { result: "REFUSED", kind: "TICKET", message: err.message };
      }
    }
    const found = await resolveCode(postgresService, actor.institutionId, code);

    if (found.kind === "UNKNOWN") {
      await log("UNKNOWN", "Nothing has this code.");
      return { result: "UNKNOWN", message: "Nothing in the library has this code." };
    }
    if (found.kind === "MEMBER") {
      await log("OK", `Member ${found.member.no}`);
      return { result: "OK", kind: "MEMBER", message: `${found.member.full_name} (${found.member.no})`, member: await memberSnapshot(actor.institutionId, found.member.type, found.member.id) };
    }
    if (found.kind === "BOOK") {
      await log("OK", `Title ${found.book.title}`);
      return { result: "OK", kind: "BOOK", message: `"${found.book.title}" — scan a copy's own label to lend or return it.`, bookId: found.book.id };
    }
    const copy = found.copy;
    try {
      if (action === "ISSUE") {
        const type = oneOf(body?.borrowerType, "Borrower type", ["STUDENT", "TEACHER"] as const);
        const loan = await loansService.issue(actor, { borrowerType: type, borrower: body?.borrower, copy: copy.accession_no, dueOn: body?.dueOn }, { channel: "SCAN" });
        await log("OK", `Lent to ${loan.borrowerNo}`, copy.id);
        return { result: "OK", kind: "COPY", message: `Lent "${loan.bookTitle}" (${loan.accessionNo}) to ${loan.borrowerName}, due ${loan.dueOn}.`, loan,
          member: await memberSnapshot(actor.institutionId, type, loan.borrowerId) };
      }
      if (action === "RETURN") {
        const open = await copyLoan(actor.institutionId, copy.id);
        if (!open) {
          await log("REFUSED", "Not on loan", copy.id);
          return { result: "REFUSED", kind: "COPY", message: `${copy.accession_no} "${copy.title}" is not on loan (${copy.status.toLowerCase().replace("_", " ")}).`, copy: copyFromRow(copy) };
        }
        const loan = await loansService.giveBack(actor, open.id, { condition: body?.condition, damageCharge: body?.damageCharge, note: body?.note });
        await log("OK", `Returned by ${loan.borrowerNo}`, copy.id);
        const parts = [`Returned "${loan.bookTitle}" (${loan.accessionNo}) from ${loan.borrowerName}.`];
        if (loan.fineAmount > 0) parts.push(`Fine due: ${loan.fineAmount}.`);
        if (loan.setAside) parts.push(`Put it on the reservation shelf for ${loan.setAside.borrowerName} (${loan.setAside.borrowerNo}).`);
        return { result: loan.setAside || loan.fineAmount > 0 ? "ALERT" : "OK", kind: "COPY", message: parts.join(" "), loan };
      }
    } catch (err: any) {
      if (!(err instanceof HostelError) || err.statusCode >= 500) throw err;
      await log("REFUSED", err.message, copy.id);
      return { result: "REFUSED", kind: "COPY", message: err.message, copy: copyFromRow(copy) };
    }
    await log("OK", `Copy ${copy.accession_no}`, copy.id);
    return {
      result: "OK", kind: "COPY", message: `${copy.accession_no} "${copy.title}" — ${copy.status.toLowerCase().replace("_", " ")}.`,
      copy: copyFromRow(copy), loan: await copyLoan(actor.institutionId, copy.id), hold: await copyHold(copy.id),
    };
  },

  // The exit gate: a copy leaving that is not lent out raises an alarm.
  async gate(actor: Actor, body: any) {
    const code = text(body?.code, "Code", 80, true);
    const source = typeof body?.source === "string" ? body.source : "RFID";
    const found = await resolveCode(postgresService, actor.institutionId, code);
    if (found.kind !== "COPY") {
      await logScan(postgresService, actor.institutionId, { code, source, action: "GATE", result: "UNKNOWN", message: "Not a library copy", by: actor.email });
      return { result: "UNKNOWN", message: "This tag is not a library copy." };
    }
    const copy = found.copy;
    const loan = copy.status === "ON_LOAN" ? await copyLoan(actor.institutionId, copy.id) : null;
    const result = loan ? "OK" : "ALERT";
    const message = loan ? `"${copy.title}" lent to ${loan.borrowerName}, due ${loan.dueOn}.` : `ALERT: "${copy.title}" (${copy.accession_no}) is not checked out.`;
    await logScan(postgresService, actor.institutionId, { code, source, action: "GATE", result, copyId: copy.id, message, by: actor.email });
    return { result, message, copy: copyFromRow(copy), loan };
  },

  async recent(institutionId: string, filters: { action?: string; result?: string } = {}) {
    const { rows } = await postgresService.query(
      `SELECT e.*, c.accession_no, b.title FROM lib_scan_events e LEFT JOIN lib_copies c ON c.id = e.copy_id LEFT JOIN lib_books b ON b.id = c.book_id
       WHERE e.institution_id = $1 AND ($2 = '' OR e.action = $2) AND ($3 = '' OR e.result = $3) ORDER BY e.at DESC LIMIT 200`,
      [institutionId, filters.action || "", filters.result || ""]);
    return rows.map((row: any) => ({
      id: Number(row.id), code: row.code, source: row.source, action: row.action, result: row.result, message: row.message,
      accessionNo: row.accession_no, title: row.title, by: row.by_user, at: toIso(row.at),
    }));
  },
};

// ---- Stock checks -----------------------------------------------------------------

const checkFromRow = (row: any) => ({
  id: row.id, title: row.title, shelf: row.shelf, status: row.status, startedBy: row.started_by, startedAt: toIso(row.started_at),
  closedBy: row.closed_by, closedAt: toIso(row.closed_at), result: row.result,
});

// The copies a check expects to find on the shelves: those not lent, lost or withdrawn.
const EXPECTED = `c.institution_id = $1 AND c.status IN ('AVAILABLE', 'ON_HOLD', 'MISSING', 'DAMAGED') AND ($2 = '' OR b.shelf = $2)`;

export const stockService = {
  async list(institutionId: string) {
    const { rows } = await postgresService.query("SELECT * FROM lib_stock_checks WHERE institution_id = $1 ORDER BY started_at DESC LIMIT 50", [institutionId]);
    return rows.map(checkFromRow);
  },

  async start(actor: Actor, body: any) {
    const title = text(body?.title, "Name", 150) || `Stock check ${todayBd()}`;
    const shelf = text(body?.shelf, "Shelf", 50);
    const id = newId();
    await inTx(async (tx) => {
      const open = (await tx.query("SELECT 1 FROM lib_stock_checks WHERE institution_id = $1 AND status = 'OPEN'", [actor.institutionId])).rows[0];
      if (open) fail(409, "A stock check is already open. Close it first.");
      await tx.query("INSERT INTO lib_stock_checks (id, institution_id, title, shelf, started_by) VALUES ($1, $2, $3, $4, $5)", [id, actor.institutionId, title, shelf, actor.email]);
      await audit(tx, actor, "library.stock.start", "stock_check", id, `Started "${title}"${shelf ? ` on shelf ${shelf}` : ""}.`);
    });
    return this.get(actor.institutionId, id);
  },

  // Progress: how many expected copies were seen, and which are still unseen.
  async get(institutionId: string, id: string) {
    const check = (await postgresService.query("SELECT * FROM lib_stock_checks WHERE institution_id = $1 AND id = $2", [institutionId, id])).rows[0];
    if (!check) fail(404, "Stock check not found.");
    const [expected, unseen, seen] = await Promise.all([
      postgresService.query(`SELECT COUNT(*) AS n FROM lib_copies c JOIN lib_books b ON b.id = c.book_id WHERE ${EXPECTED}`, [institutionId, check.shelf]),
      postgresService.query(
        `${COPY_SELECT} WHERE ${EXPECTED} AND NOT EXISTS (SELECT 1 FROM lib_stock_scans s WHERE s.check_id = $3 AND s.copy_id = c.id) ORDER BY b.shelf, c.accession_no LIMIT 500`,
        [institutionId, check.shelf, id]),
      postgresService.query(`SELECT COUNT(*) AS n FROM lib_stock_scans WHERE check_id = $1`, [id]),
    ]);
    return { ...checkFromRow(check), expected: Number(expected.rows[0].n), seen: Number(seen.rows[0].n), unseen: unseen.rows.map(copyFromRow) };
  },

  // One copy seen on the shelf. A copy marked missing that turns up goes back into use.
  async scan(actor: Actor, id: string, body: any) {
    const code = text(body?.code, "Code", 80, true);
    const source = typeof body?.source === "string" ? body.source : "MANUAL";
    const check = (await postgresService.query("SELECT * FROM lib_stock_checks WHERE institution_id = $1 AND id = $2", [actor.institutionId, id])).rows[0];
    if (!check) fail(404, "Stock check not found.");
    if (check.status !== "OPEN") fail(409, "This stock check is closed.");
    const found = await resolveCode(postgresService, actor.institutionId, code);
    if (found.kind !== "COPY") {
      await logScan(postgresService, actor.institutionId, { code, source, action: "STOCK", result: "UNKNOWN", message: "Not a library copy", by: actor.email });
      return { result: "UNKNOWN", message: "This code is not a library copy." };
    }
    const copy = found.copy;
    const notes: string[] = [];
    await inTx(async (tx) => {
      await tx.query("SELECT id FROM lib_books WHERE id = $1 FOR UPDATE", [copy.book_id]);
      await tx.query("INSERT INTO lib_stock_scans (check_id, copy_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, copy.id]);
      await tx.query("UPDATE lib_copies SET last_seen_at = NOW() WHERE id = $1", [copy.id]);
      if (copy.status === "MISSING" || copy.status === "LOST") {
        await tx.query("UPDATE lib_copies SET status = 'AVAILABLE' WHERE id = $1", [copy.id]);
        await syncCopyCount(tx, copy.book_id);
        await fillHolds(tx, actor.institutionId, copy.book_id);
        notes.push(`It was marked ${copy.status.toLowerCase()}; it is back in use.`);
      }
    });
    if (copy.status === "ON_LOAN") notes.push("The system shows it on loan: it may have come back without being checked in.");
    if (copy.status === "WITHDRAWN") notes.push("This copy was withdrawn.");
    if (check.shelf && copy.shelf !== check.shelf) notes.push(`It belongs on shelf ${copy.shelf || "(none)"}, not ${check.shelf}.`);
    const result = notes.length ? "ALERT" : "OK";
    const message = `${copy.accession_no} "${copy.title}" seen.${notes.length ? ` ${notes.join(" ")}` : ""}`;
    await logScan(postgresService, actor.institutionId, { code, source, action: "STOCK", result, copyId: copy.id, message, by: actor.email });
    return { result, message, copy: copyFromRow(copy) };
  },

  // Closes the check. Unseen copies that should have been on the shelf can be marked missing.
  async close(actor: Actor, id: string, body: any) {
    const markMissing = body?.markMissing === true;
    await inTx(async (tx) => {
      const check = (await tx.query("SELECT * FROM lib_stock_checks WHERE institution_id = $1 AND id = $2 FOR UPDATE", [actor.institutionId, id])).rows[0];
      if (!check) fail(404, "Stock check not found.");
      if (check.status !== "OPEN") fail(409, "This stock check is already closed.");
      const unseen = (await tx.query(
        `SELECT c.id, c.book_id, c.status FROM lib_copies c JOIN lib_books b ON b.id = c.book_id WHERE ${EXPECTED}
           AND NOT EXISTS (SELECT 1 FROM lib_stock_scans s WHERE s.check_id = $3 AND s.copy_id = c.id)`,
        [actor.institutionId, check.shelf, id])).rows;
      const expected = Number((await tx.query(`SELECT COUNT(*) AS n FROM lib_copies c JOIN lib_books b ON b.id = c.book_id WHERE ${EXPECTED}`, [actor.institutionId, check.shelf])).rows[0].n);
      const seen = Number((await tx.query("SELECT COUNT(*) AS n FROM lib_stock_scans WHERE check_id = $1", [id])).rows[0].n);
      const toMark = unseen.filter((row: any) => row.status === "AVAILABLE");
      if (markMissing && toMark.length) {
        await tx.query("UPDATE lib_copies SET status = 'MISSING' WHERE id = ANY($1)", [toMark.map((row: any) => row.id)]);
        for (const bookId of new Set(toMark.map((row: any) => row.book_id as string))) await syncCopyCount(tx, bookId);
      }
      const result = { expected, seen, unseen: unseen.length, markedMissing: markMissing ? toMark.length : 0 };
      await tx.query("UPDATE lib_stock_checks SET status = 'CLOSED', closed_by = $2, closed_at = NOW(), result = $3 WHERE id = $1", [id, actor.email, JSON.stringify(result)]);
      await audit(tx, actor, "library.stock.close", "stock_check", id, `Closed "${check.title}": ${seen} seen, ${unseen.length} not seen${markMissing ? `, ${toMark.length} marked missing` : ""}.`);
    });
    return this.get(actor.institutionId, id);
  },
};

// ---- Printed labels and member cards ----------------------------------------------

const pdfOf = (draw: (doc: PDFKit.PDFDocument) => Promise<void>) =>
  new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 24 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    draw(doc).then(() => doc.end(), reject);
  });

const qrPng = (value: string) => QRCode.toBuffer(value, { errorCorrectionLevel: "M", margin: 1, width: 240 });
export const qrSvg = (value: string) => QRCode.toString(value, { type: "svg", errorCorrectionLevel: "M", margin: 1 });

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

export const printService = {
  // QR labels, 3 across and 8 down per A4 page: accession number, title and call number.
  async labels(institutionId: string, filters: { bookId?: string; copyIds?: string[] }) {
    const { rows } = await postgresService.query(
      `${COPY_SELECT} WHERE c.institution_id = $1 AND c.status NOT IN ('LOST', 'WITHDRAWN')
         AND ($2 = '' OR c.book_id = $2) AND (cardinality($3::text[]) = 0 OR c.id = ANY($3)) ORDER BY c.accession_no LIMIT 2400`,
      [institutionId, filters.bookId || "", filters.copyIds || []]);
    if (!rows.length) fail(404, "No copies to print.");
    const name = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [institutionId])).rows[0]?.name || "Library";
    return pdfOf(async (doc) => {
      const width = 182;
      const height = 96;
      for (const [index, row] of rows.entries()) {
        const slot = index % 24;
        if (index > 0 && slot === 0) doc.addPage();
        const x = 24 + (slot % 3) * (width + 8);
        const y = 24 + Math.floor(slot / 3) * (height + 4);
        doc.roundedRect(x, y, width, height, 4).lineWidth(0.5).strokeColor("#94a3b8").stroke();
        doc.image(await qrPng(row.accession_no), x + 6, y + 8, { width: 80, height: 80 });
        doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10).text(row.accession_no, x + 90, y + 10, { width: width - 96 });
        doc.font("Helvetica").fontSize(7.5).text(clip(row.title, 70), x + 90, y + 26, { width: width - 96, height: 30 });
        doc.fontSize(7).fillColor("#475569").text([row.call_number, row.shelf && `Shelf ${row.shelf}`].filter(Boolean).join(" · ") || " ", x + 90, y + 60, { width: width - 96 });
        doc.text(clip(name, 40), x + 90, y + 76, { width: width - 96 });
      }
    });
  },

  // Library cards, 2 across and 5 down: name, ID and a QR holding "S:<ID>" or "T:<employee no>".
  async cards(institutionId: string, filters: { type: BorrowerType; ids?: string[]; sectionId?: string }) {
    const { rows } = filters.type === "STUDENT"
      ? await postgresService.query(
        `SELECT s.student_no AS no, s.full_name, p.name AS extra FROM acad_students s JOIN acad_programs p ON p.id = s.program_id
         WHERE s.institution_id = $1 AND s.status = 'ACTIVE' AND (cardinality($2::text[]) = 0 OR s.id = ANY($2)) AND ($3 = '' OR s.section_id = $3)
         ORDER BY s.student_no LIMIT 1000`, [institutionId, filters.ids || [], filters.sectionId || ""])
      : await postgresService.query(
        `SELECT t.employee_no AS no, t.full_name, t.designation AS extra FROM acad_teachers t
         WHERE t.institution_id = $1 AND t.status = 'ACTIVE' AND (cardinality($2::text[]) = 0 OR t.id = ANY($2))
         ORDER BY t.employee_no LIMIT 1000`, [institutionId, filters.ids || []]);
    if (!rows.length) fail(404, "No one to print cards for.");
    const name = (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [institutionId])).rows[0]?.name || "Library";
    return pdfOf(async (doc) => {
      const width = 265;
      const height = 150;
      for (const [index, row] of rows.entries()) {
        const slot = index % 10;
        if (index > 0 && slot === 0) doc.addPage();
        const x = 24 + (slot % 2) * (width + 14);
        const y = 24 + Math.floor(slot / 2) * (height + 8);
        doc.roundedRect(x, y, width, height, 8).lineWidth(0.8).strokeColor("#1e3a8a").stroke();
        doc.rect(x, y, width, 26).fill("#1e3a8a");
        doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(10).text(clip(`${name} Library`, 48), x + 10, y + 8, { width: width - 20 });
        doc.image(await qrPng(memberCode(filters.type, row.no)), x + width - 106, y + 34, { width: 96, height: 96 });
        doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(12).text(clip(row.full_name, 30), x + 10, y + 40, { width: width - 120 });
        doc.font("Helvetica").fontSize(9).fillColor("#334155").text(filters.type === "STUDENT" ? "Student ID" : "Employee no.", x + 10, y + 70);
        doc.font("Helvetica-Bold").fontSize(11).fillColor("#0f172a").text(row.no, x + 10, y + 82, { width: width - 120 });
        doc.font("Helvetica").fontSize(8).fillColor("#475569").text(clip(row.extra || "", 40), x + 10, y + 104, { width: width - 120 });
        doc.fontSize(7).text("Scan at the library desk to borrow and return.", x + 10, y + 132, { width: width - 20 });
      }
    });
  },
};

