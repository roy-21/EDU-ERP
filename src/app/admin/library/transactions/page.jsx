"use client";

import { useCallback, useState } from "react";
import { lib, openBlob } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import QuickForm, { label } from "@/components/erp/QuickForm";
import { DataTable, ErrorBanner, Field, FormModal, NoAccess, SystemShell, filterClass, friendlyError, inputClass, linkButton, money, primaryButton, useData } from "@/components/erp/ui";

const STATE_STYLES = { ON_LOAN: "bg-blue-100 text-blue-700", OVERDUE: "bg-red-100 text-red-700", RETURNED: "bg-slate-100 text-slate-600", LOST: "bg-red-100 text-red-800" };
const CRUMBS = [{ href: "/admin/library", label: "Library" }];

// Lending by title, for when there is no scanner. The desk page lends by scanning.
function IssueForm({ onClose, onDone }) {
  const [search, setSearch] = useState("");
  const [books, setBooks] = useState([]);
  const [book, setBook] = useState(null);
  const [values, setValues] = useState({ borrowerType: "STUDENT", borrower: "", dueOn: "" });

  return (
    <FormModal title="Lend a Book" submitLabel="Lend" onClose={onClose}
      onSubmit={async () => {
        if (!book) throw new Error("Choose a book first.");
        onDone(await lib.issue({ ...values, bookId: book.id, dueOn: values.dueOn || undefined }));
      }}>
      <Field id="issue-book" label="Book *" wide>
        {book ? (
          <p className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">{book.title} · {book.available} on the shelf
            <button type="button" onClick={() => setBook(null)} className={linkButton}>Change</button></p>
        ) : (
          <>
            <input id="issue-book" value={search} placeholder="Type a title, author, ISBN or accession number" className={inputClass}
              onChange={async (e) => { setSearch(e.target.value); setBooks(e.target.value.trim().length > 1 ? await lib.books({ search: e.target.value }) : []); }} />
            {books.length > 0 && (
              <ul className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-slate-200 text-sm">
                {books.map((item) => (
                  <li key={item.id}><button type="button" onClick={() => setBook(item)} className="w-full px-3 py-2 text-left hover:bg-slate-50">
                    {item.title} {item.author && `· ${item.author}`} — {item.available > 0 ? `${item.available} on the shelf` : item.waiting ? `none free, ${item.waiting} waiting` : "none on the shelf"}</button></li>
                ))}
              </ul>
            )}
          </>
        )}
      </Field>
      <Field id="issue-type" label="Borrower is a">
        <select id="issue-type" value={values.borrowerType} onChange={(e) => setValues({ ...values, borrowerType: e.target.value })} className={inputClass}>
          <option value="STUDENT">Student</option><option value="TEACHER">Teacher</option>
        </select>
      </Field>
      <Field id="issue-who" label={values.borrowerType === "STUDENT" ? "Student ID *" : "Employee number *"}>
        <input id="issue-who" value={values.borrower} onChange={(e) => setValues({ ...values, borrower: e.target.value })} className={inputClass} />
      </Field>
      <Field id="issue-due" label="Due date (empty = standard loan period)">
        <input id="issue-due" type="date" value={values.dueOn} onChange={(e) => setValues({ ...values, dueOn: e.target.value })} className={inputClass} />
      </Field>
      <p className="text-xs text-slate-500 sm:col-span-2">A copy set aside for this reader&apos;s reservation is used first. With a scanner, the Circulation Desk is faster.</p>
    </FormModal>
  );
}

