"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { lib } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import { label } from "@/components/erp/QuickForm";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, linkButton, money, secondaryButton, useData } from "@/components/erp/ui";

// What the records say about the library: circulation by month, readers, how the collection is
// used, fines, digital use, and which titles to buy more of (with the reason for each).
const SERIES = [["issued", "Lent", "#1d4ed8"], ["returned", "Returned", "#0d9488"], ["digital", "E-reads", "#a16207"]];

function MonthlyChart({ rows }) {
  const [table, setTable] = useState(false);
  const top = Math.max(1, ...rows.flatMap((row) => SERIES.map(([key]) => row[key])));
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-slate-800">Last 12 months</h2>
        <div className="flex flex-wrap items-center gap-4 text-sm text-slate-700">
          {SERIES.map(([key, name, color]) => <span key={key} className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-sm" style={{ background: color }} aria-hidden />{name}</span>)}
          <button onClick={() => setTable(!table)} className={secondaryButton}>{table ? "Chart" : "Table"}</button>
        </div>
      </div>
      {table ? (
        <DataTable columns={["Month", "Lent", "Returned", "E-reads"]} hasRows minWidth="min-w-[420px]">
          {rows.map((row) => <tr key={row.month} className="border-b border-slate-100"><td className="px-4 py-2">{row.month}</td><td className="px-4 py-2">{row.issued}</td><td className="px-4 py-2">{row.returned}</td><td className="px-4 py-2">{row.digital}</td></tr>)}
        </DataTable>
      ) : (
        <div className="overflow-x-auto">
          <div className="flex h-48 min-w-[640px] items-end gap-2 border-b border-slate-300 pb-1">
            {rows.map((row) => (
              <div key={row.month} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-40 w-full items-end justify-center gap-0.5">
                  {SERIES.map(([key, name, color]) => (
                    <div key={key} title={`${row.month} · ${name}: ${row[key]}`} className="w-2.5 rounded-t" style={{ height: `${(row[key] / top) * 100}%`, minHeight: row[key] ? 2 : 0, background: color }} />
                  ))}
                </div>
                <span className="text-[11px] text-slate-500">{row.month.slice(5)}/{row.month.slice(2, 4)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function Ranked({ title, rows, value, unit, empty, link }) {
  const top = Math.max(1, ...rows.map(value));
  return (
    <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-bold text-slate-800">{title}</h2>
      {rows.length === 0 && <p className="text-sm text-slate-500">{empty}</p>}
      <ul className="space-y-2">
        {rows.map((row, index) => (
          <li key={index} className="text-sm">
            <div className="flex justify-between gap-2"><span className="truncate">{link ? <Link href={link(row)} className="hover:text-blue-700">{row.title || row.category}</Link> : row.title || row.category}</span>
              <span className="shrink-0 text-slate-600">{value(row)} {unit}</span></div>
            <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-700" style={{ width: `${(value(row) / top) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ReportsPage() {
  const { can, isReady } = useMe();
  const load = useCallback(() => lib.reports(), []);
  const { data: r, error, isLoading } = useData(load);
  if (isReady && !can("library.read")) return <NoAccess />;

  const fine = (key) => r?.fines?.[key]?.amount ?? 0;
  const ebooks = r?.digital?.filter((d) => d.collection === "EBOOK" && d.status === "PUBLISHED").reduce((s, d) => s + d.items, 0) ?? 0;
  const repo = r?.digital?.filter((d) => d.collection === "REPOSITORY" && d.status === "PUBLISHED").reduce((s, d) => s + d.items, 0) ?? 0;
  return (
    <SystemShell title="Library Reports" subtitle={r ? `From the library's own records, as of ${r.asOf}.` : ""} crumbs={[{ href: "/admin/library", label: "Library" }]}>
      <ErrorBanner message={error} />
      <StatGrid isLoading={isLoading} stats={[
        { label: "Students reading (90 days)", value: r ? `${r.readers.studentsActive} of ${r.readers.students}${r.readers.studentShare !== null ? ` (${r.readers.studentShare}%)` : ""}` : "—" },
        { label: "Teachers reading (90 days)", value: r ? `${r.readers.teachersActive} of ${r.readers.teachers}` : "—" },
        { label: "Digital readers (90 days)", value: r?.readers.digitalReaders ?? 0 },
        { label: "Overdue now", value: r ? `${r.loans.overdue} of ${r.loans.open} (${r.loans.overdueRate}%)` : "—" },
        { label: "Fines collected", value: money(fine("PAID")) },
        { label: "Fines unpaid", value: money(fine("DUE")) },
        { label: "Sent to fee accounts", value: money(fine("INVOICED")) },
        { label: "Fines waived", value: money(fine("WAIVED")) },
        { label: "E-books / repository", value: `${ebooks} / ${repo}` },
        { label: "Self-checkouts (year)", value: r?.channels?.SELF ?? 0 },
      ]} />
      {r && (
        <>
          <MonthlyChart rows={r.monthly} />
          <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-bold text-slate-800">Buy more copies</h2>
            <p className="text-sm text-slate-600">Suggested when readers are waiting, or when each copy went out {r.rules.demandPerCopy} or more times in {r.rules.demandWindowDays} days. The number covers the queue, or brings loans per copy back to {r.rules.demandPerCopy}.</p>
            <DataTable columns={["Title", "Copies", "Waiting", "Loans per copy", "Buy", "Why"]} hasRows={r.buyMore.length > 0} emptyMessage="Nothing to suggest: no title is short of copies." minWidth="min-w-[640px]">
              {r.buyMore.map((row) => (
                <tr key={row.bookId} className="border-b border-slate-100">
                  <td className="px-4 py-2"><Link href={`/admin/library/books/${row.bookId}`} className={linkButton}>{row.title}</Link></td>
                  <td className="px-4 py-2">{row.copies}</td><td className="px-4 py-2">{row.waiting}</td><td className="px-4 py-2">{row.loansPerCopy}</td>
                  <td className="px-4 py-2 font-semibold">{row.buy}</td><td className="px-4 py-2 text-slate-600">{row.reasons.join("; ")}</td>
                </tr>
              ))}
            </DataTable>
          </section>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Ranked title="Most borrowed (12 months)" rows={r.topTitles} value={(row) => row.loans} unit="loans" empty="No loans yet." link={(row) => `/admin/library/books/${row.bookId}`} />
            <Ranked title="By category (12 months)" rows={r.categories} value={(row) => row.loans} unit="loans" empty="No categories yet." />
            <Ranked title="Most read online (90 days)" rows={r.topDigital} value={(row) => row.uses} unit="opens" empty="No e-reads yet." />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="font-bold text-slate-800">Copies by status</h2>
              <ul className="grid grid-cols-2 gap-2 text-sm">
                {Object.entries(r.copies).map(([status, count]) => <li key={status} className="flex justify-between rounded bg-slate-50 px-3 py-2"><span>{label(status)}</span><strong>{count}</strong></li>)}
              </ul>
            </section>
            <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="font-bold text-slate-800">Not borrowed in a year</h2>
              <p className="text-sm text-slate-600">Titles held over six months that nobody borrowed in the last {r.rules.neverBorrowedDays} days: candidates to promote, move or weed.</p>
              <ul className="max-h-60 divide-y divide-slate-100 overflow-y-auto text-sm">
                {r.neverBorrowed.length === 0 && <li className="py-2 text-slate-500">None.</li>}
                {r.neverBorrowed.map((row) => <li key={row.bookId} className="flex justify-between py-1.5"><Link href={`/admin/library/books/${row.bookId}`} className="hover:text-blue-700">{row.title}</Link><span className="text-slate-500">{row.copies} copies</span></li>)}
              </ul>
            </section>
          </div>
        </>
      )}
    </SystemShell>
  );
}
