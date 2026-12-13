"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { lib, saveBlob } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import { LibraryCard } from "@/components/erp/LibraryViews";
import ReaderBoard from "@/components/erp/ReaderBoard";
import { ErrorBanner, NoAccess, SystemShell, filterClass, friendlyError, linkButton, useData } from "@/components/erp/ui";
import { showDate } from "@/lib/dates";

// A teacher's own library: books they have, reservations, licensed e-books, their card,
// suggestions, and the catalogue to reserve from.
export default function MyLibraryPage() {
  const { can, isReady } = useMe();
  const load = useCallback(() => lib.me(), []);
  const { data, error, isLoading, reload } = useData(load);
  const { data: pay } = useData(lib.myPayments);
  const [search, setSearch] = useState("");
  const [books, setBooks] = useState([]);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (isReady && !can("library.read")) return <NoAccess />;
  const member = data?.member;

  const act = async (work, text) => {
    setActionError("");
    try {
      await work();
      setNotice(text);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const find = async (value) => {
    setSearch(value);
    try {
      setBooks(value.trim().length > 1 ? await lib.books({ search: value }) : []);
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  return (
    <SystemShell title="My Library" subtitle="Your loans, reservations and e-books." crumbs={[{ href: "/admin/library", label: "Library" }]}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {isLoading && <p className="text-sm text-slate-600">Loading...</p>}
      {data && !member && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">This account is not linked to a teacher record, so it has no loans of its own. E-books you borrow appear below.</p>}
      {member && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <ReaderBoard loans={[...member.open, ...member.history]} holds={member.holds} maxLoans={member.maxLoans} finesDue={member.finesDue}
                online={pay?.availability} payments={pay?.payments || []}
                onPay={async () => {
                  try {
                    const { checkoutUrl } = await lib.payMyFines();
                    window.location.assign(checkoutUrl);
                  } catch (err) {
                    setActionError(friendlyError(err));
                  }
                }}
                onReceipt={(loan) => saveBlob(lib.myReceipt(loan.id), `return-receipt-${loan.ticketNo || loan.id}.pdf`).catch((err) => setActionError(friendlyError(err)))}
                onPaymentReceipt={(payment) => saveBlob(lib.myPaymentReceipt(payment.id), `fine-receipt-${payment.receiptNo}.pdf`).catch((err) => setActionError(friendlyError(err)))}
                canRenew={(loan) => loan.state !== "OVERDUE"} onRenew={(loan) => act(() => lib.myRenew(loan.id), "Renewed.")}
                onCancel={(hold) => window.confirm(`Cancel your reservation of "${hold.bookTitle}"?`) && act(() => lib.myCancel(hold.id), "Reservation cancelled.")} />
              <h2 className="pt-2 font-bold text-slate-800">Order a book</h2>
              <input aria-label="Find a book to reserve" value={search} onChange={(e) => find(e.target.value)} placeholder="Find a book to reserve" className={`${filterClass} w-full`} />
              {books.length > 0 && (
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
                  {books.map((book) => (
                    <li key={book.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <span>{book.title} <span className="text-slate-500">· {book.available ? `${book.available} on the shelf` : `none free${book.waiting ? `, ${book.waiting} waiting` : ""}`}</span></span>
                      <button onClick={() => act(() => lib.myHold(book.id), book.available ? "Allocated to you: your ticket is shown above. Collect the book at the desk." : "You are on the waiting list. You get a ticket when a copy is allocated.")}
                        className={linkButton}>{book.available ? "Order" : "Join waiting list"}</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
          <div className="space-y-4">
            {data.card && <LibraryCard name={member.name} no={member.no} code={data.card.code} svg={data.card.svg} />}
            <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="font-bold text-slate-800">You may like</h2>
              {data.recommendations.length === 0 && <p className="text-sm text-slate-500">Borrow a few books first.</p>}
              <ul className="space-y-1 text-sm">
                {data.recommendations.map((row) => <li key={row.bookId}>{row.title}<span className="block text-xs text-slate-500">{row.why} · {row.available} on the shelf</span></li>)}
              </ul>
            </section>
          </div>
        </div>
      )}
      {data && (
        <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-slate-800">E-books I have borrowed</h2>
          {data.ebooks.length === 0 && <p className="text-sm text-slate-500">None. Browse the <Link href="/admin/library/ebooks" className={linkButton}>e-books</Link>.</p>}
          <ul className="text-sm">{data.ebooks.map((e) => <li key={e.itemId}>{e.title} — until {showDate(e.expiresAt)}</li>)}</ul>
        </section>
      )}
    </SystemShell>
  );
}
