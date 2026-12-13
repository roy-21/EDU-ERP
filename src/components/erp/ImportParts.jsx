"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { uploadFile, saveBlob } from "@/lib/libraryApi";
import { importsApi } from "@/lib/reportsApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, NoAccess, SystemShell, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

export const importCrumbs = [{ href: "/admin/import-export", label: "Import and export" }];
const JOB_STATE = { CHECKED: "Waiting for you", RUNNING: "Working", STOPPED: "Stopped halfway", DONE: "Done" };

function JobView({ id, onClose }) {
  const load = useCallback(() => importsApi.get(id), [id]);
  const { data: job, error, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [only, setOnly] = useState(false);
  const isRunning = job?.state === "RUNNING";
  // While it runs, each answer asks again a moment later.
  useEffect(() => {
    if (!isRunning) return undefined;
    const timer = setTimeout(reload, 1500);
    return () => clearTimeout(timer);
  }, [isRunning, job, reload]);
  const start = async () => {
    setBusy(true);
    setProblem("");
    try { await importsApi.start(id); reload(); } catch (err) { setProblem(friendlyError(err)); }
    setBusy(false);
  };
  if (!job) return <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5"><ErrorBanner message={error} />{error ? <button onClick={onClose} className={secondaryButton}>Back</button> : <p className="text-sm text-slate-500">Reading…</p>}</section>;
  const bad = job.total - job.ready, word = job.mode === "CREATE" ? "added" : "changed";
  const columns = job.columns.filter((column) => column.field), unknown = job.columns.filter((column) => !column.field && column.title);
  const isBad = (row) => row.problems.length > 0 || (row.result && !row.result.ok);
  const rows = job.rows.filter((row) => !only || isBad(row)), finished = job.done + job.failed;
  const stateOf = (row) => (row.problems.length ? row.problems.join(" ") : row.result ? (row.result.ok ? `Saved${row.result.text ? ` as ${row.result.text}` : ""}` : row.result.text) : job.state === "CHECKED" ? "Ready" : "Waiting");
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-semibold text-slate-800">{job.label}: {job.fileName}</h2>
          <p role="status" className="mt-1 text-sm text-slate-600">{job.state === "CHECKED" ? `${job.ready} of ${job.total} rows can be ${word}${bad ? `; ${bad} have a mistake and will be left out` : ""}. Nothing is saved yet.` : `${JOB_STATE[job.state]}: ${job.done} ${word}${job.failed ? `, ${job.failed} refused` : ""}${bad ? `, ${bad} left out` : ""}.`}</p></div>
        <div className="flex flex-wrap gap-2">
          {(job.state === "CHECKED" || job.state === "STOPPED") && job.ready > 0 && <button onClick={start} disabled={busy} className={primaryButton}>{job.state === "STOPPED" ? "Go on" : job.mode === "CREATE" ? `Add ${job.ready}` : `Change ${job.ready}`}</button>}
          {(bad > 0 || (job.state === "DONE" && job.failed > 0)) && <button onClick={() => saveBlob(`/imports/${id}/leftovers`, `${job.kind}-to-correct.xlsx`).catch((err) => setProblem(friendlyError(err)))} className={secondaryButton}>Download the rows to correct</button>}
          <button onClick={onClose} className={secondaryButton}>{job.state === "CHECKED" ? "Choose another file" : "Send another file"}</button>
        </div>
      </div>
      <ErrorBanner message={problem || error} />
      {isRunning && <div role="progressbar" aria-label="Rows finished" aria-valuemin={0} aria-valuemax={job.ready} aria-valuenow={finished} className="h-2 overflow-hidden rounded bg-slate-200"><div className="h-full bg-blue-600" style={{ width: `${Math.round((finished * 100) / Math.max(1, job.ready))}%` }} /></div>}
      {job.state === "STOPPED" && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The server was restarted while this ran. Go on from where it stopped. A few rows may be tried again; a record that already exists is refused, not made twice.</p>}
      {unknown.length > 0 && job.state === "CHECKED" && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">These columns are not known and are left out: {unknown.map((column) => column.title).join(", ")}.</p>}
      {(bad > 0 || job.failed > 0) && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Only rows with a mistake</label>}
      <DataTable columns={["Line", "State", ...columns.map((column) => column.label)]} emptyMessage="No rows." hasRows={rows.length > 0} minWidth={columns.length > 6 ? "min-w-[1200px]" : "min-w-[800px]"}>
        {rows.map((row) => <tr key={row.line} className={`border-b border-slate-100 align-top ${isBad(row) ? "bg-red-50" : ""}`}><td className="px-4 py-2 text-slate-500">{row.line}</td><td className={`min-w-64 px-4 py-2 ${isBad(row) ? "text-red-800" : "text-slate-700"}`}>{stateOf(row)}</td>{columns.map((column) => <td key={column.field} className="px-4 py-2 text-slate-600">{row.values[column.field] || ""}</td>)}</tr>)}
      </DataTable>
      {job.total > job.shown && <p className="text-sm text-slate-500">The first {job.shown} of {job.total} rows are shown.</p>}
    </section>
  );
}

// Upload, look at what was understood, then carry it out. `mode` is CREATE or UPDATE.
export function ImportDesk({ mode, title, subtitle, children }) {
  const params = useSearchParams(), router = useRouter();
  const { can, isReady } = useMe();
  const { data, error } = useData(importsApi.kinds);
  const [kindKey, setKindKey] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const jobId = params.get("job");
  if (isReady && !can("import-export.create")) return <NoAccess />;
  const isNew = mode === "CREATE";
  const kinds = (data || []).filter((kind) => (isNew ? kind.canCreate : kind.canUpdate));
  const kind = kinds.find((item) => item.key === kindKey) || kinds[0];
  const fields = (kind?.fields || []).filter((field) => (isNew ? !field.updateOnly : !field.createOnly));
  const send = async (file) => {
    if (!file || !kind) return;
    setBusy(true);
    setProblem("");
    try { const job = await uploadFile(`/imports?kind=${kind.key}&mode=${mode}`, file); router.replace(`?job=${job.id}`, { scroll: false }); } catch (err) { setProblem(friendlyError(err)); }
    setBusy(false);
  };
  const template = (format) => {
    if (kind) saveBlob(`/imports/template/${kind.key}?mode=${mode}&format=${format}`, `${kind.key}-${isNew ? "template" : "list"}.${format}`).catch((err) => setProblem(friendlyError(err)));
  };
  const about = (field) => `${(isNew ? field.required : field.label === kind?.idLabel) ? " (needed)" : ""}${field.options ? `: ${field.options.join(", ")}` : ""}${isNew && field.note ? `: ${field.note}` : ""}`;
  return (
    <SystemShell title={title} subtitle={subtitle} crumbs={importCrumbs}>
      <ErrorBanner message={error || problem} />
      {data && !kinds.length && <NoAccess message={`Your role may not ${isNew ? "add" : "change"} students, teachers, staff or courses. Ask your administrator.`} />}
      {jobId ? <JobView key={jobId} id={jobId} onClose={() => router.replace("?", { scroll: false })} /> : kind && (
        <section className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
          <ol className="grid gap-5 md:grid-cols-3">
            <li><h2 className="font-semibold text-slate-800">1. What the file holds</h2><select id="im-kind" aria-label="What the file holds" value={kind.key} onChange={(e) => setKindKey(e.target.value)} className={inputClass}>{kinds.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select></li>
            <li><h2 className="font-semibold text-slate-800">2. {isNew ? "Download the template" : "Download the present list"}</h2><p className="mt-1 text-sm text-slate-600">{isNew ? "Write your rows under the first line and delete the example. Your own file works too, if its first line has the same names." : `Change what you need. Keep the column "${kind.idLabel}": each record is found by it. You may delete the rows and columns that do not change. An empty cell changes nothing.`}</p><span className="mt-2 flex gap-2"><button onClick={() => template("xlsx")} className={secondaryButton}>Excel</button><button onClick={() => template("csv")} className={secondaryButton}>CSV</button></span></li>
            <li><h2 className="font-semibold text-slate-800">3. Send it back</h2><p className="mt-1 text-sm text-slate-600">Excel (.xlsx) or CSV, up to 3,000 rows. You see every row before anything is saved.</p><label className={`${primaryButton} relative mt-2 inline-block cursor-pointer focus-within:ring-2 focus-within:ring-blue-300`}>{busy ? "Reading…" : "Choose a file"}<input id="im-file" type="file" accept=".xlsx,.csv,.txt" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; send(file); e.target.value = ""; }} className="sr-only" /></label></li>
          </ol>
          <details className="text-sm text-slate-700"><summary className="cursor-pointer font-medium">Columns of this file</summary><ul className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{fields.map((field) => <li key={field.key}><strong className="font-medium">{field.label}</strong>{about(field)}</li>)}</ul></details>
        </section>
      )}
      {!jobId && children}
    </SystemShell>
  );
}

