// Needs PostgreSQL. Module 9, Library: copies with accession numbers, QR labels and RFID tags, the
// scanning desk and the exit gate, reservations, lost and damaged books, fines sent to Finance,
// e-books with licensed lending, the institutional repository with review, public access and
// OAI-PMH, stock checks, imports, reports and reminders.
const assert = require("node:assert");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../dist/app");
const { postgresService } = require("../dist/database/postgres");
const { runLibraryJobs } = require("../dist/modules/library/library.scheduler");
const { createClient, ensureUser, live, removeInstitutions, tokenFor } = require("./hostel-helpers");

let server;
let baseUrl;
const clients = [];

const today = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

test.before(async () => {
  await postgresService.initialize();
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test.after(async () => {
  if (postgresService.isLive()) await removeInstitutions(clients.map((client) => client.institution));
  await new Promise((resolve) => server.close(resolve));
  setTimeout(() => process.exit(), 200).unref();
});

const ok = (res, status = 201) => {
  assert.strictEqual(res.status, status, res.error);
  return res.data;
};

// A request whose body or answer is a file, not JSON.
const raw = async (ctx, method, path, { body, role = "ADMIN", name = "file.pdf", auth = true } = {}) => {
  const headers = {};
  if (auth) headers.Authorization = `Bearer ${await tokenFor(role, ctx.institution)}`;
  if (body) Object.assign(headers, { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name) });
  const res = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const type = res.headers.get("content-type") || "";
  if (type.includes("application/json")) {
    const json = await res.json();
    return { status: res.status, data: json.data, error: json.error };
  }
  return { status: res.status, buffer: Buffer.from(await res.arrayBuffer()), type, disposition: res.headers.get("content-disposition") || "" };
};

// A school with three students, a teacher with an account, and a STUDENT account linked to whoever studentIs() names.
const school = async () => {
  const ctx = createClient(() => baseUrl);
  clients.push(ctx);
  await ensureUser("ADMIN", ctx.institution);
  const x = Math.random().toString(36).slice(2, 6).toUpperCase();
  const dept = ok(await ctx.call("POST", "/academics/departments", { code: `D${x}`, name: "Science" }));
  const program = ok(await ctx.call("POST", "/academics/programs", { code: `P${x}`, name: "BSc CSE", departmentId: dept.id, termCount: 8 }));
  const session = ok(await ctx.call("POST", "/academics/sessions", { name: `S-${x}`, startsOn: shift(today(), -30), endsOn: shift(today(), 150), isCurrent: true }));
  const section = ok(await ctx.call("POST", "/academics/sections", { programId: program.id, sessionId: session.id, termNo: 1, name: "A", capacity: 40 }));
  const admit = async (name) => ok(await ctx.call("POST", "/students", { fullName: name, email: `${name.split(" ")[0].toLowerCase()}${x}@example.com`, programId: program.id, sectionId: section.id }));
  const s1 = await admit("Arif Hasan");
  const s2 = await admit("Mitu Akter");
  const s3 = await admit("Rana Kabir");
  const teacher = ok(await ctx.call("POST", "/teachers", { employeeNo: `T${x}`, fullName: "Rafiq Ahmed", email: `t${x}@example.com`, departmentId: dept.id }));
  const teacherUser = await ensureUser("TEACHER", ctx.institution);
  await postgresService.query("UPDATE erp_users SET linked_type = 'TEACHER', linked_id = $2, full_name = 'Rafiq Ahmed' WHERE id = $1", [teacherUser, teacher.employeeNo]);
  const studentUser = await ensureUser("STUDENT", ctx.institution);
  const studentIs = (student) => postgresService.query("UPDATE erp_users SET linked_type = 'STUDENT', linked_id = $2, full_name = $3 WHERE id = $1", [studentUser, student.studentNo, student.fullName]);
  await studentIs(s1);
  return { ctx, section, s1, s2, s3, teacher, studentIs, me: (m, p, b) => ctx.call(m, p, b, "STUDENT"), teach: (m, p, b) => ctx.call(m, p, b, "TEACHER") };
};

test("library copies: accession numbers, QR labels and cards, RFID, desk scans, the gate, damage, loss, and fines sent to Finance", live(async () => {
  const { ctx, section, s1, s2, teacher } = await school();
  const book = ok(await ctx.call("POST", "/library/books", { title: "The Art of Programming", author: "Knuth", isbn: "978-0201896831", totalCopies: 2, price: 500, callNumber: "005.1 KNU", shelf: "A1" }));
  let detail = ok(await ctx.call("GET", `/library/books/${book.id}`), 200);
  assert.strictEqual(detail.copies.length, 2);
  assert.ok(detail.copies.every((copy) => /^ACC-\d{6}$/.test(copy.accessionNo) && copy.price === 500 && copy.status === "AVAILABLE"));
  const [first, second] = detail.copies;

  const labels = await raw(ctx, "GET", `/library/labels.pdf?bookId=${book.id}`);
  assert.deepStrictEqual([labels.status, labels.buffer.subarray(0, 5).toString()], [200, "%PDF-"]);
  const cards = await raw(ctx, "GET", `/library/cards.pdf?type=STUDENT&sectionId=${section.id}`);
  assert.deepStrictEqual([cards.status, cards.buffer.subarray(0, 5).toString()], [200, "%PDF-"]);

  const tag = "E2000017221101441890ABCD";
  ok(await ctx.call("PUT", `/library/copies/${first.id}`, { rfidTag: tag }), 200);
  assert.strictEqual((await ctx.call("PUT", `/library/copies/${second.id}`, { rfidTag: tag })).status, 409, "one tag, one copy");

  // The desk: a member card picks the borrower, the copy's tag lends it.
  const card = ok(await ctx.call("POST", "/library/scan", { code: `S:${s1.studentNo}`, action: "LOOKUP", source: "QR" }), 200);
  assert.deepStrictEqual([card.kind, card.member.canBorrow, card.member.no], ["MEMBER", true, s1.studentNo]);
  const lent = ok(await ctx.call("POST", "/library/scan", { code: tag, action: "ISSUE", source: "RFID", borrowerType: "STUDENT", borrower: s1.studentNo }), 200);
  assert.deepStrictEqual([lent.result, lent.loan.channel, lent.loan.accessionNo, lent.member.open.length], ["OK", "SCAN", first.accessionNo, 1]);
  const again = ok(await ctx.call("POST", "/library/scan", { code: first.accessionNo, action: "ISSUE", borrowerType: "STUDENT", borrower: s2.studentNo }), 200);
  assert.strictEqual(again.result, "REFUSED", "a lent copy cannot be lent again; the desk keeps going");
  assert.strictEqual((await ctx.call("PUT", `/library/copies/${first.id}`, { status: "WITHDRAWN" })).status, 409, "a lent copy cannot be withdrawn");

  // The gate: a lent copy passes, one not checked out raises the alarm.
  assert.strictEqual(ok(await ctx.call("POST", "/library/gate", { code: tag }), 200).result, "OK");
  assert.strictEqual(ok(await ctx.call("POST", "/library/gate", { code: second.accessionNo }), 200).result, "ALERT");
  assert.strictEqual(ok(await ctx.call("POST", "/library/gate", { code: "NOT-A-TAG" }), 200).result, "UNKNOWN");
  const alarms = ok(await ctx.call("GET", "/library/scans?action=GATE&result=ALERT"), 200);
  assert.strictEqual(alarms.length, 1);

  // Back damaged: a charge is due, and the copy goes off the shelf.
  assert.strictEqual(ok(await ctx.call("POST", "/library/scan", { code: tag, action: "RETURN", condition: "DAMAGED", damageCharge: 100 }), 200).result, "REFUSED", "damage needs a note");
  const back = ok(await ctx.call("POST", "/library/scan", { code: tag, action: "RETURN", condition: "DAMAGED", damageCharge: 100, note: "Cover torn" }), 200);
  assert.deepStrictEqual([back.result, back.loan.fineAmount, back.loan.extraCharge, back.loan.fineStatus], ["ALERT", 100, 100, "DUE"]);
  detail = ok(await ctx.call("GET", `/library/books/${book.id}`), 200);
  assert.deepStrictEqual([detail.copies.find((c) => c.id === first.id).status, detail.totalCopies, detail.available], ["DAMAGED", 2, 1]);
  assert.strictEqual(ok(await ctx.call("POST", "/library/scan", { code: tag, action: "RETURN" }), 200).result, "REFUSED", "not on loan any more");

  // The fine goes to the student's fee account, where Finance collects it.
  const billed = ok(await ctx.call("POST", `/library/loans/${back.loan.id}/fine`, { action: "INVOICED" }), 200);
  assert.ok(billed.invoiceId);
  const invoices = ok(await ctx.call("GET", `/finance/invoices?search=${s1.studentNo}`), 200);
  assert.deepStrictEqual([invoices.length, invoices[0].amountDue], [1, 100]);
  assert.strictEqual((await ctx.call("POST", `/library/loans/${back.loan.id}/fine`, { action: "PAID" })).status, 409, "settled once");

  // Lost and two days late: the copy's price plus the late fine; the copy is written off.
  ok(await ctx.call("PUT", "/library/settings", { finePerDay: 5, lostFee: 50 }), 200);
  const loan = ok(await ctx.call("POST", "/library/loans", { bookId: book.id, borrowerType: "TEACHER", borrower: teacher.employeeNo }));
  assert.strictEqual(loan.accessionNo, second.accessionNo);
  await postgresService.query("UPDATE lib_loans SET issued_on = $2, due_on = $3 WHERE id = $1", [loan.id, shift(today(), -16), shift(today(), -2)]);
  const lost = ok(await ctx.call("POST", `/library/loans/${loan.id}/lost`, {}), 200);
  assert.deepStrictEqual([lost.state, lost.extraCharge, lost.lateFine, lost.fineAmount], ["LOST", 550, 10, 560]);
  assert.strictEqual((await ctx.call("POST", `/library/loans/${loan.id}/fine`, { action: "INVOICED" })).status, 409, "only students have fee accounts");
  detail = ok(await ctx.call("GET", `/library/books/${book.id}`), 200);
  assert.deepStrictEqual([detail.totalCopies, detail.available], [1, 0], "a lost copy is no longer held");

  // The damaged copy is mended and goes back on the shelf.
  ok(await ctx.call("PUT", `/library/copies/${first.id}`, { status: "AVAILABLE", conditionNote: "Cover repaired" }), 200);
  assert.strictEqual(ok(await ctx.call("GET", `/library/books/${book.id}`), 200).available, 1);
  const summary = ok(await ctx.call("GET", "/library/summary"), 200);
  assert.deepStrictEqual([summary.finesInvoiced, summary.finesDue, summary.issuedToday], [100, 560, 1], "the teacher's loan was moved into the past");
  assert.strictEqual((await createClient(() => baseUrl).call("GET", `/library/copies/${first.accessionNo}`)).status, 404, "another institution sees nothing");
}));

test("library reservations: a queue per title, a returned copy is set aside, renewals wait, lapsed holds pass on, and the student portal", live(async () => {
  const { ctx, s1, s2, s3, studentIs, me } = await school();
  ok(await ctx.call("PUT", "/library/settings", { maxHolds: 2, holdDays: 2, selfCheckout: false, maxRenewals: 2 }), 200);
  const book = ok(await ctx.call("POST", "/library/books", { title: "Database Systems", author: "Silberschatz", totalCopies: 1 }));
  const loan = ok(await ctx.call("POST", "/library/loans", { bookId: book.id, borrowerType: "STUDENT", borrower: s1.studentNo }));
  assert.strictEqual((await ctx.call("POST", "/library/holds", { bookId: book.id, borrowerType: "STUDENT", borrower: s1.studentNo })).status, 409, "already has it");
  const first = ok(await ctx.call("POST", "/library/holds", { bookId: book.id, borrowerType: "STUDENT", borrower: s2.studentNo }));
  assert.deepStrictEqual([first.status, first.position], ["WAITING", 1]);
  assert.strictEqual((await ctx.call("POST", "/library/holds", { bookId: book.id, borrowerType: "STUDENT", borrower: s2.studentNo })).status, 409, "one each");

  // Rana reserves from the portal and is second in the queue.
  await studentIs(s3);
  const catalogue = ok(await me("GET", "/portal/library/catalogue?search=database"), 200);
  assert.deepStrictEqual([catalogue.length, catalogue[0].available, catalogue[0].shelf !== undefined], [1, 0, true]);
  const mine = ok(await me("POST", "/portal/library/holds", { bookId: book.id }));
  assert.deepStrictEqual([mine.status, mine.position], ["WAITING", 2]);
  const view = ok(await me("GET", `/portal/library/books/${book.id}`), 200);
  assert.strictEqual(view.myHold.id, mine.id);
  assert.ok(!JSON.stringify(view).includes(s1.fullName), "a reader never sees who has a book");

  assert.strictEqual((await ctx.call("POST", `/library/loans/${loan.id}/renew`, {})).status, 409, "someone is waiting");
  assert.strictEqual((await ctx.call("POST", "/library/loans", { bookId: book.id, borrowerType: "STUDENT", borrower: s3.studentNo })).status, 409);

  // The copy comes back and is set aside for Mitu, first in the queue.
  const back = ok(await ctx.call("POST", `/library/loans/${loan.id}/return`, {}), 200);
  assert.strictEqual(back.setAside.borrowerNo, s2.studentNo);
  assert.strictEqual((await ctx.call("POST", "/library/loans", { bookId: book.id, borrowerType: "STUDENT", borrower: s3.studentNo })).status, 409, "set aside for another reader");
  const ready = ok(await ctx.call("GET", `/library/holds?bookId=${book.id}`), 200);
  assert.deepStrictEqual(ready.map((h) => [h.borrowerNo, h.status]), [[s2.studentNo, "READY"], [s3.studentNo, "WAITING"]]);

  // Mitu never collects it: the hold lapses and the copy goes to Rana.
  await postgresService.query("UPDATE lib_holds SET ready_until = $2 WHERE id = $1", [first.id, shift(today(), -1)]);
  const jobs = await runLibraryJobs(ctx.institution);
  assert.strictEqual(jobs.expiredHolds, 1);
  let overview = ok(await me("GET", "/portal/library/overview"), 200);
  assert.deepStrictEqual(overview.holds.map((h) => h.status), ["READY"]);
  assert.ok(overview.card.svg.includes("<svg") && overview.card.code === `S:${s3.studentNo}`);

  // Rana collects it at the desk, which fulfils the reservation.
  const rana = ok(await ctx.call("POST", "/library/loans", { bookId: book.id, borrowerType: "STUDENT", borrower: s3.studentNo }));
  overview = ok(await me("GET", "/portal/library/overview"), 200);
  assert.deepStrictEqual([overview.holds.length, overview.loans.length], [0, 1]);

  // The student renews online; someone else's loan is not theirs to renew.
  assert.strictEqual(ok(await me("POST", `/portal/library/loans/${rana.id}/renew`, {}), 200).renewals, 1);
  assert.strictEqual((await me("POST", `/portal/library/loans/${loan.id}/renew`, {})).status, 404);

  // Self-checkout is off until the library turns it on.
  const other = ok(await ctx.call("POST", "/library/books", { title: "Operating Systems", totalCopies: 1 }));
  const copy = ok(await ctx.call("GET", `/library/books/${other.id}`), 200).copies[0];
  assert.strictEqual((await me("POST", "/portal/library/borrow", { code: copy.accessionNo })).status, 409);
  ok(await ctx.call("PUT", "/library/settings", { selfCheckout: true }), 200);
  const self = ok(await me("POST", "/portal/library/borrow", { code: copy.accessionNo, source: "QR" }));
  assert.deepStrictEqual([self.channel, self.borrowerNo], ["SELF", s3.studentNo]);
  assert.strictEqual(ok(await ctx.call("POST", "/library/gate", { code: copy.accessionNo }), 200).result, "OK", "the gate sees it was lent");

  // A reservation can be cancelled by its reader only.
  const hold = ok(await ctx.call("POST", "/library/holds", { bookId: other.id, borrowerType: "STUDENT", borrower: s1.studentNo }));
  assert.strictEqual((await me("POST", `/portal/library/holds/${hold.id}/cancel`, {})).status, 404);
  await studentIs(s1);
  assert.strictEqual(ok(await me("POST", `/portal/library/holds/${hold.id}/cancel`, {}), 200).status, "CANCELLED");

  // A reminder goes out two days before a book is due, once.
  await postgresService.query("UPDATE lib_loans SET due_on = $2 WHERE id = $1", [self.id, shift(today(), 1)]);
  assert.ok((await runLibraryJobs(ctx.institution)).messages >= 1);
  const { rows } = await postgresService.query("SELECT reminded FROM lib_loans WHERE id = $1", [self.id]);
  assert.strictEqual(rows[0].reminded, "SOON");
  assert.strictEqual((await runLibraryJobs(ctx.institution)).messages, 0, "not twice");
}));

test("digital library: uploads, licensed e-book lending, audiences, download control, repository review, embargo, public access and OAI-PMH", live(async () => {
  const { ctx, s1, s2, studentIs, me, teach } = await school();
  const upload = async (role = "ADMIN", body = PDF, name = "book.pdf") => raw(ctx, "POST", role === "STUDENT" ? "/portal/library/files" : "/library/files", { body, role, name });
  assert.strictEqual((await upload("ADMIN", Buffer.from("MZ\x90\x00 not allowed"), "virus.exe")).status, 400);
  const file = ok(await upload());
  assert.deepStrictEqual([file.format, file.sizeBytes], ["PDF", PDF.length]);

  // An e-book with one licensed copy: one reader at a time.
  const ebook = ok(await ctx.call("POST", "/library/digital", { collection: "EBOOK", itemType: "TEXTBOOK", title: "Biology for Class 9", authors: "NCTB", lending: "LIMITED", copiesLicensed: 1, fileId: file.fileId }));
  assert.strictEqual(ebook.status, "PUBLISHED");
  assert.strictEqual((await ctx.call("POST", "/library/digital", { collection: "EBOOK", itemType: "BOOK", title: "Again", fileId: file.fileId })).status, 400, "an upload is used once");

  let item = ok(await me("GET", `/portal/library/digital/${ebook.id}`), 200);
  assert.deepStrictEqual([item.access.canOpen, item.access.needsLoan, item.access.copiesFree], [false, true, 1]);
  assert.strictEqual((await raw(ctx, "GET", `/portal/library/digital/${ebook.id}/file`, { role: "STUDENT" })).status, 403);
  item = ok(await me("POST", `/portal/library/digital/${ebook.id}/borrow`, {}), 200);
  assert.ok(item.access.canOpen && item.access.myLoanExpiresAt);
  const read = await raw(ctx, "GET", `/portal/library/digital/${ebook.id}/file`, { role: "STUDENT" });
  assert.deepStrictEqual([read.status, read.type, read.buffer.equals(PDF)], [200, "application/pdf", true]);
  await studentIs(s2);
  assert.strictEqual((await me("POST", `/portal/library/digital/${ebook.id}/borrow`, {})).status, 409, "the one licensed copy is out");
  await studentIs(s1);
  ok(await me("POST", `/portal/library/digital/${ebook.id}/return`, {}), 200);
  await studentIs(s2);
  ok(await me("POST", `/portal/library/digital/${ebook.id}/borrow`, {}), 200);

  // Staff-only items are hidden from students; read-online items cannot be downloaded.
  ok(await ctx.call("POST", "/library/digital", { collection: "EBOOK", itemType: "REFERENCE", title: "Teachers' Guide", audience: "STAFF", fileId: (ok(await upload())).fileId }));
  const online = ok(await ctx.call("POST", "/library/digital", { collection: "EBOOK", itemType: "BOOK", title: "Read Online Only", allowDownload: false, fileId: (ok(await upload())).fileId }));
  const titles = ok(await me("GET", "/portal/library/digital?collection=EBOOK"), 200).map((i) => i.title).sort();
  assert.deepStrictEqual(titles, ["Biology for Class 9", "Read Online Only"]);
  assert.strictEqual((await raw(ctx, "GET", `/portal/library/digital/${online.id}/file?download=1`, { role: "STUDENT" })).status, 403);
  const inline = await raw(ctx, "GET", `/portal/library/digital/${online.id}/file`, { role: "STUDENT" });
  assert.ok(inline.status === 200 && inline.disposition.startsWith("inline"));

  // A teacher (no digital-library permission) submits a paper; it waits for the library.
  const paper = ok(await teach("POST", "/library/digital", { collection: "REPOSITORY", itemType: "RESEARCH_PAPER", title: "Rice Yield and Rainfall", authors: "Rafiq Ahmed",
    abstract: "We study how monsoon rainfall shapes rice yield in Bangladesh.", keywords: "rice, rainfall", fileId: (ok(await upload("TEACHER"))).fileId }));
  assert.strictEqual(paper.status, "SUBMITTED");
  assert.strictEqual((await teach("POST", `/library/digital/${paper.id}/review`, { decision: "PUBLISH" })).status, 403);
  assert.ok(!ok(await me("GET", "/portal/library/digital?collection=REPOSITORY"), 200).some((i) => i.id === paper.id), "not visible before review");

  // A student submits a thesis from the portal; it is sent back, corrected and published openly.
  const thesisFile = ok(await upload("STUDENT", PDF, "thesis.pdf"));
  const thesis = ok(await me("POST", "/portal/library/digital", { collection: "EBOOK", itemType: "THESIS", title: "Photosynthesis in Saline Soil", authors: "Mitu Akter",
    supervisor: "Rafiq Ahmed", abstract: "Salt stress lowers photosynthesis in coastal rice.", keywords: "salinity; photosynthesis", publishedYear: 2026, fileId: thesisFile.fileId }));
  assert.deepStrictEqual([thesis.collection, thesis.status], ["REPOSITORY", "SUBMITTED"], "students submit to the repository only");
  assert.strictEqual((await ctx.call("POST", `/library/digital/${thesis.id}/review`, { decision: "REJECT" })).status, 400, "a reason is needed");
  ok(await ctx.call("POST", `/library/digital/${thesis.id}/review`, { decision: "REJECT", note: "Add the approval page." }), 200);
  let mineNow = ok(await me("GET", `/portal/library/digital/${thesis.id}`), 200);
  assert.deepStrictEqual([mineNow.status, mineNow.reviewNote], ["REJECTED", "Add the approval page."]);
  mineNow = ok(await me("PUT", `/portal/library/digital/${thesis.id}`, { fileId: (ok(await upload("STUDENT", PDF, "thesis-v2.pdf"))).fileId }), 200);
  assert.deepStrictEqual([mineNow.status, mineNow.fileName], ["SUBMITTED", "thesis-v2.pdf"]);
  ok(await ctx.call("PUT", `/library/digital/${thesis.id}`, { audience: "PUBLIC", licence: "CC BY 4.0" }), 200);
  ok(await ctx.call("POST", `/library/digital/${thesis.id}/review`, { decision: "PUBLISH" }), 200);
  assert.strictEqual((await me("PUT", `/portal/library/digital/${thesis.id}`, { title: "Changed" })).status, 409, "published items are the library's");

  // Search reaches the abstract and keywords.
  await studentIs(s1);
  const found = ok(await me("GET", "/portal/library/digital?search=salinity"), 200);
  assert.deepStrictEqual(found.map((i) => i.id), [thesis.id]);

  // An embargoed public item shows its record but not its file.
  const later = ok(await ctx.call("POST", "/library/digital", { collection: "REPOSITORY", itemType: "THESIS", title: "Embargoed Patent Work", authors: "A. Rahman", audience: "PUBLIC",
    embargoUntil: shift(today(), 30), fileId: (ok(await upload())).fileId }));

  // Open access: no sign-in, public items only.
  const code = ctx.institution;
  const pub = ok(await raw(ctx, "GET", `/public/library/${code}/items`, { auth: false }), 200);
  assert.deepStrictEqual(pub.items.map((i) => i.title).sort(), ["Embargoed Patent Work", "Photosynthesis in Saline Soil"]);
  const openFile = await raw(ctx, "GET", `/public/library/${code}/items/${thesis.id}/file`, { auth: false });
  assert.deepStrictEqual([openFile.status, openFile.buffer.equals(PDF)], [200, true]);
  assert.strictEqual((await raw(ctx, "GET", `/public/library/${code}/items/${later.id}/file`, { auth: false })).status, 403, "embargoed");
  assert.strictEqual((await raw(ctx, "GET", `/public/library/${code}/items/${ebook.id}`, { auth: false })).status, 404, "members-only");

  // OAI-PMH for harvesters.
  const oai = async (q) => (await raw(ctx, "GET", `/public/library/${code}/oai?${q}`, { auth: false })).buffer.toString();
  assert.ok((await oai("verb=Identify")).includes("<repositoryName>"));
  const records = await oai("verb=ListRecords&metadataPrefix=oai_dc");
  assert.ok(records.includes("<dc:title>Photosynthesis in Saline Soil</dc:title>") && records.includes("<dc:creator>Mitu Akter</dc:creator>")
    && records.includes("<dc:subject>salinity</dc:subject>") && records.includes("<dc:rights>CC BY 4.0</dc:rights>"));
  assert.ok(!records.includes("Biology for Class 9"), "members-only items are not harvested");
  const id = `oai:cerims:${code.toLowerCase()}:${thesis.id}`;
  assert.ok((await oai(`verb=GetRecord&metadataPrefix=oai_dc&identifier=${encodeURIComponent(id)}`)).includes("<dc:contributor>Rafiq Ahmed</dc:contributor>"));
  assert.ok((await oai("verb=ListRecords")).includes('code="badArgument"'));
  assert.ok((await oai("verb=Nope")).includes('code="badVerb"'));

  const reports = ok(await ctx.call("GET", "/library/reports"), 200);
  assert.ok(reports.topDigital.some((row) => row.itemId === ebook.id));
  const ebookRow = reports.digital.find((row) => row.collection === "EBOOK" && row.status === "PUBLISHED");
  assert.strictEqual(ebookRow.items, 3);
}));

test("library stock check: shelves are scanned, unseen copies go missing, a missing copy that turns up goes back into use", live(async () => {
  const { ctx, teach } = await school();
  const book = ok(await ctx.call("POST", "/library/books", { title: "Discrete Mathematics", totalCopies: 3, shelf: "B2" }));
  ok(await ctx.call("POST", "/library/books", { title: "Elsewhere", totalCopies: 1, shelf: "C9" }));
  const copies = ok(await ctx.call("GET", `/library/books/${book.id}`), 200).copies;
  assert.strictEqual((await teach("POST", "/library/stock-checks", { shelf: "B2" })).status, 403);
  await ensureUser("LIBRARIAN", ctx.institution);
  const librarian = (m, p, b) => ctx.call(m, p, b, "LIBRARIAN");
  const check = ok(await librarian("POST", "/library/stock-checks", { title: "Shelf B2 count", shelf: "B2" }));
  assert.strictEqual((await librarian("POST", "/library/stock-checks", {})).status, 409, "one open check at a time");
  ok(await librarian("POST", `/library/stock-checks/${check.id}/scan`, { code: copies[0].accessionNo, source: "RFID" }), 200);
  ok(await librarian("POST", `/library/stock-checks/${check.id}/scan`, { code: copies[1].accessionNo }), 200);
  ok(await librarian("POST", `/library/stock-checks/${check.id}/scan`, { code: copies[1].accessionNo }), 200);
  assert.strictEqual(ok(await librarian("POST", `/library/stock-checks/${check.id}/scan`, { code: "ZZZ" }), 200).result, "UNKNOWN");
  const progress = ok(await librarian("GET", `/library/stock-checks/${check.id}`), 200);
  assert.deepStrictEqual([progress.expected, progress.seen, progress.unseen.map((c) => c.id)], [3, 2, [copies[2].id]]);
  const closed = ok(await librarian("POST", `/library/stock-checks/${check.id}/close`, { markMissing: true }), 200);
  assert.deepStrictEqual(closed.result, { expected: 3, seen: 2, unseen: 1, markedMissing: 1 });
  assert.strictEqual(ok(await ctx.call("GET", `/library/books/${book.id}`), 200).available, 2);

  const next = ok(await librarian("POST", "/library/stock-checks", { title: "Recount" }));
  const turnedUp = ok(await librarian("POST", `/library/stock-checks/${next.id}/scan`, { code: copies[2].accessionNo }), 200);
  assert.ok(turnedUp.result === "ALERT" && /back in use/.test(turnedUp.message));
  assert.strictEqual(ok(await ctx.call("GET", `/library/books/${book.id}`), 200).available, 3);
  assert.strictEqual((await librarian("POST", `/library/stock-checks/${check.id}/scan`, { code: copies[0].accessionNo })).status, 409, "closed");
}));

test("library import, demand and suggestions: rows become titles or more copies, waiting readers ask for more copies, readers get suggestions", live(async () => {
  const { ctx, s1, s2, s3, studentIs, me } = await school();
  const result = ok(await ctx.call("POST", "/library/books/import", { rows: [
    { title: "Clean Code", author: "Robert Martin", isbn: "9780132350884", totalCopies: 2, category: "Programming" },
    { title: "Clean Code (again)", isbn: "978-0132350884", totalCopies: 1 },
    { title: "", totalCopies: 1 },
    { title: "Refactoring", isbn: "123", totalCopies: 1 },
  ] }), 200);
  assert.deepStrictEqual([result.created, result.copiesAdded, result.failed.map((f) => f.row)], [1, 1, [3, 4]]);
  const [clean] = ok(await ctx.call("GET", "/library/books?search=clean"), 200);
  assert.strictEqual(clean.totalCopies, 3);

  // Arif reads Clean Code and Patterns; Mitu reads Clean Code, so Patterns is suggested to her.
  const patterns = ok(await ctx.call("POST", "/library/books", { title: "Design Patterns", totalCopies: 1 }));
  const a1 = ok(await ctx.call("POST", "/library/loans", { bookId: clean.id, borrowerType: "STUDENT", borrower: s1.studentNo }));
  ok(await ctx.call("POST", "/library/loans", { bookId: patterns.id, borrowerType: "STUDENT", borrower: s1.studentNo }));
  ok(await ctx.call("POST", `/library/loans/${a1.id}/return`, {}), 200);
  ok(await ctx.call("POST", "/library/loans", { bookId: clean.id, borrowerType: "STUDENT", borrower: s2.studentNo }));
  await studentIs(s2);
  const suggested = ok(await me("GET", "/portal/library/recommendations"), 200);
  assert.strictEqual(suggested[0].bookId, patterns.id);
  assert.ok(!suggested.some((row) => row.bookId === clean.id), "not what she already read");
  assert.ok(ok(await ctx.call("GET", `/library/books/${clean.id}`), 200).alsoBorrowed.some((row) => row.bookId === patterns.id));

  // Two readers wait for the single copy of Design Patterns: buy two more.
  ok(await ctx.call("POST", "/library/holds", { bookId: patterns.id, borrowerType: "STUDENT", borrower: s2.studentNo }));
  await studentIs(s3);
  ok(await me("POST", "/portal/library/holds", { bookId: patterns.id }));
  const reports = ok(await ctx.call("GET", "/library/reports"), 200);
  const buy = reports.buyMore.find((row) => row.bookId === patterns.id);
  assert.deepStrictEqual([buy.waiting, buy.buy], [2, 2]);
  assert.strictEqual(reports.monthly.length, 12);
  assert.strictEqual(reports.monthly[11].issued, 3);
  assert.strictEqual(reports.readers.studentsActive, 2);

  // Adding copies serves the queue at once.
  const added = ok(await ctx.call("POST", `/library/books/${patterns.id}/copies`, { count: 2, price: 900, source: "DONATION" }));
  assert.strictEqual(added.accessionNumbers.length, 2);
  const holds = ok(await ctx.call("GET", `/library/holds?bookId=${patterns.id}`), 200);
  assert.deepStrictEqual(holds.map((h) => h.status), ["READY", "READY"]);
}));

test("platform library: public e-books across institutions, shared catalogues, the shelf, ratings and reviews with moderation, reading now", live(async () => {
  const a = await school();
  const b = await school();
  const nameOf = async (ctx) => (await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [ctx.institution])).rows[0].name;
  const [aName, bName] = [await nameOf(a.ctx), await nameOf(b.ctx)];
  const upload = async () => ok(await raw(a.ctx, "POST", "/library/files", { body: PDF, name: "e.pdf" })).fileId;
  const open = ok(await a.ctx.call("POST", "/library/digital", { collection: "EBOOK", itemType: "TEXTBOOK", title: "Open Physics", authors: "A. Karim", audience: "PUBLIC", fileId: await upload() }));
  const members = ok(await a.ctx.call("POST", "/library/digital", { collection: "EBOOK", itemType: "BOOK", title: "Members Chemistry", audience: "MEMBERS", fileId: await upload() }));
  const licensed = ok(await a.ctx.call("POST", "/library/digital", { collection: "EBOOK", itemType: "BOOK", title: "Licensed Maths", audience: "PUBLIC", lending: "LIMITED", copiesLicensed: 2, fileId: await upload() }));
  const anon = (method, path, body) => fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) })
    .then(async (res) => { const json = await res.json(); return { status: res.status, data: json.data, error: json.error }; });

  // The platform list: public items of every institution, with who holds them; members-only stays home.
  const listed = ok(await anon("GET", `/public/library/platform/items?institution=${a.ctx.institution}`), 200);
  assert.deepStrictEqual(listed.items.map((i) => i.title).sort(), ["Licensed Maths", "Open Physics"]);
  assert.strictEqual(listed.items[0].owner.name, aName);
  assert.ok(ok(await anon("GET", "/public/library/platform/institutions"), 200).some((i) => i.code === a.ctx.institution && i.items === 2));
  assert.strictEqual((await anon("GET", `/public/library/${a.ctx.institution}/items/${open.id}`)).data.item.reviewedBy, undefined, "no staff email in public");

  // A student of school B reads school A's public e-book, as themselves.
  assert.strictEqual((await b.me("GET", `/portal/library/engagement/DIGITAL/${members.id}`)).status, 404, "members-only is not theirs");
  let view = ok(await b.me("GET", `/portal/library/engagement/DIGITAL/${open.id}`), 200);
  assert.deepStrictEqual([view.owner.name, view.visibility, view.fromMyInstitution, view.can.save, view.can.review, view.item.access.canOpen], [aName, "PUBLIC", false, true, true, true]);
  const read = await raw(b.ctx, "GET", `/portal/library/engagement/DIGITAL/${open.id}/file`, { role: "STUDENT" });
  assert.deepStrictEqual([read.status, read.buffer.equals(PDF)], [200, true]);
  view = ok(await b.me("GET", `/portal/library/engagement/DIGITAL/${licensed.id}`), 200);
  assert.ok(!view.item.access.canOpen && view.item.access.reason.includes(aName), "licensed copies are the owner's members'");

  // Reading now: anyone with the e-book open checks in; leaving or going quiet stops counting.
  assert.strictEqual(ok(await anon("POST", `/public/library/engagement/DIGITAL/${open.id}/ping`, { session: "anon-session-1" }), 200).readingNow, 1);
  assert.strictEqual(ok(await b.me("POST", `/portal/library/engagement/DIGITAL/${open.id}/ping`, { session: "student-b-1" }), 200).readingNow, 2);
  assert.strictEqual((await anon("POST", `/public/library/engagement/DIGITAL/${members.id}/ping`, { session: "anon-session-2" })).status, 404);
  assert.strictEqual((await anon("POST", `/public/library/engagement/DIGITAL/${open.id}/ping`, { session: "x" })).status, 400);
  await postgresService.query("UPDATE lib_reading_sessions SET last_seen = NOW() - INTERVAL '5 minutes' WHERE session = 'anon-session-1'");
  assert.strictEqual(ok(await b.me("POST", `/portal/library/engagement/DIGITAL/${open.id}/ping`, { session: "student-b-1", leaving: true }), 200).readingNow, 0);

  // Saving and rating. B's student opened it, so their review is from a verified reader.
  ok(await b.me("PUT", `/portal/library/engagement/DIGITAL/${open.id}/save`), 200);
  ok(await b.me("PUT", `/portal/library/engagement/DIGITAL/${open.id}/save`), 200);
  ok(await a.me("PUT", `/portal/library/engagement/DIGITAL/${open.id}/save`), 200);
  assert.strictEqual((await anon("PUT", `/public/library/engagement/DIGITAL/${open.id}/save`)).status, 401, "no saving without signing in");
  assert.strictEqual((await b.me("PUT", `/portal/library/engagement/DIGITAL/${open.id}/review`, { rating: 6 })).status, 400);
  ok(await b.me("PUT", `/portal/library/engagement/DIGITAL/${open.id}/review`, { rating: 4, body: "Clear diagrams." }), 200);
  view = ok(await a.me("PUT", `/portal/library/engagement/DIGITAL/${open.id}/review`, { rating: 5 }), 200);
  assert.deepStrictEqual([view.stats.rating.average, view.stats.rating.count, view.stats.rating.breakdown[4], view.stats.saves, view.stats.readers], [4.5, 2, 1, 2, 1]);
  const fromB = view.reviews.find((r) => !r.mine);
  assert.deepStrictEqual([fromB.author, fromB.authorLabel, fromB.verified], ["Arif Hasan", `Student · ${bName}`, true], "signed-in readers see reviewers' names and institutions");
  assert.strictEqual(view.mine.review.verified, false, "A's student never opened it");

  // The owning library sees who saved it: its own members by name, others as a count.
  const staffView = ok(await a.ctx.call("GET", `/library/engagement/DIGITAL/${open.id}`), 200);
  assert.deepStrictEqual(staffView.savers.members.map((s) => [s.name, s.institution]), [["Arif Hasan", aName]]);
  assert.deepStrictEqual(staffView.savers.others.map((s) => [s.name, s.institution]), [["Arif Hasan", bName]], "savers from other institutions by name too");
  assert.strictEqual(staffView.reviews.find((r) => r.authorLabel.startsWith("Student") && r.author === "Arif Hasan").rating, 5);
  assert.strictEqual(ok(await b.ctx.call("GET", `/library/engagement/DIGITAL/${open.id}`), 200).savers, undefined, "another library sees no savers");
  const publicView = ok(await anon("GET", `/public/library/engagement/DIGITAL/${open.id}`), 200);
  assert.ok(publicView.reviews.every((r) => r.author === null) && !publicView.can.save && publicView.savers === undefined);

  // Moderation: hiding needs a reason, the reviewer sees why, and the rating no longer counts it.
  const bReview = staffView.reviews.find((r) => r.authorLabel.endsWith(bName));
  assert.strictEqual((await a.ctx.call("POST", `/library/reviews/${bReview.id}/moderate`, { status: "HIDDEN" })).status, 400);
  assert.strictEqual((await b.ctx.call("POST", `/library/reviews/${bReview.id}/moderate`, { status: "HIDDEN", reason: "x" })).status, 404, "only the owning library");
  ok(await a.ctx.call("POST", `/library/reviews/${bReview.id}/moderate`, { status: "HIDDEN", reason: "Off topic" }), 200);
  view = ok(await b.me("GET", `/portal/library/engagement/DIGITAL/${open.id}`), 200);
  assert.deepStrictEqual([view.stats.rating.average, view.mine.review.status, view.mine.review.hiddenReason, view.mine.review.author], [5, "HIDDEN", "Off topic", "Arif Hasan"]);
  assert.strictEqual(ok(await anon("GET", `/public/library/engagement/DIGITAL/${open.id}`), 200).reviews.length, 1);
  assert.strictEqual(ok(await a.ctx.call("GET", "/library/reviews?status=HIDDEN"), 200).length, 1);
  view = ok(await b.me("PUT", `/portal/library/engagement/DIGITAL/${open.id}/review`, { rating: 3, body: "Rewritten." }), 200);
  assert.deepStrictEqual([view.mine.review.status, view.stats.rating.average], ["VISIBLE", 4], "a rewritten review is shown again");

  // Printed books are on the platform only if the institution shares its catalogue.
  const book = ok(await a.ctx.call("POST", "/library/books", { title: "Shared Atlas", author: "Rand", totalCopies: 2 }));
  assert.strictEqual(ok(await b.me("GET", `/portal/library/platform/books?institution=${a.ctx.institution}`), 200).books.length, 0);
  assert.strictEqual((await b.me("GET", `/portal/library/engagement/BOOK/${book.id}`)).status, 404);
  ok(await a.ctx.call("PUT", "/library/settings", { shareCatalogue: true }), 200);
  assert.strictEqual((await anon("GET", `/public/library/platform/books?institution=${a.ctx.institution}`)).status, 401, "printed books need signing in");
  assert.strictEqual((await anon("GET", `/public/library/engagement/BOOK/${book.id}`)).status, 401);
  const books = ok(await b.me("GET", `/portal/library/platform/books?institution=${a.ctx.institution}&search=atlas`), 200).books;
  assert.deepStrictEqual(books.map((x) => [x.title, x.available, x.owner.name]), [["Shared Atlas", 2, aName]]);
  view = ok(await b.me("GET", `/portal/library/engagement/BOOK/${book.id}`), 200);
  assert.deepStrictEqual([view.visibility, view.can.save, view.can.review, view.item.available], ["SHARED_CATALOGUE", true, false, 2]);
  ok(await b.me("PUT", `/portal/library/engagement/BOOK/${book.id}/save`), 200);
  assert.strictEqual((await b.me("PUT", `/portal/library/engagement/BOOK/${book.id}/review`, { rating: 5 })).status, 403, "printed books are rated by their own members");
  ok(await a.ctx.call("POST", "/library/loans", { bookId: book.id, borrowerType: "STUDENT", borrower: a.s1.studentNo }));
  view = ok(await a.me("PUT", `/portal/library/engagement/BOOK/${book.id}/review`, { rating: 5, body: "Great maps." }), 200);
  assert.deepStrictEqual([view.mine.review.verified, view.stats.borrowedNow, view.stats.timesBorrowed, view.mine.review.author], [true, 1, 1, "Arif Hasan"]);

  // The shelf: everything saved, wherever it is held; a withdrawn item drops off.
  let shelf = ok(await b.me("GET", "/portal/library/shelf"), 200);
  assert.deepStrictEqual(shelf.map((s) => [s.kind, s.title, s.owner.name, s.fromMyInstitution]).sort(),
    [["BOOK", "Shared Atlas", aName, false], ["DIGITAL", "Open Physics", aName, false]]);
  ok(await a.ctx.call("POST", `/library/digital/${open.id}/review`, { decision: "WITHDRAW" }), 200);
  shelf = ok(await b.me("GET", "/portal/library/shelf"), 200);
  assert.deepStrictEqual(shelf.map((s) => s.title), ["Shared Atlas"]);
  assert.strictEqual((await b.me("GET", `/portal/library/engagement/DIGITAL/${open.id}`)).status, 404);
  ok(await b.me("DELETE", `/portal/library/engagement/BOOK/${book.id}/save`), 200);
  assert.strictEqual(ok(await b.me("GET", "/portal/library/shelf"), 200).length, 0);

  // A teacher has a shelf too, and sorting by rating puts rated titles first.
  ok(await a.teach("PUT", `/library/engagement/DIGITAL/${licensed.id}/save`), 200);
  assert.deepStrictEqual(ok(await a.teach("GET", "/library/shelf"), 200).map((s) => s.title), ["Licensed Maths"]);
  ok(await a.me("PUT", `/portal/library/engagement/DIGITAL/${licensed.id}/review`, { rating: 2 }), 200);
  const rated = ok(await anon("GET", `/public/library/platform/items?institution=${a.ctx.institution}&sort=RATED`), 200).items;
  assert.deepStrictEqual(rated.map((i) => [i.title, i.rating.average, i.stats.saves]), [["Licensed Maths", 2, 1]]);
}));

