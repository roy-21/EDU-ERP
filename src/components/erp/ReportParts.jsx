"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useMe } from "@/lib/useMe";
import { escapeHtml, printPage, tableHtml } from "@/lib/paper";
import { reportsApi } from "@/lib/reportsApi";
import { todayLocal } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, friendlyError, inputClass, linkButton, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

export const reportCrumbs = [{ href: "/admin/reports", label: "Reports" }];
const DAYS = [["", "Any time"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last year"]];

export const showValue = (value, type) => {
  if (value === null || value === undefined || value === "") return "—";
  if (type === "money") return money(value);
  if (type === "percent") return `${value}%`;
  return typeof value === "number" ? value.toLocaleString("en-GB") : value;
};
const isNumber = (type) => ["number", "money", "percent"].includes(type);

// One bar a group, longest first unless the groups are months or years. The table below holds the same numbers.
export function Bars({ result, title, keepOrder = false }) {
  const at = result.columns.findLastIndex((column) => isNumber(column.type));
  const measure = result.columns[at];
  const labels = result.columns.slice(0, at).filter((column) => !isNumber(column.type) || column.key === "term").length;
  if (!measure || !labels || result.rows.length < 2) return null;
  const inTime = /_(month|year)$/.test(result.columns[0].key);
  const rows = result.rows.map((row) => ({ label: row.slice(0, labels).filter((value) => value !== null && value !== "").join(" · ") || "None", value: Number(row[at]) || 0 }));
  if (!inTime && !keepOrder) rows.sort((a, b) => b.value - a.value);
  const shown = inTime ? rows.slice(-14) : rows.slice(0, 14), most = measure.type === "percent" ? 100 : Math.max(...shown.map((row) => row.value), 1);
  return (
    <figure className="min-w-0">
      <figcaption className="text-sm font-medium text-slate-700">{title || measure.label}{shown.length < rows.length ? ` (${inTime ? "latest" : "top"} ${shown.length} of ${rows.length})` : ""}</figcaption>
      <ul className="mt-3 space-y-2">
        {shown.map((row, index) => (
          <li key={`${row.label}-${index}`} className="grid grid-cols-[minmax(0,10rem)_1fr] items-center gap-3 text-sm" title={`${row.label}: ${showValue(row.value, measure.type)}`}>
            <span className="truncate text-slate-700">{row.label}</span>
            <span className="flex items-center gap-2"><span className="h-3 min-w-0.5 rounded-r bg-blue-600" style={{ width: `calc((100% - 6.5rem) * ${Math.max(0, row.value) / most})` }} /><span className="whitespace-nowrap text-slate-800">{showValue(row.value, measure.type)}</span></span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export function ResultTable({ result, isLoading, error, onRetry }) {
  const columns = result?.columns || [];
  return (
    <DataTable columns={columns.length ? columns.map((column) => column.label) : ["Report"]} isLoading={isLoading} loadError={error} onRetry={onRetry} emptyMessage="Nothing matches. Change the filters." hasRows={Boolean(result?.rows.length)} minWidth={columns.length > 5 ? "min-w-[900px]" : "min-w-[480px]"}>
      {result?.rows.map((row, index) => <tr key={index} className="border-b border-slate-100">{row.map((value, at) => <td key={columns[at].key} className={`px-4 py-2 ${at ? "text-slate-600" : "font-medium text-slate-800"} ${isNumber(columns[at].type) || columns[at].type === "date" ? "whitespace-nowrap" : ""}`}>{showValue(value, columns[at].type)}</td>)}</tr>)}
      {result?.totals && <tr className="bg-slate-50 font-semibold text-slate-800">{result.totals.map((value, at) => <td key={columns[at].key} className="px-4 py-2">{value === null ? (at ? "" : "All") : showValue(value, columns[at].type)}</td>)}</tr>}
    </DataTable>
  );
}

// A choice filter fetches its own list.
function FilterField({ dataset, column, filters, onChange }) {
  const load = useCallback(() => (column.type === "choice" ? reportsApi.values(dataset, column.key) : Promise.resolve([])), [dataset, column]);
  const { data: values } = useData(load);
  const valueOf = (op) => filters.find((item) => item.key === column.key && item.op === op)?.value || "";
  const set = (op, value, drop = [op]) => onChange([...filters.filter((item) => item.key !== column.key || !drop.includes(item.op)), ...(value ? [{ key: column.key, op, value }] : [])]);
  const id = `rf-${column.key}`;
  if (column.type === "date") return (
    <fieldset className="text-sm font-medium text-slate-700 sm:col-span-2"><legend>{column.label}</legend>
      <div className="flex flex-wrap items-end gap-2">
        <select aria-label={`${column.label}: time`} value={valueOf("last")} onChange={(e) => set("last", e.target.value, ["last", "gte", "lte"])} className={`${inputClass} !w-auto`}>{DAYS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <label className="text-xs font-normal">From<input id={`${id}-from`} type="date" value={valueOf("gte")} onChange={(e) => set("gte", e.target.value, ["gte", "last"])} className={`${inputClass} !mt-0.5`} /></label>
        <label className="text-xs font-normal">To<input id={`${id}-to`} type="date" value={valueOf("lte")} onChange={(e) => set("lte", e.target.value, ["lte", "last"])} className={`${inputClass} !mt-0.5`} /></label>
      </div>
    </fieldset>
  );
  if (column.type === "choice") return (
    <label className="text-sm font-medium text-slate-700">{column.label}<select id={id} value={valueOf("eq")} onChange={(e) => set("eq", e.target.value, ["eq", "ne"])} className={inputClass}><option value="">All</option>{[...new Set([...(valueOf("eq") ? [valueOf("eq")] : []), ...(values || [])])].map((value) => <option key={value}>{value}</option>)}</select></label>
  );
  if (isNumber(column.type)) return (
    <fieldset className="text-sm font-medium text-slate-700"><legend>{column.label}</legend><span className="flex gap-2"><input id={id} type="number" step="any" aria-label={`${column.label}: at least`} placeholder="From" value={valueOf("gte")} onChange={(e) => set("gte", e.target.value)} className={inputClass} /><input type="number" step="any" aria-label={`${column.label}: at most`} placeholder="To" value={valueOf("lte")} onChange={(e) => set("lte", e.target.value)} className={inputClass} /></span></fieldset>
  );
  return <label className="text-sm font-medium text-slate-700">{column.label}<input id={id} value={valueOf("contains")} maxLength={100} placeholder="Contains" onChange={(e) => set("contains", e.target.value)} className={inputClass} /></label>;
}
export function Filters({ dataset, keys, filters, onChange }) {
  const columns = keys.map((key) => dataset.columns.find((column) => column.key === key)).filter(Boolean);
  return columns.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{columns.map((column) => <FilterField key={`${dataset.key}-${column.key}`} dataset={dataset.key} column={column} filters={filters} onChange={onChange} />)}</div> : null;
}

// The result with its chart and the ways to take it away. `text` is the report's choices as JSON:
// give it as the key too, so the report is read once for each choice.
export function ReportOf({ text, title, dataset }) {
  const [spec] = useState(() => JSON.parse(text));
  const load = useCallback(() => new Promise((resolve) => setTimeout(resolve, 250)).then(() => reportsApi.run(spec)), [spec]);
  const { data: result, error, isLoading, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const save = async (format) => {
    setBusy(format);
    setProblem("");
    try { await reportsApi.file(spec, title, format); } catch (err) { setProblem(friendlyError(err)); }
    setBusy("");
  };
  const print = () => {
    if (!result) return;
    const OPS = { eq: "is", ne: "is not", contains: "has", gte: "from", lte: "to", last: "in the last days:" };
    const words = (spec.filters || []).filter((item) => item.value).map((item) => `${dataset?.columns.find((column) => column.key === item.key)?.label || item.key} ${OPS[item.op] || ""} ${item.value}`).join("; ");
    const line = `${todayLocal()}. ${result.total} rows${result.truncated ? `, the first ${result.rows.length} printed` : ""}. ${words}`;
    const body = result.rows.map((row) => row.map((value, at) => showValue(value, result.columns[at].type)));
    if (result.totals) body.push(result.totals.map((value, at) => (value === null ? (at ? "" : "All") : showValue(value, result.columns[at].type))));
    try {
      printPage({ title, landscape: result.columns.length > 6, body: `<h1>${escapeHtml(title)}</h1><p class="muted">${escapeHtml(line)}</p>${tableHtml(result.columns.map((column) => column.label), body)}` });
    } catch (err) { setProblem(friendlyError(err)); }
  };
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className="text-sm text-slate-600">{isLoading ? "Reading…" : result ? `${result.total.toLocaleString("en-GB")} row${result.total === 1 ? "" : "s"}${result.truncated ? `; the first ${result.rows.length.toLocaleString("en-GB")} are shown, a file holds them all` : ""}` : ""}</p>
        <div className="flex flex-wrap gap-2"><button onClick={() => save("xlsx")} disabled={Boolean(busy) || !result} className={secondaryButton}>{busy === "xlsx" ? "Making…" : "Excel"}</button><button onClick={() => save("csv")} disabled={Boolean(busy) || !result} className={secondaryButton}>{busy === "csv" ? "Making…" : "CSV"}</button><button onClick={print} disabled={!result} className={secondaryButton}>Print or PDF</button></div>
      </div>
      <ErrorBanner message={problem} />
      {result && (spec.groupBy?.length || spec.measures?.length) ? <Bars result={result} keepOrder={Boolean(spec.sort)} /> : null}
      <ResultTable result={result} isLoading={isLoading && !result} error={error} onRetry={reload} />
    </section>
  );
}

// Ready reports about one thing: choose one, narrow it, take it away.
export function ReportGroup({ group, title, subtitle }) {
  const { can, isReady } = useMe();
  const { data: catalog, error } = useData(reportsApi.catalog);
  const [key, setKey] = useState("");
  const [filters, setFilters] = useState(null);
  if (isReady && !can("reports.read")) return <NoAccess />;
  const presets = (catalog?.presets || []).filter((preset) => preset.group === group);
  const preset = presets.find((item) => item.key === key) || presets[0];
  const dataset = catalog?.datasets.find((item) => item.key === preset?.spec.dataset);
  const own = filters || preset?.spec.filters || [];
  const text = preset ? JSON.stringify({ ...preset.spec, filters: own }) : "";
  return (
    <SystemShell title={title} subtitle={subtitle} crumbs={reportCrumbs}>
      <ErrorBanner message={error} />
      {catalog && !presets.length && <NoAccess message="These reports need the right to see the module they come from. Ask your administrator." />}
      {preset && dataset && <>
        <div role="group" aria-label="Report" className="flex flex-wrap gap-2">{presets.map((item) => <button key={item.key} aria-pressed={item.key === preset.key} onClick={() => { setKey(item.key); setFilters(null); }} className={item.key === preset.key ? primaryButton : secondaryButton}>{item.title}</button>)}</div>
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-slate-600">{preset.about}</p><Link href={`/admin/reports/custom-report-builder?preset=${preset.key}`} className={linkButton}>Change the columns</Link></div>
          <Filters key={preset.key} dataset={dataset} keys={preset.ask} filters={own} onChange={setFilters} />
        </section>
        <ReportOf key={text} text={text} title={preset.title} dataset={dataset} />
      </>}
    </SystemShell>
  );
}
