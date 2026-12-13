"use client";

import { useEffect, useState } from "react";
import { notificationsApi } from "@/lib/chatApi";
import { useRealtime } from "@/lib/realtime";

const KIND_STYLE = {
  ABSENT: "bg-red-100 text-red-700",
  ABSENT_CORRECTED: "bg-emerald-100 text-emerald-700",
  CHAT: "bg-blue-100 text-blue-700",
  CALLBACK: "bg-amber-100 text-amber-800",
  SYSTEM: "bg-red-100 text-red-800",
  COMPLAINT: "bg-amber-100 text-amber-800",
  PAYMENT: "bg-green-100 text-green-700",
  SCHOOL_MESSAGE: "bg-indigo-100 text-indigo-700",
  MEETING: "bg-purple-100 text-purple-700",
  APPLICATION: "bg-amber-100 text-amber-800",
  WORKFLOW: "bg-blue-100 text-blue-700",
};
const KIND_LABEL = { ABSENT: "Absent", CALLBACK: "Call back", ABSENT_CORRECTED: "Correction", CHAT: "Message", COMPLAINT: "Complaint", PAYMENT: "Payment", SCHOOL_MESSAGE: "School", MEETING: "Meeting", SYSTEM: "System", APPLICATION: "Request", WORKFLOW: "Workflow" };
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

// The bell: unread count, the latest notices, and a pop-up when one arrives live.
// emailSettings shows the guardian's "email me when my child is absent" switch.
export default function NotificationBell({ align = "right", emailSettings = false }) {
  const [items, setItems] = useState([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const [canAskDesktop, setCanAskDesktop] = useState(false);
  const [prefs, setPrefs] = useState(null);
  const [prefError, setPrefError] = useState("");

  const load = () => notificationsApi.list().then((data) => {
    setItems(data.items || []);
    setUnread(data.unread || 0);
  }).catch(() => undefined);

  useEffect(() => {
    load();
  }, []);

  useRealtime((event) => {
    if (event.type === "ready") load();
    if (event.type === "notification") {
      const notice = event.notification;
      setItems((list) => [notice, ...list.filter((item) => item.id !== notice.id)].slice(0, 30));
      setUnread(event.unread);
      setToast(notice);
      setTimeout(() => setToast((current) => (current?.id === notice.id ? null : current)), 8000);
      if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
        new Notification(notice.title, { body: notice.body, tag: notice.id });
      }
    }
    if (event.type === "notification.read") {
      setUnread(event.unread);
      if (event.unread === 0) setItems((list) => list.map((item) => ({ ...item, read: true })));
    }
  });

  const follow = (notice) => {
    if (!notice.read) notificationsApi.read([notice.id]).catch(() => undefined);
    setOpen(false);
    setToast(null);
    if (notice.link) window.location.assign(notice.link);
  };
  const readAll = () => {
    notificationsApi.read().then((data) => {
      setUnread(data.unread);
      setItems((list) => list.map((item) => ({ ...item, read: true })));
    }).catch(() => undefined);
  };
  const toggleEmail = (on) => {
    setPrefError("");
    notificationsApi.setPreferences({ absenceEmail: on }).then(setPrefs).catch((err) => setPrefError(err.message));
  };
  const askDesktop = () => {
    Notification.requestPermission().then(() => setCanAskDesktop(false)).catch(() => setCanAskDesktop(false));
  };

  return (
    <div className="relative">
      <button type="button" onClick={() => {
        setCanAskDesktop(typeof Notification !== "undefined" && Notification.permission === "default");
        if (!open && emailSettings) notificationsApi.preferences().then(setPrefs).catch(() => undefined);
        setOpen(!open);
      }} aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        className="relative rounded-full p-2 text-slate-500 transition-colors hover:bg-slate-100">
        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-5 text-white">{unread > 99 ? "99+" : unread}</span>}
      </button>

      {open && (
        <div className={`absolute ${align === "left" ? "left-0" : "right-0"} z-50 mt-2 w-[22rem] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white shadow-lg`}>
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
            <p className="text-sm font-semibold text-slate-800">Notifications</p>
            {unread > 0 && <button type="button" onClick={readAll} className="text-xs font-medium text-blue-600 hover:underline">Mark all read</button>}
          </div>
          {emailSettings && prefs && (
            <div className="border-b border-slate-100 px-4 py-2 text-xs text-slate-600">
              <label className="flex items-center gap-2 font-medium text-slate-700">
                <input type="checkbox" checked={prefs.absenceEmail} onChange={(e) => toggleEmail(e.target.checked)} />
                Email me when my child is absent
              </label>
              <p className="mt-0.5 pl-5">
                {!prefs.emailSetUp ? "The school has not set up email yet; alerts show here only."
                  : !prefs.email ? "Your account has no email address. Ask the school to add one."
                  : prefs.absenceEmail ? `Sent to ${prefs.email}, a couple of minutes after the register is saved.` : "Off: absences show here only."}
              </p>
              {prefError && <p role="alert" className="mt-0.5 pl-5 text-red-600">{prefError}</p>}
            </div>
          )}
          {canAskDesktop && (
            <button type="button" onClick={askDesktop} className="block w-full border-b border-slate-100 bg-blue-50 px-4 py-2 text-left text-xs text-blue-800 hover:bg-blue-100">
              Also show alerts when this tab is in the background
            </button>
          )}
          <ul className="max-h-96 overflow-y-auto">
            {items.length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">Nothing yet.</li>}
            {items.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => follow(item)} className={`block w-full px-4 py-3 text-left hover:bg-slate-50 ${item.read ? "" : "bg-blue-50/40"}`}>
                  <span className="flex items-center gap-2">
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${KIND_STYLE[item.kind] || "bg-slate-100 text-slate-600"}`}>{KIND_LABEL[item.kind] || item.kind}</span>
                    {!item.read && <span className="h-2 w-2 rounded-full bg-blue-600" aria-label="unread" />}
                    <span className="ml-auto text-[11px] text-slate-400">{when(item.updatedAt)}</span>
                  </span>
                  <span className="mt-1 block text-sm font-medium text-slate-800">{item.title}</span>
                  {item.body && <span className="mt-0.5 line-clamp-2 block text-xs text-slate-600">{item.body}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {toast && !open && (
        <div role="status" className="fixed bottom-4 right-4 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
          <div className="flex items-start gap-2">
            <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${KIND_STYLE[toast.kind] || "bg-slate-100 text-slate-600"}`}>{KIND_LABEL[toast.kind] || toast.kind}</span>
            <button type="button" onClick={() => setToast(null)} aria-label="Close" className="ml-auto text-slate-400 hover:text-slate-600">×</button>
          </div>
          <button type="button" onClick={() => follow(toast)} className="mt-1 block text-left">
            <span className="block text-sm font-semibold text-slate-800">{toast.title}</span>
            {toast.body && <span className="mt-0.5 line-clamp-3 block text-xs text-slate-600">{toast.body}</span>}
          </button>
        </div>
      )}
    </div>
  );
}
