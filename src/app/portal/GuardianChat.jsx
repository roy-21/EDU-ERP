"use client";

import { useCallback, useEffect, useState } from "react";
import { guardianChatApi } from "@/lib/chatApi";
import { useRealtime } from "@/lib/realtime";
import ChatPane from "@/components/erp/ChatPane";

const merge = (list, message) => (list.some((m) => m.id === message.id) ? list : [...list, message]);

// A guardian's messages with the child's class teacher and subject teachers.
export default function GuardianChat({ student, initialTeacher }) {
  const [teachers, setTeachers] = useState(null);
  const [selected, setSelected] = useState(initialTeacher || "");
  const [chat, setChat] = useState(null);
  const [typing, setTyping] = useState(false);
  const [error, setError] = useState("");
  const who = student || undefined;

  const loadTeachers = useCallback(() => guardianChatApi.teachers(who).then((data) => {
    setTeachers(data.teachers);
    setSelected((current) => current || data.teachers[0]?.teacherId || "");
  }).catch((err) => setError(err.message)), [who]);

  const loadChat = useCallback((teacherId) => {
    if (!teacherId) return Promise.resolve();
    return guardianChatApi.thread(teacherId, who).then((data) => {
      setChat({ ...data, teacherId });
      setTeachers((list) => list?.map((t) => (t.teacherId === teacherId ? { ...t, unread: 0 } : t)) || list);
    }).catch((err) => setError(err.message));
  }, [who]);

  useEffect(() => {
    loadTeachers();
  }, [loadTeachers]);
  useEffect(() => {
    loadChat(selected);
  }, [selected, loadChat]);

  useRealtime((event) => {
    if (event.type === "ready") {
      loadTeachers();
      loadChat(selected);
    }
    if (event.type === "chat.message" && (!student || event.studentNo.toLowerCase() === student.toLowerCase())) {
      if (event.teacherId === selected) {
        setChat((c) => (c ? { ...c, threadId: event.threadId, messages: merge(c.messages, event.message) } : c));
        if (event.message.senderRole === "TEACHER") {
          setTyping(false);
          loadChat(selected);
        }
      } else {
        loadTeachers();
      }
    }
    if (event.type === "chat.read" && event.by === "TEACHER" && event.threadId === chat?.threadId) {
      setChat((c) => (c ? { ...c, teacherReadAt: event.at } : c));
    }
    if (event.type === "chat.typing" && event.by === "TEACHER" && event.teacherId === selected) {
      setTyping(true);
      setTimeout(() => setTyping(false), 4000);
    }
  });

  const send = async (body) => {
    const result = await guardianChatApi.send(selected, who, body);
    setChat((c) => ({ ...c, threadId: result.threadId, messages: merge(c?.messages || [], result.message) }));
    setTeachers((list) => list?.map((t) => (t.teacherId === selected ? { ...t, threadId: result.threadId, lastMessage: { body, senderRole: "GUARDIAN", at: result.message.createdAt } } : t)) || list);
  };
  const older = async () => {
    const first = chat?.messages[0];
    if (!first) return;
    const data = await guardianChatApi.thread(selected, who, first.createdAt);
    setChat((c) => ({ ...c, messages: [...data.messages, ...c.messages], more: data.more }));
  };

  if (error) return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!teachers) return <p className="text-sm text-slate-500">Loading teachers...</p>;
  if (teachers.length === 0) return <p className="text-sm text-slate-500">No teachers are assigned to your child&apos;s classes yet.</p>;
  const teacher = teachers.find((t) => t.teacherId === selected);

  return (
    <div className="grid gap-4 md:grid-cols-[16rem_1fr]">
      <ul className="space-y-2" aria-label="Teachers">
        {teachers.map((t) => (
          <li key={t.teacherId}>
            <button type="button" onClick={() => { setTyping(false); setSelected(t.teacherId); }}
              className={`w-full rounded-lg border p-3 text-left ${t.teacherId === selected ? "border-blue-400 bg-blue-50" : "border-slate-200 bg-white hover:bg-slate-50"}`}>
              <span className="flex items-center gap-2">
                <span className="font-medium text-slate-800">{t.name}</span>
                {t.unread > 0 && <span className="ml-auto rounded-full bg-blue-600 px-2 text-xs font-bold text-white">{t.unread}</span>}
              </span>
              <span className="block text-xs text-slate-500">
                {[t.isClassTeacher && "Class teacher", t.subjects.join(", "), !t.current && "no longer teaches your child"].filter(Boolean).join(" · ")}
              </span>
              {t.lastMessage && <span className="mt-1 block truncate text-xs text-slate-600">{t.lastMessage.senderRole === "GUARDIAN" ? "You: " : ""}{t.lastMessage.body}</span>}
            </button>
          </li>
        ))}
      </ul>
      {chat && teacher && chat.teacherId === selected ? (
        <ChatPane
          title={teacher.name}
          subtitle={[teacher.designation, teacher.isClassTeacher && "Class teacher", teacher.subjects.join(", ")].filter(Boolean).join(" · ")}
          messages={chat.messages}
          mySide="GUARDIAN"
          otherName={teacher.name}
          otherReadAt={chat.teacherReadAt}
          typing={typing}
          threadId={chat.threadId}
          canSend={chat.canSend}
          closedNote={`${teacher.name} no longer teaches your child, so this conversation is read-only.`}
          more={chat.more}
          onLoadOlder={older}
          onSend={send}
        />
      ) : <p className="text-sm text-slate-500">Loading conversation...</p>}
    </div>
  );
}
