"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RESPONSE, schoolInboxApi } from "@/lib/guardiansApi";
import { useRealtime } from "@/lib/realtime";
import { ErrorBanner, formatDateTime, friendlyError } from "@/components/erp/ui";

// For guardians: meeting invitations to answer and messages from the school.
// Not about one child, so it stays the same whichever child is picked.

const ANSWERS = [["YES", "I will come"], ["MAYBE", "Maybe"], ["NO", "I cannot come"]];

function Meeting({ meeting, onAnswer, busy }) {
  const [note, setNote] = useState(meeting.note || "");
  const open = !meeting.cancelled && !meeting.past;
  return (
    <li className={`space-y-2 rounded-lg border p-3 ${meeting.cancelled ? "border-red-200 bg-red-50" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium text-slate-900">{meeting.title}</p>
          <p className="text-sm text-slate-600">{meeting.when} · {meeting.venue}</p>
          {meeting.students && <p className="text-xs text-slate-500">About {meeting.students}</p>}
        </div>
        {meeting.cancelled ? <span className="text-xs font-semibold text-red-700">Cancelled</span> : (
          <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${RESPONSE[meeting.response][1]}`}>{meeting.response === "PENDING" ? "Please answer" : RESPONSE[meeting.response][0]}</span>
        )}
      </div>
      {meeting.cancelled && <p className="text-sm text-red-800">{meeting.cancelReason}</p>}
      {meeting.agenda && !meeting.cancelled && <p className="whitespace-pre-wrap text-sm text-slate-700">{meeting.agenda}</p>}
      {open && (
        <div className="space-y-2">
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Note for the school (optional)" aria-label="Note for the school"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500" />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Your answer">
            {ANSWERS.map(([value, label]) => (
              <button key={value} disabled={busy} aria-pressed={meeting.response === value} onClick={() => onAnswer(meeting.id, value, note)}
                className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${meeting.response === value ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}

export default function SchoolSection({ initialMessage, initialMeeting }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [openMessage, setOpenMessage] = useState(initialMessage || "");
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);

  const load = useCallback(() => schoolInboxApi.get().then(setData).catch((err) => setError(friendlyError(err))), []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    if (initialMessage) schoolInboxApi.read(initialMessage).then(setData).catch(() => {});
    if (initialMessage || initialMeeting) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [initialMessage, initialMeeting]);
  useRealtime((event) => {
    if (event.type === "ready" || (event.type === "notification" && ["SCHOOL_MESSAGE", "MEETING"].includes(event.notification?.kind))) load();
  });

  const answer = async (id, response, note) => {
    setBusy(true);
    setError("");
    try {
      setData(await schoolInboxApi.answer(id, response, note));
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const read = (id) => {
    setOpenMessage(openMessage === id ? "" : id);
    const message = data?.messages.find((m) => m.id === id);
    if (message && !message.read) schoolInboxApi.read(id).then(setData).catch(() => {});
  };

  if (!data || (data.messages.length === 0 && data.meetings.length === 0)) return error ? <ErrorBanner message={error} /> : null;
  return (
    <section ref={ref} id="school" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-bold text-slate-800">From the school</h2>
      <ErrorBanner message={error} />
      {data.meetings.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-700">Meetings</h3>
          <ul className="space-y-2">
            {data.meetings.map((m) => <Meeting key={`${m.id}-${m.response}`} meeting={m} onAnswer={answer} busy={busy} />)}
          </ul>
        </div>
      )}
      {data.messages.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-700">Messages</h3>
          <ul className="divide-y divide-slate-100">
            {data.messages.map((m) => (
              <li key={m.id}>
                <button onClick={() => read(m.id)} aria-expanded={openMessage === m.id} className="flex w-full items-start justify-between gap-2 py-2 text-left hover:bg-slate-50">
                  <span>
                    <span className={`block ${m.read ? "text-slate-700" : "font-semibold text-slate-900"}`}>{!m.read && <span className="mr-1 inline-block h-2 w-2 rounded-full bg-blue-600" aria-label="Unread" />}{m.subject}</span>
                    <span className="block text-xs text-slate-500">{m.from} · {formatDateTime(m.createdAt)}</span>
                  </span>
                </button>
                {openMessage === m.id && <p className="whitespace-pre-wrap pb-3 text-sm text-slate-700">{m.body}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
