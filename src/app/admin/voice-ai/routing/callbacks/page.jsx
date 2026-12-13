"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { assistantApi } from "@/lib/assistantApi";
import { useRealtime } from "@/lib/realtime";
import { useMe } from "@/lib/useMe";
import { ErrorBanner, NoAccess, StatGrid, SystemShell, filterClass, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { CRUMBS, Pill, SectionTabs } from "../../assistant/_components/assistantUi";

// Callers who asked the phone assistant for a person. It cannot transfer a call, so it leaves a
// request here; the office rings back and records each try until the caller is reached.
const STATUS = { PENDING: ["Waiting for a call", "amber"], DONE: ["Called back", "green"], CANCELLED: ["Closed without a call", "slate"] };
const EVENT = {
  REQUESTED: "took the request",
  REPEATED: "was asked again by the caller",
  NO_ANSWER: "rang, no answer",
  DONE: "called back",
  CANCELLED: "closed it without a call",
  REOPENED: "reopened it",
};
const ACTIONS = {
  DONE: { button: "Called back", prompt: "What was said? (optional)" },
  NO_ANSWER: { button: "No answer", prompt: "Anything to remember for the next try? (optional)" },
  CANCELLED: { button: "Close without a call", prompt: "Why is nobody calling back? For example: wrong number" },
  REOPENED: { button: "Reopen", prompt: "Why is it open again? (optional)" },
};

function Request({ item, onChanged }) {
  const [action, setAction] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [label, tone] = STATUS[item.status] || [item.status, "slate"];
  const open = item.status === "PENDING";

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await assistantApi.callbackAction(item.id, action, note);
      setAction("");
      setNote("");
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-semibold text-slate-900">
            {item.callerName || "Caller"} wants to talk to {item.requestedPerson}
          </p>
          <p className="mt-1 text-sm text-slate-600">
            <a href={`tel:${item.callerPhone}`} className="font-medium text-blue-700 hover:underline">{item.callerPhone}</a>
            {" "}· {item.referenceNo} · asked {formatDateTime(item.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-1">
          {item.tries > 0 && <Pill tone={open ? "red" : "slate"}>{item.tries === 1 ? "1 try without an answer" : `${item.tries} tries without an answer`}</Pill>}
          <Pill tone={tone}>{label}</Pill>
        </div>
      </div>
      {item.reason && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-800">The caller said: “{item.reason}”</p>}
      {item.cases.length > 0 && (
        <p className="text-sm text-slate-600">
          Complaints from the same calls:{" "}
          {item.cases.map((c, index) => (
            <span key={c.id}>{index > 0 && ", "}<Link href={`/admin/objection/ai-notices?open=${encodeURIComponent(c.id)}`} className="text-blue-700 hover:underline">{c.referenceNo}</Link></span>
          ))}
        </p>
      )}
      {item.events.length > 1 && (
        <ol className="space-y-1 border-l-2 border-slate-100 pl-3 text-sm text-slate-600">
          {item.events.map((e) => (
            <li key={e.id}>
              <span className="font-medium text-slate-700">{e.name}</span> {EVENT[e.kind] || e.kind} · {formatDateTime(e.createdAt)}
              {e.note && <span className="block whitespace-pre-wrap text-slate-800">{e.note}</span>}
            </li>
          ))}
        </ol>
      )}
      <ErrorBanner message={error} />
      <div className="flex flex-wrap gap-2">
        {(open ? ["DONE", "NO_ANSWER", "CANCELLED"] : ["REOPENED"]).map((key) => (
          <button key={key} onClick={() => { setAction(action === key ? "" : key); setNote(""); setError(""); }} aria-expanded={action === key}
            className={`rounded-lg border px-3 py-1.5 text-sm ${action === key ? "border-blue-500 bg-blue-50 text-blue-800" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
            {ACTIONS[key].button}
          </button>
        ))}
      </div>
      {action && (
        <form onSubmit={save} className="space-y-2">
          <textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" placeholder={ACTIONS[action].prompt} className={inputClass} />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || (action === "CANCELLED" && !note.trim())} className={primaryButton}>Save: {ACTIONS[action].button.toLowerCase()}</button>
            <button type="button" onClick={() => setAction("")} className={secondaryButton}>Cancel</button>
          </div>
        </form>
      )}
    </li>
  );
}

function Requests({ can }) {
  const [status, setStatus] = useState("PENDING");
  const [search, setSearch] = useState("");
  const load = useCallback(() => assistantApi.callbacks({ status, search }), [status, search]);
  const { data, error, isLoading, reload } = useData(load);
  useRealtime((event) => {
    if (event.type === "callback" || event.type === "ready") reload();
  });
  const counts = data?.counts || {};
  const items = data?.callbacks || [];

  return (
    <SystemShell title="Call-back Requests" crumbs={CRUMBS}
      subtitle="Callers who asked the phone assistant for a person. The assistant cannot transfer calls: it told them the office would call back on this number.">
      <SectionTabs can={can} />
      <ErrorBanner message={error} />
      <StatGrid isLoading={isLoading} stats={[
        { label: "Waiting for a call", value: counts.PENDING ?? 0, color: counts.PENDING ? "text-amber-700" : undefined },
        { label: "Waiting longest since", value: data?.oldestPendingAt ? formatDateTime(data.oldestPendingAt) : "—" },
        { label: "Called back", value: counts.DONE ?? 0 },
        { label: "Closed without a call", value: counts.CANCELLED ?? 0 },
      ]} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
          {Object.entries(STATUS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
          <option value="">All</option>
        </select>
        <input aria-label="Search" placeholder="Search number, caller, person or reference" value={search} maxLength={100} onChange={(e) => setSearch(e.target.value)} className={`${filterClass} min-w-64`} />
      </div>
      {data && items.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">
          {status === "PENDING" && !search ? "Nobody is waiting for a call. Requests appear here when a caller asks the phone assistant for a person." : "No requests match."}
        </p>
      )}
      <ul className="space-y-3">{items.map((item) => <Request key={item.id} item={item} onChanged={reload} />)}</ul>
      {data && items.length >= data.limit && <p className="text-sm text-slate-500">Only the first {data.limit} are shown. Search to find others.</p>}
    </SystemShell>
  );
}

export default function CallbacksPage() {
  const { can, isReady } = useMe();
  if (!isReady) return null;
  if (!can("voice-ai.manage_callbacks")) return <NoAccess />;
  return <Requests can={can} />;
}
