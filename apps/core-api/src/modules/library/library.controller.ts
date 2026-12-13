import express, { NextFunction, Request, Response, Router } from "express";
import { postgresService } from "../../database/postgres";
import { requirePermissionKey } from "../../middleware/auth.middleware";
import { route, send } from "../hostel/hostel.common";
import { actorOf } from "../identity/identity.controller";
import { fail, has, myTeacherId } from "../academics/academics.common";
import { BorrowerType, memberCode } from "./library.common";
import { copiesService, booksService, loansService } from "./library.service";
import { holdsService } from "./library-holds.service";
import { deskService, memberSnapshot, printService, qrSvg, stockService, ticketsService } from "./library-desk.service";
import { MAX_LIBRARY_FILE, Reader, digitalService, filesService } from "./library-digital.service";
import { reportsService } from "./library-reports.service";
import { runLibraryJobs } from "./library.scheduler";
import { Viewer, engagementService, platformService } from "./library-engagement.service";
import { bookImagesService } from "./library-images.service";
import { finePaymentsService } from "./library-payments.service";
import { receiptsService } from "./library-receipts.service";
import { BKASH_BASE_URLS, bkashConfig } from "../hostel/hostel-bkash.client";

// Module 9 (Library) for staff. Reading the catalogue needs library.read; the desk (lending, taking
// back, scanning, reservations for others) needs library.create or library.update; waiving a fine
// needs library.approve; the digital library and stock checks have their own permissions.
export const libraryRouter = Router();

const query = (req: Request, key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : "");
const tenant = (req: Request) => req.institutionId as string;

const canRead = requirePermissionKey("library.read");
const canLend = requirePermissionKey("library.create", "library.update");
const canStock = requirePermissionKey("library.stock_check");

// A raw file upload (the body is the file's bytes; X-File-Name carries its name).
const parseRaw = express.raw({ type: () => true, limit: MAX_LIBRARY_FILE + 1024 });
export const rawFile = (req: Request, res: Response, next: NextFunction) =>
  parseRaw(req, res, (err?: any) => {
    if (!err) return next();
    const status = err.type === "entity.too.large" ? 413 : 400;
    res.status(status).json({ success: false, statusCode: status,
      error: status === 413 ? `The file must be ${Math.round(MAX_LIBRARY_FILE / 1048576)} MB or smaller.` : "The upload could not be read." });
  });

export const sendBinary = (res: Response, file: { fileName: string; mimeType: string; content: Buffer; download?: boolean }) => {
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Content-Disposition", `${file.download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, no-store");
  res.send(file.content);
};

export const staffReader = (req: Request): Reader => {
  const actor = actorOf(req);
  return { kind: "STAFF", institutionId: actor.institutionId, userId: actor.userId, email: actor.email, name: req.user?.fullName || actor.email,
    canManage: has(req, "library.manage_digital"), actor };
};

const borrowerTypeOf = (value: string): BorrowerType => {
  if (value !== "STUDENT" && value !== "TEACHER") fail(400, "The member type must be STUDENT or TEACHER.");
  return value as BorrowerType;
};

// ---- Overview and rules -----------------------------------------------------------

libraryRouter.get("/library/summary", canRead, route(async (req, res) => send(res, 200, await loansService.summary(tenant(req)))));
libraryRouter.get("/library/settings", canRead, route(async (req, res) => send(res, 200, await loansService.settings(tenant(req)))));
libraryRouter.put("/library/settings", requirePermissionKey("library.update"), route(async (req, res) => send(res, 200, await loansService.saveSettings(actorOf(req), req.body))));
// Where the institution's open-access repository is published.
libraryRouter.get("/library/public-info", canRead, route(async (req, res) => {
  const { rows } = await postgresService.query("SELECT code FROM erp_tenants WHERE id = $1", [tenant(req)]);
  send(res, 200, { code: rows[0]?.code || "" });
}));
libraryRouter.get("/library/reports", canRead, route(async (req, res) => send(res, 200, await reportsService.overview(tenant(req)))));
// Sends due reminders and lapses uncollected reservations now, instead of waiting for the hourly run.
libraryRouter.post("/library/jobs/run", requirePermissionKey("library.update"), route(async (req, res) => send(res, 200, await runLibraryJobs(tenant(req)))));

