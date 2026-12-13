"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { learningApi } from "@/lib/classroomApi";
import { Discussion, KIND_ICON, KIND_LABEL, LessonBody } from "@/components/erp/ClassroomViews";
import { ErrorBanner, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Module 8 in the portal: the student's classes, lessons, practice, the AI helper and discussion.
// A guardian sees the same, read-only.
const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";

function Practice({ api, set, readOnly }) {
  const [answers, setAnswers] = useState(() => set.questions.map(() => null));
  const [result, setResult] = useState(null);
  const [problem, setProblem] = useState("");
  const submit = async () => {
    try {
      setResult(await api.attempt(set.id, answers));
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  if (result) {
    return (
      <div className="space-y-3">
        <p className="rounded-lg bg-blue-50 p-3 font-semibold text-blue-900">You got {result.score} of {result.outOf}.</p>
        {result.questions.map((q, index) => (
          <div key={index} className={`rounded-lg border p-3 text-sm ${q.correct ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
            <p className="font-medium text-slate-900">{index + 1}. {q.question}</p>
            <p className="mt-1">{q.correct ? "✓ Correct" : `✗ The answer is: ${q.options[q.answer]}`}</p>
            {q.explanation && <p className="mt-1 text-slate-600">{q.explanation}</p>}
          </div>
        ))}
        <button onClick={() => { setResult(null); setAnswers(set.questions.map(() => null)); }} className={secondaryButton}>Try again</button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      {set.questions.map((q, index) => (
        <fieldset key={index} className="rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-sm font-medium text-slate-900">{index + 1}. {q.question}</legend>
          {q.options.map((option, o) => (
            <label key={o} className="mt-1 flex items-center gap-2 text-sm text-slate-700">
              <input type="radio" name={`p-${set.id}-${index}`} disabled={readOnly} checked={answers[index] === o} onChange={() => setAnswers(answers.map((a, at) => (at === index ? o : a)))} />
              {String.fromCharCode(65 + o)}. {option}
            </label>
          ))}
        </fieldset>
      ))}
      {!readOnly && <button disabled={answers.some((a) => a === null)} onClick={submit} className={`${primaryButton} disabled:opacity-50`}>Check my answers</button>}
    </div>
  );
}

function AskAi({ api, classId }) {
  const load = useCallback(() => api.questions(classId), [api, classId]);
  const { data, reload } = useData(load);
  const [question, setQuestion] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const waiting = (data || []).some((q) => q.status === "PENDING");
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(reload, 5000);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  const ask = async () => {
    setBusy(true);
    try {
      await api.ask(classId, question);
      setQuestion("");
      setProblem("");
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const rate = async (id, helpful) => {
    try {
      await api.rate(id, helpful);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">Ask in Bangla or English. The AI helper answers only from this class&apos;s lessons; if they do not have the answer, your question goes to your teacher.</p>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <textarea aria-label="Your question" rows={2} maxLength={2000} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="যেমন: সালোকসংশ্লেষণ কোথায় হয়?" className={input} />
        <button disabled={busy || !question.trim()} onClick={ask} className={`${primaryButton} disabled:opacity-50`}>Ask</button>
      </div>
      <ul className="space-y-2">
        {(data || []).map((q) => (
          <li key={q.id} className="rounded-xl border border-slate-200 bg-white p-3 text-sm">
            <p className="font-medium text-slate-900">{q.question}</p>
            {q.status === "PENDING" && <p className="mt-1 text-violet-700">The AI helper is thinking… this can take a minute or two.</p>}
            {q.status === "ANSWERED" && (
              <>
                <p className="mt-1 whitespace-pre-line text-slate-800">{q.answer}</p>
                {q.sources.length > 0 && <p className="mt-1 text-xs text-slate-500">From: {q.sources.map((s) => s.title).join(", ")}</p>}
                <p className="mt-1 text-xs text-slate-500">
                  Was this helpful?{" "}
                  <button onClick={() => rate(q.id, true)} className={q.helpful === true ? "font-bold text-emerald-700" : "text-slate-600"}>👍 Yes</button>{" · "}
                  <button onClick={() => rate(q.id, false)} className={q.helpful === false ? "font-bold text-red-700" : "text-slate-600"}>👎 No</button>
                </p>
              </>
            )}
            {(q.status === "NOT_FOUND" || q.status === "FAILED") && <p className="mt-1 text-amber-800">Not in the class lessons, so your teacher will answer it. See the Discussion tab.</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ClassView({ api, classId, readOnly, onBack }) {
  const load = useCallback(() => api.get(classId), [api, classId]);
  const { data, error, reload } = useData(load);
  const [tab, setTab] = useState("lessons");
  const [open, setOpen] = useState(null);
  const [problem, setProblem] = useState("");
  const openLesson = async (item) => {
    const next = open === item.id ? null : item.id;
    setOpen(next);
    if (next && !readOnly && !item.opened) {
      try {
        await api.open(item.id);
        reload();
      } catch {
        // seeing the lesson matters more than recording the visit
      }
    }
  };
  const toggleDone = async (item) => {
    try {
      await api.done(item.id, !item.completed);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading...</p>;
  const tabs = [["lessons", "Lessons"], ...(data.practice.length ? [["practice", "Practice"]] : []), ...(readOnly ? [] : [["ask", "Ask the AI"]]), ["discussion", "Discussion"]];
  const percent = data.lessons ? Math.round((data.done / data.lessons) * 100) : 0;
  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm font-medium text-blue-700">← My classes</button>
      <div>
        <h3 className="text-lg font-bold text-slate-900">{data.class.label}</h3>
        <p className="text-sm text-slate-600">{data.class.teacher}{data.class.teacher ? " · " : ""}{data.done} of {data.lessons} lessons done</p>
        <div className="mt-2 h-2 w-full max-w-md rounded-full bg-slate-100"><div className="h-2 rounded-full bg-blue-600" style={{ width: `${percent}%` }} /></div>
      </div>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <div className="flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
        {tabs.map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`}>{label}</button>)}
      </div>
      {tab === "lessons" && (data.units.length === 0 ? <p className="text-sm text-slate-500">Your teacher has not published any lessons yet.</p> : data.units.map((unit) => (
        <section key={unit.id} className="space-y-2">
          <h4 className="font-semibold text-slate-800">{unit.title}</h4>
          {unit.description && <p className="text-sm text-slate-600">{unit.description}</p>}
          <ul className="space-y-2">
            {unit.items.map((item) => (
              <li key={item.id} className="rounded-xl border border-slate-200 bg-white">
                <button onClick={() => openLesson(item)} className="flex w-full items-center justify-between gap-3 p-3 text-left">
                  <span><span className="font-medium text-slate-900">{KIND_ICON[item.kind]} {item.title}</span><span className="block text-xs text-slate-500">{KIND_LABEL[item.kind]}{item.minutes ? ` · ${item.minutes} min` : ""}</span></span>
                  <span className={`shrink-0 text-xs font-medium ${item.completed ? "text-emerald-700" : item.opened ? "text-slate-500" : "text-blue-700"}`}>{item.completed ? "✓ Done" : item.opened ? "Opened" : "New"}</span>
                </button>
                {open === item.id && (
                  <div className="space-y-3 border-t border-slate-100 p-3">
                    <LessonBody item={item} getFile={api.file} onError={setProblem} />
                    {!readOnly && <button onClick={() => toggleDone(item)} className={item.completed ? secondaryButton : primaryButton}>{item.completed ? "Mark as not done" : "Mark as done"}</button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )))}
      {tab === "practice" && data.practice.map((set) => (
        <section key={set.id} className="space-y-2">
          <h4 className="font-semibold text-slate-800">{set.title} <span className="text-xs font-normal text-slate-500">· {set.questionCount} questions{set.bestPercent !== null ? ` · your best ${set.bestPercent}%` : ""}</span></h4>
          <Practice api={api} set={set} readOnly={readOnly} />
        </section>
      ))}
      {tab === "ask" && <AskAi api={api} classId={classId} />}
      {tab === "discussion" && <Discussion api={api} classId={classId} moderator={false} items={data.units.flatMap((u) => u.items)} />}
    </div>
  );
}

export default function ClassroomSection({ student, me }) {
  const readOnly = Boolean(me?.isGuardian);
  const api = useMemo(() => ({ ...learningApi(student), canPost: !readOnly }), [student, readOnly]);
  const load = useCallback(() => api.classes(), [api]);
  const { data, error } = useData(load);
  const [classId, setClassId] = useState(null);
  if (error && /does not use the Digital Classroom/.test(error)) return null;
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <h2 className="font-bold text-slate-800">My classes</h2>
        <p className="text-sm text-slate-500">Lessons from your teachers, practice questions, and an AI helper for your doubts.{readOnly ? " You are viewing as a guardian." : ""}</p>
      </div>
      <ErrorBanner message={error} />
      {classId ? <ClassView api={api} classId={classId} readOnly={readOnly} onBack={() => setClassId(null)} /> : (
        <>
          {data && data.length === 0 && <p className="text-sm text-slate-500">No classes yet.</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(data || []).map((c) => (
              <button key={c.id} onClick={() => setClassId(c.id)} className="rounded-xl border border-slate-200 p-4 text-left hover:border-blue-300">
                <p className="font-semibold text-slate-900">{c.label}</p>
                <p className="text-xs text-slate-500">{c.teacher || c.section}</p>
                <div className="mt-3 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-blue-600" style={{ width: `${c.percent || 0}%` }} /></div>
                <p className="mt-1 text-xs text-slate-600">{c.lessons ? `${c.done} of ${c.lessons} lessons done` : "No lessons yet"}</p>
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