test("printed book details: type, how many copies, room/shelf/locker, up to five pictures, and only for signed-in readers", live(async () => {
  const a = await school();
  const b = await school();
  const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("cover picture")]);
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("index page")]);
  assert.strictEqual((await a.ctx.call("POST", "/library/books", { title: "Bad", bookType: "COMIC" })).status, 400);
  const book = ok(await a.ctx.call("POST", "/library/books", { title: "Higher Mathematics", author: "S. Rahman", category: "Mathematics", bookType: "textbook",
    totalCopies: 4, room: "Reading Room 2", shelf: "B-3", locker: "L-12" }));
  assert.deepStrictEqual([book.bookType, book.totalCopies, book.room, book.shelf, book.locker, book.imageCount], ["TEXTBOOK", 4, "Reading Room 2", "B-3", "L-12", 0]);

  // Pictures: the first is the cover; a non-picture is refused; five at most.
  const add = (body, kind = "", role = "ADMIN") => raw(a.ctx, "POST", `/library/books/${book.id}/images${kind ? `?kind=${kind}` : ""}`, { body, role, name: "p.jpg" });
  assert.strictEqual((await add(PDF)).status, 400, "a PDF is not a picture");
  let images = ok(await add(JPG));
  assert.deepStrictEqual(images.map((i) => i.kind), ["COVER"]);
  images = ok(await add(PNG, "CONTENTS"));
  ok(await add(PNG, "CONTENTS"));
  ok(await add(JPG, "BACK_COVER"));
  images = ok(await add(JPG, "COVER"));
  assert.strictEqual(images.length, 5);
  assert.strictEqual(images.filter((i) => i.kind === "COVER").length, 1, "one cover only; the old one became other");
  assert.strictEqual((await add(JPG)).status, 409, "at most five");
  const contents = images.find((i) => i.kind === "CONTENTS");
  ok(await a.ctx.call("PUT", `/library/books/${book.id}/images/${contents.id}`, { caption: "Index, page 1" }), 200);
  images = ok(await a.ctx.call("DELETE", `/library/books/${book.id}/images/${images.find((i) => i.kind === "BACK_COVER").id}`), 200);
  assert.strictEqual(images.length, 4);
  const detail = ok(await a.ctx.call("GET", `/library/books/${book.id}`), 200);
  assert.deepStrictEqual([detail.images.length, detail.images[0].kind, detail.coverImageId, detail.images.find((i) => i.id === contents.id).caption],
    [4, "COVER", detail.images[0].id, "Index, page 1"]);

  // Staff and the institution's students see the pictures and where the book is kept.
  const pic = await raw(a.ctx, "GET", `/library/engagement/BOOK/${book.id}/images/${contents.id}`);
  assert.deepStrictEqual([pic.status, pic.type, pic.buffer.equals(PNG)], [200, "image/png", true]);
  assert.strictEqual((await raw(a.ctx, "GET", `/portal/library/engagement/BOOK/${book.id}/images/${contents.id}`, { role: "STUDENT" })).status, 200);
  const seen = ok(await a.me("GET", `/portal/library/engagement/BOOK/${book.id}`), 200);
  assert.deepStrictEqual([seen.item.bookType, seen.item.room, seen.item.shelf, seen.item.locker, seen.item.images.length], ["TEXTBOOK", "Reading Room 2", "B-3", "L-12", 4]);
  const row = ok(await a.me("GET", "/portal/library/catalogue?bookType=TEXTBOOK"), 200);
  assert.deepStrictEqual(row.map((r) => [r.title, r.locker, Boolean(r.coverImageId)]), [["Higher Mathematics", "L-12", true]]);
  assert.strictEqual(ok(await a.ctx.call("GET", "/library/books?bookType=FICTION"), 200).length, 0);

  // Nobody without signing in; another institution only if the catalogue is shared.
  assert.strictEqual((await raw(a.ctx, "GET", `/public/library/engagement/BOOK/${book.id}`, { auth: false })).status, 401);
  assert.strictEqual((await raw(a.ctx, "GET", `/library/engagement/BOOK/${book.id}/images/${contents.id}`, { auth: false })).status, 401);
  assert.strictEqual((await raw(b.ctx, "GET", `/portal/library/engagement/BOOK/${book.id}/images/${contents.id}`, { role: "STUDENT" })).status, 404);
  ok(await a.ctx.call("PUT", "/library/settings", { shareCatalogue: true }), 200);
  assert.strictEqual((await raw(b.ctx, "GET", `/portal/library/engagement/BOOK/${book.id}/images/${contents.id}`, { role: "STUDENT" })).status, 200);
  const shared = ok(await b.me("GET", `/portal/library/platform/books?institution=${a.ctx.institution}&bookType=TEXTBOOK`), 200).books;
  assert.deepStrictEqual(shared.map((x) => [x.title, x.copies, x.locker, Boolean(x.coverImageId)]), [["Higher Mathematics", 4, "L-12", true]]);
  assert.strictEqual((await raw(b.ctx, "POST", `/library/books/${book.id}/images`, { body: PNG, name: "p.png" })).status, 404, "only the owning library adds pictures");

  // One locker holds many titles; "l-12 " is the same locker as "L-12".
  const second = ok(await a.ctx.call("POST", "/library/books", { title: "Physics Part 1", bookType: "TEXTBOOK", totalCopies: 2, room: "Reading Room 2", shelf: "b-3 ", locker: " l-12" }));
  assert.deepStrictEqual([second.shelf, second.locker], ["B-3", "L-12"]);
  const inLocker = ok(await a.ctx.call("GET", "/library/books?room=Reading%20Room%202&shelf=B-3&locker=l-12"), 200);
  assert.deepStrictEqual(inLocker.map((x) => x.title), ["Higher Mathematics", "Physics Part 1"]);
  assert.strictEqual(ok(await a.ctx.call("GET", "/library/books?search=L-12"), 200).length, 2, "a locker number finds what is in it");
  const places = ok(await a.ctx.call("GET", "/library/locations"), 200);
  assert.deepStrictEqual(places.find((p) => p.locker === "L-12"), { room: "Reading Room 2", shelf: "B-3", locker: "L-12", titles: 2, copies: 6, available: 6 });

  // A spreadsheet can carry the type and the place.
  const imported = ok(await a.ctx.call("POST", "/library/books/import", { rows: [
    { title: "Gitanjali", bookType: "non-fiction", room: "Main Hall", shelf: "C-1", locker: "7", totalCopies: 2 },
    { title: "Wrong Type", bookType: "spaceship" },
  ] }), 200);
  assert.deepStrictEqual([imported.created, imported.failed.map((f) => f.title)], [1, ["Wrong Type"]]);
  const gitanjali = ok(await a.ctx.call("GET", "/library/books?search=Gitanjali"), 200)[0];
  assert.deepStrictEqual([gitanjali.bookType, gitanjali.room, gitanjali.locker, gitanjali.totalCopies], ["NON_FICTION", "Main Hall", "7", 2]);
  assert.strictEqual(ok(await a.ctx.call("GET", "/library/locations"), 200).find((p) => p.locker === "7").titles, 1);
}));

