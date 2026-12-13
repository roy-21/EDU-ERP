"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RESPONSE, guardiansApi } from "@/lib/guardiansApi";
import { complaintsApi } from "@/lib/complaintsApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, SystemShell, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton } from "@/components/erp/ui";
import AudiencePicker from "../_components/AudiencePicker";
import Pill from "../_components/Pill";

// Talking to guardians: a message to a group (in the portal, and by email if wanted), parent-teacher
// meetings the guardians answer in the portal, and the complaints guardians have raised.

const CRUMBS = [{ href: "/admin/guardian/profiles", label: "Guardian Management" }];
const TABS = [["messages", "Messages"], ["meetings", "Meetings"], ["complaints", "Complaint box"]];

function Messages({ options, canSend }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ subject: "", body: "", byEmail: false });
  const [audience, setAudience] = useState({ type: "ALL" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const load = useCallback(() => guardiansApi.messages().then((r) => setList(r.messages)).catch((err) => setError(friendlyError(err))), []);
  useEffect(() => {
    load();
  }, [load]);
  const pending = list?.some((m) => m.byEmail && !m.emailDone);
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setTimeout(load, 3000);
    return () => clearTimeout(timer);
  }, [pending, list, load]);

  const send = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const sent = await guardiansApi.sendMessage({ ...form, audience });
      setNotice(`Sent to ${sent.inApp} guardian${sent.inApp === 1 ? "" : "s"} in the portal${sent.byEmail ? `; ${sent.emailCount} email${sent.emailCount === 1 ? "" : "s"} going out now` : ""}.`);
      setForm({ subject: "", body: "", byEmail: false });
      load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {canSend && (
        <form onSubmit={send} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-800">New message</h2>
          <AudiencePicker options={options} value={audience} onChange={setAudience} />
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Subject</span>
            <input required maxLength={200} value={form.subject} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} className={inputClass} />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Message</span>
            <textarea required rows={5} maxLength={5000} value={form.body} onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))} className={inputClass} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.byEmail} disabled={!options.emailConfigured} onChange={(e) => setForm((f) => ({ ...f, byEmail: e.target.checked }))} />
            Also send by email{options.emailConfigured ? " (also reaches guardians without a portal account who have an email on the student's record)" : " — email is not set up on this server"}
          </label>
          <ErrorBanner message={error} />
          {notice && <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p>}
          <button type="submit" disabled={busy} className={primaryButton}>{busy ? "Sending…" : "Send message"}</button>
        </form>
      )}
      <div className="rounded-xl border border-slate-200 bg-white p-1">
        <DataTable columns={["Sent", "Message", "To", "Portal", "Email"]} isLoading={!list && !error} hasRows={Boolean(list?.length)} emptyMessage="No messages sent yet.">
          {(list || []).map((m) => (
            <tr key={m.id} className="border-b border-slate-100 align-top">
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(m.createdAt)}<span className="block text-xs text-slate-500">{m.sentBy}</span></td>
              <td className="max-w-md px-4 py-3"><span className="font-medium text-slate-800">{m.subject}</span><span className="line-clamp-2 block text-xs text-slate-500">{m.body}</span></td>
              <td className="px-4 py-3 text-slate-600">{m.audienceLabel}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{m.inApp ? `${m.read} of ${m.inApp} read` : "—"}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                {!m.byEmail ? "—" : !m.emailDone ? `Sending ${m.emailCount}…` : `${m.emailed} sent${m.emailFailed ? `, ${m.emailFailed} failed` : ""}`}
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
    </div>
  );
}

