import { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { fail, todayBd } from "../academics/academics.common";
import { isStudent, portalUser, studentOnly, subjectOf } from "../portal/portal.controller";
import { logScan, memberCode } from "./library.common";
import { booksService, loansService } from "./library.service";
import { holdsService } from "./library-holds.service";
import { qrSvg } from "./library-desk.service";
import { Reader, digitalService, filesService } from "./library-digital.service";
import { reportsService } from "./library-reports.service";
import { rawFile, sendBinary } from "./library.controller";
import { Viewer, engagementService, platformService } from "./library-engagement.service";
import { finePaymentsService } from "./library-payments.service";
import { receiptsService } from "./library-receipts.service";

// The library in the student portal: the catalogue, reservations, renewals, self-checkout, the
// library card, e-books and repository submissions. A guardian sees the ward's loans and
// reservations only. Everything is about the signed-in student; ids from the browser are checked.
export const libraryPortalRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");
const inst = (req: Request) => req.institutionId as string;

const libraryOn = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.modules.includes("library")) return next();
  res.status(403).json({ success: false, statusCode: 403, error: "The library is not part of this institution's subscription." });
};
const reader = [portalUser, libraryOn];
const student = [portalUser, studentOnly, libraryOn];

const recordOf = async (req: Request) => {
  const { rows } = await postgresService.query(
    "SELECT id, student_no, full_name FROM acad_students WHERE institution_id = $1 AND LOWER(student_no) = LOWER($2)", [inst(req), await subjectOf(req)]);
  if (!rows[0]) fail(404, "No academic record is linked to this account yet.");
  return rows[0] as { id: string; student_no: string; full_name: string };
};

const studentReader = async (req: Request): Promise<Reader> => {
  const me = await recordOf(req);
  return { kind: "STUDENT", institutionId: inst(req), studentId: me.id, studentNo: me.student_no, name: me.full_name, actor: actorOf(req) };
};

