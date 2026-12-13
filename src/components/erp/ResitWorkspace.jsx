"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { examinationApi } from "@/lib/examinationApi";
import { useMe } from "@/lib/useMe";
import { dayLabel, examCrumbs, todayLocal } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, TextField, filterClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Retakes (after failing a course) and improvements (after passing it) work the same way:
// asked for, approved with a day, then the new result. The better of the two results counts.

const WORDS = {
  RETAKE: { title: "Retakes", one: "retake", add: "Add a retake", subtitle: "Students who failed a course sit it again. The better of the two results counts everywhere." },
  IMPROVEMENT: { title: "Improvements", one: "improvement", add: "Add an improvement", subtitle: "Students who passed a course sit it again for a better grade. The first result stays if it was better." },
};
export const RESIT_STATUS = {
  REQUESTED: ["Waiting", "bg-amber-100 text-amber-900"], APPROVED: ["Approved", "bg-blue-100 text-blue-900"], DONE: ["Result in", "bg-green-100 text-green-900"],
  REJECTED: ["Not approved", "bg-red-100 text-red-900"], CANCELLED: ["Taken back", "bg-slate-100 text-slate-700"],
};
export const ResitBadge = ({ status }) => <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${RESIT_STATUS[status][1]}`}>{RESIT_STATUS[status][0]}</span>;

function Decide({ item, approve, onClose, onSaved }) {
  const [form, setForm] = useState({ examDate: item.examDate || todayLocal(), startsAt: item.startsAt || "10:00", venue: item.venue || "", note: item.note || "" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const submit = async () => {
    await examinationApi.decide(item.id, approve ? { approve, ...form } : { approve, note: form.note });
    onSaved(approve ? `Approved. ${item.fullName} is told the day.` : `Turned down. ${item.fullName} sees your reason.`);
  };
  return (
    <FormModal title={`${approve ? "Approve" : "Turn down"}: ${item.fullName}, ${item.courseCode}`} submitLabel={approve ? "Approve" : "Turn down"} onSubmit={submit} onClose={onClose} submitDisabled={!approve && !form.note.trim()}>
      {approve && (
        <>
          <TextField id="rs-date" label="Exam date *" type="date" value={form.examDate} onChange={set("examDate")} />
          <TextField id="rs-time" label="Starts" type="time" value={form.startsAt} onChange={set("startsAt")} />
          <TextField id="rs-venue" label="Place" value={form.venue} maxLength={100} onChange={set("venue")} />
        </>
      )}
      <TextField id="rs-note" label={approve ? "Note" : "Reason *"} value={form.note} maxLength={500} wide onChange={set("note")} />
    </FormModal>
  );
}

function Result({ item, onClose, onSaved }) {
  const [percent, setPercent] = useState(item.percent !== null && !item.wasAbsent ? String(item.percent) : "");
  const [absent, setAbsent] = useState(item.wasAbsent);
  const submit = async () => {
    await examinationApi.result(item.id, absent ? { absent } : { percent: Number(percent) });
    onSaved(`Result of ${item.fullName} saved.`);
  };
  return (
    <FormModal title={`Result: ${item.fullName}, ${item.courseCode}`} onSubmit={submit} onClose={onClose} submitDisabled={!absent && percent === ""}>
      <TextField id="rs-percent" label="New result out of 100" type="number" min="0" max="100" step="0.01" value={absent ? "" : percent} disabled={absent} onChange={setPercent} />
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={absent} onChange={(e) => setAbsent(e.target.checked)} /> Absent</label>
      <p className="text-sm text-slate-600 sm:col-span-2">The first result was {item.oldPercent}%. The better one counts for the grade, GPA and promotion.</p>
    </FormModal>
  );
}

function Add({ kind, onClose, onSaved }) {
  const [student, setStudent] = useState(null);
  const [classId, setClassId] = useState("");
  const [reason, setReason] = useState("");
  const id = student?.id;
  const load = useCallback(() => (id ? examinationApi.transcript(id) : Promise.resolve(null)), [id]);
  const { data } = useData(load);
  const choices = data && data.student.id === id ? data.choices.filter((item) => item.kind === kind) : null;
  const submit = async () => {
    await examinationApi.addResit({ studentId: id, classId, reason });
    onSaved("Added. Approve it to set the day.");
  };
  return (
    <FormModal title={WORDS[kind].add} submitLabel="Add" onSubmit={submit} onClose={onClose} submitDisabled={!classId}>
      <p className="text-sm text-slate-700 sm:col-span-2">{student ? `${student.fullName} (${student.studentNo})` : "Find the student first."}</p>
      <div className="sm:col-span-2"><StudentSearchInline onPick={(item) => { setStudent(item); setClassId(""); }} /></div>
      {choices && (
        <fieldset className="space-y-1 sm:col-span-2">
          <legend className="mb-1 text-sm font-medium text-slate-700">Course</legend>
          {choices.length === 0 && <p className="text-sm text-slate-600">No published course of this student fits.</p>}
          {choices.map((item) => (
            <label key={item.classId} className={`flex items-center gap-2 text-sm ${item.allowed ? "text-slate-800" : "text-slate-500"}`}>
              <input type="radio" name="rs-course" disabled={!item.allowed} checked={classId === item.classId} onChange={() => setClassId(item.classId)} />
              {item.courseCode} {item.courseTitle}, {item.percent}% ({item.letter}){item.why ? `: ${item.why}` : ""}
            </label>
          ))}
        </fieldset>
      )}
      <TextField id="rs-reason" label="Reason" value={reason} maxLength={500} wide onChange={setReason} />
    </FormModal>
  );
}

// The same search without a form of its own: it stands inside another form.
function StudentSearchInline({ onPick }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState(null);
  const search = async () => setFound(await examinationApi.students(text.trim()).catch(() => []));
  return (
    <div className="space-y-2">
      <div className="flex items-end gap-2">
        <label className="flex-1 text-sm font-medium text-slate-700">Student ID or name
          <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (text.trim()) search(); } }} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </label>
        <button type="button" onClick={search} disabled={!text.trim()} className={`${secondaryButton} disabled:opacity-50`}>Search</button>
      </div>
      {found && (
        <ul className="max-h-40 overflow-y-auto rounded-lg border border-slate-200">
          {found.length === 0 && <li className="p-2 text-sm text-slate-500">Nobody found.</li>}
          {found.map((item) => <li key={item.id}><button type="button" onClick={() => { onPick(item); setFound(null); }} className="w-full px-3 py-2 text-left text-sm hover:bg-blue-50">{item.fullName} <span className="text-slate-500">{item.studentNo}</span></button></li>)}
        </ul>
      )}
    </div>
  );
}

function Rules({ onClose, onSaved }) {
  const { data } = useData(examinationApi.rules);
  return data ? <RulesForm rules={data} onClose={onClose} onSaved={onSaved} /> : null;
}
function RulesForm({ rules, onClose, onSaved }) {
  const [form, setForm] = useState({ isOpen: rules.isOpen, allowImprovement: rules.allowImprovement, retakeMaxPoint: rules.retakeMaxPoint ?? "", improveBelowPoint: rules.improveBelowPoint ?? "", maxTimes: String(rules.maxTimes) });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const submit = async () => {
    await examinationApi.saveRules({ ...form, maxTimes: Number(form.maxTimes) });
    onSaved("Rules saved.");
  };
  return (
    <FormModal title="Rules for retakes and improvements" onSubmit={submit} onClose={onClose}>
      <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.isOpen} onChange={(e) => set("isOpen")(e.target.checked)} /> Students may ask in their portal now</label>
      <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.allowImprovement} onChange={(e) => set("allowImprovement")(e.target.checked)} /> Offer improvement exams</label>
      <TextField id="rr-max" label="Best grade point a retake can give (empty: no limit)" type="number" min="0" step="0.25" value={form.retakeMaxPoint} onChange={set("retakeMaxPoint")} />
      <TextField id="rr-below" label="Improve only below this grade point (empty: any but the best)" type="number" min="0" step="0.25" value={form.improveBelowPoint} onChange={set("improveBelowPoint")} />
      <TextField id="rr-times" label="Times a course may be sat again" type="number" min="1" max="10" value={form.maxTimes} onChange={set("maxTimes")} />
    </FormModal>
  );
}

export default function ResitWorkspace({ kind }) {
  const { can, isReady } = useMe();
  const [status, setStatus] = useState("");
  const load = useCallback(() => examinationApi.resits({ kind, status }), [kind, status]);
  const { data, error, isLoading, reload } = useData(load);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  const words = WORDS[kind];
  const other = kind === "RETAKE" ? { href: "/admin/examination/improvement", label: "Improvements" } : { href: "/admin/examination/retake", label: "Retakes" };
  if (isReady && !can("examination.approve")) return <NoAccess message="Retakes and improvements are handled by the exam office." />;
  const close = () => setModal(null);
  const saved = (text) => { close(); setNotice(text); reload(); };
  return (
    <SystemShell title={words.title} subtitle={words.subtitle} crumbs={examCrumbs} actions={
      <>
        <Link href={other.href} className={secondaryButton}>{other.label}</Link>
        <button onClick={() => setModal({ type: "rules" })} className={secondaryButton}>Rules</button>
        <button onClick={() => setModal({ type: "add" })} className={primaryButton}>{words.add}</button>
      </>
    }>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
        <option value="">Every status</option>
        {Object.entries(RESIT_STATUS).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Student", "Course", "First result", "Status", "Exam", "New result", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage={`No ${words.title.toLowerCase()} here.`} minWidth="min-w-[960px]">
          {(data || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.fullName}</p><p className="text-xs text-slate-500">{item.studentNo}</p>{item.reason && <p className="mt-1 max-w-xs text-xs text-slate-600">{item.reason}</p>}</td>
              <td className="px-4 py-3 text-slate-700">{item.courseCode} {item.courseTitle}<p className="text-xs text-slate-500">{item.section} · {item.sessionName}</p></td>
              <td className="px-4 py-3 text-slate-700">{item.oldPercent}%</td>
              <td className="px-4 py-3"><ResitBadge status={item.status} />{item.note && <p className="mt-1 max-w-xs text-xs text-slate-600">{item.note}</p>}</td>
              <td className="px-4 py-3 text-slate-700">{item.examDate ? <>{dayLabel(item.examDate)}<p className="text-xs text-slate-500">{[item.startsAt, item.venue].filter(Boolean).join(", ")}</p></> : "—"}</td>
              <td className="px-4 py-3 text-slate-700">{item.status !== "DONE" ? "—" : item.wasAbsent ? "Absent" : <span className={item.percent > item.oldPercent ? "font-medium text-green-800" : ""}>{item.percent}%{item.percent > item.oldPercent ? " ▲ counts" : " first one stays"}</span>}</td>
              <td className="px-4 py-3">
                <span className="flex flex-wrap gap-3">
                  {["REQUESTED", "APPROVED"].includes(item.status) && <button onClick={() => setModal({ type: "decide", item, approve: true })} className={linkButton}>{item.status === "REQUESTED" ? "Approve" : "Change day"}</button>}
                  {["REQUESTED", "APPROVED"].includes(item.status) && <button onClick={() => setModal({ type: "decide", item, approve: false })} className={linkButton}>Turn down</button>}
                  {["APPROVED", "DONE"].includes(item.status) && <button onClick={() => setModal({ type: "result", item })} className={linkButton}>{item.status === "DONE" ? "Correct" : "Enter result"}</button>}
                </span>
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal?.type === "rules" && <Rules onClose={close} onSaved={saved} />}
      {modal?.type === "add" && <Add kind={kind} onClose={close} onSaved={saved} />}
      {modal?.type === "decide" && <Decide item={modal.item} approve={modal.approve} onClose={close} onSaved={saved} />}
      {modal?.type === "result" && <Result item={modal.item} onClose={close} onSaved={saved} />}
    </SystemShell>
  );
}
