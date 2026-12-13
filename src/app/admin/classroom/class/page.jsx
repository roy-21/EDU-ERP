"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { classroomApi } from "@/lib/classroomApi";
import { Discussion, KIND_ICON, KIND_LABEL, LessonBody } from "@/components/erp/ClassroomViews";
import { LMS_TABS, LmsTab } from "@/components/erp/LmsViews";
import { useMe } from "@/lib/useMe";
import {
  DataTable, ErrorBanner, NoAccess, SystemShell, dangerButton, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData,
} from "@/components/erp/ui";

const TABS = [["lessons", "Lessons"], ["progress", "Progress"], ["discussion", "Discussion"], ["ai", "AI helper"], ["analytics", "Analytics"], ["sharing", "Sharing"]];
const AI_STATUS = {
  NONE: null, PENDING: ["Being read by the AI", "bg-violet-50 text-violet-800"], READY: ["Ready for AI", "bg-emerald-50 text-emerald-800"],
  NO_TEXT: ["No text for AI", "bg-slate-100 text-slate-600"], FAILED: ["AI could not read it", "bg-red-50 text-red-700"],
};
const toLocalInput = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "");
const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);

const toBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
  reader.readAsDataURL(file);
});

function StatusBadge({ status, publishAt }) {
  const later = status === "PUBLISHED" && publishAt && new Date(publishAt) > new Date();
  const [label, style] = status === "DRAFT" ? ["Draft", "bg-slate-100 text-slate-700"] : later ? [`Opens ${formatDateTime(publishAt)}`, "bg-amber-50 text-amber-800"] : ["Published", "bg-emerald-50 text-emerald-800"];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>;
}

function WhenFields({ form, setForm, idPrefix }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <label className="text-sm text-slate-700" htmlFor={`${idPrefix}-status`}>Who sees it
        <select id={`${idPrefix}-status`} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className={inputClass}>
          <option value="DRAFT">Draft: only teachers</option>
          <option value="PUBLISHED">Published: students</option>
        </select>
      </label>
      {form.status === "PUBLISHED" && (
        <label className="text-sm text-slate-700" htmlFor={`${idPrefix}-at`}>Open from (blank = now)
          <input id={`${idPrefix}-at`} type="datetime-local" value={form.publishAt} onChange={(e) => setForm({ ...form, publishAt: e.target.value })} className={inputClass} />
        </label>
      )}
    </div>
  );
}

