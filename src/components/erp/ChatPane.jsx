"use client";

import { useEffect, useRef, useState } from "react";
import { sendTyping } from "@/lib/realtime";

const time = (iso) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// One conversation: messages (mine on the right), "Seen", "typing...", and the box to write in.
// Enter sends, Shift+Enter starts a new line.
export default function ChatPane({ title, subtitle, messages, mySide, otherName, otherReadAt, typing, threadId, canSend, closedNote, more, onLoadOlder, onSend }) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef(null);
  const lastTyping = useRef(0);
  const lastId = messages.at(-1)?.id;

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId, typing]);

  // "Seen" belongs under my own message, so only when the last message is mine.
  const last = messages.at(-1);
  const seen = Boolean(last && last.senderRole === mySide && otherReadAt && otherReadAt >= last.createdAt);

  const submit = async () => {
    const body = draft.trim();
    if (!body || sending) return;
    setSending(true);
    setError("");
    try {
      await onSend(body);
      setDraft("");
    } catch (err) {
      setError(err?.message || "The message was not sent.");
    } finally {
      setSending(false);
    }
  };
  const change = (e) => {
    setDraft(e.target.value);
    if (threadId && Date.now() - lastTyping.current > 3000) {
      lastTyping.current = Date.now();
      sendTyping(threadId);
    }
  };

  return (
    <div className="flex h-[32rem] flex-col rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-4 py-3">
        <p className="font-semibold text-slate-800">{title}</p>
        {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
      </div>
      <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto bg-slate-50 px-4 py-3" aria-live="polite">
        {more && <button type="button" onClick={onLoadOlder} className="mx-auto block text-xs font-medium text-blue-600 hover:underline">Show older messages</button>}
        {messages.length === 0 && <p className="py-10 text-center text-sm text-slate-500">No messages yet. Write the first one below.</p>}
        {messages.map((m) => {
          const mine = m.senderRole === mySide;
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? "rounded-br-sm bg-blue-600 text-white" : "rounded-bl-sm border border-slate-200 bg-white text-slate-800"}`}>
                {!mine && <p className="mb-0.5 text-[11px] font-semibold text-slate-500">{m.senderName}</p>}
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`mt-1 text-right text-[10px] ${mine ? "text-blue-100" : "text-slate-400"}`}>{time(m.createdAt)}</p>
              </div>
            </div>
          );
        })}
        {seen && <p className="text-right text-[11px] text-slate-500">Seen</p>}
        {typing && <p className="text-xs italic text-slate-500">{otherName || "They"} {otherName ? "is" : "are"} typing...</p>}
      </div>
      {canSend ? (
        <div className="border-t border-slate-100 p-3">
          {error && <p role="alert" className="mb-2 text-xs text-red-600">{error}</p>}
          <div className="flex items-end gap-2">
            <textarea value={draft} onChange={change} rows={2} maxLength={2000} aria-label="Message"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder="Write a message..." className="min-h-[2.5rem] flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none" />
            <button type="button" onClick={submit} disabled={sending || !draft.trim()} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
              {sending ? "Sending..." : "Send"}
            </button>
          </div>
        </div>
      ) : (
        <p className="border-t border-slate-100 bg-amber-50 px-4 py-3 text-xs text-amber-900">{closedNote || "This conversation is closed."}</p>
      )}
    </div>
  );
}
