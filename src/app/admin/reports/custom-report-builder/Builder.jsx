"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMe } from "@/lib/useMe";
import { reportsApi } from "@/lib/reportsApi";
import { Filters, ReportOf, reportCrumbs } from "@/components/erp/ReportParts";
import { ErrorBanner, NoAccess, SystemShell, dangerButton, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const load = () => Promise.all([reportsApi.catalog(), reportsApi.saved()]).then(([catalog, saved]) => ({ ...catalog, saved }));
const FN = { count: "How many", sum: "Total of", avg: "Average of", min: "Lowest", max: "Highest" };
const NUMERIC = ["number", "money", "percent"];
const empty = (dataset) => ({ dataset: dataset.key, columns: dataset.columns.slice(0, 6).map((column) => column.key), filters: [], groupBy: [], measures: [] });

function Editor({ catalog, start, saved, onSaved, canKeep }) {
  const router = useRouter();
  const [spec, setSpec] = useState(() => ({ ...empty(catalog.datasets.find((item) => item.key === start.spec?.dataset) || catalog.datasets[0]), ...start.spec }));
  const [title, setTitle] = useState(start.title || "");
  const [isShared, setShared] = useState(saved?.isShared || false);
  const [asked, setAsked] = useState(() => [...new Set((start.spec?.filters || []).map((item) => item.key))]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const dataset = catalog.datasets.find((item) => item.key === spec.dataset);
  const grouped = spec.groupBy.length > 0 || spec.measures.length > 0;
  const columnLabel = (key) => dataset.columns.find((column) => column.key === key)?.label || key;
  // Another shape has other columns, so the old order no longer fits.
  const set = (patch) => setSpec((previous) => ({ ...previous, ...patch, sort: undefined }));
  const numbers = dataset.columns.filter((column) => NUMERIC.includes(column.type));
  const groups = dataset.columns.flatMap((column) => {
    if (column.type === "date") return ["month", "year"].map((part) => ({ key: `${column.key}:${part}`, label: `${column.label}, by ${part}` }));
    return NUMERIC.includes(column.type) && column.key !== "term" ? [] : [column];
  });
  const measures = spec.measures.length ? spec.measures : [{ fn: "count" }];
  const sortable = grouped
    ? [...spec.groupBy.map((key) => ({ key: key.replace(":", "_"), label: groups.find((item) => item.key === key)?.label || key })), ...measures.map((item) => (item.fn === "count" ? { key: "count", label: FN.count } : { key: `${item.fn}_${item.key}`, label: `${FN[item.fn]} ${columnLabel(item.key)}` }))]
    : dataset.columns.filter((column) => spec.columns.includes(column.key));
  const run = async (work) => { setBusy(true); setProblem(""); try { await work(); } catch (err) { setProblem(friendlyError(err)); } setBusy(false); };
  const keep = (id) => run(async () => { const item = await reportsApi.save(id, { title, spec, isShared }); onSaved(); router.replace(`/admin/reports/custom-report-builder?saved=${item.id}`); });
  const remove = () => {
    if (!saved || !window.confirm(`Delete the report "${saved.title}"?`)) return;
    run(async () => { await reportsApi.remove(saved.id); onSaved(); router.replace("/admin/reports/custom-report-builder"); });
  };
  const toggleColumn = (key) => {
    const next = spec.columns.includes(key) ? spec.columns.filter((item) => item !== key) : [...spec.columns, key];
    if (next.length) set({ columns: next });
  };
  const asGroups = () => set({ groupBy: spec.groupBy.length ? spec.groupBy : [groups.find((item) => item.type === "choice")?.key || groups[0].key], measures });
  const text = JSON.stringify(spec);
  return (
    <>
      <ErrorBanner message={problem} />
      <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700">What the report is about<select id="rb-set" value={spec.dataset} onChange={(e) => { setSpec(empty(catalog.datasets.find((item) => item.key === e.target.value))); setAsked([]); }} className={inputClass}>{catalog.datasets.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>
          <fieldset className="text-sm font-medium text-slate-700"><legend>Shape</legend><div className="mt-3 flex gap-4 font-normal"><label className="flex items-center gap-2"><input type="radio" name="shape" checked={!grouped} onChange={() => set({ groupBy: [], measures: [] })} />A list</label><label className="flex items-center gap-2"><input type="radio" name="shape" checked={grouped} onChange={asGroups} />Numbers by group</label></div></fieldset>
        </div>
        {!grouped ? (
          <fieldset><legend className="text-sm font-medium text-slate-700">Columns</legend><div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">{dataset.columns.map((column) => <label key={column.key} className="flex items-center gap-2"><input type="checkbox" checked={spec.columns.includes(column.key)} onChange={() => toggleColumn(column.key)} />{column.label}</label>)}</div></fieldset>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            <div className="space-y-2"><p className="text-sm font-medium text-slate-700">Group by</p>
              {spec.groupBy.map((key, index) => (
                <div key={index} className="flex items-center gap-2">
                  <select aria-label={`Group ${index + 1}`} value={key} onChange={(e) => set({ groupBy: spec.groupBy.map((item, at) => (at === index ? e.target.value : item)) })} className={`${inputClass} !mt-0`}>{groups.filter((item) => item.key === key || !spec.groupBy.includes(item.key)).map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select>
                  <button onClick={() => set({ groupBy: spec.groupBy.filter((_, at) => at !== index), measures })} aria-label={`Remove group ${index + 1}`} className={linkButton}>Remove</button>
                </div>
              ))}
              {spec.groupBy.length < Math.min(4, groups.length) && <button onClick={() => set({ groupBy: [...spec.groupBy, groups.find((item) => !spec.groupBy.includes(item.key)).key] })} className={linkButton}>Add a group</button>}
            </div>
            <div className="space-y-2"><p className="text-sm font-medium text-slate-700">Numbers</p>
              {measures.map((measure, index) => {
                const change = (patch) => set({ measures: measures.map((item, at) => (at === index ? { ...item, ...patch } : item)) });
                return (
                  <div key={index} className="flex items-center gap-2">
                    <select aria-label={`Calculation ${index + 1}`} value={measure.fn} onChange={(e) => change({ fn: e.target.value, key: e.target.value === "count" ? undefined : measure.key || numbers[0]?.key })} className={`${inputClass} !mt-0`}>{Object.entries(FN).filter(([fn]) => fn === "count" || numbers.length).map(([fn, label]) => <option key={fn} value={fn}>{label}</option>)}</select>
                    {measure.fn !== "count" && <select aria-label={`Number ${index + 1}`} value={measure.key} onChange={(e) => change({ key: e.target.value })} className={`${inputClass} !mt-0`}>{numbers.filter((column) => measure.fn !== "sum" || column.type !== "percent").map((column) => <option key={column.key} value={column.key}>{column.label}</option>)}</select>}
                    <button onClick={() => set({ measures: measures.filter((_, at) => at !== index) })} disabled={measures.length < 2} aria-label={`Remove number ${index + 1}`} className={`${linkButton} disabled:opacity-40`}>Remove</button>
                  </div>
                );
              })}
              {measures.length < 6 && numbers.length > 0 && <button onClick={() => set({ measures: [...measures, { fn: "avg", key: numbers[0].key }] })} className={linkButton}>Add a number</button>}
            </div>
          </div>
        )}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-3"><p className="text-sm font-medium text-slate-700">Filters</p><select aria-label="Add a filter" value="" onChange={(e) => e.target.value && setAsked([...asked, e.target.value])} className={`${inputClass} !mt-0 !w-auto`}><option value="">Add a filter…</option>{dataset.columns.filter((column) => !asked.includes(column.key)).map((column) => <option key={column.key} value={column.key}>{column.label}</option>)}</select>{asked.length > 0 && <button onClick={() => { setAsked([]); setSpec({ ...spec, filters: [] }); }} className={linkButton}>Clear the filters</button>}</div>
          <Filters dataset={dataset} keys={asked} filters={spec.filters} onChange={(filters) => setSpec({ ...spec, filters })} />
        </div>
        <div className="flex flex-wrap items-end gap-3"><label className="text-sm font-medium text-slate-700">Sort by<select id="rb-sort" value={spec.sort?.key || ""} onChange={(e) => setSpec({ ...spec, sort: e.target.value ? { key: e.target.value, desc: spec.sort?.desc || false } : undefined })} className={inputClass}><option value="">As it comes</option>{sortable.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></label>{spec.sort && <label className="flex items-center gap-2 pb-2 text-sm text-slate-700"><input type="checkbox" checked={Boolean(spec.sort.desc)} onChange={(e) => setSpec({ ...spec, sort: { ...spec.sort, desc: e.target.checked } })} />Largest or latest first</label>}</div>
        {canKeep && (
          <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4">
            <label className="min-w-56 flex-1 text-sm font-medium text-slate-700">Name, to keep this report<input id="rb-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className={inputClass} /></label>
            <label className="flex items-center gap-2 pb-2 text-sm text-slate-700"><input type="checkbox" checked={isShared} onChange={(e) => setShared(e.target.checked)} />Others may open it</label>
            {saved?.isMine && <button onClick={() => keep(saved.id)} disabled={busy || !title.trim()} className={primaryButton}>Save changes</button>}
            <button onClick={() => keep(null)} disabled={busy || !title.trim()} className={saved?.isMine ? secondaryButton : primaryButton}>{saved ? "Keep as a new one" : "Keep report"}</button>
            {saved?.isMine && <button onClick={remove} disabled={busy} className={dangerButton}>Delete</button>}
          </div>
        )}
      </section>
      <ReportOf key={text} text={text} title={title || dataset.label} dataset={dataset} />
    </>
  );
}

export default function Builder() {
  const params = useSearchParams();
  const { can, isReady } = useMe();
  const { data, error, reload } = useData(load);
  if (isReady && !can("reports.read")) return <NoAccess />;
  const saved = data?.saved.find((item) => item.id === params.get("saved"));
  const preset = data?.presets.find((item) => item.key === params.get("preset"));
  return (
    <SystemShell title={saved?.title || "Make a Report"} subtitle="Choose what it is about, then the columns or groups. The result is below and changes as you choose." crumbs={reportCrumbs}>
      <ErrorBanner message={error} />
      {data && params.get("saved") && !saved && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">This kept report was not found, or you may not see its data. You can make a new one here.</p>}
      {data && !data.datasets.length && <NoAccess message="Your role can open reports, but not the data of any module. Ask your administrator." />}
      {data?.datasets.length > 0 && <Editor key={`${saved?.id}-${preset?.key}`} catalog={data} start={saved || preset || {}} saved={saved} onSaved={reload} canKeep={can("reports.create")} />}
    </SystemShell>
  );
}