function UnitForm({ unit, onSave, onCancel }) {
  const [form, setForm] = useState({ title: unit?.title || "", description: unit?.description || "", status: unit?.status || "DRAFT", publishAt: toLocalInput(unit?.publishAt) });
  return (
    <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-4">
      <input aria-label="Unit title" placeholder="Unit title, e.g. Chapter 3: Photosynthesis" maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputClass} />
      <textarea aria-label="Unit description" placeholder="What this unit covers (optional)" rows={2} maxLength={2000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputClass} />
      <WhenFields form={form} setForm={setForm} idPrefix={`unit-${unit?.id || "new"}`} />
      <div className="flex gap-2">
        <button disabled={!form.title.trim()} onClick={() => onSave({ ...form, publishAt: form.status === "PUBLISHED" ? fromLocalInput(form.publishAt) : null })} className={`${primaryButton} disabled:opacity-50`}>Save unit</button>
        <button onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

function ItemForm({ item, onSave, onCancel }) {
  const [form, setForm] = useState({
    kind: item?.kind || "VIDEO", title: item?.title || "", description: item?.description || "", url: item?.url || "", body: item?.body || "",
    minutes: item?.minutes || "", status: item?.status || "DRAFT", publishAt: toLocalInput(item?.publishAt), allowDownload: item?.allowDownload ?? true,
    useForAi: item ? item.aiStatus !== "NONE" : true,
  });
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const ready = form.title.trim() && ((form.kind === "VIDEO" || form.kind === "LINK") ? form.url.trim() : form.kind === "TEXT" ? form.body.trim() : item || file);
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...form, minutes: form.minutes || null, publishAt: form.status === "PUBLISHED" ? fromLocalInput(form.publishAt) : null };
      if (file) body.file = { fileName: file.name, contentBase64: await toBase64(file) };
      await onSave(body);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr]">
        <select aria-label="Kind of lesson" value={form.kind} disabled={Boolean(item)} onChange={set("kind")} className={inputClass}>
          {Object.entries(KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{KIND_ICON[value]} {label}</option>)}
        </select>
        <input aria-label="Lesson title" placeholder="Lesson title" maxLength={200} value={form.title} onChange={set("title")} className={inputClass} />
      </div>
      {(form.kind === "VIDEO" || form.kind === "LINK") && (
        <input aria-label="Web address" placeholder={form.kind === "VIDEO" ? "YouTube or Google Drive link, e.g. https://www.youtube.com/watch?v=…" : "https://…"} value={form.url} onChange={set("url")} className={inputClass} />
      )}
      {form.kind === "VIDEO" && <p className="text-xs text-slate-500">Upload the video to YouTube (it can be unlisted) or Google Drive (shared with &quot;anyone with the link&quot;), then paste the link. It plays inside the class.</p>}
      {form.kind === "TEXT" && <textarea aria-label="Reading" rows={8} maxLength={100000} placeholder="Write or paste the reading. The AI helper can answer questions from it." value={form.body} onChange={set("body")} className={inputClass} />}
      {form.kind === "FILE" && (
        <div>
          <input aria-label="File" type="file" accept="application/pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] || null)} className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-white file:px-3 file:py-2" />
          <p className="mt-1 text-xs text-slate-500">PDF, JPG or PNG up to 10 MB.{item?.fileName ? ` Now: ${item.fileName}. A new file replaces it.` : ""} The AI helper can read PDFs that have text (not scanned pages).</p>
        </div>
      )}
      <textarea aria-label="Description" rows={2} maxLength={2000} placeholder="Note for students (optional)" value={form.description} onChange={set("description")} className={inputClass} />
      <WhenFields form={form} setForm={setForm} idPrefix={`item-${item?.id || "new"}`} />
      <div className="flex flex-wrap gap-4 text-sm text-slate-700">
        {form.kind === "VIDEO" && <label className="flex items-center gap-2">Minutes <input type="number" min={1} max={1000} value={form.minutes} onChange={set("minutes")} className="w-20 rounded border border-slate-300 px-2 py-1" /></label>}
        {form.kind === "FILE" && <label className="flex items-center gap-2"><input type="checkbox" checked={form.allowDownload} onChange={set("allowDownload")} />Students may download</label>}
        {(form.kind === "FILE" || form.kind === "TEXT") && <label className="flex items-center gap-2"><input type="checkbox" checked={form.useForAi} onChange={set("useForAi")} />The AI helper may answer from it</label>}
      </div>
      <div className="flex gap-2">
        <button disabled={!ready || busy} onClick={save} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Saving..." : "Save lesson"}</button>
        <button onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

