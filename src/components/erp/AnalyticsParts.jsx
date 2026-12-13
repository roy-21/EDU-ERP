"use client";

import { useCallback } from "react";
import { analyticsApi } from "@/lib/analyticsApi";
import { useMe } from "@/lib/useMe";
import { Bars, ResultTable } from "@/components/erp/ReportParts";
import { ErrorBanner, NoAccess, SystemShell, useData } from "@/components/erp/ui";

export const analyticsCrumbs = [{ href: "/admin/ai-analytics", label: "AI Analytics" }];
export const OUTLOOK = {
  LIKELY_FAIL: ["▲", "Likely to fail", "bg-red-50 text-red-800"], MAY_FAIL: ["●", "May fail", "bg-amber-50 text-amber-900"],
  CANNOT: ["▲", "Cannot reach it", "bg-red-50 text-red-800"], WILL_FALL_SHORT: ["●", "Will fall short", "bg-amber-50 text-amber-900"],
  FINE: ["✓", "Fine", "bg-emerald-50 text-emerald-800"], NO_DATA: ["?", "Nothing to go on", "bg-slate-100 text-slate-600"],
};
export const Outlook = ({ value }) => <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${OUTLOOK[value][2]}`}><span aria-hidden>{OUTLOOK[value][0]}</span>{OUTLOOK[value][1]}</span>;
export const percent = (value) => (value === null || value === undefined ? "—" : `${value}%`);
export const noRight = (error) => /permission|Only teachers/i.test(error || "");

// A forecast on a line from 0 to 100: the dot is the expected value, the band is the range.
export function RangeBar({ low, high, value, line, label }) {
  if (value === null || value === undefined) return <span className="text-slate-500">—</span>;
  return (
    <span className="flex min-w-[11rem] items-center gap-3" title={label || `Expected ${value}%, between ${low}% and ${high}%`}>
      <span className="relative h-3 flex-1 rounded-full bg-slate-100">
        <span className="absolute inset-y-0 rounded-full bg-blue-200" style={{ left: `${low}%`, width: `${Math.max(0, high - low)}%` }} />
        {line ? <span className="absolute -inset-y-1 w-px bg-slate-500" style={{ left: `${line}%` }} /> : null}
        <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-blue-600" style={{ left: `${value}%` }} />
      </span>
      <span className="w-28 whitespace-nowrap text-sm text-slate-800">{value}% <span className="text-slate-500">({Math.round(low)}–{Math.round(high)})</span></span>
    </span>
  );
}

// Ready charts about teachers, departments or the whole institution, each with its numbers.
export function Board({ kind, title, subtitle, children }) {
  const { can, isReady } = useMe();
  const load = useCallback(() => analyticsApi.board(kind), [kind]);
  const { data, error, isLoading } = useData(load);
  if (isReady && !can("ai-analytics.view_all")) return <NoAccess />;
  return (
    <SystemShell title={title} subtitle={subtitle} crumbs={analyticsCrumbs}>
      <ErrorBanner message={error} />
      {children}
      {isLoading && !data && <p role="status" className="text-sm text-slate-600">Working it out…</p>}
      <div className="grid gap-6 lg:grid-cols-2">
        {data?.charts.map((chart) => (
          <section key={chart.title} aria-label={chart.title} className="min-w-0 space-y-4 rounded-xl border border-slate-200 bg-white p-5">
            <div><h2 className="font-semibold text-slate-800">{chart.title}</h2>{chart.about && <p className="text-sm text-slate-600">{chart.about}</p>}</div>
            {chart.result.rows.length ? <>
              <Bars result={chart.result} />
              {chart.result.rows.length > 1 ? <details><summary className="cursor-pointer text-sm font-medium text-blue-700">All the numbers</summary><div className="mt-3"><ResultTable result={chart.result} /></div></details> : <ResultTable result={chart.result} />}
            </> : <p className="text-sm text-slate-500">No records yet.</p>}
          </section>
        ))}
      </div>
      {data?.hidden > 0 && <p className="text-sm text-slate-600">{data.hidden} more need the right to see the module they come from.</p>}
    </SystemShell>
  );
}
