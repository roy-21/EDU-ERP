"use client";

import { useCallback, useState } from "react";
import { lib } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import QuickForm, { label } from "@/components/erp/QuickForm";
import { ScanBox, ScanResult } from "@/components/erp/LibraryViews";
import { DataTable, ErrorBanner, NoAccess, SystemShell, formatDateTime, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Stock checks: walk the shelves scanning each copy (an RFID wand reads a shelf at a time). What the
// system expects on the shelves but was not seen can then be marked missing.
function OpenCheck({ check, onClosed, setError }) {
  const load = useCallback(() => lib.stockCheck(check.id), [check.id]);
  const { data, reload } = useData(load);
  const [last, setLast] = useState(null);
  const [busy, setBusy] = useState(false);
  const progress = data || check;

  const scan = async (code, source) => {
    setBusy(true);
    try {
      setLast(await lib.stockScan(check.id, { code, source }));
      reload();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const close = async (markMissing) => {
    const question = markMissing
      ? `Close and mark ${progress.unseen?.length ?? 0} unseen copies missing? Copies on a reservation or damaged are left as they are.`
      : "Close without changing anything?";
    if (!window.confirm(question)) return;
    try {
      onClosed(await lib.closeStock(check.id, markMissing));
    } catch (err) {
      setError(friendlyError(err));
    }
  };

  const percent = progress.expected ? Math.round((progress.seen / progress.expected) * 100) : 0;
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-slate-800">{progress.title}{progress.shelf ? ` · shelf ${progress.shelf}` : " · whole library"}</p>
          <p className="text-sm text-slate-600">Started {formatDateTime(progress.startedAt)} by {progress.startedBy}</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => close(false)} className={secondaryButton}>Close</button>
          <button onClick={() => close(true)} className={primaryButton}>Close and mark missing</button>
        </div>
      </div>
      <div>
        <div className="flex justify-between text-sm text-slate-700"><span>Seen {progress.seen ?? 0} of {progress.expected ?? 0}</span><span>{percent}%</span></div>
        <div className="mt-1 h-3 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-blue-600" style={{ width: `${percent}%` }} />
        </div>
      </div>
      <ScanBox onScan={scan} busy={busy} source="RFID" label="Copy on the shelf" />
      {last && <ScanResult result={last} />}
      {progress.unseen?.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-slate-700">Not seen yet ({progress.unseen.length}{progress.unseen.length === 500 ? "+" : ""})</summary>
          <ul className="mt-2 max-h-64 overflow-y-auto text-sm">
            {progress.unseen.map((copy) => <li key={copy.id} className="border-b border-slate-100 py-1"><span className="font-mono">{copy.accessionNo}</span> {copy.title} <span className="text-slate-500">· {copy.shelf || "no shelf"} · {label(copy.status)}</span></li>)}
          </ul>
        </details>
      )}
    </section>
  );
}

export default function StockPage() {
  const { can, isReady } = useMe();
  const load = useCallback(() => lib.stockChecks(), []);
  const { data, error, isLoading, reload } = useData(load);
  const [starting, setStarting] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (isReady && !can("library.stock_check")) return <NoAccess />;
  const checks = data || [];
  const open = checks.find((check) => check.status === "OPEN");

  return (
    <SystemShell title="Stock Check" subtitle="Scan every copy on the shelves. The library sees what is missing, misplaced, or back on the shelf without being checked in."
      crumbs={[{ href: "/admin/library", label: "Library" }]} actions={!open && <button onClick={() => setStarting(true)} className={primaryButton}>Start a Stock Check</button>}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {open && <OpenCheck check={open} setError={setActionError} onClosed={(closed) => {
        setNotice(`Closed: ${closed.result.seen} seen of ${closed.result.expected}; ${closed.result.unseen} not seen${closed.result.markedMissing ? `, ${closed.result.markedMissing} marked missing` : ""}.`);
        reload();
      }} />}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Check", "Shelf", "Started", "Closed", "Expected", "Seen", "Not seen", "Marked missing"]} isLoading={isLoading} hasRows={checks.length > 0} emptyMessage="No stock checks yet.">
          {checks.map((check) => (
            <tr key={check.id} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium">{check.title}</td>
              <td className="px-4 py-3">{check.shelf || "All"}</td>
              <td className="px-4 py-3">{formatDateTime(check.startedAt)}</td>
              <td className="px-4 py-3">{check.closedAt ? formatDateTime(check.closedAt) : <span className="font-medium text-blue-700">Open</span>}</td>
              <td className="px-4 py-3">{check.result?.expected ?? "—"}</td>
              <td className="px-4 py-3">{check.result?.seen ?? "—"}</td>
              <td className="px-4 py-3">{check.result?.unseen ?? "—"}</td>
              <td className="px-4 py-3">{check.result?.markedMissing ?? "—"}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      <p className="text-xs text-slate-500">A copy marked missing that is scanned again goes straight back into use. Missing copies are listed in the <a href="/admin/library/reports" className={linkButton}>reports</a>.</p>
      {starting && (
        <QuickForm title="Start a Stock Check" submitLabel="Start" onClose={() => setStarting(false)}
          fields={[{ name: "title", label: "Name (e.g. Annual count 2026)" }, { name: "shelf", label: "One shelf only (empty = the whole library)" }]}
          onSubmit={async (body) => { await lib.startStock(body); setStarting(false); reload(); }} />
      )}
    </SystemShell>
  );
}
