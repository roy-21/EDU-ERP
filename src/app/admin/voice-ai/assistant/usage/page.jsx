"use client";

import { useCallback, useState } from "react";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, filterClass, useData } from "@/components/erp/ui";
import { CRUMBS, SectionTabs } from "../_components/assistantUi";

// AI tokens this institution used: by operation, role, person, model and over time.

const OPERATIONS = {
  ANSWER: "Answering questions",
  RESPELL: "Respelling questions for a second search",
  DRAFT: "Drafting reviewed answers",
  EMBED_QUERY: "Searching by meaning",
  EMBED_DOCUMENT: "Reading documents",
};
const n = (value) => Number(value || 0).toLocaleString("en-US");
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

function Breakdown({ title, rows, label = (row) => row.key }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-1">
      <h2 className="px-3 pt-3 font-bold text-slate-800">{title}</h2>
      <DataTable columns={["", "Input", "Output", "Total", "Calls"]} hasRows={rows.length > 0} emptyMessage="No AI use in this period." minWidth="min-w-[480px]">
        {rows.map((row) => (
          <tr key={row.userId || row.key} className="border-b border-slate-100">
            <td className="px-4 py-2 font-medium text-slate-800">{label(row)}</td>
            <td className="px-4 py-2 tabular-nums text-slate-600">{n(row.input)}</td>
            <td className="px-4 py-2 tabular-nums text-slate-600">{n(row.output)}</td>
            <td className="px-4 py-2 tabular-nums font-medium text-slate-800">{n(row.total)}</td>
            <td className="px-4 py-2 tabular-nums text-slate-600">{n(row.calls)}</td>
          </tr>
        ))}
      </DataTable>
    </section>
  );
}

// One series (tokens per day): one hue, thin bars rounded at the data end, a tooltip on hover.
function DailyBars({ rows }) {
  const [hover, setHover] = useState(null);
  if (rows.length === 0) return null;
  const max = Math.max(...rows.map((row) => row.total), 1);
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-bold text-slate-800">Tokens per day</h2>
      <p className="mb-3 text-sm text-slate-500">Highest day: {n(max)} tokens</p>
      <div className="relative flex h-40 items-end gap-[2px] border-b border-slate-200" role="img" aria-label="Tokens per day; the table below lists the same numbers">
        {rows.map((row) => (
          <div key={row.key} className="flex h-full flex-1 items-end" onMouseEnter={() => setHover(row)} onMouseLeave={() => setHover(null)}>
            <div className={`w-full rounded-t ${hover?.key === row.key ? "bg-blue-800" : "bg-blue-600"}`} style={{ height: `${Math.max(2, (row.total / max) * 100)}%` }} />
          </div>
        ))}
        {hover && (
          <div className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow">
            <p className="font-medium">{hover.key}</p>
            <p>{n(hover.total)} tokens · {n(hover.calls)} calls</p>
          </div>
        )}
      </div>
      <div className="mt-1 flex justify-between text-xs text-slate-500"><span>{rows[0].key}</span><span>{rows[rows.length - 1].key}</span></div>
    </section>
  );
}

export default function UsagePage() {
  const { can, isReady } = useMe();
  const allowed = can("voice-ai.view_token_usage");
  const [filters, setFilters] = useState({ from: daysAgo(30), to: daysAgo(0), role: "", userId: "", operation: "" });
  const [period, setPeriod] = useState("daily");
  const load = useCallback(() => (allowed ? assistantApi.usage(filters) : Promise.resolve(null)), [allowed, filters]);
  const { data, error, isLoading } = useData(load);
  const set = (key) => (event) => setFilters({ ...filters, [key]: event.target.value });

  if (!isReady) return null;
  if (!allowed) return <NoAccess />;
  const totals = data?.totals;
  const stats = totals ? [
    { label: "Total tokens", value: n(totals.total) },
    { label: "Input tokens", value: n(totals.input) },
    { label: "Output tokens", value: n(totals.output) },
    { label: "AI calls", value: n(totals.calls) },
  ] : [];

  return (
    <SystemShell title="Token Usage" crumbs={CRUMBS} subtitle="Tokens the AI used for this institution. Counted on every model call; nothing about the questions themselves is shown here.">
      <SectionTabs can={can} />
      <ErrorBanner message={error} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm text-slate-600">From<input type="date" value={filters.from} onChange={set("from")} className={`${filterClass} block`} /></label>
        <label className="text-sm text-slate-600">To<input type="date" value={filters.to} min={filters.from} onChange={set("to")} className={`${filterClass} block`} /></label>
        <label className="text-sm text-slate-600">Operation
          <select value={filters.operation} onChange={set("operation")} className={`${filterClass} block`}>
            <option value="">All</option>{Object.entries(OPERATIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-600">Role
          <select value={filters.role} onChange={set("role")} className={`${filterClass} block`}>
            <option value="">All</option>{(data?.byRole || []).filter((row) => row.key !== "—").map((row) => <option key={row.key} value={row.key}>{row.key}</option>)}
            {filters.role && !(data?.byRole || []).some((row) => row.key === filters.role) && <option value={filters.role}>{filters.role}</option>}
          </select>
        </label>
        <label className="text-sm text-slate-600">Person
          <select value={filters.userId} onChange={set("userId")} className={`${filterClass} block`}>
            <option value="">All</option>{(data?.byUser || []).filter((row) => row.userId).map((row) => <option key={row.userId} value={row.userId}>{row.key}</option>)}
          </select>
        </label>
      </div>
      <StatGrid stats={stats} isLoading={isLoading} />
      {data && (
        <>
          <DailyBars rows={data.daily} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Breakdown title="By AI operation" rows={data.byOperation} label={(row) => OPERATIONS[row.key] || row.key} />
            <Breakdown title="By model" rows={data.byModel} />
            <Breakdown title="By role" rows={data.byRole} label={(row) => (row.key === "—" || !row.key ? "System" : row.key)} />
            <Breakdown title="By person" rows={data.byUser} />
          </div>
          <section className="space-y-2">
            <div className="flex flex-wrap gap-1">
              {[["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]].map(([key, label]) => (
                <button key={key} onClick={() => setPeriod(key)} aria-pressed={period === key}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium ${period === key ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}</button>
              ))}
            </div>
            <Breakdown title={`${period[0].toUpperCase()}${period.slice(1)} usage`} rows={data[period]} label={(row) => (period === "daily" ? row.key : `${period === "weekly" ? "Week of" : "Month of"} ${row.key}`)} />
          </section>
        </>
      )}
    </SystemShell>
  );
}