const daysUntil = (day: string) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${todayBd()}T00:00:00Z`)) / 86_400_000);

// The ticket as a QR code, for the desk to scan, on the items that need one.
const withTicketQr = (items: any[], needs: (item: any) => boolean) =>
  Promise.all(items.map(async (item) => (needs(item) && item.ticketNo ? { ...item, ticketQr: await qrSvg(item.ticketNo) } : item)));

// When a waiting reader may expect the book: the n-th earliest due date of the copies out now,
// where n is their place in the queue. Only a guess: books come back early or late.
const withEstimates = (holds: any[], holdDays: number) => Promise.all(holds.map(async (hold) => {
  if (hold.status === "READY") return { ...hold, daysLeft: daysUntil(hold.readyUntil) };
  const { rows } = await postgresService.query("SELECT due_on FROM lib_loans WHERE book_id = $1 AND returned_on IS NULL ORDER BY due_on", [hold.bookId]);
  const due = rows[(hold.position || 1) - 1]?.due_on || null;
  return { ...hold, expectedBy: due && due >= todayBd() ? due : null, collectDays: holdDays };
}));

// How the reader reads: books this year, in all, returned on time, and fines paid.
const readingStats = (loans: any[]) => {
  const year = todayBd().slice(0, 4);
  const returned = loans.filter((loan) => loan.returnedOn && loan.state !== "LOST");
  const onTime = returned.filter((loan) => loan.returnedOn <= loan.dueOn).length;
  return {
    thisYear: loans.filter((loan) => loan.issuedOn.startsWith(year)).length,
    total: loans.length,
    onTimeRate: returned.length ? Math.round((onTime / returned.length) * 100) : null,
    lateReturns: returned.length - onTime,
    finesPaid: Math.round(loans.filter((loan) => loan.fineStatus === "PAID").reduce((sum, loan) => sum + loan.fineAmount, 0) * 100) / 100,
  };
};

// The overview: loans (with tickets and days left), reservations (allocations with ticket and the
// days to collect, the queue with an expected date), lapsed allocations, reading figures, fines,
// the rules that apply, and the library card.
libraryPortalRouter.get("/portal/library/overview", ...reader, route(async (req, res) => {
  const me = await recordOf(req);
  const [loans, holds, settings] = await Promise.all([
    loansService.list(inst(req), { borrowerType: "STUDENT", borrowerId: me.id }),
    holdsService.list(inst(req), { borrowerType: "STUDENT", borrowerId: me.id, status: "ALL" }),
    loansService.settings(inst(req)),
  ]);
  const code = memberCode("STUDENT", me.student_no);
  const open = holds.filter((hold: any) => ["WAITING", "READY"].includes(hold.status));
  send(res, 200, {
    student: { no: me.student_no, name: me.full_name },
    loans: await withTicketQr(loans.map((loan: any) => (loan.returnedOn ? loan : { ...loan, daysLeft: daysUntil(loan.dueOn) })), (loan: any) => !loan.returnedOn),
    holds: await withTicketQr(await withEstimates(open, settings.holdDays), (hold: any) => hold.status === "READY"),
    // Allocations not collected in time, in the last 30 days, so the reader sees why a book went on.
    lapsed: holds.filter((hold: any) => hold.status === "EXPIRED" && hold.closedAt && Date.parse(hold.closedAt) > Date.now() - 30 * 86_400_000),
    stats: readingStats(loans),
    online: await finePaymentsService.availability(inst(req)),
    finesDue: loans.filter((loan: any) => loan.fineStatus === "DUE").reduce((sum: number, loan: any) => sum + loan.fineAmount, 0),
    rules: { loanDays: settings.loanDays, finePerDay: settings.finePerDay, maxLoans: settings.maxLoans, maxHolds: settings.maxHolds, holdDays: settings.holdDays,
      selfCheckout: settings.selfCheckout, selfRenew: settings.selfRenew, maxRenewals: settings.maxRenewals },
    card: isStudent(req) ? { code, svg: await qrSvg(code) } : null,
    ebooks: isStudent(req) ? await digitalService.myLoans(await studentReader(req)) : [],
    canAct: isStudent(req),
  });
}));

libraryPortalRouter.get("/portal/library/catalogue", ...reader, route(async (req, res) => {
  const books = await booksService.list(inst(req), { search: query(req, "search"), category: query(req, "category"), availability: query(req, "availability"), bookType: query(req, "bookType") });
  send(res, 200, books.map(({ id, title, author, isbn, category, bookType, edition, publisher, publishedYear, callNumber, room, shelf, locker, totalCopies, available, waiting, language, coverImageId }: any) =>
    ({ id, title, author, isbn, category, bookType, edition, publisher, publishedYear, callNumber, room, shelf, locker, totalCopies, available, waiting, language, coverImageId })));
}));
libraryPortalRouter.get("/portal/library/categories", ...reader, route(async (req, res) => send(res, 200, await booksService.categories(inst(req)))));

// One title for a reader: no other reader's name is ever shown.
libraryPortalRouter.get("/portal/library/books/:id", ...reader, route(async (req, res) => {
  const me = await recordOf(req);
  const book = await booksService.get(inst(req), req.params.id);
  const mine = (await holdsService.list(inst(req), { borrowerType: "STUDENT", borrowerId: me.id, bookId: book.id })).find((hold: any) => ["WAITING", "READY"].includes(hold.status)) || null;
  const nextDue = (await postgresService.query("SELECT MIN(due_on) AS d FROM lib_loans WHERE book_id = $1 AND returned_on IS NULL", [book.id])).rows[0].d;
  send(res, 200, { ...book, myHold: mine, nextDue, alsoBorrowed: await reportsService.alsoBorrowed(inst(req), book.id) });
}));

libraryPortalRouter.get("/portal/library/recommendations", ...student, route(async (req, res) => {
  const me = await recordOf(req);
  send(res, 200, await reportsService.forReader(inst(req), "STUDENT", me.id));
}));

libraryPortalRouter.post("/portal/library/holds", ...student, route(async (req, res) => {
  const me = await recordOf(req);
  send(res, 201, await holdsService.place(actorOf(req), { borrowerType: "STUDENT", borrower: me.id, bookId: req.body?.bookId }));
}));
libraryPortalRouter.post("/portal/library/holds/:id/cancel", ...student, route(async (req, res) => {
  const me = await recordOf(req);
  send(res, 200, await holdsService.cancel(actorOf(req), req.params.id, { type: "STUDENT", id: me.id }));
}));
libraryPortalRouter.post("/portal/library/loans/:id/renew", ...student, route(async (req, res) => {
  const me = await recordOf(req);
  if (!(await loansService.settings(inst(req))).selfRenew) fail(409, "Renew at the library desk.");
  send(res, 200, await loansService.renew(actorOf(req), req.params.id, { type: "STUDENT", id: me.id }));
}));

// Self-checkout: the student scans a copy's QR label (or types its accession number) at a kiosk or
// on their phone, if the library allows it. The exit gate checks that it was really lent.
libraryPortalRouter.post("/portal/library/borrow", ...student, route(async (req, res) => {
  const me = await recordOf(req);
  const code = typeof req.body?.code === "string" ? req.body.code.trim().slice(0, 80) : "";
  if (!code) fail(400, "Scan or type the code on the book's label.");
  if (!(await loansService.settings(inst(req))).selfCheckout) fail(409, "Borrow at the library desk; self-checkout is off.");
  try {
    const loan = await loansService.issue(actorOf(req), { borrowerType: "STUDENT", borrower: me.id, copy: code }, { channel: "SELF" });
    await logScan(postgresService, inst(req), { code, source: req.body?.source, action: "SELF_ISSUE", result: "OK", copyId: loan.copyId, message: `Self-checkout by ${me.student_no}`, by: actorOf(req).email });
    send(res, 201, loan);
  } catch (err: any) {
    await logScan(postgresService, inst(req), { code, source: req.body?.source, action: "SELF_ISSUE", result: "REFUSED", message: String(err?.message || "").slice(0, 300), by: actorOf(req).email });
    throw err;
  }
}));

// ---- E-books and the repository ---------------------------------------------------

libraryPortalRouter.get("/portal/library/digital", ...student, route(async (req, res) => {
  send(res, 200, await digitalService.list(await studentReader(req), {
    collection: query(req, "collection"), search: query(req, "search"), type: query(req, "type"), mine: query(req, "mine") === "1", subject: query(req, "subject"),
  }));
}));
libraryPortalRouter.post("/portal/library/files", ...student, rawFile, route(async (req, res) => {
  send(res, 201, await filesService.upload(await studentReader(req), req.body, req.headers["x-file-name"]));
}));
libraryPortalRouter.post("/portal/library/digital", ...student, route(async (req, res) => {
  send(res, 201, await digitalService.create(await studentReader(req), { ...req.body, collection: "REPOSITORY" }));
}));
libraryPortalRouter.get("/portal/library/digital/:id", ...student, route(async (req, res) => send(res, 200, await digitalService.get(await studentReader(req), req.params.id))));
libraryPortalRouter.put("/portal/library/digital/:id", ...student, route(async (req, res) => send(res, 200, await digitalService.update(await studentReader(req), req.params.id, req.body))));
libraryPortalRouter.delete("/portal/library/digital/:id", ...student, route(async (req, res) => send(res, 200, await digitalService.remove(await studentReader(req), req.params.id))));
libraryPortalRouter.post("/portal/library/digital/:id/borrow", ...student, route(async (req, res) => send(res, 200, await digitalService.borrow(await studentReader(req), req.params.id))));
libraryPortalRouter.post("/portal/library/digital/:id/return", ...student, route(async (req, res) => send(res, 200, await digitalService.giveBack(await studentReader(req), req.params.id))));
libraryPortalRouter.get("/portal/library/digital/:id/file", ...student, route(async (req, res) => {
  sendBinary(res, await digitalService.open(await studentReader(req), req.params.id, query(req, "download") === "1"));
}));

// ---- The platform-wide library: shelf, ratings and reviews, reading now -----------------

const studentViewer = async (req: Request): Promise<Viewer> => {
  const reader = await studentReader(req);
  return { reader, borrower: { type: "STUDENT", id: (reader as any).studentId }, canModerate: false };
};

libraryPortalRouter.get("/portal/library/platform/books", ...student, route(async (req, res) => {
  send(res, 200, await platformService.books({ search: query(req, "search"), institution: query(req, "institution"), bookType: query(req, "bookType"), page: query(req, "page") }));
}));
libraryPortalRouter.get("/portal/library/engagement/BOOK/:id/images/:imageId", ...student, route(async (req, res) => {
  sendBinary(res, await engagementService.bookImage(await studentViewer(req), req.params.id, req.params.imageId));
}));
libraryPortalRouter.get("/portal/library/shelf", ...student, route(async (req, res) => send(res, 200, await engagementService.shelf(await studentViewer(req)))));
libraryPortalRouter.get("/portal/library/engagement/:kind/:id", ...student, route(async (req, res) => {
  send(res, 200, await engagementService.view(await studentViewer(req), req.params.kind, req.params.id));
}));
libraryPortalRouter.put("/portal/library/engagement/:kind/:id/save", ...student, route(async (req, res) => {
  send(res, 200, await engagementService.save(await studentViewer(req), req.params.kind, req.params.id));
}));
libraryPortalRouter.delete("/portal/library/engagement/:kind/:id/save", ...student, route(async (req, res) => {
  send(res, 200, await engagementService.unsave(await studentViewer(req), req.params.kind, req.params.id));
}));
libraryPortalRouter.put("/portal/library/engagement/:kind/:id/review", ...student, route(async (req, res) => {
  send(res, 200, await engagementService.review(await studentViewer(req), req.params.kind, req.params.id, req.body));
}));
libraryPortalRouter.delete("/portal/library/engagement/:kind/:id/review", ...student, route(async (req, res) => {
  send(res, 200, await engagementService.removeReview(await studentViewer(req), req.params.kind, req.params.id));
}));
libraryPortalRouter.post("/portal/library/engagement/DIGITAL/:id/ping", ...student, route(async (req, res) => {
  send(res, 200, await engagementService.ping(await studentViewer(req), req.params.id, req.body?.session, req.body?.leaving === true));
}));
libraryPortalRouter.get("/portal/library/engagement/DIGITAL/:id/file", ...student, route(async (req, res) => {
  sendBinary(res, await engagementService.open(await studentViewer(req), req.params.id, query(req, "download") === "1"));
}));

// ---- Receipts and paying fines online ------------------------------------------------

// A returned book's receipt; a guardian may download the ward's.
libraryPortalRouter.get("/portal/library/loans/:id/receipt.pdf", ...reader, route(async (req, res) => {
  const me = await recordOf(req);
  sendBinary(res, await receiptsService.returnReceipt(inst(req), req.params.id, { type: "STUDENT", id: me.id }));
}));
libraryPortalRouter.post("/portal/library/fines/pay", ...student, route(async (req, res) => {
  const me = await recordOf(req);
  send(res, 200, await finePaymentsService.start(inst(req), { type: "STUDENT", id: me.id }, req.body?.loanIds));
}));
libraryPortalRouter.get("/portal/library/payments", ...reader, route(async (req, res) => {
  const me = await recordOf(req);
  send(res, 200, await finePaymentsService.mine(inst(req), { type: "STUDENT", id: me.id }));
}));
libraryPortalRouter.get("/portal/library/payments/:id/receipt.pdf", ...reader, route(async (req, res) => {
  const me = await recordOf(req);
  const row = await finePaymentsService.get(inst(req), req.params.id);
  if (row.borrower_type !== "STUDENT" || row.borrower_id !== me.id) fail(404, "Payment not found.");
  sendBinary(res, await receiptsService.paymentReceipt(row));
}));