function MeetingDetail({ id, canEdit, onChanged, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [reason, setReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const load = useCallback(() => guardiansApi.meeting(id).then(setData).catch((err) => setError(friendlyError(err))), [id]);
  useEffect(() => {
    load();
  }, [load]);
  const cancel = async () => {
    setError("");
    try {
      setData(await guardiansApi.cancelMeeting(id, reason));
      setCancelling(false);
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  if (!data) return <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">{error || "Loading…"}</div>;
  const m = data.meeting;
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-slate-900">{m.title}</h3>
          <p className="text-sm text-slate-600">{m.when} · {m.venue} · {m.audienceLabel}</p>
        </div>
        <button onClick={onClose} aria-label="Close" className="text-xl leading-none text-slate-400 hover:text-slate-700">×</button>
      </div>
      {m.cancelled && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">Cancelled: {m.cancelReason}</p>}
      {m.agenda && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-700">{m.agenda}</p>}
      <ErrorBanner message={error} />
      <p className="text-sm text-slate-700">{Object.entries(RESPONSE).map(([key, [label]]) => `${label}: ${m.answers[key]}`).join(" · ")}</p>
      <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500"><tr><th className="px-3 py-2">Guardian</th><th className="px-3 py-2">Children</th><th className="px-3 py-2">Answer</th></tr></thead>
          <tbody>
            {data.invites.map((i) => (
              <tr key={i.userId} className="border-t border-slate-100 align-top">
                <td className="px-3 py-2"><span className="font-medium text-slate-800">{i.name}</span><span className="block text-xs text-slate-500">{i.phone}</span></td>
                <td className="px-3 py-2 text-slate-600">{i.students}</td>
                <td className="px-3 py-2"><Pill map={RESPONSE} value={i.response} />{i.note && <span className="mt-1 block text-xs text-slate-600">“{i.note}”</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && !m.cancelled && !m.past && (cancelling ? (
        <div className="space-y-2">
          <textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it is cancelled (the guardians see this)" className={inputClass} aria-label="Reason" />
          <div className="flex gap-2">
            <button disabled={!reason.trim()} onClick={cancel} className="w-fit rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">Cancel meeting</button>
            <button onClick={() => setCancelling(false)} className={secondaryButton}>Back</button>
          </div>
        </div>
      ) : <button onClick={() => setCancelling(true)} className="text-sm font-medium text-red-600 hover:text-red-800">Cancel this meeting…</button>)}
    </div>
  );
}

function Meetings({ options, canEdit }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ title: "Parent-teacher meeting", agenda: "", venue: "", date: "", time: "10:00", durationMinutes: 60, byEmail: false });
  const [audience, setAudience] = useState({ type: "ALL" });
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => guardiansApi.meetings().then((r) => setList(r.meetings)).catch((err) => setError(friendlyError(err))), []);
  useEffect(() => {
    load();
  }, [load]);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const create = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const made = await guardiansApi.createMeeting({ ...form, durationMinutes: Number(form.durationMinutes), audience });
      setAdding(false);
      setOpen(made.meeting.id);
      load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} />
      {canEdit && !adding && <button onClick={() => setAdding(true)} className={primaryButton}>Schedule a meeting</button>}
      {adding && (
        <form onSubmit={create} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-800">New meeting</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm sm:col-span-2"><span className="mb-1 block font-medium text-slate-700">Title</span><input required maxLength={200} value={form.title} onChange={set("title")} className={inputClass} /></label>
            <label className="text-sm"><span className="mb-1 block font-medium text-slate-700">Date</span><input required type="date" value={form.date} onChange={set("date")} className={inputClass} /></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-sm"><span className="mb-1 block font-medium text-slate-700">Time</span><input required type="time" value={form.time} onChange={set("time")} className={inputClass} /></label>
              <label className="text-sm"><span className="mb-1 block font-medium text-slate-700">Minutes</span><input required type="number" min={10} max={600} value={form.durationMinutes} onChange={set("durationMinutes")} className={inputClass} /></label>
            </div>
            <label className="text-sm sm:col-span-2"><span className="mb-1 block font-medium text-slate-700">Where</span><input required maxLength={300} value={form.venue} onChange={set("venue")} className={inputClass} placeholder="e.g. School hall" /></label>
            <label className="text-sm sm:col-span-2"><span className="mb-1 block font-medium text-slate-700">Agenda</span><textarea rows={3} maxLength={4000} value={form.agenda} onChange={set("agenda")} className={inputClass} /></label>
          </div>
          <AudiencePicker options={options} value={audience} onChange={setAudience} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.byEmail} disabled={!options.emailConfigured} onChange={(e) => setForm((f) => ({ ...f, byEmail: e.target.checked }))} />
            Also email the invitation{options.emailConfigured ? "" : " — email is not set up on this server"}
          </label>
          <p className="text-xs text-slate-500">Guardians with a portal account are invited and answer there; times are Bangladesh time.</p>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className={primaryButton}>{busy ? "Inviting…" : "Invite guardians"}</button>
            <button type="button" onClick={() => setAdding(false)} className={secondaryButton}>Cancel</button>
          </div>
        </form>
      )}
      <div className={`grid gap-4 ${open ? "lg:grid-cols-2" : ""}`}>
        <div className="rounded-xl border border-slate-200 bg-white">
          {list && list.length === 0 && <p className="p-4 text-sm text-slate-500">No meetings yet.</p>}
          <ul className="divide-y divide-slate-100">
            {(list || []).map((m) => (
              <li key={m.id}>
                <button onClick={() => setOpen(m.id)} className={`w-full p-4 text-left hover:bg-slate-50 ${open === m.id ? "bg-blue-50" : ""} ${m.past || m.cancelled ? "opacity-70" : ""}`}>
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-slate-900">{m.title}</span>
                    {m.cancelled ? <span className="text-xs font-medium text-red-700">Cancelled</span> : m.past ? <span className="text-xs text-slate-500">Held</span> : <span className="text-xs font-medium text-blue-700">Upcoming</span>}
                  </span>
                  <span className="block text-xs text-slate-500">{m.when} · {m.venue} · {m.audienceLabel}</span>
                  <span className="block text-xs text-slate-500">{m.answers.YES} coming · {m.answers.MAYBE} maybe · {m.answers.NO} not coming · {m.answers.PENDING} no answer (of {m.invited})</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {open && <MeetingDetail key={open} id={open} canEdit={canEdit} onChanged={load} onClose={() => setOpen("")} />}
      </div>
    </div>
  );
}

function ComplaintBox({ canSee }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!canSee) return;
    complaintsApi.list({ status: "ACTIVE" }).then(setData).catch((err) => setError(friendlyError(err)));
  }, [canSee]);
  if (!canSee) return <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Complaints are handled by the grievance cell (Objection Management). You do not have access to them.</p>;
  const fromGuardians = (data?.complaints || []).filter((c) => c.raisedBy.role === "GUARDIAN");
  return (
    <div className="space-y-3">
      <ErrorBanner message={error} />
      <p className="text-sm text-slate-600">Guardians raise complaints in the portal and follow them there. Open complaints from guardians:</p>
      <div className="rounded-xl border border-slate-200 bg-white">
        {data && fromGuardians.length === 0 && <p className="p-4 text-sm text-slate-500">No open complaints from guardians.</p>}
        <ul className="divide-y divide-slate-100">
          {fromGuardians.map((c) => (
            <li key={c.id} className="p-4 text-sm">
              <Link href={`/admin/objection/complaint?open=${c.id}`} className="font-medium text-blue-600 hover:text-blue-800">{c.subject}</Link>
              <span className="block text-xs text-slate-500">{c.referenceNo} · {c.categoryLabel} · {c.raisedBy.name} about {c.studentName} · {c.waitingForOffice ? "waiting for a reply" : c.statusLabel.toLowerCase()}</span>
            </li>
          ))}
        </ul>
      </div>
      <Link href="/admin/objection/complaint" className={secondaryButton}>Open all complaints</Link>
    </div>
  );
}

export default function CommunicationPage() {
  const { can } = useMe();
  const [tab, setTab] = useState("messages");
  const [options, setOptions] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    guardiansApi.audience().then(setOptions).catch((err) => setError(friendlyError(err)));
  }, []);

  return (
    <SystemShell title="Guardian Communication" crumbs={CRUMBS} subtitle="Messages to guardians, parent-teacher meetings, and guardians' complaints.">
      <ErrorBanner message={error} />
      <div className="flex flex-wrap gap-2 border-b border-slate-200" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{label}</button>
        ))}
      </div>
      {options && tab === "messages" && <Messages options={options} canSend={can("guardian.update")} />}
      {options && tab === "meetings" && <Meetings options={options} canEdit={can("guardian.update")} />}
      {tab === "complaints" && <ComplaintBox canSee={can("objection.read", "objection.update")} />}
      {!options && !error && tab !== "complaints" && <p className="text-sm text-slate-500">Loading…</p>}
    </SystemShell>
  );
}
