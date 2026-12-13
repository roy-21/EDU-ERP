"use client";

import { useCallback, useEffect, useState } from "react";
import { teacherChatApi } from "@/lib/chatApi";
import { useRealtime } from "@/lib/realtime";
import ChatPane from "@/components/erp/ChatPane";
import { ErrorBanner, SystemShell, filterClass, friendlyError, secondaryButton } from "@/components/erp/ui";

const merge = (list, message) => (list.some((m) => m.id === message.id) ? list : [...list, message]);
const threadFromLink = () => {
  try {
    return typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("thread") || "";
  } catch {
    return "";
  }
};

function NewConversation({ onOpened, onCancel }) {
  const [contacts, setContacts] = useState(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    teacherChatApi.contacts().then((data) => setContacts(data.students)).catch((err) => setError(friendlyError(err)));
  }, []);
  const open = async (contact) => {
    try {
      const { threadId } = await teacherChatApi.open(contact.studentNo, contact.guardianUserId);
      onOpened(threadId);
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  const q = query.trim().toLowerCase();
  const shown = (contacts || []).filter((c) => !q || `${c.studentName} ${c.studentNo} ${c.guardianName} ${c.section}`.toLowerCase().includes(q));
  return (
    <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-800">Write to a guardian</p>
        <button type="button" onClick={onCancel} className="text-xs text-slate-500 hover:underline">Cancel</button>
      </div>
      <ErrorBanner message={error} />
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search student or guardian" aria-label="Search student or guardian" className={`${filterClass} w-full`} />
      {!contacts && !error && <p className="text-xs text-slate-500">Loading...</p>}
      {contacts && contacts.length === 0 && <p className="text-xs text-slate-500">None of your students has a guardian account yet.</p>}
      <ul className="max-h-72 space-y-1 overflow-y-auto">
        {shown.map((c) => (
          <li key={`${c.studentNo}-${c.guardianUserId}`}>
            <button type="button" onClick={() => open(c)} className="w-full rounded-lg bg-white px-3 py-2 text-left text-sm hover:bg-blue-50">
              <span className="block font-medium text-slate-800">{c.studentName} <span className="text-xs font-normal text-slate-500">{c.studentNo}</span></span>
              <span className="block text-xs text-slate-500">{c.guardianName}{c.relationship ? ` (${c.relationship})` : ""} · {c.section}{c.isClassTeacher ? " · your class" : ""}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function GuardianMessagesPage() {
  const [inbox, setInbox] = useState(null);
  const [blocked, setBlocked] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(threadFromLink);
  const [chat, setChat] = useState(null);
  const [typing, setTyping] = useState(false);
  const [starting, setStarting] = useState(false);

  const loadInbox = useCallback(() => teacherChatApi.threads().then(setInbox).catch((err) => {
    if (err.status === 403) setBlocked(err.message);
    else setError(friendlyError(err));
  }), []);
  const loadChat = useCallback((id) => {
    if (!id) return Promise.resolve();
    return teacherChatApi.thread(id).then((data) => {
      setChat(data);
      setInbox((box) => (box ? { ...box, threads: box.threads.map((t) => (t.id === id ? { ...t, unread: 0 } : t)) } : box));
    }).catch((err) => setError(friendlyError(err)));
  }, []);

  useEffect(() => {
    loadInbox();
  }, [loadInbox]);
  useEffect(() => {
    loadChat(selected);
  }, [selected, loadChat]);

  useRealtime((event) => {
    if (event.type === "ready") {
      loadInbox();
      loadChat(selected);
    }
    if (event.type === "chat.message") {
      if (event.threadId === selected) {
        setChat((c) => (c ? { ...c, messages: merge(c.messages, event.message) } : c));
        if (event.message.senderRole === "GUARDIAN") {
          setTyping(false);
          loadChat(selected);
        }
      }
      loadInbox();
    }
    if (event.type === "chat.read" && event.by === "GUARDIAN" && event.threadId === selected) {
      setChat((c) => (c ? { ...c, guardianReadAt: event.at } : c));
    }
    if (event.type === "chat.typing" && event.by === "GUARDIAN" && event.threadId === selected) {
      setTyping(true);
      setTimeout(() => setTyping(false), 4000);
    }
  });

  const pick = (id) => {
    setTyping(false);
    setStarting(false);
    setSelected(id);
    window.history.replaceState(null, "", `/admin/classroom/messages?thread=${id}`);
  };
  const send = async (body) => {
    const result = await teacherChatApi.send(selected, body);
    setChat((c) => ({ ...c, messages: merge(c?.messages || [], result.message) }));
    loadInbox();
  };
  const older = async () => {
    const first = chat?.messages[0];
    if (!first) return;
    const data = await teacherChatApi.thread(selected, first.createdAt);
    setChat((c) => ({ ...c, messages: [...data.messages, ...c.messages], more: data.more }));
  };

  return (
    <SystemShell
      title="Guardian messages"
      subtitle="Talk with the guardians of the students you teach. Messages arrive live; guardians see when you have read them."
      crumbs={[{ href: "/admin/classroom", label: "Classroom" }]}
      actions={!blocked && !starting && <button type="button" onClick={() => setStarting(true)} className={secondaryButton}>New message</button>}
    >
      {blocked ? (
        <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{blocked}</p>
      ) : (
        <>
          <ErrorBanner message={error} onDismiss={() => setError("")} />
          <div className="grid gap-4 md:grid-cols-[20rem_1fr]">
            <div className="space-y-2">
              {starting && <NewConversation onCancel={() => setStarting(false)} onOpened={(id) => { pick(id); loadInbox(); }} />}
              {!inbox && <p className="text-sm text-slate-500">Loading...</p>}
              {inbox && inbox.threads.length === 0 && !starting && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-500">No messages yet. Guardians can write to you from their portal, or start one with New message.</p>}
              <ul className="space-y-2" aria-label="Conversations">
                {(inbox?.threads || []).map((t) => (
                  <li key={t.id}>
                    <button type="button" onClick={() => pick(t.id)}
                      className={`w-full rounded-lg border p-3 text-left ${t.id === selected ? "border-blue-400 bg-blue-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
                      <span className="flex items-center gap-2">
                        <span className="font-medium text-slate-800">{t.guardianName}</span>
                        {t.unread > 0 && <span className="ml-auto rounded-full bg-blue-600 px-2 text-xs font-bold text-white">{t.unread}</span>}
                      </span>
                      <span className="block text-xs text-slate-500">{t.relationship ? `${t.relationship} of ` : "Guardian of "}{t.studentName}{t.section ? ` · ${t.section}` : ""}</span>
                      {t.lastMessage && <span className="mt-1 block truncate text-xs text-slate-600">{t.lastMessage.senderRole === "TEACHER" ? "You: " : ""}{t.lastMessage.body}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            {chat && chat.threadId === selected ? (
              <ChatPane
                title={`${chat.guardianName}${chat.relationship ? ` (${chat.relationship})` : ""}`}
                subtitle={`About ${chat.studentName} · ${chat.studentNo}`}
                messages={chat.messages}
                mySide="TEACHER"
                otherName={chat.guardianName}
                otherReadAt={chat.guardianReadAt}
                typing={typing}
                threadId={chat.threadId}
                canSend={chat.canSend}
                closedNote="You no longer teach this student, so this conversation is read-only."
                more={chat.more}
                onLoadOlder={older}
                onSend={send}
              />
            ) : (
              <p className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">{selected ? "Loading conversation..." : "Choose a conversation."}</p>
            )}
          </div>
        </>
      )}
    </SystemShell>
  );
}
