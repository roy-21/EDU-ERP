"use client";

import { useState } from "react";
import Link from "next/link";
import { useMe } from "@/lib/useMe";
import { reportsApi } from "@/lib/reportsApi";
import { reportCrumbs } from "@/components/erp/ReportParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, ViewModal, dangerButton, formatDateTime, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

export default function PowerBiPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(reportsApi.saved);
  const [made, setMade] = useState(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [copied, setCopied] = useState("");
  if (isReady && !can("reports.create")) return <NoAccess />;
  const mine = (data || []).filter((item) => item.isMine);
  const run = async (item, close) => {
    const question = close ? `Close the address of "${item.title}"? Power BI stops getting this data.` : item.hasFeed ? `Make a new address for "${item.title}"? The old one stops working at once.` : "";
    if (question && !window.confirm(question)) return;
    setBusy(item.id);
    setProblem("");
    try { const { key } = await reportsApi.feed(item.id, close); if (!close) setMade({ title: item.title, key }); reload(); } catch (err) { setProblem(friendlyError(err)); }
    setBusy("");
  };
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); setCopied(text); } catch { setProblem("The address could not be copied. Select it and copy it by hand."); } };
  return (
    <SystemShell title="Power BI" subtitle="Power BI, Excel or Google Sheets can read a report you keep, from a secret address." crumbs={reportCrumbs} actions={<Link href="/admin/reports/custom-report-builder" className={primaryButton}>Make a report</Link>}>
      <ErrorBanner message={problem} />
      <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
        <h2 className="font-semibold text-slate-800">How it works</h2>
        <ol className="mt-2 list-decimal space-y-1 pl-5"><li>Keep a report with only the columns you need.</li><li>Make its address here. It is shown once.</li><li>In Power BI choose Get data, then Web, and paste the CSV address. In Excel: Data, then From Web.</li></ol>
        <p className="mt-3">Anyone who has the address can read this report, so treat it like a password. It stops by itself when you lose the right to see the data or leave the institution. Power BI in the cloud can reach it only when this server has a public https address.</p>
      </section>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Report", "Address", "Last read", "Actions"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} emptyMessage="You have not kept a report yet. Make one first." hasRows={mine.length > 0} minWidth="min-w-[640px]">
          {mine.map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-4 py-3"><Link href={`/admin/reports/custom-report-builder?saved=${item.id}`} className={linkButton}>{item.title}</Link></td>
              <td className="px-4 py-3 text-slate-600">{item.hasFeed ? "Open" : "None"}</td>
              <td className="px-4 py-3 text-slate-600">{item.feedSeenAt ? formatDateTime(item.feedSeenAt) : item.hasFeed ? "Not read yet" : "—"}</td>
              <td className="px-4 py-3"><span className="flex flex-wrap gap-2"><button onClick={() => run(item, false)} disabled={busy === item.id} className={secondaryButton}>{item.hasFeed ? "New address" : "Make address"}</button>{item.hasFeed && <button onClick={() => run(item, true)} disabled={busy === item.id} className={dangerButton}>Close</button>}</span></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {made && (
        <ViewModal title={`Address of "${made.title}"`} onClose={() => { setMade(null); setCopied(""); }}>
          <div className="space-y-4 text-sm text-slate-700"><p className="font-medium text-amber-800">Copy it now. It is not shown again.</p>
            {["csv", "json"].map((format) => { const url = reportsApi.feedUrl(made.key, format); return <div key={format}><p className="font-medium">{format.toUpperCase()}</p><p className="break-all rounded bg-slate-100 p-2 font-mono text-xs">{url}</p><button onClick={() => copy(url)} className={`${linkButton} mt-1`}>{copied === url ? "Copied" : `Copy the ${format.toUpperCase()} address`}</button></div>; })}
          </div>
        </ViewModal>
      )}
    </SystemShell>
  );
}
