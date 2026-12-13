"use client";

import { useCallback, useState } from "react";
import { ErrorBanner, filterClass, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { useMe } from "@/lib/useMe";
import { LoadState, MonitoringShell, Note, State, count, useLiveData } from "../_components/monitoringUi";

const SOURCE = { API: "Request", JOB: "Background job" };

function ChangeStatus({ item, onChanged }) {
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const open = item.status === "OPEN";
  const label = open ? "Mark as resolved" : "Open again";
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await monitoringApi.setErrorStatus(item.id, open ? "RESOLVED" : "OPEN", note);
      setAsking(false);
      setNote("");
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  if (!asking) return <button onClick={() => setAsking(true)} className={secondaryButton}>{label}</button>;
  return (
    <form onSubmit={save} className="space-y-2">
      <ErrorBanner message={error} />
      <textarea rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} aria-label="Note" className={inputClass}
        placeholder={open ? "What was done? (optional)" : "Why is it open again? (optional)"} />
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={primaryButton}>{label}</button>
        <button type="button" onClick={() => setAsking(false)} className={secondaryButton}>Cancel</button>
      </div>
    </form>
  );
}

function ErrorItem({ item, mayChange, onChanged }) {
  const open = item.status === "OPEN";
  return (
    <li className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-full">
          <p className="break-words font-semibold text-slate-900">{item.message || item.place}</p>
          <p className="mt-1 break-words text-sm text-slate-600">
            {SOURCE[item.source]}{item.message && `: ${item.place}`}{item.httpStatus && `, answered ${item.httpStatus}`}{item.institutionName && `, ${item.institutionName}`}
          </p>
          <p className="mt-1 text-sm text-slate-500">{item.times === 1 ? `Once, ${formatDateTime(item.lastAt)}` : `${count(item.times)} times, from ${formatDateTime(item.firstAt)} to ${formatDateTime(item.lastAt)}`}</p>
          {item.reference && <p className="mt-1 text-sm text-slate-500">Last reference: <span className="break-all font-mono text-xs text-slate-700">{item.reference}</span></p>}
        </div>
        <div className="flex flex-wrap gap-1">
          {open && item.cameBack > 0 && <State tone="amber">Came back after being resolved</State>}
          <State tone={open ? "red" : "green"}>{open ? "Open" : "Resolved"}</State>
        </div>
      </div>
      {!open && <p className="text-sm text-slate-600">Resolved by {item.resolvedBy || "someone"}, {formatDateTime(item.resolvedAt)}.</p>}
      {item.note && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-800">Note: {item.note}</p>}
      {item.stack && (
        <details className="text-sm">
          <summary className="cursor-pointer text-blue-700">Where in the code</summary>
          <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-800">{item.stack}</pre>
        </details>
      )}
      {mayChange && <ChangeStatus key={item.status} item={item} onChanged={onChanged} />}
    </li>
  );
}

function Errors() {
  const { can } = useMe();
  const [filters, setFilters] = useState({ status: "OPEN", source: "ALL", search: "", page: 1 });
  const load = useCallback(() => monitoringApi.errors(filters), [filters]);
  const result = useLiveData(load);
  const { data, reload } = result;
  const set = (change) => setFilters((now) => ({ ...now, page: 1, ...change }));
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <select value={filters.status} onChange={(event) => set({ status: event.target.value })} aria-label="State" className={filterClass}>
          <option value="OPEN">Open</option>
          <option value="RESOLVED">Resolved</option>
          <option value="ALL">Open and resolved</option>
        </select>
        {data?.whole && (
          <select value={filters.source} onChange={(event) => set({ source: event.target.value })} aria-label="Where it happened" className={filterClass}>
            <option value="ALL">Requests and jobs</option>
            <option value="API">Requests</option>
            <option value="JOB">Background jobs</option>
          </select>
        )}
        <input type="search" maxLength={100} value={filters.search} onChange={(event) => set({ search: event.target.value })} placeholder="Reference or address" aria-label="Search errors" className={filterClass} />
      </div>
      <LoadState result={result} />
      {data && !data.whole && <Note>These are your institution&apos;s requests that the server could not finish. Give the reference to the platform&apos;s super admin, who can see what went wrong.</Note>}
      {data && data.items.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          {filters.search || filters.source !== "ALL" ? "No error matches." : filters.status === "OPEN" ? "No open errors." : "No errors here."}
        </p>
      )}
      {data && data.items.length > 0 && (
        <ul className="space-y-4">{data.items.map((item) => <ErrorItem key={item.id} item={item} mayChange={can("monitoring.update")} onChanged={reload} />)}</ul>
      )}
      {data && pages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
          <button disabled={filters.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })} className={`${secondaryButton} disabled:opacity-50`}>Newer</button>
          <span>Page {data.page} of {pages}, {count(data.total)} errors</span>
          <button disabled={filters.page >= pages} onClick={() => setFilters({ ...filters, page: filters.page + 1 })} className={`${secondaryButton} disabled:opacity-50`}>Older</button>
        </div>
      )}
    </>
  );
}

export default function ErrorLogsPage() {
  return <MonitoringShell title="Errors" subtitle="Requests and background jobs that failed. The same failure is one entry, however often it happens."><Errors /></MonitoringShell>;
}
