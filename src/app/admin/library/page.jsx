"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { lib } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import QuickForm from "@/components/erp/QuickForm";
import { ErrorBanner, NoAccess, StatGrid, SystemShell, friendlyError, money, secondaryButton, useData } from "@/components/erp/ui";

// The library's front page: today's numbers, the rules, and every part of the module.
const PAGES = [
  { href: "/admin/library/desk", title: "Circulation Desk", text: "Scan a card and books to lend; scan a book to take it back.", perm: ["library.create", "library.update"] },
  { href: "/admin/library/books", title: "Catalogue", text: "Titles, every copy with its accession number, imports and ISBN lookup." },
  { href: "/admin/library/transactions", title: "Loans", text: "Lend, renew, take back, damaged and lost books." },
  { href: "/admin/library/holds", title: "Reservations", text: "Queues per title; copies set aside for readers." },
  { href: "/admin/library/fines", title: "Fines", text: "Late, damage and lost charges: paid, waived or sent to the fee account." },
  { href: "/admin/library/ebooks", title: "E-books", text: "Upload and lend e-books, with licensed copies where needed." },
  { href: "/admin/library/repository", title: "Digital Repository", text: "Theses, papers and question papers; submissions, review and open access." },
  { href: "/admin/library/qr-rfid", title: "QR & RFID", text: "Print labels and cards, register RFID tags, run the exit gate." },
  { href: "/admin/library/stock", title: "Stock Check", text: "Scan the shelves and find what is missing.", perm: ["library.stock_check"] },
  { href: "/admin/library/reports", title: "Reports", text: "Use of the collection, readers, fines, and what to buy more of." },
  { href: "/admin/library/my", title: "My Library", text: "Your own loans, reservations, e-books and card (teachers)." },
];

const RULES = [
  { name: "loanDays", label: "Loan period (days)", type: "number", min: 1 },
  { name: "maxLoans", label: "Books per borrower", type: "number", min: 1 },
  { name: "maxRenewals", label: "Renewals per loan", type: "number", min: 0 },
  { name: "finePerDay", label: "Fine per late day (৳)", type: "number", step: "0.01", min: 0 },
  { name: "lostFee", label: "Lost-book fee on top of the price (৳)", type: "number", step: "0.01", min: 0 },
  { name: "maxHolds", label: "Reservations per reader (0 = none)", type: "number", min: 0 },
  { name: "holdDays", label: "Days to collect an allocated book (then it goes to the next reader)", type: "number", min: 1 },
  { name: "ebookLoanDays", label: "E-book loan period (days)", type: "number", min: 1 },
  { name: "accessionPrefix", label: "Accession number prefix", hint: "Only new copies use a changed prefix." },
  { name: "selfRenew", label: "Readers may renew online", type: "checkbox" },
  { name: "selfCheckout", label: "Students may borrow by scanning (self-checkout)", type: "checkbox" },
  { name: "reminders", label: "Email due and overdue reminders", type: "checkbox" },
  { name: "shareCatalogue", label: "List our printed books in the platform-wide catalogue (titles and availability only)", type: "checkbox" },
];

export default function LibraryHub() {
  const { can, isReady } = useMe();
  const load = useCallback(() => Promise.all([lib.summary(), lib.settings()]), []);
  const { data, error, isLoading, reload } = useData(load);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (isReady && !can("library.read")) return <NoAccess />;
  const [summary, settings] = data || [];

  const runJobs = async () => {
    setActionError("");
    try {
      const result = await lib.runJobs();
      setNotice(`Sent ${result.messages} reminder${result.messages === 1 ? "" : "s"}; ${result.expiredHolds} uncollected reservation${result.expiredHolds === 1 ? "" : "s"} lapsed.`);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  return (
    <SystemShell title="Library" subtitle="Books and every copy, the desk, reservations, e-books and the repository — live from the database."
      actions={can("library.update") && settings && (
        <div className="flex gap-2">
          <button onClick={runJobs} className={secondaryButton}>Send Reminders Now</button>
          <button onClick={() => setEditing(true)} className={secondaryButton}>Library Rules</button>
        </div>
      )}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <StatGrid isLoading={isLoading} stats={[
        { label: "Titles", value: summary?.titles ?? 0 },
        { label: "Copies held", value: summary?.copies ?? 0 },
        { label: "On the shelf", value: summary?.onShelf ?? 0 },
        { label: "On loan", value: summary?.onLoan ?? 0 },
        { label: "Overdue", value: summary?.overdue ?? 0, color: summary?.overdue ? "text-red-600" : undefined },
        { label: "Lent today", value: summary?.issuedToday ?? 0 },
        { label: "Returned today", value: summary?.returnedToday ?? 0 },
        { label: "Readers waiting", value: summary?.holdsWaiting ?? 0 },
        { label: "Ready to collect", value: summary?.holdsReady ?? 0 },
        { label: "Unpaid fines", value: money(summary?.finesDue) },
        { label: "E-books", value: summary?.ebooks ?? 0 },
        { label: "Repository items", value: summary?.repository ?? 0 },
        { label: "Waiting for review", value: summary?.submissions ?? 0, color: summary?.submissions ? "text-amber-700" : undefined },
        { label: "Missing or damaged", value: summary?.problems ?? 0 },
        { label: "Sent to fee accounts", value: money(summary?.finesInvoiced) },
      ]} />
      {settings && (
        <p className="text-sm text-slate-600">
          Loans last {settings.loanDays} days · up to {settings.maxLoans} books · {settings.maxRenewals} renewal{settings.maxRenewals === 1 ? "" : "s"} ·
          fine {money(settings.finePerDay)} a day · {settings.maxHolds ? `${settings.maxHolds} reservations kept ${settings.holdDays} days` : "no reservations"} ·
          self-checkout {settings.selfCheckout ? "on" : "off"} · reminders {settings.reminders ? "on" : "off"} · printed catalogue {settings.shareCatalogue ? "shared on the platform" : "not shared"}.
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PAGES.filter((page) => !page.perm || can(...page.perm)).map((page) => (
          <Link key={page.href} href={page.href} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-300">
            <p className="font-semibold text-slate-800">{page.title}</p>
            <p className="mt-1 text-sm text-slate-500">{page.text}</p>
          </Link>
        ))}
      </div>
      {editing && settings && (
        <QuickForm title="Library Rules" initial={settings} onClose={() => setEditing(false)} fields={RULES}
          onSubmit={async (body) => { await lib.saveSettings(body); setEditing(false); setNotice("Library rules saved. They apply from now on."); reload(); }} />
      )}
    </SystemShell>
  );
}
