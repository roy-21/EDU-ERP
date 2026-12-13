"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dhakaTime, myLmsApi, openFile, readFile } from "@/lib/lmsApi";
import { ErrorBanner, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Module 7 in the portal: assignments to hand in and timed quizzes. A guardian sees the same, read-only.
const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";
const small = "rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50";
const pill = (style) => `rounded-full px-2 py-0.5 text-xs font-medium ${style}`;
const A_STATE = {
  TO_DO: ["To do", "bg-blue-50 text-blue-800"], LATE_OPEN: ["Late: still accepted", "bg-amber-50 text-amber-800"], MISSED: ["Missed", "bg-red-50 text-red-700"],
  HANDED_IN: ["Handed in", "bg-violet-50 text-violet-800"], RETURNED: ["Marked", "bg-emerald-50 text-emerald-800"],
};
const Q_STATE = {
  UPCOMING: ["Opens later", "bg-slate-100 text-slate-600"], OPEN: ["Open", "bg-blue-50 text-blue-800"], IN_PROGRESS: ["In progress", "bg-amber-50 text-amber-800"],
  DONE: ["Done", "bg-emerald-50 text-emerald-800"], CLOSED: ["Closed", "bg-slate-100 text-slate-600"],
};

function HandIn({ api, assignment, onDone }) {
  const [text, setText] = useState(assignment.submission?.body || "");
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const photos = files.filter((f) => f.type.startsWith("image/")).length;
  const send = async () => {
    setBusy(true);
    setProblem("");
    try {
      const body = assignment.submissionType === "TEXT" ? { text } : { files: await Promise.all(files.map(readFile)), combinePhotos: true };
      await api.submit(assignment.id, body);
      setFiles([]);
      onDone();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3">
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      {assignment.wouldBeLate && <p className="text-sm text-amber-800">This is past the due time, so it counts as late{assignment.latePenalty ? ` (−${assignment.latePenalty}% a day)` : ""}.</p>}
      {assignment.submissionType === "TEXT" ? (
        <textarea aria-label="Your answer" rows={8} maxLength={50000} value={text} onChange={(e) => setText(e.target.value)} className={input} placeholder="Write your answer here" />
      ) : (
        <>
          <input type="file" multiple accept=".pdf,.docx,.jpg,.jpeg,.png" aria-label="Files to hand in" onChange={(e) => setFiles([...(e.target.files || [])].slice(0, 10))} className="block w-full text-sm" />
          <p className="text-xs text-slate-600">PDF, Word, or photos of handwritten pages (JPG/PNG), up to 10 files of 10 MB each.{photos ? ` Your ${photos} photo(s) will be put together into one PDF, in this order.` : ""}</p>
        </>
      )}
      <button disabled={busy || (assignment.submissionType === "TEXT" ? !text.trim() : !files.length)} onClick={send} className={`${primaryButton} disabled:opacity-50`}>
        {busy ? "Handing in..." : assignment.submission ? "Hand in again (replaces the earlier one)" : "Hand in"}
      </button>
    </div>
  );
}

function AssignmentView({ api, id, readOnly, onBack }) {
  const load = useCallback(() => api.assignment(id), [api, id]);
  const { data, error, reload } = useData(load);
  const [problem, setProblem] = useState("");
  if (!data) return <div className="space-y-2"><button onClick={onBack} className={small}>← Back</button><ErrorBanner message={error} /></div>;
  const s = data.submission;
  const fetchFile = async (fn) => {
    try {
      openFile(await fn());
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <div className="space-y-3">
      <button onClick={onBack} className={small}>← All assignments</button>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <div>
        <h3 className="text-lg font-semibold text-slate-900">{data.title}</h3>
        <p className="text-sm text-slate-600">Due {dhakaTime(data.dueAt)}{data.extended ? " (more time given)" : ""} · {data.maxMarks} marks{data.acceptedUntil !== data.dueAt ? ` · late work until ${dhakaTime(data.acceptedUntil)}` : ""}</p>
      </div>
      {data.instructions && <p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{data.instructions}</p>}
      {data.fileName && <button onClick={() => fetchFile(() => api.attachment(id))} className={small}>📎 {data.fileName}</button>}
      {data.rubric && (
        <details className="rounded-lg border border-slate-200 p-3 text-sm">
          <summary className="cursor-pointer font-medium text-slate-800">How it will be marked: {data.rubric.title}</summary>
          {data.rubric.criteria.map((c) => <p key={c.id} className="mt-1 text-slate-700"><b>{c.title}:</b> {c.levels.map((l) => `${l.label} (${l.points})`).join(", ")}</p>)}
        </details>
      )}
      {data.submissionType === "PAPER" && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Hand this in on paper to your teacher.{s?.paperReceivedAt ? ` Received ${dhakaTime(s.paperReceivedAt)}.` : ""}</p>}
      {s && (s.submittedAt || s.paperReceivedAt) && (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
          <p className="font-medium text-slate-800">{s.submittedAt ? `Handed in ${dhakaTime(s.submittedAt)}` : "Handed in on paper"}{s.versions > 1 ? ` (version ${s.versions})` : ""}{s.lateDays ? `, ${s.lateDays} day(s) late` : ""}</p>
          {s.body && <p className="max-h-48 overflow-y-auto whitespace-pre-wrap text-slate-700">{s.body}</p>}
          <div className="flex flex-wrap gap-2">{s.files.map((f) => <button key={f.id} onClick={() => fetchFile(() => api.file(f.id))} className={small}>📎 {f.fileName}</button>)}</div>
          {s.status === "RETURNED" ? (
            <div className="rounded-lg bg-emerald-50 p-3 text-emerald-900">
              <p className="text-base font-semibold">Marks: {s.finalMarks} of {data.maxMarks}{s.penaltyPercent ? ` (after −${s.penaltyPercent}% for being late)` : ""}</p>
              {data.rubric && s.rubricScores && data.rubric.criteria.map((c) => <p key={c.id} className="text-sm">{c.title}: {c.levels[s.rubricScores[c.id]]?.label}</p>)}
              {s.feedback && <p className="mt-2 whitespace-pre-wrap text-sm">{s.feedback}</p>}
            </div>
          ) : s.status === "GRADED" ? <p className="text-slate-600">Your teacher is marking it. You will see the marks once they are returned.</p> : null}
        </div>
      )}
      {!readOnly && data.canSubmit && <HandIn api={api} assignment={data} onDone={reload} />}
      {!readOnly && !data.canSubmit && data.submissionType !== "PAPER" && !s && <p className="text-sm text-red-700">This assignment is closed. Talk to your teacher.</p>}
    </div>
  );
}

// A timed attempt: the clock is the server's; answers are saved as the student goes.
function Attempt({ api, attempt, onFinished }) {
  const [answers, setAnswers] = useState(attempt.answers || {});
  const [left, setLeft] = useState(attempt.secondsLeft);
  const [saving, setSaving] = useState("");
  const [problem, setProblem] = useState("");
  // What is handed in: the answers as they are now, kept where the clock's hand-in can read them.
  const latest = useRef(answers);
  useEffect(() => {
    latest.current = answers;
  }, [answers]);
  const done = useRef(false);
  const submit = useCallback(async () => {
    if (done.current) return;
    done.current = true;
    try {
      await api.submitAttempt(attempt.attemptId, latest.current);
    } catch (err) {
      setProblem(friendlyError(err));
    }
    onFinished();
  }, [api, attempt.attemptId, onFinished]);
  useEffect(() => {
    const ends = Date.now() + attempt.secondsLeft * 1000;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.round((ends - Date.now()) / 1000));
      setLeft(remaining);
      if (remaining === 0) {
        clearInterval(timer);
        submit();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [attempt.secondsLeft, submit]);
  const persist = async (position, value) => {
    setSaving("Saving...");
    try {
      await api.save(attempt.attemptId, { [position]: value });
      setSaving("Saved");
    } catch (err) {
      setSaving("");
      setProblem(friendlyError(err));
    }
  };
  const answer = (position, value) => {
    setAnswers((now) => ({ ...now, [position]: value }));
    persist(position, value);
  };
  // A short answer being typed is kept for handing in (also when time runs out), and saved on leaving the box.
  const draft = (position, value) => setAnswers((now) => ({ ...now, [position]: value }));
  const minutes = Math.floor(left / 60);
  return (
    <div className="space-y-3">
      <div className={`sticky top-0 z-10 flex items-center justify-between rounded-lg p-3 text-sm font-semibold ${left < 60 ? "bg-red-100 text-red-800" : "bg-blue-100 text-blue-900"}`}>
        <span>⏱ {minutes}:{String(left % 60).padStart(2, "0")} left</span>
        <span className="text-xs font-normal">{saving}</span>
      </div>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      {attempt.questions.map((q, index) => (
        <fieldset key={q.position} className="rounded-lg border border-slate-200 p-3">
          <legend className="px-1 text-sm font-medium text-slate-900">{index + 1}. {q.text} <span className="text-xs font-normal text-slate-500">({q.points} pt)</span></legend>
          {q.type === "MCQ" && q.options.map((o, at) => (
            <label key={o.index} className="mt-1 flex items-center gap-2 text-sm text-slate-700">
              <input type="radio" name={`q-${q.position}`} checked={answers[q.position] === o.index} onChange={() => answer(q.position, o.index)} />
              {String.fromCharCode(65 + at)}. {o.text}
            </label>
          ))}
          {q.type === "TRUE_FALSE" && [true, false].map((value) => (
            <label key={String(value)} className="mr-4 mt-1 inline-flex items-center gap-2 text-sm text-slate-700">
              <input type="radio" name={`q-${q.position}`} checked={answers[q.position] === value} onChange={() => answer(q.position, value)} />{value ? "True" : "False"}
            </label>
          ))}
          {q.type === "SHORT" && (
            <textarea aria-label={`Answer ${index + 1}`} rows={3} maxLength={5000} value={answers[q.position] || ""}
              onChange={(e) => draft(q.position, e.target.value)} onBlur={(e) => persist(q.position, e.target.value)} className={input} />
          )}
        </fieldset>
      ))}
      <button onClick={() => { if (window.confirm("Hand in your answers? You cannot change them afterwards.")) submit(); }} className={primaryButton}>Hand in</button>
    </div>
  );
}

function QuizView({ api, id, readOnly, onBack }) {
  const load = useCallback(() => api.quiz(id), [api, id]);
  const { data, error, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const start = async () => {
    if (!data || !window.confirm(`Start "${data.title}"? You will have ${data.minutes} minutes, and the clock keeps running if you leave.`)) return;
    try {
      await api.start(id);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  if (!data) return <div className="space-y-2"><button onClick={onBack} className={small}>← Back</button><ErrorBanner message={error} /></div>;
  return (
    <div className="space-y-3">
      <button onClick={onBack} className={small}>← All quizzes</button>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <div>
        <h3 className="text-lg font-semibold text-slate-900">{data.title}</h3>
        <p className="text-sm text-slate-600">{data.questionCount} questions, {data.outOf} points · {data.minutes} minutes · open {dhakaTime(data.opensAt)} to {dhakaTime(data.closesAt)} · {data.attemptsAllowed} attempt(s), best counts</p>
        {data.instructions && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{data.instructions}</p>}
      </div>
      {data.current && !readOnly && <Attempt key={data.current.attemptId} api={api} attempt={data.current} onFinished={reload} />}
      {data.current && readOnly && <p className="text-sm text-amber-800">Your ward is taking this quiz now.</p>}
      {!data.current && data.canStart && !readOnly && <button onClick={start} className={primaryButton}>Start the quiz</button>}
      {data.attempts.map((a) => (
        <div key={a.id} className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
          <p className="font-medium text-slate-800">Attempt {a.number}: {a.status === "NEEDS_MARKING" ? "waiting for the teacher to mark the short answers" : `${a.score} of ${data.outOf}`}</p>
          {a.review ? a.review.map((q, index) => (
            <div key={q.position} className={`rounded p-2 ${q.marks === q.points ? "bg-emerald-50" : q.marks === null ? "bg-slate-50" : "bg-red-50"}`}>
              <p className="font-medium text-slate-900">{index + 1}. {q.text}</p>
              {q.type === "MCQ" && <p>Your answer: {q.given === null ? "—" : q.options[q.given]} · Correct: {q.options[q.answer]}</p>}
              {q.type === "TRUE_FALSE" && <p>Your answer: {q.given === null ? "—" : q.given ? "True" : "False"} · Correct: {q.answer ? "True" : "False"}</p>}
              {q.type === "SHORT" && <p>Your answer: {q.given || "—"}{q.answer ? ` · Model answer: ${q.answer}` : ""}</p>}
              {q.explanation && <p className="text-xs text-slate-600">{q.explanation}</p>}
            </div>
          )) : <p className="text-xs text-slate-500">{data.answersShown === "AFTER_CLOSE" ? "Correct answers are shown after the quiz closes." : "Correct answers are not shown for this quiz."}</p>}
        </div>
      ))}
    </div>
  );
}

export default function LmsSection({ student, me }) {
  const readOnly = Boolean(me?.isGuardian);
  const api = useMemo(() => myLmsApi(student), [student]);
  const { data: assignments, error, reload: reloadAssignments } = useData(api.assignments);
  const { data: quizzes, reload: reloadQuizzes } = useData(api.quizzes);
  const [tab, setTab] = useState("assignments");
  const [open, setOpen] = useState(null);
  if (error && /does not use assignments/.test(error)) return null;
  const back = () => { setOpen(null); reloadAssignments(); reloadQuizzes(); };
  const waiting = (assignments || []).filter((a) => a.state === "TO_DO" || a.state === "LATE_OPEN").length;
  const openQuizzes = (quizzes || []).filter((q) => q.state === "OPEN" || q.state === "IN_PROGRESS").length;
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <h2 className="font-bold text-slate-800">Assignments & quizzes</h2>
        <p className="text-sm text-slate-500">Work set by your teachers: hand it in here, take quizzes, and see your marks and feedback.{readOnly ? " You are viewing as a guardian." : ""}</p>
      </div>
      <ErrorBanner message={error} />
      {open?.kind === "assignment" && <AssignmentView api={api} id={open.id} readOnly={readOnly} onBack={back} />}
      {open?.kind === "quiz" && <QuizView api={api} id={open.id} readOnly={readOnly} onBack={back} />}
      {!open && (
        <>
          <div className="flex gap-1 border-b border-slate-200">
            {[["assignments", `Assignments${waiting ? ` (${waiting} to do)` : ""}`], ["quizzes", `Quizzes${openQuizzes ? ` (${openQuizzes} open)` : ""}`]].map(([key, label]) => (
              <button key={key} onClick={() => setTab(key)} className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === key ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`}>{label}</button>
            ))}
          </div>
          {tab === "assignments" && (
            <ul className="space-y-2">
              {(assignments || []).map((a) => {
                const [label, style] = A_STATE[a.state] || A_STATE.TO_DO;
                return (
                  <li key={a.id}>
                    <button onClick={() => setOpen({ kind: "assignment", id: a.id })} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-left hover:border-blue-300">
                      <span><span className="font-medium text-slate-900">{a.title}</span><span className="block text-xs text-slate-500">{a.classLabel} · due {dhakaTime(a.dueAt)}{a.extended ? " (more time)" : ""}</span></span>
                      <span className="flex items-center gap-2">{a.finalMarks !== null && <span className="text-sm font-semibold text-slate-800">{a.finalMarks}/{a.maxMarks}</span>}<span className={pill(style)}>{label}</span></span>
                    </button>
                  </li>
                );
              })}
              {assignments && assignments.length === 0 && <p className="text-sm text-slate-500">No assignments yet.</p>}
            </ul>
          )}
          {tab === "quizzes" && (
            <ul className="space-y-2">
              {(quizzes || []).map((q) => {
                const [label, style] = Q_STATE[q.state] || Q_STATE.OPEN;
                return (
                  <li key={q.id}>
                    <button onClick={() => setOpen({ kind: "quiz", id: q.id })} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-left hover:border-blue-300">
                      <span><span className="font-medium text-slate-900">{q.title}</span><span className="block text-xs text-slate-500">{q.classLabel} · {q.minutes} min · {dhakaTime(q.opensAt)} to {dhakaTime(q.closesAt)}</span></span>
                      <span className="flex items-center gap-2">{q.best !== null && <span className="text-sm font-semibold text-slate-800">{q.best}/{q.outOf}</span>}<span className={pill(style)}>{label}</span></span>
                    </button>
                  </li>
                );
              })}
              {quizzes && quizzes.length === 0 && <p className="text-sm text-slate-500">No quizzes yet.</p>}
            </ul>
          )}
          <button onClick={() => { reloadAssignments(); reloadQuizzes(); }} className={secondaryButton}>Refresh</button>
        </>
      )}
    </section>
  );
}
