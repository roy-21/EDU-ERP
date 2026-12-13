"use client";

import { useCallback, useEffect, useState } from "react";
import { dhakaTime, fromLocalInput, lmsApi, openFile, readFile, toLocalInput } from "@/lib/lmsApi";
import { DataTable, ErrorBanner, dangerButton, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Module 7 for staff: assignments and marking, quizzes, the gradebook, rubrics and the question bank.
// Used by the LMS class page and, inside the Digital Classroom, by its class page.

const small = "rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const badge = (style) => `rounded-full px-2 py-0.5 text-xs font-medium ${style}`;
const TYPE_LABEL = { FILE: "Files or photos", TEXT: "Typed answer", PAPER: "On paper" };
const Q_TYPE = { MCQ: "Multiple choice", TRUE_FALSE: "True / false", SHORT: "Short answer" };

function useMessages() {
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  return {
    notice, problem,
    notify: (text) => { setNotice(text); setProblem(""); },
    fail: (err) => { setProblem(typeof err === "string" ? err : friendlyError(err)); setNotice(""); },
    clear: () => setProblem(""),
  };
}

function Messages({ m }) {
  return (
    <>
      <ErrorBanner message={m.problem} onDismiss={m.problem ? m.clear : undefined} />
      {m.notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{m.notice}</p>}
    </>
  );
}

// Reload every few seconds while the AI (or a quiz clock) is still working.
function usePoll(active, reload, ms = 6000) {
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(reload, ms);
    return () => clearInterval(timer);
  }, [active, reload, ms]);
}

// ---- Assignments ------------------------------------------------------------------------------------

