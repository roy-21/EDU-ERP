"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { lib } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import { label } from "@/components/erp/QuickForm";
import { DataTable, ErrorBanner, Field, FormModal, NoAccess, SystemShell, dangerButton, filterClass, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, useData } from "@/components/erp/ui";

// Reservations. Readers queue for a title; a returned or new copy is set aside for the first in
// the queue, who has a few days to collect it before it passes to the next.
function PlaceForm({ onClose, onDone }) {
  const [search, setSearch] = useState("");
  const [books, setBooks] = useState([]);
  const [book, setBook] = useState(null);
  const [values, setValues] = useState({ borrowerType: "STUDENT", borrower: "" });
  return (
    <FormModal title="Reserve a Book for a Reader" submitLabel="Reserve" onClose={onClose}
      onSubmit={async () => {
        if (!book) throw new Error("Choose a book first.");
        onDone(await lib.placeHold({ ...values, bookId: book.id }));
      }}>
      <Field id="hold-book" label="Book *" wide>
        {book ? (
          <p className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">{book.title}
            <button type="button" onClick={() => setBook(null)} className={linkButton}>Change</button></p>
        ) : (
          <>
            <input id="hold-book" value={search} placeholder="Type a title, author or ISBN" className={inputClass}
              onChange={async (e) => { setSearch(e.target.value); setBooks(e.target.value.trim().length > 1 ? await lib.books({ search: e.target.value }) : []); }} />
            {books.length > 0 && (
              <ul className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-slate-200 text-sm">
                {books.map((item) => <li key={item.id}><button type="button" onClick={() => setBook(item)} className="w-full px-3 py-2 text-left hover:bg-slate-50">{item.title} — {item.available} on the shelf, {item.waiting} waiting</button></li>)}
              </ul>
            )}
          </>
        )}
      </Field>
      <Field id="hold-type" label="Reader is a">
        <select id="hold-type" value={values.borrowerType} onChange={(e) => setValues({ ...values, borrowerType: e.target.value })} className={inputClass}>
          <option value="STUDENT">Student</option><option value="TEACHER">Teacher</option>
        </select>
      </Field>
      <Field id="hold-who" label={values.borrowerType === "STUDENT" ? "Student ID *" : "Employee number *"}>
        <input id="hold-who" value={values.borrower} onChange={(e) => setValues({ ...values, borrower: e.target.value })} className={inputClass} />
      </Field>
    </FormModal>
  );
}

export default function HoldsPage() {
  const { can, isReady } = useMe();
  const [status, setStatus] = useState("OPEN");
  const load = useCallback(() => lib.holds({ status }), [status]);
  const { data, error, isLoading, reload } = useData(load);
  const [placing, setPlacing] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (isReady && !can("library.read")) return <NoAccess />;
  const rows = data || [];
  const desk = can("library.create", "library.update");

  const cancel = async (hold) => {
    if (!window.confirm(`Cancel ${hold.borrowerName}'s reservation of "${hold.bookTitle}"?`)) return;
    setActionError("");
    try {
      await lib.cancelHold(hold.id);
      setNotice("Reservation cancelled. A copy it held goes to the next reader.");
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  return (
    <SystemShell title="Reservations" subtitle="Ready reservations sit on the reservation shelf until their date; readers are emailed when one is ready."
      crumbs={[{ href: "/admin/library", label: "Library" }]} actions={desk && <button onClick={() => setPlacing(true)} className={primaryButton}>Reserve for a Reader</button>}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <select aria-label="Which reservations" value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
        <option value="OPEN">Open (waiting and ready)</option><option value="READY">Ready to collect</option><option value="WAITING">Waiting</option>
        <option value="FULFILLED">Collected</option><option value="EXPIRED">Not collected in time</option><option value="CANCELLED">Cancelled</option><option value="ALL">All</option>
      </select>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Book", "Reader", "Status", "Ticket", "Copy / collect by", "Placed", ""]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage="No reservations.">
          {rows.map((hold) => (
            <tr key={hold.id} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium"><Link href={`/admin/library/books/${hold.bookId}`} className="hover:text-blue-700">{hold.bookTitle}</Link></td>
              <td className="px-4 py-3">{hold.borrowerName}<span className="block text-xs text-slate-500">{label(hold.borrowerType)} · {hold.borrowerNo}</span></td>
              <td className="px-4 py-3">{hold.status === "WAITING" ? `#${hold.position} waiting` : label(hold.status)}</td>
              <td className="px-4 py-3 font-mono text-xs">{hold.ticketNo || "—"}</td>
              <td className="px-4 py-3">{hold.accessionNo ? <><span className="font-mono">{hold.accessionNo}</span>{hold.readyUntil && <span className="block text-xs text-slate-500">until {hold.readyUntil}</span>}</> : "—"}</td>
              <td className="px-4 py-3">{formatDateTime(hold.placedAt)}</td>
              <td className="px-4 py-3">{desk && ["WAITING", "READY"].includes(hold.status) && <button onClick={() => cancel(hold)} className={dangerButton}>Cancel</button>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      {placing && <PlaceForm onClose={() => setPlacing(false)} onDone={(hold) => { setPlacing(false); setNotice(hold.status === "READY" ? `Allocated: copy ${hold.accessionNo}, ticket ${hold.ticketNo}. Put it on the reservation shelf.` : `Reserved; #${hold.position} in the queue.`); reload(); }} />}
    </SystemShell>
  );
}
