"use client";

import { useCallback, useState } from "react";
import { BOOK_TYPES, placeOf, portalLib, saveBlob } from "@/lib/libraryApi";
import { label } from "@/components/erp/QuickForm";
import { BookImage } from "@/components/erp/BookImages";
import ReaderBoard from "@/components/erp/ReaderBoard";
import { DigitalItemForm, DigitalList, LibraryCard, ScanBox } from "@/components/erp/LibraryViews";
import PlatformLibrary, { TitleDetails } from "@/components/erp/PlatformLibrary";
import { ErrorBanner, friendlyError, money, useData } from "@/components/erp/ui";
import { showDate } from "@/lib/dates";

// Module 9 in the portal. A student: books they have (renew online), reservations, the catalogue
// with "reserve", self-checkout by scanning a book's QR label, e-books, the repository and their
// own submissions, suggestions, and the library card. A guardian sees the ward's loans and
// reservations only.
const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";
const small = "rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50";
const tabClass = (on) => `-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${on ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`;

function MyBooks({ data, readOnly, act, setError }) {
  const load = useCallback(() => portalLib.payments(), []);
  const { data: payments } = useData(load);
  const download = (path, name) => saveBlob(path, name).catch((err) => setError(friendlyError(err)));
  return (
    <div className="space-y-4">
      <ReaderBoard loans={data.loans} holds={data.holds} lapsed={data.lapsed} stats={data.stats} maxLoans={data.rules.maxLoans} finesDue={data.finesDue} readOnly={readOnly}
        online={data.online} payments={payments || []}
        onPay={async () => {
          try {
            const { checkoutUrl } = await portalLib.payFines();
            window.location.assign(checkoutUrl);
          } catch (err) {
            setError(friendlyError(err));
          }
        }}
        onReceipt={(loan) => download(portalLib.receipt(loan.id), `return-receipt-${loan.ticketNo || loan.id}.pdf`)}
        onPaymentReceipt={(payment) => download(portalLib.paymentReceipt(payment.id), `fine-receipt-${payment.receiptNo}.pdf`)}
        canRenew={(loan) => data.rules.selfRenew && loan.state !== "OVERDUE" && loan.renewals < data.rules.maxRenewals}
        onRenew={(loan) => act(() => portalLib.renew(loan.id), (l) => `Renewed until ${l.dueOn}.`)}
        onCancel={(hold) => window.confirm(`Cancel your reservation of "${hold.bookTitle}"?`) && act(() => portalLib.cancelHold(hold.id), "Reservation cancelled.")} />
      {data.ebooks.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-slate-700">E-books I have</h3>
          <ul className="mt-1 text-sm">{data.ebooks.map((e) => <li key={e.itemId}>{e.title} — until {showDate(e.expiresAt)}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function Catalogue({ act, canHold }) {
  const [filters, setFilters] = useState({ search: "", availability: "", bookType: "" });
  const [details, setDetails] = useState(null);
  const load = useCallback(() => portalLib.catalogue(filters), [filters]);
  const { data, isLoading } = useData(load);
  const { data: suggestions } = useData(portalLib.recommendations);
  const books = data || [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search the catalogue" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Title, author, ISBN or keyword" className={`${input} max-w-sm`} />
        <select aria-label="Type of book" value={filters.bookType} onChange={(e) => setFilters({ ...filters, bookType: e.target.value })} className={`${input} w-auto`}>
          <option value="">Every type</option>
          {BOOK_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}
        </select>
        <select aria-label="Availability" value={filters.availability} onChange={(e) => setFilters({ ...filters, availability: e.target.value })} className={`${input} w-auto`}>
          <option value="">All</option><option value="AVAILABLE">On the shelf now</option>
        </select>
      </div>
      {!filters.search && suggestions?.length > 0 && (
        <div className="rounded-lg bg-blue-50 p-3 text-sm">
          <p className="font-semibold text-blue-900">You may like</p>
          <ul className="mt-1 space-y-0.5 text-blue-900">{suggestions.slice(0, 5).map((s) => <li key={s.bookId}>{s.title}{s.author ? ` · ${s.author}` : ""} <span className="text-xs text-blue-800">({s.why.toLowerCase()})</span></li>)}</ul>
        </div>
      )}
      {isLoading ? <p className="text-sm text-slate-500">Loading...</p> : (
        <ul className="divide-y divide-slate-100 text-sm">
          {books.length === 0 && <li className="py-2 text-slate-500">No books match.</li>}
          {books.slice(0, 100).map((book) => (
            <li key={book.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="flex min-w-0 items-center gap-3">
                {book.coverImageId
                  ? <BookImage path={portalLib.engagement.bookImage(book.id, book.coverImageId)} alt={`Cover of ${book.title}`} className="h-14 w-10 shrink-0 rounded border border-slate-200" />
                  : <span className="h-14 w-10 shrink-0 rounded border border-dashed border-slate-300" aria-hidden="true" />}
                <div className="min-w-0">
                  <button onClick={() => setDetails(book)} className="text-left font-medium text-slate-800 hover:text-blue-700">{book.title}</button>
                  <p className="text-xs text-slate-500">{[label(book.bookType), book.author, book.publishedYear, book.callNumber && `Call no. ${book.callNumber}`].filter(Boolean).join(" · ")}</p>
                  {placeOf(book) && <p className="text-xs text-slate-600">{placeOf(book)}</p>}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-xs font-medium ${book.available ? "text-green-700" : "text-slate-600"}`}>{book.available ? `${book.available} on the shelf` : `All out${book.waiting ? ` · ${book.waiting} waiting` : ""}`}</span>
                {canHold && <button onClick={() => act(() => portalLib.hold(book.id), (h) => (h.status === "READY"
                  ? `Allocated to you. Ticket ${h.ticketNo}: show it at the library desk by ${h.readyUntil} to take the book (see My books).`
                  : `No copy is free now, so you are #${h.position} on the waiting list. When one comes back it is allocated to you and you get a ticket.`))}
                  className={small}>{book.available ? "Order" : "Join waiting list"}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {details && <TitleDetails engagement={portalLib.engagement} kind="BOOK" id={details.id} onClose={() => setDetails(null)} />}
    </div>
  );
}

function Digital({ collection, setError, setNotice }) {
  const [filters, setFilters] = useState({ search: "", mine: "" });
  const [form, setForm] = useState(null);
  const load = useCallback(() => portalLib.digital({ collection: filters.mine ? "" : collection, ...filters }), [collection, filters]);
  const { data, isLoading, reload } = useData(load);
  const items = data || [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Search" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Words in the title, authors or abstract" className={`${input} max-w-sm`} />
        {collection === "REPOSITORY" && (
          <>
            <select aria-label="Whose" value={filters.mine} onChange={(e) => setFilters({ ...filters, mine: e.target.value })} className={`${input} w-auto`}>
              <option value="">Published</option><option value="1">My submissions</option>
            </select>
            <button onClick={() => setForm({})} className={small}>Submit my thesis or paper</button>
          </>
        )}
      </div>
      {isLoading ? <p className="text-sm text-slate-500">Loading...</p> : (
        <DigitalList items={items} api={portalLib} onChange={reload} setError={setError} showStatus={Boolean(filters.mine)}
          onEdit={filters.mine ? (item) => item.status !== "PUBLISHED" && setForm({ item }) : undefined}
          onDelete={filters.mine ? async (item) => {
            if (item.status === "PUBLISHED" || !window.confirm(`Take back "${item.title}"?`)) return;
            try { await portalLib.removeSubmission(item.id); reload(); } catch (err) { setError(friendlyError(err)); }
          } : undefined} />
      )}
      {form && (
        <DigitalItemForm collection="REPOSITORY" item={form.item} upload={portalLib.upload} isStudent onClose={() => setForm(null)}
          onSubmit={async (body) => {
            const saved = form.item ? await portalLib.updateSubmission(form.item.id, body) : await portalLib.submit(body);
            setForm(null);
            setNotice(`"${saved.title}" is with the library for review. You will see it under My submissions.`);
            setFilters((f) => ({ ...f, mine: "1" }));
            reload();
          }} />
      )}
    </div>
  );
}

function SelfCheckout({ onDone, setError }) {
  const [busy, setBusy] = useState(false);
  const borrow = async (code, source) => {
    setBusy(true);
    try {
      const loan = await portalLib.borrow(code, source);
      onDone(`Borrowed "${loan.bookTitle}" (${loan.accessionNo}). Due ${loan.dueOn}.`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">Scan the QR label inside the book (or type the number under it). The book is lent to you at once; the exit gate checks it.</p>
      <ScanBox onScan={borrow} busy={busy} label="Book's label" placeholder="e.g. ACC-000123" />
    </div>
  );
}

export default function LibrarySection({ student, me }) {
  const readOnly = Boolean(me?.isGuardian);
  const load = useCallback(() => portalLib.overview(student || undefined), [student]);
  const { data, error, reload } = useData(load);
  const [tab, setTab] = useState("mine");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  if (error && /not part of this institution|No academic record/.test(error)) return null;

  const act = async (work, text) => {
    setActionError("");
    try {
      const result = await work();
      setNotice(typeof text === "function" ? text(result) : text);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  const tabs = readOnly ? [["mine", "Books"]] : [["mine", "My books"], ["catalogue", "Find a book"], ["ebooks", "E-books"], ["repository", "Repository"], ["platform", "All institutions"], ...(data?.rules.selfCheckout ? [["self", "Borrow by scanning"]] : []), ["card", "My card"]];
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <h2 className="font-bold text-slate-800">Library</h2>
        <p className="text-sm text-slate-500">{data ? `Loans last ${data.rules.loanDays} days; the fine is ${money(data.rules.finePerDay)} a late day.` : ""}{readOnly ? " You are viewing as a guardian." : ""}</p>
      </div>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {tabs.map(([key, name]) => <button key={key} onClick={() => { setTab(key); setNotice(""); setActionError(""); }} className={tabClass(tab === key)}>{name}</button>)}
      </div>
      {data && tab === "mine" && <MyBooks data={data} readOnly={readOnly} act={act} setError={setActionError} />}
      {tab === "catalogue" && <Catalogue act={act} canHold={!readOnly && data?.rules.maxHolds > 0} />}
      {tab === "ebooks" && <Digital collection="EBOOK" setError={setActionError} setNotice={setNotice} />}
      {tab === "repository" && <Digital collection="REPOSITORY" setError={setActionError} setNotice={setNotice} />}
      {tab === "platform" && <PlatformLibrary engagement={portalLib.engagement} />}
      {tab === "self" && <SelfCheckout setError={setActionError} onDone={(text) => { setNotice(text); reload(); }} />}
      {tab === "card" && data?.card && <LibraryCard name={data.student.name} no={data.student.no} code={data.card.code} svg={data.card.svg} />}
    </section>
  );
}
