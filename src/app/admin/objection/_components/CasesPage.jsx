"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ATTENDANCE_WORD, COMPLAINT_STATUS, KIND, OUTCOME, PRIORITY, complaintsApi, describeEvent } from "@/lib/complaintsApi";
import { useRealtime } from "@/lib/realtime";
import { ErrorBanner, StatGrid, SystemShell, filterClass, formatDateTime, friendlyError, inputClass, money, primaryButton, secondaryButton } from "@/components/erp/ui";

// One page for every kind of grievance case: complaints, result, attendance and payment challenges,
// appeals, voice-call cases, and the resolution centre (everything still open, by due date). The
// office answers here: replies the raiser sees, internal notes only staff see, assignment, priority,
// due date and the decision. Challenges show what the record said when raised next to what it says now.

const CRUMBS = [{ href: "/admin/objection", label: "Objection Management" }];
const FILTERS = [["ACTIVE", "Open & being looked into"], ["OPEN", "Open"], ["IN_PROGRESS", "Being looked into"], ["RESOLVED", "Resolved"], ["CLOSED", "Closed"], ["", "All"]];

export function Pill({ map, value }) {
  const [label, tone] = map[value] || [value, "bg-slate-100 text-slate-700"];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

// The case id from a notification link (?open=…), read once in the browser.
const linkedCase = () => {
  try {
    return typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("open") || "";
  } catch {
    return "";
  }
};

const raiserWord = (c) => (c.source === "VOICE_AI" ? "voice call" : c.raisedBy.role === "GUARDIAN" ? "guardian" : "student");
const marksText = (marks, absent, max) => (absent ? "absent" : marks === null || marks === undefined ? "no marks" : `${marks} / ${max}`);

function Row({ label, children }) {
  return (
    <div className="flex justify-between gap-3 py-1 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-800">{children}</span>
    </div>
  );
}

// What the challenge is about: the snapshot taken when it was raised, and the record now.
function Evidence({ view }) {
  const c = view.complaint;
  const d = c.details || {};
  const now = view.context;
  if (c.source === "VOICE_AI") {
    return (
      <div className="rounded-lg border border-cyan-200 bg-cyan-50 p-3 text-sm text-cyan-900">
        Opened by the voice assistant during a call{c.callSessionId ? ` (call ${c.callSessionId})` : ""}. Nothing was checked against the record.
        {d.originalCategory && <> The assistant filed it as “{d.originalCategory.toLowerCase().replaceAll("_", " ")}”.</>}
        {" "}There is nobody in the portal to reply to: call the family back and keep notes here.
      </div>
    );
  }
  if (c.kind === "RESULT") {
    return (
      <div className="rounded-lg border border-slate-200 p-3">
        <p className="mb-1 text-sm font-semibold text-slate-800">{d.courseCode} {d.courseTitle} · {d.examName}</p>
        <Row label="Marks when raised">{marksText(d.marks, d.absent, d.maxMarks)}</Row>
        {d.claimedMarks !== null && d.claimedMarks !== undefined && <Row label="Marks they expect">{d.claimedMarks} / {d.maxMarks}</Row>}
        {now && !now.missing && (
          <>
            <Row label="Marks now">{marksText(now.marks, now.absent, now.maxMarks)}{now.changed && <span className="ml-1 text-xs text-green-700">(changed)</span>}</Row>
            <Row label="Paper">{now.published ? "results published" : now.locked ? "locked" : "open for editing"}</Row>
            {now.lastChangedBy && <Row label="Last entered by">{now.lastChangedBy}, {formatDateTime(now.lastChangedAt)}</Row>}
            <p className="mt-2 text-xs text-slate-500">To change the mark, unlock the paper (withdraw published results first) in <Link className="text-blue-700 underline" href={now.fixWhere}>marks entry</Link>, then decide here.</p>
          </>
        )}
        {now?.missing && <p className="mt-1 text-xs text-red-700">The exam paper no longer exists.</p>}
      </div>
    );
  }
  if (c.kind === "ATTENDANCE") {
    return (
      <div className="rounded-lg border border-slate-200 p-3">
        <p className="mb-1 text-sm font-semibold text-slate-800">{d.courseCode} {d.courseTitle} · {d.heldOn}, period {d.slot}</p>
        <Row label="Marked when raised">{ATTENDANCE_WORD[d.markedStatus] || d.markedStatus}</Row>
        <Row label="They say it should be">{ATTENDANCE_WORD[d.claimedStatus] || d.claimedStatus}</Row>
        {now && !now.missing && <Row label="Marked now">{ATTENDANCE_WORD[now.status] || now.status}{now.changed && <span className="ml-1 text-xs text-green-700">(changed)</span>}</Row>}
        {now?.takenBy && <Row label="Register taken by">{now.takenBy}</Row>}
        {now?.missing && <p className="mt-1 text-xs text-red-700">The attendance mark no longer exists.</p>}
      </div>
    );
  }
  if (c.kind === "PAYMENT") {
    return (
      <div className="space-y-2 rounded-lg border border-slate-200 p-3">
        <div>
          <p className="mb-1 text-sm font-semibold text-slate-800">What they say they paid</p>
          {d.amount !== null && d.amount !== undefined && <Row label="Amount">{money(d.amount)}</Row>}
          {d.trxId && <Row label="Transaction ID">{d.trxId}</Row>}
          {d.method && <Row label="Paid by">{d.method}</Row>}
          {d.paidOn && <Row label="Paid on">{d.paidOn}</Row>}
          {d.invoiceNumber && <Row label="For invoice">{d.invoiceNumber} · {d.invoiceTitle}</Row>}
        </div>
        {now?.invoice && (
          <div className="border-t border-slate-100 pt-2">
            <p className="mb-1 text-sm font-semibold text-slate-800">Invoice {now.invoice.invoiceNumber} now</p>
            <Row label="Due">{money(now.invoice.amountDue)}</Row>
            <Row label="Paid">{money(now.invoice.paid)}</Row>
            <Row label="Outstanding">{money(now.invoice.outstanding)}</Row>
            {now.payments.length > 0 && (
              <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                {now.payments.map((p) => <li key={p.receiptNumber}>{p.receiptNumber} · {money(p.amount)} · {p.paidOn} · {p.method}{p.reference ? ` · ${p.reference}` : ""}{p.status !== "CONFIRMED" ? ` · ${p.status.toLowerCase()}` : ""}</li>)}
              </ul>
            )}
          </div>
        )}
        {d.trxId && (
          <div className="border-t border-slate-100 pt-2 text-sm">
            <p className="mb-1 font-semibold text-slate-800">Transaction {d.trxId} in the books</p>
            {now?.trxMatches?.length ? (
              <ul className="space-y-0.5 text-xs text-slate-600">
                {now.trxMatches.map((m) => (
                  <li key={`${m.source}-${m.ref}`}>
                    {m.source === "ONLINE" ? "Online payment" : "Recorded payment"} {m.ref} · {money(m.amount)} · {m.paidOn} · {m.status} · invoice {m.invoiceNumber}
                    {m.studentNo && m.studentNo.toLowerCase() !== view.complaint.studentNo.toLowerCase() && <span className="font-medium text-red-700"> · on another student ({m.studentNo})</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-amber-800">Not found in recorded or online payments.</p>}
          </div>
        )}
        {now?.fixWhere && <p className="text-xs text-slate-500">Record or move the payment in <Link className="text-blue-700 underline" href={now.fixWhere}>payments</Link>, then decide here.</p>}
      </div>
    );
  }
  return null;
}

function Detail({ id, handlers, onChanged, onClose, onOpen }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [statusTo, setStatusTo] = useState("");
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState("");
  const [correctTo, setCorrectTo] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => complaintsApi.get(id).then(setView).catch((err) => setError(friendlyError(err))), [id]);
  useEffect(() => {
    load();
  }, [load]);
  useRealtime((event) => {
    if ((event.type === "complaint" && event.complaintId === id) || event.type === "ready") load();
  });

  const act = async (work, after) => {
    setBusy(true);
    setError("");
    try {
      setView(await work());
      after?.();
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  if (!view) return <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">{error || "Loading…"}</div>;
  const c = view.complaint;
  const can = view.canHandle;
  const closed = c.status === "CLOSED";
  const noRaiser = c.source === "VOICE_AI";
  const noteOnly = internal || closed || noRaiser;
  const active = c.status === "OPEN" || c.status === "IN_PROGRESS";
  const nextStatuses = Object.keys(COMPLAINT_STATUS).filter((s) => s !== c.status && (view.canDecide || (s !== "RESOLVED" && s !== "CLOSED")));
  const needsNote = statusTo === "RESOLVED" || (statusTo === "CLOSED" && c.status !== "RESOLVED");
  const needsOutcome = statusTo === "RESOLVED" && c.kind !== "COMPLAINT";
  const resolveTo = correctTo || c.details?.claimedStatus || "PRESENT";

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">{c.referenceNo} · {c.categoryLabel} · raised {formatDateTime(c.createdAt)}</p>
          <h2 className="text-lg font-bold text-slate-900">{c.subject}</h2>
          <p className="text-sm text-slate-600">
            {c.studentName}{c.studentNo ? ` (${c.studentNo})` : ""} · raised by {c.raisedBy.name} ({raiserWord(c)})
          </p>
        </div>
        <button onClick={onClose} aria-label="Close" className="text-xl leading-none text-slate-400 hover:text-slate-700">×</button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Pill map={KIND} value={c.kind} />
        <Pill map={COMPLAINT_STATUS} value={c.status} />
        <Pill map={PRIORITY} value={c.priority} />
        {c.outcome && <Pill map={OUTCOME} value={c.outcome} />}
        {c.overdue && <span className="rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-medium text-white">Overdue</span>}
        {c.rating && <span className="text-xs text-amber-700">Rated {c.rating}/5</span>}
      </div>

      {view.appealOf && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900">
          Appeal against <button onClick={() => onOpen(view.appealOf.id)} className="font-medium underline">{view.appealOf.referenceNo}</button>
          {view.appealOf.outcomeLabel ? ` (decided: ${view.appealOf.outcomeLabel.toLowerCase()})` : ""}.
          {view.appealOf.resolution && <span className="mt-1 block whitespace-pre-wrap text-indigo-800">The decision: {view.appealOf.resolution}</span>}
          {view.appealOf.decidedBy === "you" && <span className="mt-1 block font-medium">You decided the original case, so someone else has to decide this appeal.{handlers.length === 1 && " Nobody else can handle cases yet: give another person that permission first."}</span>}
        </div>
      )}
      {view.appeal && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-900">
          This decision is under appeal: <button onClick={() => onOpen(view.appeal.id)} className="font-medium underline">{view.appeal.referenceNo}</button> · {view.appeal.statusLabel.toLowerCase()}
          {view.appeal.outcomeLabel ? ` · ${view.appeal.outcomeLabel.toLowerCase()}` : ""}
        </div>
      )}

      <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{c.description}</p>
      <Evidence view={view} />
      <ErrorBanner message={error} />

      {can && (
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm">
            <span className="mb-1 block font-medium text-slate-700">Assigned to</span>
            <select value={c.assignedTo?.userId || ""} disabled={busy} onChange={(e) => act(() => complaintsApi.assign(id, e.target.value))} className={inputClass}>
              <option value="">Nobody (everyone who handles cases is told)</option>
              {handlers.map((h) => <option key={h.userId} value={h.userId}>{h.fullName}</option>)}
              {c.assignedTo && !handlers.some((h) => h.userId === c.assignedTo.userId) && <option value={c.assignedTo.userId}>{c.assignedTo.name}</option>}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium text-slate-700">Priority</span>
            <select value={c.priority} disabled={busy} onChange={(e) => act(() => complaintsApi.setPriority(id, e.target.value))} className={inputClass}>
              {Object.entries(PRIORITY).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium text-slate-700">Due by</span>
            <input type="date" value={c.dueOn || ""} disabled={busy || !active} onChange={(e) => e.target.value && act(() => complaintsApi.setDue(id, e.target.value))} className={inputClass} />
          </label>
        </div>
      )}
      {!can && (c.assignedTo || c.dueOn) && <p className="text-sm text-slate-600">{c.assignedTo ? `Assigned to ${c.assignedTo.name}. ` : ""}{c.dueOn ? `Due by ${c.dueOn}.` : ""}</p>}

      {view.canCorrectAttendance && (
        <div className="space-y-2 rounded-lg border border-green-200 bg-green-50 p-3">
          <p className="text-sm font-medium text-green-900">Accept by correcting the attendance</p>
          <p className="text-xs text-green-800">Changes the mark in the register, turns the guardian’s absence notice (if they got one) into a correction, and resolves the case as accepted.</p>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Correct mark" value={resolveTo} onChange={(e) => setCorrectTo(e.target.value)} className={filterClass}>
              {["PRESENT", "LATE", "EXCUSED"].map((s) => <option key={s} value={s}>Mark {ATTENDANCE_WORD[s]}</option>)}
            </select>
            <button disabled={busy} onClick={() => act(() => complaintsApi.correctAttendance(id, resolveTo, ""))} className={primaryButton}>Correct and resolve</button>
          </div>
        </div>
      )}

      {view.correctBlocked && <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{view.correctBlocked}</p>}

      <ol className="space-y-2">
        {view.events.map((event) => {
          const tone = event.kind === "NOTE" ? "bg-amber-50 ring-1 ring-amber-200" : event.kind === "REPLY" ? (event.side === "STAFF" ? "bg-blue-50" : "bg-white ring-1 ring-slate-200") : "";
          return (
            <li key={event.id} className={`rounded-lg p-3 text-sm ${tone}`}>
              <p className="text-xs text-slate-500">
                <span className="font-medium text-slate-700">{event.authorName}</span>{event.side === "RAISER" ? " (raiser)" : ""} {describeEvent(event, true)} · {formatDateTime(event.createdAt)}
                {event.kind === "NOTE" && <span className="ml-1 font-medium text-amber-800">· only staff see this</span>}
              </p>
              {event.body && ["REPLY", "NOTE", "STATUS", "APPEALED"].includes(event.kind) && <p className="mt-1 whitespace-pre-wrap text-slate-800">{event.body}</p>}
            </li>
          );
        })}
      </ol>

      {can && (
        <form onSubmit={(e) => { e.preventDefault(); act(() => complaintsApi.reply(id, body, noteOnly), () => setBody("")); }} className="space-y-2 border-t border-slate-100 pt-3">
          <div className="flex gap-4 text-sm" role="radiogroup" aria-label="Who sees it">
            <label className="flex items-center gap-1"><input type="radio" checked={!noteOnly} disabled={closed || noRaiser} onChange={() => setInternal(false)} /> Reply to {noRaiser ? "the caller" : c.raisedBy.name}</label>
            <label className="flex items-center gap-1"><input type="radio" checked={noteOnly} onChange={() => setInternal(true)} /> Internal note</label>
          </div>
          <textarea rows={3} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} className={inputClass} aria-label="Message"
            placeholder={noteOnly ? "Only staff will see this note" : `${c.raisedBy.name} will see this reply`} />
          <button type="submit" disabled={busy || !body.trim()} className={primaryButton}>{noteOnly ? "Add note" : "Send reply"}</button>
          {c.status === "OPEN" && !noteOnly && <p className="text-xs text-slate-500">Replying marks it “being looked into”.</p>}
        </form>
      )}

      {can && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <p className="text-sm font-medium text-slate-700">Change status</p>
          <div className="flex flex-wrap gap-2">
            {nextStatuses.map((s) => (
              <button key={s} onClick={() => { setStatusTo(statusTo === s ? "" : s); setNote(""); setOutcome(""); }}
                className={`rounded-lg border px-3 py-1.5 text-sm ${statusTo === s ? "border-blue-500 bg-blue-50 text-blue-800" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
                {COMPLAINT_STATUS[s][0]}
              </button>
            ))}
          </div>
          {statusTo && (
            <div className="space-y-2">
              {needsOutcome && (
                <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label="Decision">
                  {Object.entries(OUTCOME).map(([key, [label]]) => (
                    <label key={key} className="flex items-center gap-1"><input type="radio" name="outcome" checked={outcome === key} onChange={() => setOutcome(key)} /> {label}</label>
                  ))}
                </div>
              )}
              <textarea rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} aria-label="Note"
                placeholder={statusTo === "RESOLVED" ? (noRaiser ? "What was done?" : `What was decided and why? ${c.raisedBy.name} sees this and gets it by email.`) : needsNote ? "Why is it closed without a resolution?" : "Note (optional)"} />
              <div className="flex gap-2">
                <button disabled={busy || (needsNote && note.trim().length < 5) || (needsOutcome && !outcome)}
                  onClick={() => act(() => complaintsApi.setStatus(id, statusTo, note, needsOutcome ? outcome : undefined), () => { setStatusTo(""); setNote(""); setOutcome(""); })} className={primaryButton}>
                  Mark {COMPLAINT_STATUS[statusTo][0].toLowerCase()}
                </button>
                <button onClick={() => setStatusTo("")} className={secondaryButton}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {view.sameStudent.length > 0 && (
        <div className="border-t border-slate-100 pt-3 text-sm">
          <p className="mb-1 font-medium text-slate-700">Other cases about {c.studentName}</p>
          <ul className="space-y-1 text-slate-600">
            {view.sameStudent.map((item) => (
              <li key={item.id}>
                <button onClick={() => onOpen(item.id)} className="text-blue-700 hover:underline">{item.referenceNo}</button> · {KIND[item.kind]?.[0]} · {item.subject} · {COMPLAINT_STATUS[item.status]?.[0]} · {formatDateTime(item.createdAt)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// kind: one kind of case, or none for all. source: "VOICE_AI" for voice-call cases. byDue: the
// resolution centre's order (what is due first).
export default function CasesPage({ kind = "", source = "", byDue = false, title, subtitle, empty = "No cases match." }) {
  const [filters, setFilters] = useState({ status: "ACTIVE", category: "", priority: "", assigned: "", overdue: "", search: "" });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [handlers, setHandlers] = useState([]);
  const [open, setOpen] = useState(linkedCase);

  const load = useCallback(
    () => complaintsApi.list({ ...filters, kind, source, sort: byDue ? "due" : "" }).then((result) => { setData(result); setError(""); }).catch((err) => setError(friendlyError(err))),
    [filters, kind, source, byDue],
  );
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    complaintsApi.handlers().then((result) => setHandlers(result.handlers)).catch(() => {});
  }, []);
  useRealtime((event) => {
    if (event.type === "complaint" || event.type === "ready") load();
  });
  const set = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  const counts = data?.counts || {};
  const stats = [
    { label: "Open (no reply yet)", value: counts.OPEN ?? 0, color: counts.OPEN ? "text-amber-700" : undefined },
    { label: "Being looked into", value: counts.IN_PROGRESS ?? 0 },
    { label: "Overdue", value: counts.overdue ?? 0, color: counts.overdue ? "text-red-600" : undefined },
    { label: "High or urgent, not done", value: counts.seriousActive ?? 0, color: counts.seriousActive ? "text-red-600" : undefined },
    { label: "Assigned to me, not done", value: counts.mineActive ?? 0 },
    { label: "Resolved or closed", value: (counts.RESOLVED ?? 0) + (counts.CLOSED ?? 0) },
  ];
  const rows = data?.complaints || [];

  return (
    <SystemShell title={title} crumbs={CRUMBS} subtitle={subtitle}>
      <ErrorBanner message={error} />
      <StatGrid stats={stats} isLoading={!data && !error} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Status" value={filters.status} onChange={set("status")} className={filterClass}>
          {FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {(!kind || kind === "COMPLAINT") && (
          <select aria-label="Category" value={filters.category} onChange={set("category")} className={filterClass}>
            <option value="">Any category</option>
            {(data?.categories || []).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        )}
        <select aria-label="Priority" value={filters.priority} onChange={set("priority")} className={filterClass}>
          <option value="">Any priority</option>
          {Object.entries(PRIORITY).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Assigned" value={filters.assigned} onChange={set("assigned")} className={filterClass}>
          <option value="">Anyone</option>
          <option value="me">Assigned to me</option>
          <option value="none">Not assigned</option>
        </select>
        <select aria-label="Due" value={filters.overdue} onChange={set("overdue")} className={filterClass}>
          <option value="">Any due date</option>
          <option value="1">Overdue only</option>
        </select>
        <input aria-label="Search" placeholder="Search reference, student, subject or name" value={filters.search} onChange={set("search")} className={`${filterClass} min-w-64`} />
      </div>
      <div className={`grid gap-4 ${open && data ? "lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : ""}`}>
        <div className="rounded-xl border border-slate-200 bg-white">
          {!data && !error && <p className="p-4 text-sm text-slate-500">Loading…</p>}
          {data && rows.length === 0 && <p className="p-4 text-sm text-slate-500">{empty}</p>}
          <ul className="divide-y divide-slate-100">
            {rows.map((c) => (
              <li key={c.id}>
                <button onClick={() => setOpen(c.id)} className={`w-full p-4 text-left hover:bg-slate-50 ${open === c.id ? "bg-blue-50" : ""}`}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{c.subject}</span>
                    <span className="flex flex-wrap gap-1">
                      {!kind && <Pill map={KIND} value={c.kind} />}
                      <Pill map={PRIORITY} value={c.priority} />
                      <Pill map={COMPLAINT_STATUS} value={c.status} />
                      {c.outcome && <Pill map={OUTCOME} value={c.outcome} />}
                    </span>
                  </span>
                  <span className="mt-1 block text-xs text-slate-500">
                    {c.referenceNo} · {c.categoryLabel} · {c.studentName}{c.studentNo ? ` (${c.studentNo})` : ""} · {c.raisedBy.name}
                  </span>
                  <span className="mt-0.5 block text-xs text-slate-500">
                    {c.assignedTo ? `Assigned to ${c.assignedTo.name}` : "Not assigned"}
                    {c.dueOn && (c.status === "OPEN" || c.status === "IN_PROGRESS") && <> · due {c.dueOn}</>}
                    {" "}· updated {formatDateTime(c.lastActivityAt)}
                    {c.overdue && <span className="ml-1 font-medium text-red-700">· overdue</span>}
                    {c.waitingForOffice && <span className="ml-1 font-medium text-amber-700">· waiting for a reply</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {open && data && <Detail key={open} id={open} handlers={handlers} onChanged={load} onClose={() => setOpen("")} onOpen={setOpen} />}
      </div>
    </SystemShell>
  );
}