export default function LoansPage() {
  const { can, isReady } = useMe();
  const [filters, setFilters] = useState({ state: "OPEN", search: "", borrowerType: "" });
  const load = useCallback(() => lib.loans(filters), [filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (isReady && !can("library.read")) return <NoAccess />;
  const rows = data || [];
  const desk = can("library.create", "library.update");

  const act = async (work, text) => {
    setActionError("");
    try {
      const loan = await work();
      setNotice(typeof text === "function" ? text(loan) : text);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const returned = (l) => [`Returned ${l.bookTitle}.`, l.fineAmount > 0 && `Fine due: ${money(l.fineAmount)}.`,
    l.setAside && `Put ${l.setAside.accessionNo} on the reservation shelf for ${l.setAside.borrowerName}.`].filter(Boolean).join(" ");

  return (
    <SystemShell title="Loans" subtitle="Every loan, with its copy. A late return fixes the fine at the current day rate; damaged and lost books carry a charge."
      crumbs={CRUMBS} actions={desk && <button onClick={() => setForm({ kind: "issue" })} className={primaryButton}>Lend a Book</button>}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap gap-3">
        <select aria-label="Loan status" value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value })} className={filterClass}>
          <option value="OPEN">On loan</option><option value="OVERDUE">Overdue</option><option value="RETURNED">Returned</option><option value="LOST">Lost</option><option value="">All</option>
        </select>
        <select aria-label="Borrower type" value={filters.borrowerType} onChange={(e) => setFilters({ ...filters, borrowerType: e.target.value })} className={filterClass}>
          <option value="">Students and teachers</option><option value="STUDENT">Students</option><option value="TEACHER">Teachers</option>
        </select>
        <input aria-label="Search loans" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Borrower, ID, title or accession no." className={`${filterClass} min-w-[16rem]`} />
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Book", "Borrower", "Issued", "Due", "Returned", "Status", "Fine", "Actions"]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage="No loans match.">
          {rows.map((loan) => (
            <tr key={loan.id} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium text-slate-800">{loan.bookTitle}{loan.accessionNo && <span className="block font-mono text-xs font-normal text-slate-500">{loan.accessionNo}{loan.channel !== "DESK" ? ` · ${loan.channel === "SELF" ? "self-checkout" : "scanned"}` : ""}</span>}</td>
              <td className="px-4 py-3">{loan.borrowerName}<span className="block text-xs text-slate-500">{label(loan.borrowerType)} · {loan.borrowerNo}</span></td>
              <td className="px-4 py-3">{loan.issuedOn}</td>
              <td className="px-4 py-3">{loan.dueOn}{loan.renewals > 0 && <span className="block text-xs text-slate-500">renewed {loan.renewals}×</span>}</td>
              <td className="px-4 py-3">{loan.returnedOn || "—"}</td>
              <td className="px-4 py-3"><span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${STATE_STYLES[loan.state]}`}>{loan.state === "OVERDUE" ? `Overdue ${loan.lateDays}d` : label(loan.state)}</span></td>
              <td className="px-4 py-3">{loan.fineAmount > 0 ? `${money(loan.fineAmount)} · ${label(loan.fineStatus)}` : "—"}{loan.chargeNote && <span className="block text-xs text-slate-500">{loan.chargeNote}</span>}</td>
              <td className="px-4 py-3">
                {desk && !loan.returnedOn && (
                  <div className="flex flex-wrap gap-3">
                    <button onClick={() => act(() => lib.giveBack(loan.id), returned)} className={linkButton} aria-label={`Return ${loan.bookTitle} from ${loan.borrowerNo}`}>Return</button>
                    <button onClick={() => setForm({ kind: "damaged", loan })} className={linkButton}>Damaged</button>
                    {loan.state !== "OVERDUE" && <button onClick={() => act(() => lib.renew(loan.id), (l) => `Renewed until ${l.dueOn}.`)} className={linkButton}>Renew</button>}
                    <button onClick={() => setForm({ kind: "lost", loan })} className="font-medium text-red-600 hover:text-red-800">Lost</button>
                  </div>
                )}
                {loan.returnedOn && <button onClick={() => openBlob(lib.receipt(loan.id), `return-receipt-${loan.ticketNo || loan.id}.pdf`).catch((err) => setActionError(friendlyError(err)))} className={linkButton}>Receipt</button>}
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
      {form?.kind === "issue" && <IssueForm onClose={() => setForm(null)} onDone={(loan) => { setForm(null); setNotice(`Lent ${loan.accessionNo} to ${loan.borrowerName}, due ${loan.dueOn}.`); reload(); }} />}
      {form?.kind === "damaged" && (
        <QuickForm title={`${form.loan.bookTitle} came back damaged`} submitLabel="Take Back" onClose={() => setForm(null)}
          fields={[{ name: "note", label: "What is damaged *", wide: true }, { name: "damageCharge", label: "Charge (৳)", type: "number", step: "0.01", min: 0 }]}
          onSubmit={async (body) => { const l = await lib.giveBack(form.loan.id, { ...body, condition: "DAMAGED" }); setForm(null); setNotice(returned(l)); reload(); }} />
      )}
      {form?.kind === "lost" && (
        <QuickForm title={`${form.loan.bookTitle} is lost`} submitLabel="Mark Lost" onClose={() => setForm(null)}
          fields={[{ name: "charge", label: "Replacement charge (৳)", type: "number", step: "0.01", optional: true,
            hint: "Empty: the copy's price (or the title's) plus the lost-book fee. Any late fine so far is added." }]}
          onSubmit={async (body) => { const l = await lib.lost(form.loan.id, body); setForm(null); setNotice(`Marked lost. Charge due: ${money(l.fineAmount)}.`); reload(); }} />
      )}
    </SystemShell>
  );
}
