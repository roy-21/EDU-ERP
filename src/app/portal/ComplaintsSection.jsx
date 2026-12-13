"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ATTENDANCE_WORD, COMPLAINT_STATUS, OUTCOME, describeEvent, myComplaintsApi } from "@/lib/complaintsApi";
import { useRealtime } from "@/lib/realtime";
import { ErrorBanner, formatDateTime, friendlyError, money, primaryButton, secondaryButton } from "@/components/erp/ui";

// Complaints and challenges in the portal. The guardian (or the student) raises one about the child:
// a complaint in their own words, or a challenge to a released exam mark, an attendance mark or a
// payment, picked from the record. They follow it: the office's replies and status changes arrive
// live; once it is decided they close it with a rating, reopen it if the problem is not solved, or
// appeal the decision once, within 30 days.

const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";

function Badge({ status }) {
  const [label, tone] = COMPLAINT_STATUS[status] || [status, "bg-slate-100 text-slate-700"];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

const TYPES = [
  { kind: "COMPLAINT", label: "A complaint", hint: "Anything, in your own words" },
  { kind: "RESULT", label: "An exam result", hint: "A released mark you think is wrong" },
  { kind: "ATTENDANCE", label: "Attendance", hint: "An absent or late mark that is wrong" },
  { kind: "PAYMENT", label: "A payment", hint: "Money paid that does not show" },
];
const METHODS = [["BKASH", "bKash"], ["NAGAD", "Nagad"], ["ROCKET", "Rocket"], ["BANK", "Bank"], ["CARD", "Card"], ["CHEQUE", "Cheque"], ["CASH", "Cash"], ["OTHER", "Other"]];

const optionLabel = (kind, item) => {
  if (kind === "RESULT") return `${item.courseCode} ${item.courseTitle} · ${item.examName} · ${item.absent ? "absent" : item.marks === null ? "no marks" : `${item.marks}/${item.maxMarks}`}`;
  if (kind === "ATTENDANCE") return `${item.heldOn} · ${item.courseCode} ${item.courseTitle} · period ${item.slot} · ${ATTENDANCE_WORD[item.markedStatus]}`;
  return `${item.invoiceNumber} · ${item.title} · due ${money(item.amountDue)}, outstanding ${money(item.outstanding)}`;
};
const itemId = (kind, item) => (kind === "RESULT" ? item.assessmentId : kind === "ATTENDANCE" ? item.sessionId : item.invoiceId);

function NewComplaint({ categories, student, onClose, onDone }) {
  const [kind, setKind] = useState("COMPLAINT");
  const [form, setForm] = useState({ category: "", subject: "", description: "", item: "", claimedMarks: "", claimedStatus: "PRESENT", trxId: "", amount: "", paidOn: "", method: "" });
  const [options, setOptions] = useState({});
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const chosen = categories.find((item) => item.id === form.category);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const items = options[kind]?.items;
  const picked = items?.find((item) => itemId(kind, item) === form.item);

  const pick = (next) => {
    setKind(next);
    setProblem("");
    setForm((f) => ({ ...f, item: "" }));
    if (next !== "COMPLAINT" && !options[next]) {
      myComplaintsApi.options(next, student)
        .then((result) => setOptions((o) => ({ ...o, [next]: result })))
        .catch((err) => setProblem(friendlyError(err)));
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    const body = kind === "COMPLAINT" ? { kind, category: form.category, subject: form.subject, description: form.description }
      : kind === "RESULT" ? { kind, assessmentId: form.item, claimedMarks: form.claimedMarks, description: form.description }
        : kind === "ATTENDANCE" ? { kind, sessionId: form.item, claimedStatus: form.claimedStatus, description: form.description }
          : { kind, invoiceId: form.item, trxId: form.trxId, amount: form.amount, paidOn: form.paidOn, method: form.method, description: form.description };
    try {
      const result = await myComplaintsApi.raise(body, student);
      onDone(result.complaint);
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-200 p-3">
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-slate-700">What is it about?</legend>
        <div className="grid gap-2 sm:grid-cols-4">
          {TYPES.map((t) => (
            <label key={t.kind} className={`cursor-pointer rounded-lg border p-2 text-sm ${kind === t.kind ? "border-blue-500 bg-blue-50" : "border-slate-200 hover:bg-slate-50"}`}>
              <input type="radio" name="kind" value={t.kind} checked={kind === t.kind} onChange={() => pick(t.kind)} className="sr-only" />
              <span className="block font-medium text-slate-800">{t.label}</span>
              <span className="block text-xs text-slate-500">{t.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {kind === "COMPLAINT" && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">Topic</span>
              <select required value={form.category} onChange={set("category")} className={input}>
                <option value="">Choose…</option>
                {categories.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">Subject</span>
              <input required minLength={5} maxLength={200} value={form.subject} onChange={set("subject")} className={input} placeholder="In a few words" />
            </label>
          </div>
          {chosen?.serious && (
            <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
              This goes to the grievance cell at high priority. If a child is in danger right now, call the school as well.
            </p>
          )}
        </>
      )}

      {kind !== "COMPLAINT" && (
        <div className="space-y-3">
          {!items && <p className="text-sm text-slate-500">Loading…</p>}
          {items && items.length === 0 && kind !== "PAYMENT" && (
            <p className="rounded-lg bg-slate-50 p-2 text-sm text-slate-600">
              {kind === "RESULT" ? "No exam results were released in the last 30 days." : "No absent or late marks in the last 30 days."} Older ones cannot be challenged; raise a complaint if you need to.
            </p>
          )}
          {items && (items.length > 0 || kind === "PAYMENT") && (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">{kind === "RESULT" ? "Which result?" : kind === "ATTENDANCE" ? "Which class day?" : "Which invoice was it for? (if you know)"}</span>
              <select required={kind !== "PAYMENT"} value={form.item} onChange={set("item")} className={input}>
                <option value="">{kind === "PAYMENT" ? "Not sure / not listed" : "Choose…"}</option>
                {items.map((item) => (
                  <option key={itemId(kind, item)} value={itemId(kind, item)} disabled={item.challenged}>
                    {optionLabel(kind, item)}{item.challenged ? " (already being looked at)" : item.otherPaymentOpen ? " (another payment is being looked at)" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === "RESULT" && picked && (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">Marks you expected (optional)</span>
              <input type="number" min={0} max={picked.maxMarks} step="0.5" value={form.claimedMarks} onChange={set("claimedMarks")} className={input} placeholder={`Out of ${picked.maxMarks}`} />
            </label>
          )}
          {kind === "ATTENDANCE" && picked && (
            <label className="block text-sm">
              <span className="mb-1 block font-medium text-slate-700">What it should be</span>
              <select value={form.claimedStatus} onChange={set("claimedStatus")} className={input}>
                {["PRESENT", "LATE", "EXCUSED"].filter((s) => s !== picked.markedStatus).map((s) => <option key={s} value={s}>{ATTENDANCE_WORD[s][0].toUpperCase() + ATTENDANCE_WORD[s].slice(1)}</option>)}
              </select>
            </label>
          )}
          {kind === "PAYMENT" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700">Transaction ID</span>
                <input maxLength={100} value={form.trxId} onChange={set("trxId")} className={input} placeholder="From the SMS or receipt" />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700">Amount paid</span>
                <input type="number" min={1} step="0.01" value={form.amount} onChange={set("amount")} className={input} />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700">Date paid</span>
                <input type="date" value={form.paidOn} onChange={set("paidOn")} className={input} />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block font-medium text-slate-700">Paid by</span>
                <select value={form.method} onChange={set("method")} className={input}>
                  <option value="">Choose…</option>
                  {METHODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <p className="text-xs text-slate-500 sm:col-span-2">Give the invoice or the transaction ID, or both.</p>
            </div>
          )}
        </div>
      )}

      <label className="block text-sm">
        <span className="mb-1 block font-medium text-slate-700">{kind === "COMPLAINT" ? "What happened?" : "What is wrong?"}</span>
        <textarea required minLength={20} maxLength={4000} rows={5} value={form.description} onChange={set("description")} className={input}
          placeholder={kind === "COMPLAINT" ? "When and where it happened, who was involved, and what you would like the school to do."
            : kind === "RESULT" ? "Which question or part you think was marked wrongly, and why."
              : kind === "ATTENDANCE" ? "Why the mark is wrong, e.g. your child was in class or arrived on time."
                : "What you paid, how, and what the portal shows instead."} />
        <span className="text-xs text-slate-500">At least 20 characters. Only the office handling grievances can read this.</span>
      </label>
      {problem && <p className="text-sm text-red-700">{problem}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || (kind !== "COMPLAINT" && !items)} className={primaryButton}>{busy ? "Sending…" : "Send"}</button>
        <button type="button" onClick={onClose} className={secondaryButton}>Cancel</button>
      </div>
    </form>
  );
}

function Stars({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Rating" className="flex gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} of 5`} onClick={() => onChange(value === n ? null : n)}
          className={`text-2xl leading-none ${value && n <= value ? "text-amber-500" : "text-slate-300"} hover:text-amber-400`}>★</button>
      ))}
    </div>
  );
}

function Outcome({ value }) {
  const [label, tone] = OUTCOME[value] || [value, "bg-slate-100 text-slate-700"];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}

function Detail({ id, student, onChanged, onBack, onOpen }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState("");
  const [reason, setReason] = useState("");
  const [rating, setRating] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => myComplaintsApi.get(id, student).then(setView).catch((err) => setError(friendlyError(err))), [id, student]);
  useEffect(() => {
    load();
  }, [load]);
  useRealtime((event) => {
    if ((event.type === "complaint" && event.complaintId === id) || event.type === "ready") load();
  });

  const act = async (work) => {
    setBusy(true);
    setError("");
    try {
      setView(await work());
      setMode("");
      setReason("");
      setMessage("");
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  // The appeal is a case of its own: open it once it is sent.
  const appeal = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await myComplaintsApi.appeal(id, reason, student);
      onChanged();
      onOpen(result.complaint.id);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  };

  if (!view) return <div className="p-3 text-sm text-slate-500">{error || "Loading…"}</div>;
  const c = view.complaint;
  return (
    <div className="space-y-3">
      <button onClick={onBack} className="text-sm font-medium text-blue-600 hover:text-blue-800">← All</button>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs text-slate-500">{c.referenceNo} · {c.kindLabel} · {c.categoryLabel} · raised {formatDateTime(c.createdAt)}</p>
          <h3 className="text-lg font-semibold text-slate-900">{c.subject}</h3>
        </div>
        <span className="flex gap-1">{c.outcome && <Outcome value={c.outcome} />}<Badge status={c.status} /></span>
      </div>
      {c.appealOf && (
        <p className="rounded-lg bg-indigo-50 p-2 text-sm text-indigo-900">
          Your appeal against <button onClick={() => onOpen(c.appealOf.id)} className="font-medium underline">{c.appealOf.referenceNo}</button>
          {c.appealOf.outcomeLabel ? `, which was decided as “${c.appealOf.outcomeLabel.toLowerCase()}”` : ""}. Someone who did not make the first decision looks at it. Their decision is final.
        </p>
      )}
      {c.appeal && (
        <p className="rounded-lg bg-indigo-50 p-2 text-sm text-indigo-900">
          You appealed this decision: <button onClick={() => onOpen(c.appeal.id)} className="font-medium underline">{c.appeal.referenceNo}</button> · {c.appeal.statusLabel.toLowerCase()}{c.appeal.outcomeLabel ? ` · ${c.appeal.outcomeLabel.toLowerCase()}` : ""}
        </p>
      )}
      <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{c.description}</p>
      <ErrorBanner message={error} />

      {c.status === "RESOLVED" && (
        <div className="space-y-2 rounded-lg border border-green-200 bg-green-50 p-3">
          <p className="text-sm font-semibold text-green-900">The office says this is resolved{c.outcomeLabel ? ` · ${c.outcomeLabel.toLowerCase()}` : ""}</p>
          <p className="whitespace-pre-wrap text-sm text-green-900">{c.resolution}</p>
          {mode === "" && (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setMode("close")} className={primaryButton}>{c.canReopen ? "Yes, it is solved" : "Close it"}</button>
              {c.canReopen && <button onClick={() => setMode("reopen")} className={secondaryButton}>No, it is not solved</button>}
            </div>
          )}
          {mode === "close" && (
            <div className="space-y-2">
              <p className="text-sm text-slate-700">How was it handled? (optional)</p>
              <Stars value={rating} onChange={setRating} />
              <textarea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className={input} placeholder="Anything you want to add (optional)" />
              <div className="flex gap-2">
                <button disabled={busy} onClick={() => act(() => myComplaintsApi.close(id, { rating, note: reason }, student))} className={primaryButton}>Close it</button>
                <button onClick={() => setMode("")} className={secondaryButton}>Back</button>
              </div>
            </div>
          )}
          {mode === "reopen" && (
            <div className="space-y-2">
              <textarea rows={3} maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)} className={input} placeholder="What is still wrong?" />
              <div className="flex gap-2">
                <button disabled={busy || reason.trim().length < 5} onClick={() => act(() => myComplaintsApi.reopen(id, reason, student))} className={primaryButton}>Reopen</button>
                <button onClick={() => setMode("")} className={secondaryButton}>Back</button>
              </div>
            </div>
          )}
        </div>
      )}
      {c.status === "CLOSED" && c.resolution && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700"><span className="font-medium">The decision{c.outcomeLabel ? ` (${c.outcomeLabel.toLowerCase()})` : ""}:</span> {c.resolution}</p>}
      {c.status === "CLOSED" && c.rating && <p className="text-sm text-slate-600">You rated the handling {c.rating}/5.</p>}
      {c.canAppeal && (mode === "appeal" ? (
        <div className="space-y-2 rounded-lg border border-indigo-200 p-3">
          <p className="text-sm font-medium text-slate-800">Appeal this decision</p>
          <p className="text-xs text-slate-500">You can appeal once. Someone who did not make the first decision looks at it again.</p>
          <textarea rows={4} maxLength={4000} value={reason} onChange={(e) => setReason(e.target.value)} className={input} aria-label="Why you disagree"
            placeholder="Why you disagree with the decision (at least 20 characters)" />
          <div className="flex gap-2">
            <button disabled={busy || reason.trim().length < 20} onClick={() => appeal()} className={primaryButton}>Send appeal</button>
            <button onClick={() => setMode("")} className={secondaryButton}>Back</button>
          </div>
        </div>
      ) : (
        mode === "" && <p className="text-sm text-slate-600">
          Disagree with the decision? <button onClick={() => setMode("appeal")} className="font-medium text-indigo-700 hover:text-indigo-900">Appeal it</button>
          {c.appealUntil ? ` by ${formatDateTime(c.appealUntil)}` : ""}.
        </p>
      ))}

      <ol className="space-y-2">
        {view.events.map((event) => {
          const office = event.side === "STAFF";
          const said = event.kind === "REPLY" || (event.body && event.kind === "STATUS");
          return (
            <li key={event.id} className={`rounded-lg p-3 text-sm ${event.kind === "REPLY" ? (office ? "bg-blue-50" : "bg-white ring-1 ring-slate-200") : "text-slate-500"}`}>
              <p className={event.kind === "REPLY" ? "text-xs text-slate-500" : "text-xs"}>
                <span className="font-medium text-slate-700">{office ? `${event.authorName} (school)` : event.authorName}</span> {describeEvent(event, false)} · {formatDateTime(event.createdAt)}
              </p>
              {said && event.body && <p className="mt-1 whitespace-pre-wrap text-slate-800">{event.body}</p>}
            </li>
          );
        })}
      </ol>

      {c.canReply && (
        <form onSubmit={(e) => { e.preventDefault(); act(() => myComplaintsApi.reply(id, message, student)); }} className="space-y-2">
          <textarea rows={3} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)} className={input} placeholder="Add more details or answer the school" aria-label="Your message" />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy || !message.trim()} className={primaryButton}>Send</button>
            {mode === "withdraw" ? (
              <span className="flex items-center gap-2 text-sm">
                Withdraw it?
                <button type="button" disabled={busy} onClick={() => act(() => myComplaintsApi.close(id, {}, student))} className="font-medium text-red-600 hover:text-red-800">Yes, withdraw</button>
                <button type="button" onClick={() => setMode("")} className="text-slate-500">No</button>
              </span>
            ) : (
              <button type="button" onClick={() => setMode("withdraw")} className="text-sm text-slate-500 hover:text-slate-700">Withdraw</button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

export default function ComplaintsSection({ student, initialComplaint }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(initialComplaint || "");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const ref = useRef(null);
  const who = student || undefined;

  const load = useCallback(() => myComplaintsApi.list(who).then(setData).catch((err) => setError(friendlyError(err))), [who]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (initialComplaint) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [initialComplaint]);
  useRealtime((event) => {
    if (event.type === "complaint" || event.type === "ready") load();
  });

  const list = data?.complaints || [];
  return (
    <section ref={ref} id="complaints" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-bold text-slate-800">Complaints & challenges</h2>
          <p className="text-sm text-slate-500">Tell the school about a problem, or challenge a result, an attendance mark or a payment, and follow it until it is solved.</p>
        </div>
        {!adding && !open && data && <button onClick={() => { setAdding(true); setNotice(""); }} className={primaryButton}>Raise a complaint or challenge</button>}
      </div>
      <ErrorBanner message={error} />
      {notice && <p className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p>}
      {adding && data && (
        <NewComplaint categories={data.categories} student={who} onClose={() => setAdding(false)}
          onDone={(complaint) => { setAdding(false); setNotice(`Sent as ${complaint.referenceNo}. The school will reply here.`); load(); setOpen(complaint.id); }} />
      )}
      {open ? (
        <Detail key={open} id={open} student={who} onChanged={load} onBack={() => setOpen("")} onOpen={setOpen} />
      ) : (
        data && !adding && (list.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing raised yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.map((c) => (
              <li key={c.id}>
                <button onClick={() => { setOpen(c.id); setNotice(""); }} className="flex w-full flex-wrap items-center justify-between gap-2 py-3 text-left hover:bg-slate-50">
                  <span>
                    <span className="block font-medium text-slate-800">{c.subject}</span>
                    <span className="block text-xs text-slate-500">{c.referenceNo} · {c.kindLabel} · updated {formatDateTime(c.lastActivityAt)}{c.replies ? ` · ${c.replies} ${c.replies === 1 ? "reply" : "replies"} from the school` : ""}</span>
                  </span>
                  <span className="flex gap-1">{c.outcome && <Outcome value={c.outcome} />}<Badge status={c.status} /></span>
                </button>
              </li>
            ))}
          </ul>
        ))
      )}
    </section>
  );
}