// ---- Catalogue and copies ---------------------------------------------------------

libraryRouter.get("/library/books", canRead, route(async (req, res) => {
  // room, shelf and locker filter only when given (an empty value means "not recorded").
  const place = (key: string) => (typeof req.query[key] === "string" ? (req.query[key] as string) : undefined);
  send(res, 200, await booksService.list(tenant(req), { search: query(req, "search"), category: query(req, "category"), availability: query(req, "availability"),
    bookType: query(req, "bookType"), room: place("room"), shelf: place("shelf"), locker: place("locker") }));
}));
libraryRouter.get("/library/locations", canRead, route(async (req, res) => send(res, 200, await booksService.locations(tenant(req)))));
libraryRouter.get("/library/categories", canRead, route(async (req, res) => send(res, 200, await booksService.categories(tenant(req)))));
libraryRouter.post("/library/books", requirePermissionKey("library.create"), route(async (req, res) => send(res, 201, await booksService.create(actorOf(req), req.body))));
libraryRouter.post("/library/books/import", requirePermissionKey("library.create"), route(async (req, res) => send(res, 200, await booksService.importRows(actorOf(req), req.body))));
libraryRouter.get("/library/books/:id", canRead, route(async (req, res) => {
  const [detail, alsoBorrowed] = await Promise.all([booksService.detail(tenant(req), req.params.id), reportsService.alsoBorrowed(tenant(req), req.params.id)]);
  send(res, 200, { ...detail, alsoBorrowed });
}));
libraryRouter.put("/library/books/:id", requirePermissionKey("library.update"), route(async (req, res) => send(res, 200, await booksService.update(actorOf(req), req.params.id, req.body))));
libraryRouter.delete("/library/books/:id", requirePermissionKey("library.delete"), route(async (req, res) => send(res, 200, await booksService.remove(actorOf(req), req.params.id))));
// Up to five pictures of a title (cover, contents pages...). The body is the picture's bytes.
libraryRouter.post("/library/books/:id/images", requirePermissionKey("library.create", "library.update"), rawFile, route(async (req, res) => {
  send(res, 201, await bookImagesService.add(actorOf(req), req.params.id, req.body, { kind: query(req, "kind") || undefined, caption: query(req, "caption") }));
}));
libraryRouter.put("/library/books/:id/images/:imageId", requirePermissionKey("library.update"), route(async (req, res) => {
  send(res, 200, await bookImagesService.update(actorOf(req), req.params.id, req.params.imageId, req.body));
}));
libraryRouter.delete("/library/books/:id/images/:imageId", requirePermissionKey("library.update"), route(async (req, res) => {
  send(res, 200, await bookImagesService.remove(actorOf(req), req.params.id, req.params.imageId));
}));
libraryRouter.post("/library/books/:id/copies", requirePermissionKey("library.create"), route(async (req, res) => send(res, 201, await copiesService.add(actorOf(req), req.params.id, req.body))));
libraryRouter.get("/library/copies/:code", canRead, route(async (req, res) => send(res, 200, await copiesService.get(tenant(req), req.params.code))));
libraryRouter.put("/library/copies/:id", requirePermissionKey("library.update"), route(async (req, res) => send(res, 200, await copiesService.update(actorOf(req), req.params.id, req.body))));

