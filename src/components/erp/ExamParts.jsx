"use client";

import { useCallback, useState } from "react";
import { structureApi, teachingApi } from "@/lib/academicsApi";
import { examinationApi } from "@/lib/examinationApi";
import { filterClass, inputClass, useData } from "@/components/erp/ui";

// Parts the examination pages share.

export const examCrumbs = [{ href: "/admin/examination", label: "Examinations" }];
export const dayLabel = (value) => (value ? new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
export const todayLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

const loadSessions = () => structureApi.list("sessions");

// The session and exam being worked on. The current session and its newest exam are chosen first.
export function useExamChoice() {
  const { data: sessions, error: sessionError } = useData(loadSessions);
  const [sessionId, setSessionId] = useState("");
  const [examId, setExamId] = useState("");
  const session = sessionId || sessions?.find((item) => item.isCurrent)?.id || sessions?.[0]?.id || "";
  const load = useCallback(() => (session ? teachingApi.exams(session) : Promise.resolve([])), [session]);
  const { data: exams, error } = useData(load);
  const inSession = (exams || []).filter((item) => item.sessionId === session);
  const exam = inSession.find((item) => item.id === examId) || inSession[inSession.length - 1] || null;
  const picker = (
    <>
      <select aria-label="Session" value={session} onChange={(e) => { setSessionId(e.target.value); setExamId(""); }} className={filterClass}>
        {(sessions || []).map((item) => <option key={item.id} value={item.id}>{item.name}{item.isCurrent ? " (current)" : ""}</option>)}
      </select>
      <select aria-label="Exam" value={exam?.id || ""} onChange={(e) => setExamId(e.target.value)} disabled={!inSession.length} className={filterClass}>
        {inSession.length === 0 && <option value="">No exam in this session</option>}
        {inSession.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
    </>
  );
  return { exam, picker, error: sessionError || error, isEmpty: Boolean(exams) && inSession.length === 0 };
}

export function Published({ at, what }) {
  return at
    ? <span className="rounded-full bg-green-100 px-3 py-1 text-xs font-medium text-green-800">{what}: students can see it</span>
    : <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">{what}: not published</span>;
}

// Finds a student by ID or name.
export function StudentSearch({ onPick, label = "Find a student by ID or name" }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState(null);
  const [problem, setProblem] = useState("");
  const search = async (event) => {
    event.preventDefault();
    setProblem("");
    try {
      setFound(await examinationApi.students(text.trim()));
    } catch (err) {
      setProblem(err.message);
    }
  };
  return (
    <div className="space-y-2">
      <form onSubmit={search} className="flex flex-wrap items-end gap-2">
        <label className="min-w-[16rem] flex-1 text-sm font-medium text-slate-700">{label}
          <input value={text} onChange={(e) => setText(e.target.value)} className={`${inputClass} mt-1`} />
        </label>
        <button type="submit" disabled={!text.trim()} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">Search</button>
      </form>
      {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
      {found && (
        <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 bg-white">
          {found.length === 0 && <li className="p-3 text-sm text-slate-500">Nobody found.</li>}
          {found.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => { onPick(item); setFound(null); setText(item.studentNo); }} className="w-full px-3 py-2 text-left text-sm hover:bg-blue-50">
                <span className="font-medium text-slate-800">{item.fullName}</span> <span className="text-slate-500">{item.studentNo} · {item.program}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