export function ImportHistory() {
  const { data, error, isLoading, reload } = useData(importsApi.list);
  const router = useRouter();
  return (
    <section className="rounded-xl border border-slate-200 bg-white"><h2 className="p-5 pb-3 font-semibold text-slate-800">Earlier files</h2>
      <DataTable columns={["File", "Holds", "State", "Rows", "When", "By"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} emptyMessage="No file was sent yet." hasRows={Boolean(data?.length)}>
        {data?.map((job) => <tr key={job.id} className="border-b border-slate-100"><td className="px-4 py-3"><button onClick={() => router.push(`/admin/import-export/${job.mode === "CREATE" ? "csv-import" : "bulk-update"}?job=${job.id}`)} className={linkButton}>{job.fileName}</button></td><td className="px-4 py-3 text-slate-600">{job.label}, {job.mode === "CREATE" ? "new" : "changes"}</td><td className="px-4 py-3 text-slate-600">{JOB_STATE[job.state]}</td><td className="px-4 py-3 text-slate-600">{job.done} saved, {job.failed + job.total - job.ready} not</td><td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(job.createdAt)}</td><td className="px-4 py-3 text-slate-600">{job.by}</td></tr>)}
      </DataTable>
    </section>
  );
}

// Does one thing to many records, one after the other, and says what happened to each.
export function useBulk() {
  const [state, setState] = useState({ busy: false, of: 0, results: [] });
  const run = async (items, label, work) => {
    const results = [];
    setState({ busy: true, of: items.length, results: [] });
    for (const item of items) {
      let problem = "";
      try { await work(item); } catch (err) { problem = friendlyError(err); }
      results.push({ id: item.id, label: label(item), ok: !problem, text: problem });
      setState({ busy: true, of: items.length, results: [...results] });
    }
    setState({ busy: false, of: items.length, results });
  };
  return { ...state, run, clear: () => setState({ busy: false, of: 0, results: [] }) };
}
export function BulkResult({ bulk, word }) {
  if (!bulk.of) return null;
  const bad = bulk.results.filter((item) => !item.ok);
  return (
    <section role="status" className={`rounded-xl border p-4 text-sm ${bulk.busy || !bad.length ? "border-green-200 bg-green-50 text-green-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
      <p className="font-medium">{bulk.busy ? `Working: ${bulk.results.length} of ${bulk.of}` : `${bulk.results.length - bad.length} ${word}${bad.length ? `, ${bad.length} not` : ""}.`}</p>
      {bad.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{bad.map((item) => <li key={item.id}>{item.label}: {item.text}</li>)}</ul>}
    </section>
  );
}

// A table whose rows are ticked.
export function PickTable({ columns, rows, cells, picked, setPicked, label, ...table }) {
  const all = rows.length > 0 && rows.every((row) => picked.has(row.id));
  const toggle = (id) => { const next = new Set(picked); if (next.has(id)) next.delete(id); else next.add(id); setPicked(next); };
  return (
    <>
      <label className="flex items-center gap-2 px-4 pb-3 text-sm text-slate-700"><input type="checkbox" checked={all} disabled={!rows.length} onChange={() => setPicked(all ? new Set() : new Set(rows.map((row) => row.id)))} />All {rows.length} shown</label>
      <DataTable columns={["Choose", ...columns]} hasRows={rows.length > 0} {...table}>
        {rows.map((row) => <tr key={row.id} className="border-b border-slate-100"><td className="px-4 py-2"><input type="checkbox" aria-label={label(row)} checked={picked.has(row.id)} onChange={() => toggle(row.id)} /></td>{cells(row).map((cell, index) => <td key={columns[index]} className="px-4 py-2 text-slate-700">{cell}</td>)}</tr>)}
      </DataTable>
    </>
  );
}