// Title details from Open Library by ISBN, to fill the form. Only the ISBN leaves the system.
libraryRouter.get("/library/isbn/:isbn", requirePermissionKey("library.create"), route(async (req, res) => {
  const isbn = req.params.isbn.replace(/[\s-]/g, "").toUpperCase();
  if (!/^(\d{9}[\dX]|\d{13})$/.test(isbn)) fail(400, "ISBN must have 10 or 13 digits.");
  let data: any;
  try {
    const answer = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`, {
      headers: { "User-Agent": "CERIMS-Library/1.0" }, signal: AbortSignal.timeout(6000) });
    data = answer.ok ? (await answer.json())[`ISBN:${isbn}`] : null;
  } catch {
    fail(503, "Open Library could not be reached. Fill the details by hand.");
  }
  if (!data) fail(404, "Open Library has no record of this ISBN.");
  const year = /\d{4}/.exec(String(data.publish_date || ""))?.[0];
  send(res, 200, {
    isbn, title: data.title || "", author: (data.authors || []).map((a: any) => a.name).join(", "),
    publisher: (data.publishers || []).map((p: any) => p.name).join(", "), publishedYear: year ? Number(year) : null,
    pages: data.number_of_pages || null, category: (data.subjects || [])[0]?.name || "",
    keywords: (data.subjects || []).slice(0, 8).map((s: any) => s.name).join(", ").slice(0, 500),
  });
}));

// ---- Printing ---------------------------------------------------------------------

libraryRouter.get("/library/labels.pdf", canRead, route(async (req, res) => {
  const pdf = await printService.labels(tenant(req), { bookId: query(req, "bookId"), copyIds: query(req, "copyIds").split(",").filter(Boolean) });
  sendBinary(res, { fileName: "library-labels.pdf", mimeType: "application/pdf", content: pdf });
}));
libraryRouter.get("/library/cards.pdf", canLend, route(async (req, res) => {
  const pdf = await printService.cards(tenant(req), { type: borrowerTypeOf(query(req, "type") || "STUDENT"), ids: query(req, "ids").split(",").filter(Boolean), sectionId: query(req, "sectionId") });
  sendBinary(res, { fileName: "library-cards.pdf", mimeType: "application/pdf", content: pdf });
}));

// ---- Members, the desk and the gate -----------------------------------------------

libraryRouter.get("/library/members/:type/:no", canLend, route(async (req, res) => {
  send(res, 200, await memberSnapshot(tenant(req), borrowerTypeOf(req.params.type), req.params.no));
}));
libraryRouter.post("/library/scan", canLend, route(async (req, res) => send(res, 200, await deskService.scan(actorOf(req), req.body))));
// Tickets: what a ticket is for, handing over an allocated book, and taking a book back.
libraryRouter.get("/library/tickets/:no", canLend, route(async (req, res) => send(res, 200, await ticketsService.view(tenant(req), req.params.no))));
libraryRouter.post("/library/tickets/:no/collect", canLend, route(async (req, res) => send(res, 200, await ticketsService.collect(actorOf(req), req.params.no))));
libraryRouter.post("/library/tickets/:no/return", canLend, route(async (req, res) => send(res, 200, await ticketsService.giveBack(actorOf(req), req.params.no, req.body))));
libraryRouter.post("/library/gate", canLend, route(async (req, res) => send(res, 200, await deskService.gate(actorOf(req), req.body))));
libraryRouter.get("/library/scans", canLend, route(async (req, res) => send(res, 200, await deskService.recent(tenant(req), { action: query(req, "action"), result: query(req, "result") }))));

// ---- Loans and fines --------------------------------------------------------------

libraryRouter.get("/library/loans", canRead, route(async (req, res) => {
  send(res, 200, await loansService.list(tenant(req), { state: query(req, "state"), search: query(req, "search"), borrowerType: query(req, "borrowerType") }));
}));
libraryRouter.post("/library/loans", canLend, route(async (req, res) => send(res, 201, await loansService.issue(actorOf(req), req.body))));
libraryRouter.post("/library/loans/:id/renew", canLend, route(async (req, res) => send(res, 200, await loansService.renew(actorOf(req), req.params.id))));
libraryRouter.post("/library/loans/:id/return", canLend, route(async (req, res) => send(res, 200, await loansService.giveBack(actorOf(req), req.params.id, req.body))));
libraryRouter.post("/library/loans/:id/lost", canLend, route(async (req, res) => send(res, 200, await loansService.markLost(actorOf(req), req.params.id, req.body))));
// Taking fine money is desk work; waiving a fine needs approval rights; billing needs Finance.
libraryRouter.post("/library/loans/:id/fine", canLend, route(async (req, res) => {
  if (req.body?.action === "WAIVED" && !has(req, "library.approve")) fail(403, "Waiving a fine needs the library approve permission.");
  if (req.body?.action === "INVOICED" && !req.user?.modules.includes("finance")) fail(409, "Sending a fine to the fee account needs the Finance module.");
  send(res, 200, await loansService.settleFine(actorOf(req), req.params.id, req.body));
}));

// ---- Reservations -----------------------------------------------------------------

libraryRouter.get("/library/holds", canRead, route(async (req, res) => {
  send(res, 200, await holdsService.list(tenant(req), { status: query(req, "status"), bookId: query(req, "bookId") }));
}));
libraryRouter.post("/library/holds", canLend, route(async (req, res) => send(res, 201, await holdsService.place(actorOf(req), req.body))));
libraryRouter.post("/library/holds/:id/cancel", canLend, route(async (req, res) => send(res, 200, await holdsService.cancel(actorOf(req), req.params.id))));

// ---- A teacher's own library ------------------------------------------------------

const myTeacher = async (req: Request) => {
  const id = await myTeacherId(req);
  if (!id) fail(403, "This is for teacher accounts.");
  return id as string;
};
// Kept for older pages: a teacher account's own loans.
libraryRouter.get("/library/my-loans", route(async (req, res) => {
  if (req.user?.linkedType !== "TEACHER" || !req.user.linkedId) return send(res, 200, []);
  send(res, 200, await loansService.ofPerson(tenant(req), "TEACHER", req.user.linkedId));
}));
libraryRouter.get("/library/me", canRead, route(async (req, res) => {
  const teacherId = await myTeacherId(req);
  const ebooks = await digitalService.myLoans(staffReader(req));
  if (!teacherId) return send(res, 200, { member: null, ebooks, recommendations: [] });
  const snapshot = await memberSnapshot(tenant(req), "TEACHER", teacherId);
  // Tickets as QR codes, for the desk to scan: allocations waiting to be collected and books out.
  const qr = async (item: any) => (item.ticketNo ? { ...item, ticketQr: await qrSvg(item.ticketNo) } : item);
  const member = { ...snapshot, open: await Promise.all(snapshot.open.map(qr)),
    holds: await Promise.all(snapshot.holds.map((hold: any) => (hold.status === "READY" ? qr(hold) : hold))) };
  send(res, 200, { member, card: { code: member.code, svg: await qrSvg(member.code) }, ebooks, recommendations: await reportsService.forReader(tenant(req), "TEACHER", teacherId) });
}));
libraryRouter.post("/library/me/holds", canRead, route(async (req, res) => {
  const teacherId = await myTeacher(req);
  send(res, 201, await holdsService.place(actorOf(req), { borrowerType: "TEACHER", borrower: teacherId, bookId: req.body?.bookId }));
}));
libraryRouter.post("/library/me/holds/:id/cancel", canRead, route(async (req, res) => {
  send(res, 200, await holdsService.cancel(actorOf(req), req.params.id, { type: "TEACHER", id: await myTeacher(req) }));
}));
libraryRouter.post("/library/me/loans/:id/renew", canRead, route(async (req, res) => {
  const teacherId = await myTeacher(req);
  if (!(await loansService.settings(tenant(req))).selfRenew) fail(409, "Renew at the library desk.");
  send(res, 200, await loansService.renew(actorOf(req), req.params.id, { type: "TEACHER", id: teacherId }));
}));
libraryRouter.get("/library/members/:type/:no/card", canLend, route(async (req, res) => {
  const member = await memberSnapshot(tenant(req), borrowerTypeOf(req.params.type), req.params.no);
  send(res, 200, { code: memberCode(member.type, member.no), svg: await qrSvg(memberCode(member.type, member.no)) });
}));

// ---- Stock checks -----------------------------------------------------------------

libraryRouter.get("/library/stock-checks", canStock, route(async (req, res) => send(res, 200, await stockService.list(tenant(req)))));
libraryRouter.post("/library/stock-checks", canStock, route(async (req, res) => send(res, 201, await stockService.start(actorOf(req), req.body))));
libraryRouter.get("/library/stock-checks/:id", canStock, route(async (req, res) => send(res, 200, await stockService.get(tenant(req), req.params.id))));
libraryRouter.post("/library/stock-checks/:id/scan", canStock, route(async (req, res) => send(res, 200, await stockService.scan(actorOf(req), req.params.id, req.body))));
libraryRouter.post("/library/stock-checks/:id/close", canStock, route(async (req, res) => send(res, 200, await stockService.close(actorOf(req), req.params.id, req.body))));

// ---- E-books and the repository ---------------------------------------------------

libraryRouter.post("/library/files", canRead, rawFile, route(async (req, res) => {
  send(res, 201, await filesService.upload(staffReader(req), req.body, req.headers["x-file-name"]));
}));
libraryRouter.get("/library/digital", canRead, route(async (req, res) => {
  send(res, 200, await digitalService.list(staffReader(req), {
    collection: query(req, "collection"), search: query(req, "search"), type: query(req, "type"), status: query(req, "status"), mine: query(req, "mine") === "1", subject: query(req, "subject"),
  }));
}));
libraryRouter.get("/library/digital/my-loans", canRead, route(async (req, res) => send(res, 200, await digitalService.myLoans(staffReader(req)))));
libraryRouter.post("/library/digital", canRead, route(async (req, res) => send(res, 201, await digitalService.create(staffReader(req), req.body))));
libraryRouter.get("/library/digital/:id", canRead, route(async (req, res) => send(res, 200, await digitalService.get(staffReader(req), req.params.id))));
libraryRouter.put("/library/digital/:id", canRead, route(async (req, res) => send(res, 200, await digitalService.update(staffReader(req), req.params.id, req.body))));
libraryRouter.post("/library/digital/:id/review", canRead, route(async (req, res) => send(res, 200, await digitalService.review(staffReader(req), req.params.id, req.body))));
libraryRouter.delete("/library/digital/:id", canRead, route(async (req, res) => send(res, 200, await digitalService.remove(staffReader(req), req.params.id))));
libraryRouter.post("/library/digital/:id/borrow", canRead, route(async (req, res) => send(res, 200, await digitalService.borrow(staffReader(req), req.params.id))));
libraryRouter.post("/library/digital/:id/return", canRead, route(async (req, res) => send(res, 200, await digitalService.giveBack(staffReader(req), req.params.id))));
libraryRouter.get("/library/digital/:id/file", canRead, route(async (req, res) => {
  sendBinary(res, await digitalService.open(staffReader(req), req.params.id, query(req, "download") === "1"));
}));

// ---- The platform-wide library: shelf, ratings and reviews, reading now -----------------
// A title anywhere on the platform is addressed by kind (BOOK or DIGITAL) and id; the service
// checks that this account may see it. Listing the platform catalogue is public (see the public router).

const staffViewer = async (req: Request): Promise<Viewer> => {
  const teacherId = await myTeacherId(req);
  return { reader: staffReader(req), borrower: teacherId ? { type: "TEACHER", id: teacherId as string } : null, canModerate: has(req, "library.update") };
};

libraryRouter.get("/library/platform/books", canRead, route(async (req, res) => {
  send(res, 200, await platformService.books({ search: query(req, "search"), institution: query(req, "institution"), bookType: query(req, "bookType"), page: query(req, "page") }));
}));
libraryRouter.get("/library/engagement/BOOK/:id/images/:imageId", canRead, route(async (req, res) => {
  sendBinary(res, await engagementService.bookImage(await staffViewer(req), req.params.id, req.params.imageId));
}));
libraryRouter.get("/library/shelf", canRead, route(async (req, res) => send(res, 200, await engagementService.shelf(await staffViewer(req)))));
libraryRouter.get("/library/engagement/:kind/:id", canRead, route(async (req, res) => send(res, 200, await engagementService.view(await staffViewer(req), req.params.kind, req.params.id))));
libraryRouter.put("/library/engagement/:kind/:id/save", canRead, route(async (req, res) => send(res, 200, await engagementService.save(await staffViewer(req), req.params.kind, req.params.id))));
libraryRouter.delete("/library/engagement/:kind/:id/save", canRead, route(async (req, res) => send(res, 200, await engagementService.unsave(await staffViewer(req), req.params.kind, req.params.id))));
libraryRouter.put("/library/engagement/:kind/:id/review", canRead, route(async (req, res) => send(res, 200, await engagementService.review(await staffViewer(req), req.params.kind, req.params.id, req.body))));
libraryRouter.delete("/library/engagement/:kind/:id/review", canRead, route(async (req, res) => send(res, 200, await engagementService.removeReview(await staffViewer(req), req.params.kind, req.params.id))));
libraryRouter.post("/library/engagement/DIGITAL/:id/ping", canRead, route(async (req, res) => {
  send(res, 200, await engagementService.ping(await staffViewer(req), req.params.id, req.body?.session, req.body?.leaving === true));
}));
libraryRouter.get("/library/engagement/DIGITAL/:id/file", canRead, route(async (req, res) => {
  sendBinary(res, await engagementService.open(await staffViewer(req), req.params.id, query(req, "download") === "1"));
}));
libraryRouter.get("/library/reviews", requirePermissionKey("library.update"), route(async (req, res) => {
  send(res, 200, await engagementService.reviewsForLibrary(tenant(req), { status: query(req, "status") }));
}));
libraryRouter.post("/library/reviews/:id/moderate", requirePermissionKey("library.update"), route(async (req, res) => {
  send(res, 200, await engagementService.moderate(await staffViewer(req), req.params.id, req.body));
}));

// ---- Receipts and paying fines online ------------------------------------------------

libraryRouter.get("/library/loans/:id/receipt.pdf", canRead, route(async (req, res) => sendBinary(res, await receiptsService.returnReceipt(tenant(req), req.params.id))));
libraryRouter.get("/library/me/loans/:id/receipt.pdf", canRead, route(async (req, res) => {
  sendBinary(res, await receiptsService.returnReceipt(tenant(req), req.params.id, { type: "TEACHER", id: await myTeacher(req) }));
}));
libraryRouter.get("/library/online-payments", canRead, route(async (req, res) => {
  send(res, 200, { availability: await finePaymentsService.availability(tenant(req)), payments: await finePaymentsService.list(tenant(req)) });
}));
libraryRouter.post("/library/online-payments/:id/verify", canLend, route(async (req, res) => send(res, 200, await finePaymentsService.verifyNow(actorOf(req), req.params.id))));
libraryRouter.get("/library/online-payments/:id/receipt.pdf", canRead, route(async (req, res) => {
  sendBinary(res, await receiptsService.paymentReceipt(await finePaymentsService.get(tenant(req), req.params.id)));
}));
// A teacher pays their own fines online.
libraryRouter.post("/library/me/fines/pay", canRead, route(async (req, res) => {
  send(res, 200, await finePaymentsService.start(tenant(req), { type: "TEACHER", id: await myTeacher(req) }, req.body?.loanIds));
}));
libraryRouter.get("/library/me/payments", canRead, route(async (req, res) => {
  const teacherId = await myTeacherId(req);
  send(res, 200, { availability: await finePaymentsService.availability(tenant(req)), payments: teacherId ? await finePaymentsService.mine(tenant(req), { type: "TEACHER", id: teacherId as string }) : [] });
}));
libraryRouter.get("/library/me/payments/:id/receipt.pdf", canRead, route(async (req, res) => {
  const row = await finePaymentsService.get(tenant(req), req.params.id);
  if (row.borrower_type !== "TEACHER" || row.borrower_id !== (await myTeacher(req))) fail(404, "Payment not found.");
  sendBinary(res, await receiptsService.paymentReceipt(row));
}));

// The institution's bKash account (shared with hostel rent). Only library approvers may change it,
// for institutions that run the library without the hostel module. Secrets are never sent back.
const canConfigurePay = requirePermissionKey("library.approve");
const secretField = (value: unknown, label: string) => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > 500) fail(400, `${label} is not valid.`);
  return (value as string).trim();
};
const payContext = (req: Request) => ({ institutionId: tenant(req), actorId: req.user?.userId || "unknown", actorEmail: req.user?.email || "" });
libraryRouter.get("/library/bkash/config", canConfigurePay, route(async (req, res) => send(res, 200, await bkashConfig.get(tenant(req)))));
libraryRouter.put("/library/bkash/config", canConfigurePay, route(async (req, res) => {
  const environment = req.body?.environment;
  if (!Object.keys(BKASH_BASE_URLS).includes(environment)) fail(400, "Environment must be sandbox or production.");
  send(res, 200, await bkashConfig.save(payContext(req), {
    environment, enabled: req.body?.enabled === true, apiBaseUrl: secretField(req.body?.apiBaseUrl, "API address"),
    username: secretField(req.body?.username, "Username"), password: secretField(req.body?.password, "Password"),
    appKey: secretField(req.body?.appKey, "App key"), appSecret: secretField(req.body?.appSecret, "App secret"),
  }));
}));
libraryRouter.post("/library/bkash/test", canConfigurePay, route(async (req, res) => send(res, 200, await bkashConfig.test(payContext(req)))));