test("library tickets: an order waits, the returned copy is allocated with a ticket for 2 days, the desk hands it over and takes it back by ticket, late means a fine, uncollected lapses", live(async () => {
  const { ctx, s1, s2, s3, studentIs, me } = await school();
  assert.strictEqual(ok(await ctx.call("GET", "/library/settings"), 200).holdDays, 2, "two days to collect by default");
  const book = ok(await ctx.call("POST", "/library/books", { title: "Clean Architecture", totalCopies: 1, room: "Main Hall", shelf: "A-2", locker: "L-5" }));

  // Rina has the only copy; every loan has a ticket.
  const first = ok(await ctx.call("POST", "/library/loans", { bookId: book.id, borrowerType: "STUDENT", borrower: s1.studentNo }));
  assert.match(first.ticketNo, /^TK-[A-HJ-NP-Z2-9]{6}$/);
  assert.strictEqual(ok(await ctx.call("GET", `/library/loans?search=${first.ticketNo.toLowerCase()}`), 200).length, 1, "a ticket finds its loan");

  // Mitu orders it from the portal: none on the shelf, so she waits, with an expected date.
  await studentIs(s2);
  const order = ok(await me("POST", "/portal/library/holds", { bookId: book.id }));
  assert.deepStrictEqual([order.status, order.position, order.ticketNo], ["WAITING", 1, null], "no ticket until a copy is allocated");
  let mine = ok(await me("GET", "/portal/library/overview"), 200);
  assert.strictEqual(mine.holds[0].expectedBy, first.dueOn);

  // Rina returns it with her ticket: the copy is allocated to Mitu with a new ticket, kept 2 days.
  let ticket = ok(await ctx.call("GET", `/library/tickets/${first.ticketNo}`), 200);
  assert.deepStrictEqual([ticket.stage, ticket.book.locker, ticket.member.no], ["RETURN", "L-5", s1.studentNo]);
  const back = ok(await ctx.call("POST", `/library/tickets/${first.ticketNo}/return`, {}), 200);
  assert.deepStrictEqual([back.stage, back.setAside.borrowerNo], ["RETURNED", s2.studentNo]);
  const allocated = back.setAside.ticketNo;
  assert.ok(allocated && allocated !== first.ticketNo);
  assert.strictEqual(ok(await ctx.call("GET", `/library/books/${book.id}`), 200).available, 0, "an allocated copy is not on the shelf for others");
  mine = ok(await me("GET", "/portal/library/overview"), 200);
  const ready = mine.holds[0];
  assert.deepStrictEqual([ready.status, ready.ticketNo, ready.readyUntil, ready.daysLeft], ["READY", allocated, shift(today(), 2), 2]);
  assert.ok(ready.ticketQr.startsWith("<svg"), "the ticket as a QR code for the desk");
  assert.strictEqual((await runLibraryJobs(ctx.institution)).messages >= 1, true);
  assert.strictEqual((await postgresService.query("SELECT notified FROM lib_holds WHERE id = $1", [order.id])).rows[0].notified, true, "told once");

  // At the desk: the ticket shows what to fetch and from where; another reader's card is refused.
  ticket = ok(await ctx.call("GET", `/library/tickets/${allocated.toLowerCase()}`), 200);
  assert.deepStrictEqual([ticket.stage, ticket.book.room, ticket.book.shelf, ticket.book.locker, ticket.member.no], ["COLLECT", "Main Hall", "A-2", "L-5", s2.studentNo]);
  const wrong = ok(await ctx.call("POST", "/library/scan", { code: allocated, action: "ISSUE", borrowerType: "STUDENT", borrower: s3.studentNo }), 200);
  assert.ok(wrong.result === "REFUSED" && wrong.message.includes(s2.studentNo));
  const handed = ok(await ctx.call("POST", "/library/scan", { code: allocated, action: "ISSUE", borrowerType: "STUDENT", borrower: s2.studentNo }), 200);
  assert.deepStrictEqual([handed.result, handed.loan.ticketNo, handed.loan.borrowerNo], ["OK", allocated, s2.studentNo], "the loan keeps the ticket");
  assert.strictEqual((await ctx.call("POST", `/library/tickets/${allocated}/collect`, {})).status, 409, "collected once");
  mine = ok(await me("GET", "/portal/library/overview"), 200);
  const out = mine.loans.find((loan) => !loan.returnedOn);
  assert.deepStrictEqual([out.ticketNo, out.daysLeft, Boolean(out.ticketQr)], [allocated, 14, true]);

  // Back three days late, by ticket: the fine is there.
  ok(await ctx.call("PUT", "/library/settings", { finePerDay: 5 }), 200);
  await postgresService.query("UPDATE lib_loans SET issued_on = $2, due_on = $3 WHERE ticket_no = $1", [allocated, shift(today(), -17), shift(today(), -3)]);
  const late = ok(await ctx.call("POST", "/library/scan", { code: allocated, action: "RETURN" }), 200);
  assert.deepStrictEqual([late.result, late.loan.fineAmount, late.loan.lateDays], ["ALERT", 15, 3]);
  assert.strictEqual(ok(await ctx.call("POST", "/library/scan", { code: allocated, action: "RETURN" }), 200).result, "REFUSED", "returned once");
  mine = ok(await me("GET", "/portal/library/overview"), 200);
  assert.deepStrictEqual([mine.stats.total, mine.stats.lateReturns, mine.stats.onTimeRate], [1, 1, 0]);

  // Rana orders it; it is on the shelf, so it is allocated at once. He never comes: it lapses.
  await studentIs(s3);
  const quick = ok(await me("POST", "/portal/library/holds", { bookId: book.id }));
  assert.ok(quick.status === "READY" && quick.ticketNo);
  await postgresService.query("UPDATE lib_holds SET ready_until = $2 WHERE id = $1", [quick.id, shift(today(), -1)]);
  assert.strictEqual(ok(await ctx.call("GET", `/library/tickets/${quick.ticketNo}`), 200).stage, "EXPIRED");
  assert.strictEqual((await ctx.call("POST", `/library/tickets/${quick.ticketNo}/collect`, {})).status, 409);
  await runLibraryJobs(ctx.institution);
  const lapsed = (await postgresService.query("SELECT status, expiry_notified FROM lib_holds WHERE id = $1", [quick.id])).rows[0];
  assert.deepStrictEqual([lapsed.status, lapsed.expiry_notified], ["EXPIRED", true]);
  assert.strictEqual(ok(await ctx.call("GET", `/library/books/${book.id}`), 200).available, 1, "the copy is back on the shelf");
  mine = ok(await me("GET", "/portal/library/overview"), 200);
  assert.deepStrictEqual([mine.holds.length, mine.lapsed.map((h) => h.ticketNo)], [0, [quick.ticketNo]]);
  assert.strictEqual((await ctx.call("GET", "/library/tickets/NOT-A-TICKET")).status, 400);
  assert.strictEqual((await createClient(() => baseUrl).call("GET", `/library/tickets/${quick.ticketNo}`)).status, 404, "another institution sees nothing");
}));