function SummaryEditor({ item, onSaved, onError }) {
  const [form, setForm] = useState({ summary: item.summary.summary || "", points: (item.summary.points || []).join("\n") });
  const save = async (status) => {
    try {
      await classroomApi.saveSummary(item.id, { summary: form.summary, points: form.points.split("\n").map((p) => p.trim()).filter(Boolean), status });
      onSaved(status === "PUBLISHED" ? "Summary published for students." : "Summary saved as a draft.");
    } catch (err) {
      onError(friendlyError(err));
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-violet-200 bg-violet-50 p-3">
      <p className="text-sm font-medium text-violet-900">AI summary: check it, correct it, then publish{item.summary.status === "PUBLISHED" ? " (students see it now)" : ""}</p>
      <textarea aria-label="Summary" rows={3} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className={inputClass} />
      <textarea aria-label="Key points, one per line" rows={4} value={form.points} onChange={(e) => setForm({ ...form, points: e.target.value })} className={inputClass} />
      <div className="flex gap-2">
        <button onClick={() => save("PUBLISHED")} className={primaryButton}>Publish summary</button>
        <button onClick={() => save("DRAFT")} className={secondaryButton}>{item.summary.status === "PUBLISHED" ? "Hide from students" : "Save draft"}</button>
      </div>
    </div>
  );
}

function Lessons({ data, reload, notify, fail }) {
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(null);
  const act = async (work, message) => {
    try {
      await work();
      notify(message);
      setEditing(null);
      reload();
    } catch (err) {
      fail(friendlyError(err));
    }
  };
  const manage = data.can.manage;
  return (
    <div className="space-y-4">
      {manage && editing !== "unit" && <button onClick={() => setEditing("unit")} className={primaryButton}>Add a unit</button>}
      {editing === "unit" && <UnitForm onCancel={() => setEditing(null)} onSave={(body) => act(() => classroomApi.addUnit(data.class.id, body), "Unit added.")} />}
      {data.units.length === 0 && <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">No lessons yet. Add a unit (for example a chapter), then add videos, files, links or readings to it.</p>}
      {data.units.map((unit) => (
        <section key={unit.id} className="rounded-xl border border-slate-200 bg-white">
          {editing === `unit-${unit.id}` ? (
            <div className="p-3"><UnitForm unit={unit} onCancel={() => setEditing(null)} onSave={(body) => act(() => classroomApi.saveUnit(unit.id, body), "Unit saved.")} /></div>
          ) : (
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 p-4">
              <div>
                <h3 className="font-semibold text-slate-900">{unit.title} <StatusBadge status={unit.status} publishAt={unit.publishAt} /></h3>
                {unit.description && <p className="mt-1 text-sm text-slate-600">{unit.description}</p>}
              </div>
              {manage && (
                <div className="flex flex-wrap gap-3 text-sm">
                  {unit.status === "DRAFT" && <button onClick={() => act(() => classroomApi.saveUnit(unit.id, { ...unit, status: "PUBLISHED", publishAt: null }), "Unit published.")} className={linkButton}>Publish</button>}
                  <button onClick={() => setEditing(`unit-${unit.id}`)} className={linkButton}>Edit</button>
                  <button onClick={() => setEditing(`add-${unit.id}`)} className={linkButton}>Add lesson</button>
                  <button onClick={() => window.confirm(`Delete "${unit.title}" and all its lessons? Students' progress on them is deleted too.`) && act(() => classroomApi.removeUnit(unit.id), "Unit deleted.")} className={dangerButton}>Delete</button>
                </div>
              )}
            </div>
          )}
          {editing === `add-${unit.id}` && <div className="p-3"><ItemForm onCancel={() => setEditing(null)} onSave={(body) => act(() => classroomApi.addItem(unit.id, body), "Lesson added.")} /></div>}
          {unit.status === "DRAFT" && unit.items.some((i) => i.status === "PUBLISHED") && <p className="px-4 pt-3 text-xs text-amber-700">The unit is a draft, so students see none of its lessons yet.</p>}
          <ul className="divide-y divide-slate-100">
            {unit.items.map((item) => (
              <li key={item.id} className="p-4">
                {editing === `item-${item.id}` ? (
                  <ItemForm item={item} onCancel={() => setEditing(null)} onSave={(body) => act(() => classroomApi.saveItem(item.id, body), "Lesson saved.")} />
                ) : (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <button onClick={() => setOpen(open === item.id ? null : item.id)} className="text-left">
                        <p className="font-medium text-slate-900">{KIND_ICON[item.kind]} {item.title} <StatusBadge status={item.status} publishAt={item.publishAt} /> {AI_STATUS[item.aiStatus] && <span className={`rounded-full px-2 py-0.5 text-xs ${AI_STATUS[item.aiStatus][1]}`}>{AI_STATUS[item.aiStatus][0]}</span>}</p>
                        <p className="text-xs text-slate-500">{KIND_LABEL[item.kind]}{item.minutes ? ` · ${item.minutes} min` : ""}{item.fileName ? ` · ${item.fileName}` : ""} · opened by {item.opens}, done by {item.completed}</p>
                        {item.aiError && item.aiStatus !== "READY" && <p className="text-xs text-red-600">{item.aiError}</p>}
                      </button>
                      {manage && (
                        <div className="flex flex-wrap gap-3 text-sm">
                          {item.status === "DRAFT" && <button onClick={() => act(() => classroomApi.saveItem(item.id, { ...item, status: "PUBLISHED", publishAt: null, useForAi: item.aiStatus !== "NONE" }), "Lesson published.")} className={linkButton}>Publish</button>}
                          {["FAILED", "NO_TEXT"].includes(item.aiStatus) && <button onClick={() => act(() => classroomApi.readForAi(item.id), "Sent to the AI to read again.")} className={linkButton}>Read again</button>}
                          {item.aiStatus === "READY" && !item.summary && <button onClick={() => act(() => classroomApi.requestSummary(item.id), "The AI is writing a summary. It appears here in about a minute.")} className={linkButton}>Make a summary</button>}
                          <button onClick={() => setEditing(`item-${item.id}`)} className={linkButton}>Edit</button>
                          <button onClick={() => window.confirm(`Delete "${item.title}"?`) && act(() => classroomApi.removeItem(item.id), "Lesson deleted.")} className={dangerButton}>Delete</button>
                        </div>
                      )}
                    </div>
                    {item.summary?.status === "PENDING" && <p className="mt-2 text-xs text-violet-700">The AI is writing a summary…</p>}
                    {manage && item.summary && ["DRAFT", "PUBLISHED"].includes(item.summary.status) && <div className="mt-3"><SummaryEditor key={item.updatedAt} item={item} onSaved={(m) => { notify(m); reload(); }} onError={fail} /></div>}
                    {open === item.id && <div className="mt-3"><LessonBody item={{ ...item, summary: null }} getFile={classroomApi.file} onError={fail} /></div>}
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Progress({ classId }) {
  const load = useCallback(() => classroomApi.progress(classId), [classId]);
  const { data, error } = useData(load);
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading...</p>;
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">✓ done · • opened · blank: not opened. &quot;At risk&quot; means less than 30% done, and attendance below 75% or no visit for two weeks.</p>
      <DataTable columns={["Student", "Done", "Attendance", "Last active", ...data.items.map((item) => item.title)]} hasRows={data.students.length > 0} emptyMessage="No students in this class." minWidth="min-w-[900px]">
        {data.students.map((s) => (
          <tr key={s.id} className="border-b border-slate-100">
            <td className="px-3 py-2"><p className="font-medium text-slate-800">{s.name}</p><p className="font-mono text-xs text-slate-500">{s.studentNo}</p>{s.atRisk && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">At risk</span>}</td>
            <td className="px-3 py-2 text-slate-700">{s.percent === null ? "—" : `${s.percent}%`} <span className="text-xs text-slate-500">({s.completed})</span></td>
            <td className="px-3 py-2 text-slate-600">{s.attendancePercent === null ? "—" : `${s.attendancePercent}%`}</td>
            <td className="px-3 py-2 text-xs text-slate-600">{s.lastActive ? formatDateTime(s.lastActive) : "Never"}</td>
            {data.items.map((item) => <td key={item.id} className="px-3 py-2 text-center">{s.items[item.id] === "DONE" ? <span className="text-emerald-600">✓</span> : s.items[item.id] === "OPENED" ? <span className="text-slate-400">•</span> : ""}</td>)}
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

function PracticeEditor({ set, onDone, fail }) {
  const [questions, setQuestions] = useState(set.questions);
  const update = (index, patch) => setQuestions(questions.map((q, at) => (at === index ? { ...q, ...patch } : q)));
  const save = async (status) => {
    try {
      await classroomApi.savePractice(set.id, { questions, status });
      onDone(status === "PUBLISHED" ? "Practice set published for students." : "Saved.");
    } catch (err) {
      fail(friendlyError(err));
    }
  };
  return (
    <div className="space-y-3">
      {questions.map((q, index) => (
        <div key={index} className="space-y-1 rounded-lg border border-slate-200 bg-white p-3">
          <div className="flex gap-2">
            <input aria-label={`Question ${index + 1}`} value={q.question} onChange={(e) => update(index, { question: e.target.value })} className={inputClass} />
            <button onClick={() => setQuestions(questions.filter((_, at) => at !== index))} className={dangerButton} aria-label={`Remove question ${index + 1}`}>Remove</button>
          </div>
          {q.options.map((option, o) => (
            <label key={o} className="flex items-center gap-2 text-sm">
              <input type="radio" name={`answer-${set.id}-${index}`} checked={q.answer === o} onChange={() => update(index, { answer: o })} aria-label={`Correct answer ${index + 1}`} />
              <input aria-label={`Question ${index + 1} option ${o + 1}`} value={option} onChange={(e) => update(index, { options: q.options.map((x, at) => (at === o ? e.target.value : x)) })} className="flex-1 rounded border border-slate-300 px-2 py-1" />
            </label>
          ))}
          <input aria-label={`Explanation ${index + 1}`} placeholder="Explanation" value={q.explanation} onChange={(e) => update(index, { explanation: e.target.value })} className="w-full rounded border border-slate-300 px-2 py-1 text-sm" />
        </div>
      ))}
      <div className="flex gap-2">
        <button onClick={() => save("PUBLISHED")} className={primaryButton}>Publish to students</button>
        <button onClick={() => save("DRAFT")} className={secondaryButton}>Save draft</button>
      </div>
    </div>
  );
}

function AiHelper({ data, notify, fail }) {
  const classId = data.class.id;
  const load = useCallback(() => Promise.all([classroomApi.aiQuestions(classId), classroomApi.practice(classId)]), [classId]);
  const { data: ai, error, reload } = useData(load);
  const [form, setForm] = useState({ itemId: "", count: 5 });
  const [editing, setEditing] = useState(null);
  const pending = ai && (ai[1].some((s) => s.status === "PENDING") || ai[0].some((q) => q.status === "PENDING"));
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(reload, 8000);
    return () => clearInterval(timer);
  }, [pending, reload]);
  const ready = data.units.flatMap((u) => u.items).filter((item) => item.aiStatus === "READY");
  const act = async (work, message) => {
    try {
      await work();
      notify(message);
      setEditing(null);
      reload();
    } catch (err) {
      fail(friendlyError(err));
    }
  };
  if (error) return <ErrorBanner message={error} />;
  if (!ai) return <p className="text-sm text-slate-500">Loading...</p>;
  const [questions, sets] = ai;
  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h3 className="font-semibold text-slate-800">Practice questions</h3>
        <p className="text-sm text-slate-600">The AI writes multiple-choice questions from a lesson it has read. You check and correct them; students see them only after you publish. Practice is not graded.</p>
        {data.can.manage && (ready.length ? (
          <div className="flex flex-wrap items-end gap-2">
            <select aria-label="Lesson for practice" value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })} className={inputClass + " max-w-sm"}>
              <option value="">Choose a lesson…</option>
              {ready.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
            <select aria-label="Number of questions" value={form.count} onChange={(e) => setForm({ ...form, count: Number(e.target.value) })} className="w-36 rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500">
              {[3, 5, 8, 10].map((n) => <option key={n} value={n}>{n} questions</option>)}
            </select>
            <button disabled={!form.itemId} onClick={() => act(() => classroomApi.requestPractice(classId, form), "The AI is writing the questions. They appear here in a minute or two.")} className={`${primaryButton} disabled:opacity-50`}>Make questions</button>
          </div>
        ) : <p className="text-sm text-amber-700">No lesson is ready for the AI yet. Add a reading or a PDF with text, and wait for &quot;Ready for AI&quot;.</p>)}
        <ul className="space-y-2">
          {sets.map((set) => (
            <li key={set.id} className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-slate-900">{set.title} <span className="text-xs font-normal text-slate-500">· {set.questions.length || set.questionCount} questions · {set.attempts} attempt(s)</span></p>
                <span className="text-xs">{{ PENDING: "Being written by the AI…", DRAFT: "Draft: check before publishing", PUBLISHED: "Published", FAILED: `Failed: ${set.error}` }[set.status]}</span>
              </div>
              {data.can.manage && set.status !== "PENDING" && (
                <div className="mt-2 flex flex-wrap gap-3 text-sm">
                  {set.questions.length > 0 && <button onClick={() => setEditing(editing === set.id ? null : set.id)} className={linkButton}>{editing === set.id ? "Close" : "Check and edit"}</button>}
                  {set.status === "PUBLISHED" && <button onClick={() => act(() => classroomApi.savePractice(set.id, { status: "DRAFT" }), "Hidden from students.")} className={linkButton}>Hide from students</button>}
                  <button onClick={() => window.confirm("Delete this practice set?") && act(() => classroomApi.removePractice(set.id), "Deleted.")} className={dangerButton}>Delete</button>
                </div>
              )}
              {editing === set.id && <div className="mt-3"><PracticeEditor set={set} onDone={(m) => { notify(m); setEditing(null); reload(); }} fail={fail} /></div>}
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-2">
        <h3 className="font-semibold text-slate-800">Students&apos; questions to the AI</h3>
        <p className="text-sm text-slate-600">Answered only from this class&apos;s published lessons. A question it cannot answer goes to the Discussion tab for you.</p>
        <DataTable columns={["Asked", "Question", "Result", "Answer", "Helpful"]} hasRows={questions.length > 0} emptyMessage="No questions yet." minWidth="min-w-[800px]">
          {questions.map((q) => (
            <tr key={q.id} className="border-b border-slate-100 align-top">
              <td className="px-3 py-2 text-xs text-slate-600">{q.askedBy}<br />{formatDateTime(q.createdAt)}</td>
              <td className="px-3 py-2 text-sm text-slate-800">{q.question}</td>
              <td className="px-3 py-2 text-xs">{{ PENDING: "Waiting", ANSWERED: `Answered${q.tookSeconds ? ` in ${q.tookSeconds}s` : ""}`, NOT_FOUND: "Passed to teacher", FAILED: "Passed to teacher (AI off)" }[q.status]}</td>
              <td className="px-3 py-2 text-sm text-slate-700">{q.answer || "—"}{q.sources.length > 0 && <p className="text-xs text-slate-500">From: {q.sources.map((s) => s.title).join(", ")}</p>}</td>
              <td className="px-3 py-2 text-xs">{q.helpful === null ? "—" : q.helpful ? "👍" : "👎"}</td>
            </tr>
          ))}
        </DataTable>
      </section>
    </div>
  );
}

function Analytics({ classId }) {
  const load = useCallback(() => classroomApi.analytics(classId), [classId]);
  const { data, error } = useData(load);
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading...</p>;
  const tiles = [
    ["Average done", data.averageCompletion === null ? "—" : `${data.averageCompletion}%`], ["Active this week", `${data.activeThisWeek} of ${data.students}`],
    ["Never opened anything", data.neverOpened], ["AI answers", `${data.ai.answered} of ${data.ai.asked}`],
    ["Helpful (students' rating)", data.ai.helpfulPercent === null ? "—" : `${data.ai.helpfulPercent}%`], ["Discussions waiting", data.discussion.unanswered],
  ];
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-xl font-bold text-slate-900">{value}</p></div>)}
      </div>
      <section>
        <h3 className="mb-2 font-semibold text-slate-800">Students at risk</h3>
        {data.atRisk.length === 0 ? <p className="text-sm text-slate-500">Nobody at the moment.</p> : (
          <ul className="space-y-1 text-sm">{data.atRisk.map((s) => <li key={s.id} className="rounded-lg bg-red-50 px-3 py-2 text-red-900">{s.name} ({s.studentNo}) · {s.percent ?? 0}% done · attendance {s.attendancePercent ?? "—"}% · {s.idleDays === null ? "never opened the class" : `last visit ${s.idleDays} day(s) ago`}</li>)}</ul>
        )}
      </section>
      <section>
        <h3 className="mb-2 font-semibold text-slate-800">Lessons by use</h3>
        <DataTable columns={["Lesson", "Opened by", "Done by", "Share done"]} hasRows={data.lessonsByUse.length > 0} emptyMessage="No published lessons." minWidth="min-w-[560px]">
          {data.lessonsByUse.map((l) => (
            <tr key={l.id} className="border-b border-slate-100">
              <td className="px-3 py-2 text-slate-800">{KIND_ICON[l.kind]} {l.title}</td>
              <td className="px-3 py-2 text-slate-600">{l.opened}</td>
              <td className="px-3 py-2 text-slate-600">{l.completed}</td>
              <td className="px-3 py-2">
                <div className="flex items-center gap-2"><span className="h-2 rounded bg-blue-600" style={{ width: `${data.students ? (l.completed / data.students) * 120 : 0}px` }} aria-hidden /><span className="text-xs text-slate-600">{data.students ? Math.round((l.completed / data.students) * 100) : 0}%</span></div>
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
      {data.practice.length > 0 && (
        <section>
          <h3 className="mb-2 font-semibold text-slate-800">Practice</h3>
          <ul className="text-sm text-slate-700">{data.practice.map((p) => <li key={p.id}>{p.title}: {p.attempts} attempt(s){p.averagePercent !== null ? `, average ${p.averagePercent}%` : ""}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

function Sharing({ data, notify, fail, reload }) {
  const [chosen, setChosen] = useState(data.sharedWith);
  const save = async () => {
    try {
      await classroomApi.share(data.class.id, chosen);
      notify("Sharing saved.");
      reload();
    } catch (err) {
      fail(friendlyError(err));
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">The students of {data.class.section} always see this class ({data.students} student(s) now). Share it with other sections too, for example a second section taught the same course:</p>
      <div className="max-h-80 space-y-1 overflow-y-auto rounded-xl border border-slate-200 bg-white p-3">
        {data.otherSections.map((s) => (
          <label key={s.id} className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" disabled={!data.can.manage} checked={chosen.includes(s.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((id) => id !== s.id))} />{s.label}
          </label>
        ))}
        {data.otherSections.length === 0 && <p className="text-sm text-slate-500">There are no other sections.</p>}
      </div>
      {data.can.manage && <button onClick={save} className={primaryButton}>Save sharing</button>}
    </div>
  );
}

function ClassPage() {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get("id") || "";
  const tab = params.get("tab") || "lessons";
  const { hasModule } = useMe();
  // With Module 7 on, a class also has its assignments, quizzes and gradebook here.
  const tabs = hasModule("lms") ? [TABS[0], ...LMS_TABS, ...TABS.slice(1)] : TABS;
  const load = useCallback(() => classroomApi.get(id), [id]);
  const { data, error, reload } = useData(load);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const working = data?.units.some((u) => u.items.some((i) => i.aiStatus === "PENDING" || i.summary?.status === "PENDING"));
  useEffect(() => {
    if (!working) return undefined;
    const timer = setInterval(reload, 8000);
    return () => clearInterval(timer);
  }, [working, reload]);
  if (error && /permission|not one of your/i.test(error)) return <NoAccess message={error} />;
  const notify = (text) => { setNotice(text); setProblem(""); };
  const fail = (text) => { setProblem(text); setNotice(""); };
  const items = data ? data.units.flatMap((u) => u.items) : [];

  return (
    <SystemShell title={data ? data.class.label : "Classroom"} subtitle={data ? `${data.class.section} · ${data.class.teacher}` : ""} crumbs={[{ href: "/admin/classroom", label: "Digital Classroom" }]}>
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
        {tabs.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => { setNotice(""); router.replace(`/admin/classroom/class?id=${id}&tab=${key}`, { scroll: false }); }} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{label}</button>
        ))}
      </div>
      {!data && !error && <p className="text-sm text-slate-500">Loading...</p>}
      {data && tab === "lessons" && <Lessons data={data} reload={reload} notify={notify} fail={fail} />}
      {data && LMS_TABS.some(([key]) => key === tab) && <LmsTab key={tab} tab={tab} classId={id} assignmentId={params.get("assignment")} />}
      {data && tab === "progress" && <Progress classId={id} />}
      {data && tab === "discussion" && <Discussion api={classroomApi} classId={id} moderator={data.can.moderate} items={items} />}
      {data && tab === "ai" && <AiHelper data={data} notify={notify} fail={fail} />}
      {data && tab === "analytics" && <Analytics classId={id} />}
      {data && tab === "sharing" && <Sharing key={data.sharedWith.join(",")} data={data} notify={notify} fail={fail} reload={reload} />}
      <p className="text-xs text-slate-500"><Link href="/admin/classroom" className={linkButton}>← All classes</Link></p>
    </SystemShell>
  );
}

// An address without a class goes to the list of classes.
function ClassOrList() {
  const id = useSearchParams().get("id");
  const router = useRouter();
  useEffect(() => { if (!id) router.replace("/admin/classroom"); }, [id, router]);
  return id ? <ClassPage /> : null;
}

export default function ClassroomClassPage() {
  return (
    <Suspense fallback={null}>
      <ClassOrList />
    </Suspense>
  );
}