function AssignmentForm({ initial, onSave, onCancel }) {
  const { data: rubrics } = useData(lmsApi.rubrics);
  const [form, setForm] = useState({
    title: initial?.title || "", instructions: initial?.instructions || "", submissionType: initial?.submissionType || "FILE",
    maxMarks: initial?.maxMarks ?? 10, opensAt: toLocalInput(initial?.opensAt), dueAt: toLocalInput(initial?.dueAt), lateUntil: toLocalInput(initial?.lateUntil),
    latePenalty: initial?.latePenalty ?? 0, allowResubmit: initial?.allowResubmit ?? true, rubricId: initial?.rubricId || "", status: initial?.status || "DRAFT",
  });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      await onSave({
        ...form, maxMarks: Number(form.maxMarks), latePenalty: Number(form.latePenalty) || 0, rubricId: form.rubricId || null,
        opensAt: fromLocalInput(form.opensAt), dueAt: fromLocalInput(form.dueAt), lateUntil: fromLocalInput(form.lateUntil),
        file: file ? await readFile(file) : undefined,
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
      <input aria-label="Assignment title" placeholder="Title, e.g. Essay: How plants make food" maxLength={200} value={form.title} onChange={set("title")} className={inputClass} />
      <textarea aria-label="Instructions" placeholder="Instructions for students" rows={4} maxLength={20000} value={form.instructions} onChange={set("instructions")} className={inputClass} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-sm text-slate-700">How it is handed in
          <select value={form.submissionType} onChange={set("submissionType")} className={inputClass}>
            <option value="FILE">Files or photos (PDF, Word, JPG, PNG)</option>
            <option value="TEXT">Typed in the portal</option>
            <option value="PAPER">On paper, to the teacher</option>
          </select>
        </label>
        <label className="text-sm text-slate-700">Full marks
          <input type="number" min="0.5" max="1000" step="0.5" value={form.maxMarks} onChange={set("maxMarks")} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">Mark with a rubric
          <select value={form.rubricId} onChange={set("rubricId")} className={inputClass}>
            <option value="">No rubric: marks directly</option>
            {(rubrics || []).map((r) => <option key={r.id} value={r.id}>{r.title} ({r.totalPoints} points)</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-700">Due
          <input type="datetime-local" value={form.dueAt} onChange={set("dueAt")} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">Late work accepted until (blank = not accepted)
          <input type="datetime-local" value={form.lateUntil} onChange={set("lateUntil")} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">Late penalty, % a day
          <input type="number" min="0" max="100" value={form.latePenalty} onChange={set("latePenalty")} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">Open from (blank = when published)
          <input type="datetime-local" value={form.opensAt} onChange={set("opensAt")} className={inputClass} />
        </label>
        <label className="text-sm text-slate-700">Who sees it
          <select value={form.status} onChange={set("status")} className={inputClass}>
            <option value="DRAFT">Draft: only teachers</option>
            <option value="PUBLISHED">Published: students</option>
          </select>
        </label>
        <label className="text-sm text-slate-700">Attach a file (question paper, brief)
          <input type="file" accept=".pdf,.docx,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block w-full text-sm" />
          {initial?.fileName && !file && <span className="text-xs text-slate-500">Now: {initial.fileName}</span>}
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={form.allowResubmit} onChange={set("allowResubmit")} /> Students may hand in again until it is marked or closes
      </label>
      <div className="flex gap-2">
        <button disabled={busy || !form.title.trim() || !form.dueAt} onClick={save} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Saving..." : "Save assignment"}</button>
        <button onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

const workState = (row, dueAt) => {
  const s = row.submission;
  if (!s || (!s.submittedAt && !s.paperReceivedAt)) {
    const due = row.extension?.dueAt || dueAt;
    return new Date(due) < new Date() ? ["Missing", "bg-red-50 text-red-700"] : ["Not handed in", "bg-slate-100 text-slate-600"];
  }
  if (s.status === "RETURNED") return ["Returned", "bg-emerald-50 text-emerald-800"];
  if (s.status === "GRADED") return ["Marked, not returned", "bg-blue-50 text-blue-800"];
  return [s.lateDays ? `Handed in, ${s.lateDays} day(s) late` : "Handed in", s.lateDays ? "bg-amber-50 text-amber-800" : "bg-violet-50 text-violet-800"];
};

function GradeForm({ assignment, row, onDone, m }) {
  const s = row.submission;
  const rubric = assignment.rubric;
  const [marks, setMarks] = useState(s.marks ?? "");
  const [levels, setLevels] = useState(s.rubricScores || {});
  const [feedback, setFeedback] = useState(s.feedback || "");
  const [waive, setWaive] = useState(false);
  const [busy, setBusy] = useState(false);
  const draft = s.aiDraft;
  const useDraft = () => {
    if (!draft) return;
    if (rubric) setLevels(Object.fromEntries((draft.criteria || []).map((c) => [c.id, c.level])));
    if (draft.marks !== null && draft.marks !== undefined) setMarks(draft.marks);
    const lines = [draft.comment, ...(draft.strengths?.length ? ["", "Strengths:", ...draft.strengths.map((x) => `- ${x}`)] : []),
      ...(draft.improvements?.length ? ["", "To improve:", ...draft.improvements.map((x) => `- ${x}`)] : [])];
    setFeedback(lines.join("\n").trim());
  };
  const askAi = async () => {
    try {
      await lmsApi.aiFeedback(s.id);
      m.notify("The AI is reading the work. Its draft appears here in a minute or two.");
      onDone(false);
    } catch (err) {
      m.fail(err);
    }
  };
  const save = async (giveBack) => {
    setBusy(true);
    try {
      await lmsApi.grade(s.id, { ...(rubric ? { rubricScores: levels } : { marks: Number(marks) }), feedback, waivePenalty: waive, return: giveBack });
      m.notify(giveBack ? `Marks returned to ${row.name}.` : `Marks saved for ${row.name}. Return them when ready.`);
      onDone(true);
    } catch (err) {
      m.fail(err);
    } finally {
      setBusy(false);
    }
  };
  const ready = rubric ? rubric.criteria.every((c) => Number.isInteger(levels[c.id])) : marks !== "" && Number(marks) >= 0;
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      {s.body && <div className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded border border-slate-200 bg-white p-3 text-sm text-slate-800">{s.body}</div>}
      {s.files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {s.files.map((f) => <button key={f.id} onClick={async () => { try { openFile(await lmsApi.submissionFile(f.id)); } catch (err) { m.fail(err); } }} className={small}>📎 {f.fileName}</button>)}
        </div>
      )}
      {s.similarity && (
        <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">
          Similar to {s.similarity.withName}’s work: {s.similarity.overlap}% of phrases shared{s.similarity.meaning !== null ? `, meaning ${Math.round(s.similarity.meaning * 100)}% alike` : ""}. Check before deciding; similar is not always copied.
        </p>
      )}
      {draft ? (
        <div className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900">
          <p className="font-medium">AI draft (only you see this){draft.marks !== null && draft.marks !== undefined ? `: ${draft.marks} of ${assignment.maxMarks}` : ""}</p>
          {draft.comment && <p className="mt-1">{draft.comment}</p>}
          {rubric && (draft.criteria || []).map((c) => {
            const criterion = rubric.criteria.find((x) => x.id === c.id);
            return criterion ? <p key={c.id} className="text-xs">{criterion.title}: {criterion.levels[c.level]?.label}: {c.reason}</p> : null;
          })}
          <button onClick={useDraft} className={`${small} mt-2 bg-white`}>Use this draft (you can change it)</button>
        </div>
      ) : s.aiPending ? (
        <p className="text-xs text-violet-700">The AI is reading this work...</p>
      ) : assignment.submissionType !== "PAPER" && (
        <button onClick={askAi} className={small}>🤖 Ask the AI for a feedback draft</button>
      )}
      {s.aiStatus === "FAILED" && !s.aiPending && <p className="text-xs text-red-700">The AI could not read this work (photos of handwriting cannot be read).</p>}
      {rubric ? (
        <div className="space-y-2">
          {rubric.criteria.map((c) => (
            <fieldset key={c.id} className="rounded border border-slate-200 bg-white p-2">
              <legend className="px-1 text-sm font-medium text-slate-800">{c.title}</legend>
              <div className="flex flex-wrap gap-3">
                {c.levels.map((level, index) => (
                  <label key={index} className="flex items-center gap-1 text-sm text-slate-700">
                    <input type="radio" name={`lv-${s.id}-${c.id}`} checked={levels[c.id] === index} onChange={() => setLevels({ ...levels, [c.id]: index })} />
                    {level.label} ({level.points})
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      ) : (
        <label className="block text-sm text-slate-700">Marks (of {assignment.maxMarks})
          <input type="number" min="0" max={assignment.maxMarks} step="0.25" value={marks} onChange={(e) => setMarks(e.target.value)} className={`${inputClass} w-32`} />
        </label>
      )}
      <textarea aria-label="Feedback" placeholder="Feedback for the student" rows={4} maxLength={10000} value={feedback} onChange={(e) => setFeedback(e.target.value)} className={inputClass} />
      {s.lateDays > 0 && assignment.latePenalty > 0 && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} />
          Waive the late penalty ({Math.min(100, s.lateDays * assignment.latePenalty)}% for {s.lateDays} day(s))
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button disabled={busy || !ready} onClick={() => save(true)} className={`${primaryButton} disabled:opacity-50`}>Save and return to student</button>
        <button disabled={busy || !ready} onClick={() => save(false)} className={`${secondaryButton} disabled:opacity-50`}>Save, return later</button>
      </div>
    </div>
  );
}

function StudentRow({ assignment, row, open, onToggle, reload, m }) {
  const [label, style] = workState(row, assignment.dueAt);
  const s = row.submission;
  const [extending, setExtending] = useState(false);
  const [until, setUntil] = useState(toLocalInput(row.extension?.dueAt));
  const [reason, setReason] = useState(row.extension?.reason || "");
  const act = async (fn, text) => {
    try {
      await fn();
      m.notify(text);
      reload();
    } catch (err) {
      m.fail(err);
    }
  };
  const handedIn = s && (s.submittedAt || s.paperReceivedAt);
  return (
    <>
      <tr className="border-b border-slate-100 align-top">
        <td className="px-3 py-2"><p className="font-medium text-slate-900">{row.name}</p><p className="text-xs text-slate-500">{row.studentNo}</p></td>
        <td className="px-3 py-2">
          <span className={badge(style)}>{label}</span>
          {row.extension && <p className="mt-1 text-xs text-slate-500">More time until {dhakaTime(row.extension.dueAt)}</p>}
          {s?.similarity && <p className="mt-1"><span className={badge(s.similarity.overlap >= 40 ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800")}>Similar: {s.similarity.overlap}%</span></p>}
        </td>
        <td className="px-3 py-2 text-slate-700">{s?.finalMarks !== null && s?.finalMarks !== undefined ? `${s.finalMarks} / ${assignment.maxMarks}` : "—"}{s?.penaltyPercent > 0 ? <span className="block text-xs text-amber-700">−{s.penaltyPercent}% late</span> : null}</td>
        <td className="px-3 py-2">
          <div className="flex flex-wrap gap-1">
            {handedIn && <button onClick={onToggle} className={small}>{open ? "Close" : s.status === "SUBMITTED" ? "Mark" : "View / change"}</button>}
            {assignment.submissionType === "PAPER" && !s?.paperReceivedAt && <button onClick={() => act(() => lmsApi.paper(assignment.id, row.studentId), `Paper work from ${row.name} recorded.`)} className={small}>Paper received</button>}
            {!handedIn && <button onClick={() => setExtending(!extending)} className={small}>More time</button>}
          </div>
          {extending && (
            <div className="mt-2 space-y-1">
              <input type="datetime-local" aria-label="New due time" value={until} onChange={(e) => setUntil(e.target.value)} className={inputClass} />
              <input aria-label="Reason" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} />
              <div className="flex gap-1">
                <button disabled={!until} onClick={() => act(() => lmsApi.extend(assignment.id, row.studentId, { dueAt: fromLocalInput(until), reason }), `${row.name} has more time.`).then(() => setExtending(false))} className={small}>Give more time</button>
                {row.extension && <button onClick={() => act(() => lmsApi.extend(assignment.id, row.studentId, { dueAt: null }), "Extra time removed.")} className={small}>Remove</button>}
              </div>
            </div>
          )}
        </td>
      </tr>
      {open && handedIn && (
        <tr className="border-b border-slate-100"><td colSpan={4} className="px-3 pb-3"><GradeForm assignment={assignment} row={row} m={m} onDone={(close) => { reload(); if (close) onToggle(); }} /></td></tr>
      )}
    </>
  );
}

export function AssignmentDetail({ id, canManage, onBack }) {
  const load = useCallback(() => lmsApi.assignment(id), [id]);
  const { data, error, reload } = useData(load);
  const m = useMessages();
  const [openRow, setOpenRow] = useState(null);
  const [editing, setEditing] = useState(false);
  usePoll(Boolean(data && (data.similarityPending || data.students.some((r) => r.submission?.aiPending))), reload);
  if (!data) return <div className="space-y-2"><ErrorBanner message={error} /><p className="text-sm text-slate-500">{error ? "" : "Loading..."}</p></div>;
  const handed = data.students.filter((r) => r.submission && (r.submission.submittedAt || r.submission.paperReceivedAt));
  const marked = handed.filter((r) => r.submission.status !== "SUBMITTED");
  const toReturn = handed.filter((r) => r.submission.status === "GRADED").length;
  const act = async (fn, text) => {
    try {
      await fn();
      m.notify(text);
      reload();
    } catch (err) {
      m.fail(err);
    }
  };
  if (editing) {
    return (
      <AssignmentForm initial={data} onCancel={() => setEditing(false)} onSave={async (body) => {
        try {
          await lmsApi.saveAssignment(id, body);
          setEditing(false);
          m.notify("Assignment saved.");
          reload();
        } catch (err) {
          m.fail(err);
        }
      }} />
    );
  }
  return (
    <div className="space-y-4">
      <button onClick={onBack} className={linkButton}>← All assignments</button>
      <Messages m={m} />
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">{data.title} {data.status === "DRAFT" && <span className={badge("bg-slate-100 text-slate-700")}>Draft</span>}</h3>
            <p className="text-sm text-slate-600">{TYPE_LABEL[data.submissionType]} · {data.maxMarks} marks · due {dhakaTime(data.dueAt)}{data.lateUntil ? ` · late work until ${dhakaTime(data.lateUntil)} (−${data.latePenalty}%/day)` : ""}</p>
            {data.rubric && <p className="text-xs text-slate-500">Marked with the rubric “{data.rubric.title}”</p>}
          </div>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setEditing(true)} className={secondaryButton}>Edit</button>
              {toReturn > 0 && <button onClick={() => act(() => lmsApi.returnAll(id), `Marks returned to ${toReturn} student(s).`)} className={primaryButton}>Return {toReturn} marked</button>}
            </div>
          )}
        </div>
        {data.instructions && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{data.instructions}</p>}
        {data.fileName && <button onClick={async () => { try { openFile(await lmsApi.attachment(id)); } catch (err) { m.fail(err); } }} className={`${small} mt-2`}>📎 {data.fileName}</button>}
        <p className="mt-3 text-sm text-slate-700">{handed.length} of {data.students.length} handed in · {marked.length} marked</p>
      </div>
      {canManage && data.submissionType !== "PAPER" && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700">
          <span>🔍 Similarity check: compares every handed-in answer with the others (copied phrases, and same meaning in other words).</span>
          {data.similarityPending ? <span className="text-violet-700">Checking...</span> : (
            <button disabled={handed.length < 2} onClick={() => act(() => lmsApi.checkSimilarity(id), "The check has started. Results appear here shortly.")} className={small}>
              {data.similarityStatus === "DONE" ? "Check again" : "Check now"}
            </button>
          )}
          {data.similarityStatus === "DONE" && !data.similarityPending && <span className="text-xs text-slate-500">Last checked {dhakaTime(data.similarityCheckedAt)}</span>}
          {data.similarityStatus === "FAILED" && <span className="text-xs text-red-700">The last check failed; try again.</span>}
        </div>
      )}
      <DataTable columns={["Student", "Status", "Marks", ""]} hasRows={data.students.length > 0} emptyMessage="No students in this class." minWidth="min-w-[640px]">
        {data.students.map((row) => (
          <StudentRow key={row.studentId} assignment={data} row={row} m={m} reload={reload} open={openRow === row.studentId} onToggle={() => setOpenRow(openRow === row.studentId ? null : row.studentId)} />
        ))}
      </DataTable>
      {canManage && handed.length === 0 && (
        <button onClick={() => { if (window.confirm(`Delete "${data.title}"?`)) act(async () => { await lmsApi.removeAssignment(id); onBack(); }, "Assignment deleted."); }} className={dangerButton}>Delete assignment</button>
      )}
    </div>
  );
}

export function AssignmentsPanel({ classId, canManage, initialId = null }) {
  const load = useCallback(() => lmsApi.assignments(classId), [classId]);
  const { data, error, reload } = useData(load);
  const [openId, setOpenId] = useState(initialId);
  const [adding, setAdding] = useState(false);
  const m = useMessages();
  if (openId) return <AssignmentDetail id={openId} canManage={canManage} onBack={() => { setOpenId(null); reload(); }} />;
  return (
    <div className="space-y-3">
      <Messages m={m} />
      <ErrorBanner message={error} />
      {canManage && !adding && <button onClick={() => setAdding(true)} className={primaryButton}>+ New assignment</button>}
      {adding && (
        <AssignmentForm onCancel={() => setAdding(false)} onSave={async (body) => {
          try {
            const made = await lmsApi.addAssignment(classId, body);
            setAdding(false);
            m.notify(body.status === "PUBLISHED" ? "Assignment published. Students hear about it by email/SMS." : "Saved as a draft. Publish it when ready.");
            setOpenId(made.id);
          } catch (err) {
            m.fail(err);
          }
        }} />
      )}
      <DataTable columns={["Assignment", "Due", "Handed in", "To mark", "Returned"]} hasRows={(data || []).length > 0} isLoading={!data && !error}
        emptyMessage={canManage ? "No assignments yet. Set the first one above." : "No assignments yet."} minWidth="min-w-[640px]">
        {(data || []).map((a) => (
          <tr key={a.id} className="border-b border-slate-100 hover:bg-slate-50">
            <td className="px-3 py-2"><button onClick={() => setOpenId(a.id)} className="text-left font-medium text-blue-700 hover:underline">{a.title}</button><p className="text-xs text-slate-500">{TYPE_LABEL[a.submissionType]} · {a.maxMarks} marks{a.status === "DRAFT" ? " · Draft" : ""}</p></td>
            <td className="px-3 py-2 text-slate-700">{dhakaTime(a.dueAt)}</td>
            <td className="px-3 py-2 text-slate-700">{a.handedIn} / {a.students}{a.late ? <span className="block text-xs text-amber-700">{a.late} late</span> : null}</td>
            <td className="px-3 py-2">{a.handedIn - a.graded > 0 ? <span className={badge("bg-violet-50 text-violet-800")}>{a.handedIn - a.graded}</span> : <span className="text-slate-400">0</span>}</td>
            <td className="px-3 py-2 text-slate-700">{a.returned}</td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

// ---- Quizzes ---------------------------------------------------------------------------------------

function QuizForm({ courseId, initial, onSave, onCancel }) {
  const load = useCallback(() => lmsApi.bank(courseId, { status: "ACTIVE" }), [courseId]);
  const { data: bank, error } = useData(load);
  const [form, setForm] = useState({
    title: initial?.title || "", instructions: initial?.instructions || "", opensAt: toLocalInput(initial?.opensAt), closesAt: toLocalInput(initial?.closesAt),
    minutes: initial?.minutes ?? 20, attemptsAllowed: initial?.attemptsAllowed ?? 1, shuffle: initial?.shuffle ?? true, showAnswers: initial?.showAnswers || "AFTER_CLOSE",
    status: initial?.status || "DRAFT",
  });
  const [picked, setPicked] = useState(() => (initial?.questionIds || []).map((q) => q.questionId));
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const questions = bank?.questions || [];
  const points = questions.filter((q) => picked.includes(q.id)).reduce((sum, q) => sum + q.points, 0);
  const save = async () => {
    setBusy(true);
    try {
      const kept = new Map((initial?.questionIds || []).map((q) => [q.questionId, q]));
      await onSave({
        ...form, minutes: Number(form.minutes), attemptsAllowed: Number(form.attemptsAllowed), opensAt: fromLocalInput(form.opensAt), closesAt: fromLocalInput(form.closesAt),
        questions: picked.map((questionId) => kept.get(questionId) || { questionId, points: null }),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
      <ErrorBanner message={error} />
      <input aria-label="Quiz title" placeholder="Title, e.g. Chapter 3 quiz" maxLength={200} value={form.title} onChange={set("title")} className={inputClass} />
      <textarea aria-label="Quiz instructions" placeholder="Instructions (optional)" rows={2} maxLength={4000} value={form.instructions} onChange={set("instructions")} className={inputClass} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="text-sm text-slate-700">Opens<input type="datetime-local" value={form.opensAt} onChange={set("opensAt")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Closes<input type="datetime-local" value={form.closesAt} onChange={set("closesAt")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Minutes once started<input type="number" min="1" max="300" value={form.minutes} onChange={set("minutes")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Attempts allowed (best counts)<input type="number" min="1" max="5" value={form.attemptsAllowed} onChange={set("attemptsAllowed")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Show correct answers
          <select value={form.showAnswers} onChange={set("showAnswers")} className={inputClass}>
            <option value="AFTER_CLOSE">After the quiz closes</option>
            <option value="AFTER_SUBMIT">Right after handing in</option>
            <option value="NEVER">Never</option>
          </select>
        </label>
        <label className="text-sm text-slate-700">Who sees it
          <select value={form.status} onChange={set("status")} className={inputClass}>
            <option value="DRAFT">Draft: only teachers</option>
            <option value="PUBLISHED">Published: students</option>
          </select>
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={form.shuffle} onChange={set("shuffle")} /> Shuffle questions and options for each student</label>
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <p className="mb-2 text-sm font-medium text-slate-800">Questions from the course bank: {picked.length} chosen, {points} points</p>
        {bank && questions.length === 0 && <p className="text-sm text-slate-500">The bank of {bank.course.code} has no active questions yet. Add some in the Question bank (or let the AI write some).</p>}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {questions.map((q) => (
            <label key={q.id} className="flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" className="mt-1" checked={picked.includes(q.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, q.id] : picked.filter((x) => x !== q.id))} />
              <span>{q.text} <span className="text-xs text-slate-500">({Q_TYPE[q.type]}, {q.points} pt{q.topic ? `, ${q.topic}` : ""})</span></span>
            </label>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        <button disabled={busy || !form.title.trim() || !form.opensAt || !form.closesAt} onClick={save} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Saving..." : "Save quiz"}</button>
        <button onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

function MarkAttempt({ attempt, onSaved, m }) {
  const [marks, setMarks] = useState(() => Object.fromEntries(attempt.answers.map((a) => [a.position, a.marks ?? ""])));
  const save = async () => {
    try {
      await lmsApi.mark(attempt.attemptId, marks);
      m.notify("Marks saved.");
      onSaved();
    } catch (err) {
      m.fail(err);
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      {attempt.answers.map((a) => (
        <div key={a.position} className="text-sm">
          <p className="font-medium text-slate-800">{a.position + 1}. {a.question}</p>
          <p className="text-slate-700">Answer: <span className="whitespace-pre-wrap">{a.given || "(blank)"}</span></p>
          {a.modelAnswer && <p className="text-xs text-slate-500">Model answer: {a.modelAnswer}</p>}
          <label className="mt-1 flex items-center gap-2 text-xs text-slate-600">Marks (of {a.points})
            <input type="number" min="0" max={a.points} step="0.25" value={marks[a.position]} onChange={(e) => setMarks({ ...marks, [a.position]: e.target.value })} className="w-24 rounded border border-slate-300 px-2 py-1" />
          </label>
        </div>
      ))}
      <button onClick={save} className={small}>Save marks (attempt {attempt.number})</button>
    </div>
  );
}

function QuizAnalysis({ id }) {
  const load = useCallback(() => lmsApi.analysis(id), [id]);
  const { data, error } = useData(load);
  if (!data) return <ErrorBanner message={error} />;
  if (!data.students) return <p className="text-sm text-slate-500">No marked attempts yet.</p>;
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-700">{data.students} student(s) · average {data.average} of {data.outOf}</p>
      <DataTable columns={["Question", "Got it right", "Separates strong and weak"]} hasRows minWidth="min-w-[560px]">
        {data.questions.map((q) => (
          <tr key={q.position} className="border-b border-slate-100 align-top">
            <td className="px-3 py-2 text-slate-800">{q.position + 1}. {q.text}
              {q.chosen && <p className="text-xs text-slate-500">{q.options.map((o, i) => `${String.fromCharCode(65 + i)}${i === q.answer ? "✓" : ""}: ${q.chosen[i]}`).join(" · ")}</p>}
            </td>
            <td className="px-3 py-2"><span className={badge(q.correctPercent >= 70 ? "bg-emerald-50 text-emerald-800" : q.correctPercent >= 40 ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-700")}>{q.correctPercent}%</span></td>
            <td className="px-3 py-2 text-xs text-slate-600">{q.discrimination === null ? "Needs 4+ students" : q.discrimination >= 0.3 ? `Good (${q.discrimination})` : q.discrimination >= 0 ? `Weak (${q.discrimination})` : `Check the question (${q.discrimination})`}</td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

function QuizDetail({ id, courseId, canManage, onBack }) {
  const load = useCallback(() => lmsApi.quiz(id), [id]);
  const { data, error, reload } = useData(load);
  const m = useMessages();
  const [editing, setEditing] = useState(false);
  const [view, setView] = useState("students");
  usePoll(Boolean(data && data.students.some((s) => s.inProgress)), reload, 15000);
  if (!data) return <div className="space-y-2"><ErrorBanner message={error} /><p className="text-sm text-slate-500">{error ? "" : "Loading..."}</p></div>;
  if (editing) {
    return (
      <QuizForm courseId={courseId} initial={data} onCancel={() => setEditing(false)} onSave={async (body) => {
        try {
          await lmsApi.saveQuiz(id, body);
          setEditing(false);
          m.notify("Quiz saved.");
          reload();
        } catch (err) {
          m.fail(err);
        }
      }} />
    );
  }
  const toMark = data.students.flatMap((s) => s.toMark.map((a) => ({ ...a, name: s.name })));
  return (
    <div className="space-y-4">
      <button onClick={onBack} className={linkButton}>← All quizzes</button>
      <Messages m={m} />
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">{data.title} {data.status === "DRAFT" && <span className={badge("bg-slate-100 text-slate-700")}>Draft</span>}</h3>
            <p className="text-sm text-slate-600">{dhakaTime(data.opensAt)} to {dhakaTime(data.closesAt)} · {data.minutes} min · {data.questions.length} questions, {data.outOf} points · {data.attemptsAllowed} attempt(s)</p>
          </div>
          {canManage && <button onClick={() => setEditing(true)} className={secondaryButton}>Edit</button>}
        </div>
      </div>
      <div className="flex gap-1 border-b border-slate-200">
        {[["students", "Students"], ["mark", `To mark (${toMark.length})`], ["questions", "Questions"], ["analysis", "Question analysis"]].map(([key, label]) => (
          <button key={key} onClick={() => setView(key)} className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === key ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`}>{label}</button>
        ))}
      </div>
      {view === "students" && (
        <DataTable columns={["Student", "Attempts", "Best", ""]} hasRows={data.students.length > 0} emptyMessage="No students." minWidth="min-w-[480px]">
          {data.students.map((s) => (
            <tr key={s.studentId} className="border-b border-slate-100">
              <td className="px-3 py-2 text-slate-900">{s.name}</td>
              <td className="px-3 py-2 text-slate-700">{s.attempts}</td>
              <td className="px-3 py-2 text-slate-700">{s.best !== null ? `${s.best} / ${data.outOf}` : "—"}</td>
              <td className="px-3 py-2 text-xs">{s.inProgress ? <span className="text-blue-700">Taking it now</span> : s.toMark.length ? <span className="text-violet-700">Short answers to mark</span> : null}</td>
            </tr>
          ))}
        </DataTable>
      )}
      {view === "mark" && (toMark.length ? toMark.map((a) => (
        <div key={a.attemptId} className="space-y-1">
          <p className="text-sm font-semibold text-slate-800">{a.name}</p>
          {canManage ? <MarkAttempt attempt={a} m={m} onSaved={reload} /> : <p className="text-sm text-slate-500">Waiting for the teacher to mark.</p>}
        </div>
      )) : <p className="text-sm text-slate-500">Nothing to mark. Multiple-choice and true/false answers are marked as soon as they are handed in.</p>)}
      {view === "questions" && (
        <ol className="space-y-2">
          {data.questions.map((q) => (
            <li key={q.position} className="rounded-lg border border-slate-200 bg-white p-3 text-sm">
              <p className="font-medium text-slate-900">{q.position + 1}. {q.text} <span className="text-xs font-normal text-slate-500">({Q_TYPE[q.type]}, {q.points} pt)</span></p>
              {q.type === "MCQ" && <p className="text-slate-700">{q.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}${i === q.answer ? " ✓" : ""}`).join("   ")}</p>}
              {q.type === "TRUE_FALSE" && <p className="text-slate-700">Answer: {q.answer ? "True" : "False"}</p>}
              {q.type === "SHORT" && q.answer && <p className="text-slate-700">Model answer: {q.answer}</p>}
            </li>
          ))}
        </ol>
      )}
      {view === "analysis" && <QuizAnalysis id={id} />}
      {canManage && data.students.every((s) => !s.attempts) && (
        <button onClick={async () => { if (!window.confirm(`Delete "${data.title}"?`)) return; try { await lmsApi.removeQuiz(id); onBack(); } catch (err) { m.fail(err); } }} className={dangerButton}>Delete quiz</button>
      )}
    </div>
  );
}

export function QuizzesPanel({ classId, canManage }) {
  const load = useCallback(() => lmsApi.quizzes(classId), [classId]);
  const { data, error, reload } = useData(load);
  const [openId, setOpenId] = useState(null);
  const [adding, setAdding] = useState(false);
  const m = useMessages();
  if (openId && data) return <QuizDetail id={openId} courseId={data.courseId} canManage={canManage} onBack={() => { setOpenId(null); reload(); }} />;
  return (
    <div className="space-y-3">
      <Messages m={m} />
      <ErrorBanner message={error} />
      {canManage && !adding && data && <button onClick={() => setAdding(true)} className={primaryButton}>+ New quiz</button>}
      {adding && data && (
        <QuizForm courseId={data.courseId} onCancel={() => setAdding(false)} onSave={async (body) => {
          try {
            const made = await lmsApi.addQuiz(classId, body);
            setAdding(false);
            m.notify("Quiz saved.");
            setOpenId(made.id);
          } catch (err) {
            m.fail(err);
          }
        }} />
      )}
      <DataTable columns={["Quiz", "Window", "Took it", "To mark"]} hasRows={(data?.quizzes || []).length > 0} isLoading={!data && !error}
        emptyMessage="No quizzes yet. Questions come from the course's question bank." minWidth="min-w-[600px]">
        {(data?.quizzes || []).map((q) => (
          <tr key={q.id} className="border-b border-slate-100 hover:bg-slate-50">
            <td className="px-3 py-2"><button onClick={() => setOpenId(q.id)} className="text-left font-medium text-blue-700 hover:underline">{q.title}</button><p className="text-xs text-slate-500">{q.minutes} min · {q.outOf} points{q.status === "DRAFT" ? " · Draft" : ""}</p></td>
            <td className="px-3 py-2 text-xs text-slate-700">{dhakaTime(q.opensAt)}<br />to {dhakaTime(q.closesAt)}</td>
            <td className="px-3 py-2 text-slate-700">{q.took} / {q.students}</td>
            <td className="px-3 py-2">{q.toMark ? <span className={badge("bg-violet-50 text-violet-800")}>{q.toMark}</span> : <span className="text-slate-400">0</span>}</td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

// ---- Gradebook -------------------------------------------------------------------------------------

const CELL = { MISSING: "text-slate-300", TO_MARK: "text-violet-700", GRADED: "text-slate-800", RETURNED: "text-slate-800" };

function SendToMarkSheet({ classId, book, onSent, m }) {
  const [sheetId, setSheetId] = useState("");
  const [items, setItems] = useState([]);
  const [missingAsZero, setMissingAsZero] = useState(false);
  const [preview, setPreview] = useState(null);
  const body = { assessmentId: sheetId, items: items.map((id) => ({ id })), missingAsZero };
  const run = async (dryRun) => {
    try {
      const result = await lmsApi.sendToMarkSheet(classId, { ...body, dryRun });
      if (dryRun) setPreview(result);
      else {
        m.notify(`${result.written} student(s)' marks written to "${result.sheet.exam}".`);
        setPreview(null);
        onSent();
      }
    } catch (err) {
      m.fail(err);
    }
  };
  const usable = book.markSheets.filter((s) => !s.locked && !s.published);
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h4 className="font-semibold text-slate-800">Count these marks in an exam</h4>
      <p className="text-sm text-slate-600">Choose work below and an exam marks sheet of this class (for example “Class Test”). Each student’s share of the chosen work’s full marks is scaled to the sheet’s full marks. Locked or published sheets are never changed.</p>
      {book.markSheets.length === 0 ? <p className="text-sm text-slate-500">This class has no exams yet. Exams are set up in Academics → Exams.</p> : (
        <>
          <select aria-label="Marks sheet" value={sheetId} onChange={(e) => { setSheetId(e.target.value); setPreview(null); }} className={inputClass}>
            <option value="">Choose the marks sheet...</option>
            {book.markSheets.map((s) => <option key={s.id} value={s.id} disabled={s.locked || s.published}>{s.exam} (out of {s.maxMarks}, {s.weight}% of the result){s.locked ? ", locked" : ""}{s.published ? ", published" : ""}</option>)}
          </select>
          <div className="flex flex-wrap gap-3">
            {book.columns.map((c) => (
              <label key={c.id} className="flex items-center gap-1 text-sm text-slate-700">
                <input type="checkbox" checked={items.includes(c.id)} onChange={(e) => { setItems(e.target.checked ? [...items, c.id] : items.filter((x) => x !== c.id)); setPreview(null); }} />
                {c.title} ({c.outOf})
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={missingAsZero} onChange={(e) => { setMissingAsZero(e.target.checked); setPreview(null); }} /> Count work not handed in as 0 (otherwise those students are left out)</label>
          <div className="flex gap-2">
            <button disabled={!sheetId || !items.length || !usable.length} onClick={() => run(true)} className={`${secondaryButton} disabled:opacity-50`}>Preview</button>
            {preview && <button onClick={() => { if (window.confirm(`Write these marks into "${preview.sheet.exam}"? Marks already there for these students are replaced.`)) run(false); }} className={primaryButton}>Write to the marks sheet</button>}
          </div>
          {preview && (
            <DataTable columns={["Student", `Marks (of ${preview.sheet.maxMarks})`, ""]} hasRows minWidth="min-w-[420px]">
              {preview.lines.map((l) => (
                <tr key={l.studentId} className="border-b border-slate-100"><td className="px-3 py-1.5">{l.name}</td><td className="px-3 py-1.5">{l.marks ?? "—"}</td><td className="px-3 py-1.5 text-xs text-amber-700">{l.note}</td></tr>
              ))}
            </DataTable>
          )}
        </>
      )}
    </div>
  );
}

export function GradebookPanel({ classId, canManage }) {
  const load = useCallback(() => lmsApi.gradebook(classId), [classId]);
  const { data, error, reload } = useData(load);
  const m = useMessages();
  if (!data) return <div className="space-y-2"><ErrorBanner message={error} /><p className="text-sm text-slate-500">{error ? "" : "Loading..."}</p></div>;
  return (
    <div className="space-y-4">
      <Messages m={m} />
      <p className="text-sm text-slate-600">Every published assignment and quiz of this class. Quizzes count the best attempt; assignments count the marks after any late penalty.</p>
      <DataTable columns={["Student", ...data.columns.map((c) => `${c.type === "QUIZ" ? "🧪" : "📝"} ${c.title} (${c.outOf})`), "Overall"]} hasRows={data.students.length > 0}
        emptyMessage="No students in this class." minWidth="min-w-[720px]">
        {data.students.map((s) => (
          <tr key={s.studentId} className="border-b border-slate-100">
            <td className="px-3 py-2 text-slate-900">{s.name}</td>
            {data.columns.map((c) => {
              const cell = s.cells[c.id];
              return <td key={c.id} className={`px-3 py-2 ${CELL[cell.state] || ""}`}>{cell.score !== null ? cell.score : cell.state === "TO_MARK" ? "to mark" : "—"}</td>;
            })}
            <td className="px-3 py-2 font-medium text-slate-900">{s.percent !== null ? `${s.percent}%` : "—"}</td>
          </tr>
        ))}
      </DataTable>
      {canManage && data.columns.length > 0 && <SendToMarkSheet classId={classId} book={data} onSent={reload} m={m} />}
      {data.transfers.length > 0 && (
        <div className="text-xs text-slate-500">
          <p className="font-medium text-slate-600">Sent before</p>
          {data.transfers.map((t) => <p key={t.id}>{dhakaTime(t.createdAt)}: {t.items.map((i) => i.title).join(", ")} → {data.markSheets.find((s) => s.id === t.assessmentId)?.exam || "marks sheet"}, {t.students} student(s), by {t.sentBy}</p>)}
        </div>
      )}
    </div>
  );
}

// ---- Rubrics ---------------------------------------------------------------------------------------

const blankCriterion = (n) => ({ title: "", levels: [{ label: "Needs work", points: 0 }, { label: "Good", points: Math.ceil(n) }, { label: "Excellent", points: n * 2 }] });

function RubricForm({ initial, onSave, onCancel }) {
  const [title, setTitle] = useState(initial?.title || "");
  const [description, setDescription] = useState(initial?.description || "");
  const [criteria, setCriteria] = useState(initial?.criteria || [blankCriterion(5), blankCriterion(5)]);
  const [busy, setBusy] = useState(false);
  const total = criteria.reduce((sum, c) => sum + Math.max(0, ...c.levels.map((l) => Number(l.points) || 0)), 0);
  const change = (index, value) => setCriteria(criteria.map((c, at) => (at === index ? value : c)));
  const save = async () => {
    setBusy(true);
    try {
      await onSave({ title, description, criteria: criteria.map((c) => ({ ...c, levels: c.levels.map((l) => ({ ...l, points: Number(l.points) || 0 })) })) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
      <input aria-label="Rubric title" placeholder="Rubric title, e.g. Lab report" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
      <input aria-label="Rubric description" placeholder="What it is for (optional)" maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} className={inputClass} />
      {criteria.map((c, index) => (
        <div key={index} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex gap-2">
            <input aria-label={`Criterion ${index + 1}`} placeholder={`Criterion ${index + 1}, e.g. Understanding`} maxLength={150} value={c.title} onChange={(e) => change(index, { ...c, title: e.target.value })} className={inputClass} />
            {criteria.length > 1 && <button onClick={() => setCriteria(criteria.filter((_, at) => at !== index))} className={small} aria-label={`Remove criterion ${index + 1}`}>✕</button>}
          </div>
          <div className="flex flex-wrap gap-2">
            {c.levels.map((level, at) => (
              <div key={at} className="flex items-center gap-1 rounded border border-slate-200 p-1">
                <input aria-label="Level name" value={level.label} maxLength={60} onChange={(e) => change(index, { ...c, levels: c.levels.map((l, i) => (i === at ? { ...l, label: e.target.value } : l)) })} className="w-28 rounded border border-slate-300 px-2 py-1 text-xs" />
                <input aria-label="Level points" type="number" min="0" value={level.points} onChange={(e) => change(index, { ...c, levels: c.levels.map((l, i) => (i === at ? { ...l, points: e.target.value } : l)) })} className="w-16 rounded border border-slate-300 px-2 py-1 text-xs" />
                {c.levels.length > 2 && <button onClick={() => change(index, { ...c, levels: c.levels.filter((_, i) => i !== at) })} className="text-xs text-slate-400" aria-label="Remove level">✕</button>}
              </div>
            ))}
            {c.levels.length < 6 && <button onClick={() => change(index, { ...c, levels: [...c.levels, { label: "", points: 0 }] })} className={small}>+ Level</button>}
          </div>
        </div>
      ))}
      {criteria.length < 12 && <button onClick={() => setCriteria([...criteria, blankCriterion(5)])} className={small}>+ Criterion</button>}
      <p className="text-sm text-slate-700">Total: {total} points. Marks are scaled to the assignment’s full marks.</p>
      <div className="flex gap-2">
        <button disabled={busy || !title.trim() || criteria.some((c) => !c.title.trim() || c.levels.some((l) => !l.label.trim()))} onClick={save} className={`${primaryButton} disabled:opacity-50`}>Save rubric</button>
        <button onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

export function RubricLibrary() {
  const { data, error, reload } = useData(lmsApi.rubrics);
  const [editing, setEditing] = useState(null);
  const m = useMessages();
  const save = async (body) => {
    try {
      if (editing === "new") await lmsApi.addRubric(body);
      else await lmsApi.saveRubric(editing.id, body);
      setEditing(null);
      m.notify("Rubric saved.");
      reload();
    } catch (err) {
      m.fail(err);
    }
  };
  return (
    <div className="space-y-4">
      <Messages m={m} />
      <ErrorBanner message={error} />
      <p className="text-sm text-slate-600">A rubric marks work by criteria: for each one, the teacher picks a level and the marks follow. Every teacher can use any rubric; only its maker can change it.</p>
      {editing ? <RubricForm key={editing === "new" ? "new" : editing.id} initial={editing === "new" ? null : editing} onSave={save} onCancel={() => setEditing(null)} /> : <button onClick={() => setEditing("new")} className={primaryButton}>+ New rubric</button>}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {(data || []).map((r) => (
          <div key={r.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <div><p className="font-semibold text-slate-900">{r.title}</p><p className="text-xs text-slate-500">{r.totalPoints} points · by {r.createdBy}</p></div>
              {r.mine && (
                <div className="flex gap-1">
                  <button onClick={() => setEditing(r)} className={small}>Edit</button>
                  <button onClick={async () => { if (!window.confirm(`Remove "${r.title}"? Assignments already using it keep it.`)) return; try { await lmsApi.removeRubric(r.id); reload(); } catch (err) { m.fail(err); } }} className={small}>Remove</button>
                </div>
              )}
            </div>
            {r.description && <p className="mt-1 text-sm text-slate-600">{r.description}</p>}
            <table className="mt-2 w-full text-xs">
              <tbody>
                {r.criteria.map((c) => (
                  <tr key={c.id} className="border-t border-slate-100 align-top">
                    <td className="py-1 pr-2 font-medium text-slate-800">{c.title}</td>
                    <td className="py-1 text-slate-600">{c.levels.map((l) => `${l.label} ${l.points}`).join(" · ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      {data && data.length === 0 && !editing && <p className="text-sm text-slate-500">No rubrics yet.</p>}
    </div>
  );
}

// ---- Question bank ---------------------------------------------------------------------------------

function QuestionForm({ initial, onSave, onCancel }) {
  const [form, setForm] = useState({
    type: initial?.type || "MCQ", text: initial?.text || "", options: initial?.options?.length ? initial.options : ["", "", "", ""],
    answer: initial?.answer ?? 0, explanation: initial?.explanation || "", points: initial?.points ?? 1, topic: initial?.topic || "", difficulty: initial?.difficulty || "MEDIUM",
  });
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const setType = (type) => setForm({ ...form, type, answer: type === "MCQ" ? 0 : type === "TRUE_FALSE" ? true : "" });
  const ready = form.text.trim() && (form.type !== "MCQ" || form.options.filter((o) => o.trim()).length >= 2);
  return (
    <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
      <div className="flex flex-wrap gap-3">
        {Object.entries(Q_TYPE).map(([key, label]) => (
          <label key={key} className="flex items-center gap-1 text-sm text-slate-700"><input type="radio" name="qtype" checked={form.type === key} onChange={() => setType(key)} />{label}</label>
        ))}
      </div>
      <textarea aria-label="Question" placeholder="The question" rows={2} maxLength={2000} value={form.text} onChange={set("text")} className={inputClass} />
      {form.type === "MCQ" && (
        <div className="space-y-1">
          {form.options.map((option, index) => (
            <div key={index} className="flex items-center gap-2">
              <input type="radio" name="qanswer" aria-label={`Option ${index + 1} is correct`} checked={form.answer === index} onChange={() => setForm({ ...form, answer: index })} />
              <input aria-label={`Option ${index + 1}`} placeholder={`Option ${String.fromCharCode(65 + index)}`} maxLength={300} value={option} onChange={(e) => setForm({ ...form, options: form.options.map((o, at) => (at === index ? e.target.value : o)) })} className={inputClass} />
              {form.options.length > 2 && <button onClick={() => setForm({ ...form, options: form.options.filter((_, at) => at !== index), answer: form.answer === index ? 0 : form.answer > index ? form.answer - 1 : form.answer })} className="text-xs text-slate-400" aria-label="Remove option">✕</button>}
            </div>
          ))}
          {form.options.length < 6 && <button onClick={() => setForm({ ...form, options: [...form.options, ""] })} className={small}>+ Option</button>}
          <p className="text-xs text-slate-500">Choose the correct option with the circle.</p>
        </div>
      )}
      {form.type === "TRUE_FALSE" && (
        <div className="flex gap-4 text-sm text-slate-700">
          <label className="flex items-center gap-1"><input type="radio" name="qtf" checked={form.answer === true} onChange={() => setForm({ ...form, answer: true })} /> True</label>
          <label className="flex items-center gap-1"><input type="radio" name="qtf" checked={form.answer === false} onChange={() => setForm({ ...form, answer: false })} /> False</label>
        </div>
      )}
      {form.type === "SHORT" && <input aria-label="Model answer" placeholder="Model answer, to help whoever marks it" maxLength={2000} value={form.answer} onChange={set("answer")} className={inputClass} />}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="text-sm text-slate-700">Points<input type="number" min="0.5" max="100" step="0.5" value={form.points} onChange={set("points")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Topic<input maxLength={120} value={form.topic} onChange={set("topic")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Difficulty
          <select value={form.difficulty} onChange={set("difficulty")} className={inputClass}><option value="EASY">Easy</option><option value="MEDIUM">Medium</option><option value="HARD">Hard</option></select>
        </label>
      </div>
      <input aria-label="Explanation" placeholder="Explanation shown with the answer (optional)" maxLength={1000} value={form.explanation} onChange={set("explanation")} className={inputClass} />
      <div className="flex gap-2">
        <button disabled={!ready} onClick={() => onSave({ ...form, points: Number(form.points), options: form.type === "MCQ" ? form.options.map((o) => o.trim()) : [] })} className={`${primaryButton} disabled:opacity-50`}>{initial?.status === "REVIEW" ? "Save and approve" : "Save question"}</button>
        <button onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

function AiQuestions({ courseId, bank, reload, m }) {
  const [itemId, setItemId] = useState("");
  const [count, setCount] = useState(5);
  const go = async () => {
    try {
      await lmsApi.generate(courseId, { itemId, count: Number(count) });
      m.notify("The AI is writing questions from that lesson. They appear below, marked “To review”, in a minute or two.");
      reload();
    } catch (err) {
      m.fail(err);
    }
  };
  return (
    <div className="space-y-2 rounded-xl border border-violet-200 bg-violet-50 p-4">
      <p className="font-semibold text-violet-900">🤖 Let the AI write questions</p>
      <p className="text-sm text-violet-900">The AI reads a lesson of this course from the Digital Classroom and writes multiple-choice questions from it. Nothing reaches students until a teacher reviews and approves each question.</p>
      {bank.lessons.length === 0 ? (
        <p className="text-sm text-slate-600">No lesson of this course has been read by the AI yet. In the Digital Classroom, add a lesson (text, PDF or Word) with “Use for AI” on.</p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm text-slate-700">Lesson
            <select value={itemId} onChange={(e) => setItemId(e.target.value)} className={inputClass}>
              <option value="">Choose a lesson...</option>
              {bank.lessons.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
            </select>
          </label>
          <label className="text-sm text-slate-700">How many
            <select value={count} onChange={(e) => setCount(e.target.value)} className={`${inputClass} w-24`}>{[3, 5, 8, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select>
          </label>
          <button disabled={!itemId} onClick={go} className={`${primaryButton} disabled:opacity-50`}>Write questions</button>
        </div>
      )}
      {bank.jobs.length > 0 && (
        <ul className="text-xs text-slate-600">
          {bank.jobs.map((j) => <li key={j.id}>{dhakaTime(j.createdAt)}: {j.count} question(s): {j.status === "PENDING" ? "being written..." : j.status === "DONE" ? "done" : `failed: ${j.error}`}</li>)}
        </ul>
      )}
    </div>
  );
}

export function QuestionBank({ aiFirst = false }) {
  const { data: courses, error } = useData(lmsApi.bankCourses);
  const [courseId, setCourseId] = useState("");
  const chosen = courseId || courses?.[0]?.id || "";
  return (
    <div className="space-y-4">
      <ErrorBanner message={error} />
      {courses && courses.length === 0 && <p className="text-sm text-slate-500">You do not teach any course yet. A course’s question bank is kept by its teachers.</p>}
      {courses && courses.length > 0 && (
        <label className="block text-sm text-slate-700">Course
          <select value={chosen} onChange={(e) => setCourseId(e.target.value)} className={`${inputClass} max-w-md`}>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.title} ({c.active} questions{c.review ? `, ${c.review} to review` : ""})</option>)}
          </select>
        </label>
      )}
      {chosen && <CourseBank key={chosen} courseId={chosen} aiFirst={aiFirst} />}
    </div>
  );
}

function CourseBank({ courseId, aiFirst }) {
  const [filter, setFilter] = useState({ status: "", search: "" });
  const load = useCallback(() => lmsApi.bank(courseId, filter), [courseId, filter]);
  const { data, error, reload } = useData(load);
  const [editing, setEditing] = useState(null);
  const m = useMessages();
  usePoll(Boolean(data?.jobs.some((j) => j.status === "PENDING")), reload, 8000);
  const save = async (body) => {
    try {
      if (editing === "new") await lmsApi.addQuestion(courseId, body);
      else await lmsApi.saveQuestion(courseId, editing.id, body);
      setEditing(null);
      m.notify("Question saved.");
      reload();
    } catch (err) {
      m.fail(err);
    }
  };
  const setStatus = async (q, status) => {
    try {
      await lmsApi.questionStatus(q.id, status);
      m.notify(status === "ACTIVE" ? "Approved: it can now be used in quizzes." : "Removed from the bank.");
      reload();
    } catch (err) {
      m.fail(err);
    }
  };
  if (!data) return <ErrorBanner message={error} />;
  const review = data.questions.filter((q) => q.status === "REVIEW").length;
  return (
    <div className="space-y-4">
      <Messages m={m} />
      {aiFirst && <AiQuestions courseId={courseId} bank={data} reload={reload} m={m} />}
      <div className="flex flex-wrap items-center gap-2">
        {editing ? null : <button onClick={() => setEditing("new")} className={primaryButton}>+ New question</button>}
        <select aria-label="Show" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })} className={`${inputClass} w-44`}>
          <option value="">All questions</option><option value="REVIEW">To review ({review})</option><option value="ACTIVE">Approved</option>
        </select>
        <input aria-label="Search questions" placeholder="Search text or topic" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} className={`${inputClass} w-56`} />
      </div>
      {editing && <QuestionForm key={editing === "new" ? "new" : editing.id} initial={editing === "new" ? null : editing} onSave={save} onCancel={() => setEditing(null)} />}
      <div className="space-y-2">
        {data.questions.map((q) => (
          <div key={q.id} className={`rounded-lg border p-3 text-sm ${q.status === "REVIEW" ? "border-violet-200 bg-violet-50" : "border-slate-200 bg-white"}`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-medium text-slate-900">{q.text}</p>
              <div className="flex gap-1">
                {q.status === "REVIEW" && <button onClick={() => setStatus(q, "ACTIVE")} className={small}>✓ Approve</button>}
                <button onClick={() => setEditing(q)} className={small}>Edit</button>
                <button onClick={() => setStatus(q, "ARCHIVED")} className={small}>Remove</button>
              </div>
            </div>
            {q.type === "MCQ" && <p className="text-slate-700">{q.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}${i === q.answer ? " ✓" : ""}`).join("   ")}</p>}
            {q.type === "TRUE_FALSE" && <p className="text-slate-700">Answer: {q.answer ? "True" : "False"}</p>}
            {q.type === "SHORT" && q.answer && <p className="text-slate-700">Model answer: {q.answer}</p>}
            <p className="mt-1 text-xs text-slate-500">
              {Q_TYPE[q.type]} · {q.points} pt · {q.difficulty.toLowerCase()}{q.topic ? ` · ${q.topic}` : ""}
              {q.source === "AI" && <span className={`ml-1 ${badge("bg-violet-100 text-violet-800")}`}>AI-written</span>}
              {q.status === "REVIEW" && <span className={`ml-1 ${badge("bg-amber-50 text-amber-800")}`}>To review</span>}
            </p>
          </div>
        ))}
        {data.questions.length === 0 && <p className="text-sm text-slate-500">No questions{filter.status || filter.search ? " match" : " yet"}.</p>}
      </div>
      {!aiFirst && <AiQuestions courseId={courseId} bank={data} reload={reload} m={m} />}
    </div>
  );
}

// The three Module 7 tabs of a class. Who may change things is decided by the server per class.
export const LMS_TABS = [["assignments", "Assignments"], ["quizzes", "Quizzes"], ["gradebook", "Gradebook"]];
export function LmsTab({ tab, classId, assignmentId = null }) {
  const load = useCallback(() => lmsApi.klass(classId), [classId]);
  const { data, error } = useData(load);
  if (!data) return <div className="space-y-2"><ErrorBanner message={error} />{!error && <p className="text-sm text-slate-500">Loading...</p>}</div>;
  if (tab === "assignments") return <AssignmentsPanel classId={classId} canManage={data.canManage} initialId={assignmentId} />;
  if (tab === "quizzes") return <QuizzesPanel classId={classId} canManage={data.canManage} />;
  if (tab === "gradebook") return <GradebookPanel classId={classId} canManage={data.canManage} />;
  return null;
}
