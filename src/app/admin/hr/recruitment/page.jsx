"use client";

import { useCallback, useState } from "react";
import { fileToBase64 } from "@/lib/assistantApi";
import { structureApi } from "@/lib/academicsApi";
import { openBlob, saveBlob } from "@/lib/libraryApi";
import { hrApi } from "@/lib/operationsApi";
import { useMe } from "@/lib/useMe";
import { todayLocal } from "@/components/erp/ExamParts";
import { hrCrumbs } from "@/components/erp/HrParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, ViewModal, dangerButton, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const STATES = { DRAFT: "Draft", OPEN: "Open", CLOSED: "Closed" };
const JOBS = { FULL_TIME: "Full time", PART_TIME: "Part time", CONTRACT: "Contract" };
const STAGES = { NEW: ["New", "bg-blue-100 text-blue-900"], SHORTLISTED: ["Shortlisted", "bg-indigo-100 text-indigo-900"], INTERVIEW: ["Interview", "bg-amber-100 text-amber-900"], OFFERED: ["Offered", "bg-purple-100 text-purple-900"], HIRED: ["Hired", "bg-green-100 text-green-900"], REJECTED: ["Not chosen", "bg-red-100 text-red-900"], WITHDRAWN: ["Withdrew", "bg-slate-200 text-slate-800"] };
const StageBadge = ({ stage }) => <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${STAGES[stage][1]}`}>{STAGES[stage][0]}</span>;
const loadDepartments = () => structureApi.list("departments");

function VacancyForm({ item, onClose, onSaved }) {
  const [form, setForm] = useState({ title: item?.title || "", personType: item?.personType || "STAFF", department: item?.department || "", jobType: item?.jobType || "FULL_TIME", places: String(item?.places || 1), description: item?.description || "", requirements: item?.requirements || "", salary: item?.salary || "", closesOn: item?.closesOn || "", status: item?.status || "OPEN" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const box = (key, label, required) => <label className="block text-sm font-medium text-slate-700 sm:col-span-2">{label}<textarea id={`vc-${key}`} rows={4} required={required} maxLength={6000} value={form[key]} onChange={(e) => set(key)(e.target.value)} className={inputClass} /></label>;
  return (
    <FormModal title={item ? `Change ${item.title}` : "New vacancy"} onSubmit={async () => { const saved = await hrApi.saveVacancy(item?.id, { ...form, places: Number(form.places) }); onSaved(`${form.title} saved${form.status === "OPEN" ? " and open on the careers page" : ""}.`, saved.id); }} onClose={onClose}>
      <TextField id="vc-title" label="Post *" value={form.title} maxLength={150} onChange={set("title")} /><TextField id="vc-dept" label="Department" value={form.department} maxLength={100} onChange={set("department")} />
      <SelectField id="vc-type" label="Becomes" value={form.personType} onChange={set("personType")} options={[{ value: "TEACHER", label: "A teacher" }, { value: "STAFF", label: "Staff" }]} /><SelectField id="vc-job" label="Job type" value={form.jobType} onChange={set("jobType")} options={Object.entries(JOBS).map(([value, label]) => ({ value, label }))} />
      <TextField id="vc-places" label="Places" type="number" min="1" value={form.places} onChange={set("places")} /><TextField id="vc-pay" label="Pay, as shown to people" value={form.salary} maxLength={120} onChange={set("salary")} />
      <TextField id="vc-close" label="Apply until *" type="date" value={form.closesOn} onChange={set("closesOn")} /><SelectField id="vc-state" label="State" value={form.status} onChange={set("status")} options={Object.entries(STATES).map(([value, label]) => ({ value, label }))} />
      {box("description", "The work *", true)}{box("requirements", "What is needed", false)}
    </FormModal>
  );
}

function AddForm({ vacancy, onClose, onSaved }) {
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", cover: "" });
  const [file, setFile] = useState(null);
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  return (
    <FormModal title={`Add an application for ${vacancy.title}`} onSubmit={async () => { await hrApi.addCandidate(vacancy.id, { ...form, ...(file ? { cvName: file.name, cvBase64: await fileToBase64(file) } : {}) }); onSaved(`${form.fullName} added.`); }} onClose={onClose}>
      <TextField id="ca-name" label="Name *" value={form.fullName} maxLength={150} onChange={set("fullName")} /><TextField id="ca-email" label="Email *" type="email" value={form.email} onChange={set("email")} /><TextField id="ca-phone" label="Phone" value={form.phone} onChange={set("phone")} />
      <label className="text-sm font-medium text-slate-700">CV (PDF or Word, up to 5 MB)<input type="file" accept=".pdf,.docx" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-2 block max-w-full text-sm" /></label>
      <TextField id="ca-cover" label="Note" value={form.cover} maxLength={4000} onChange={set("cover")} wide />
    </FormModal>
  );
}

const MESSAGES = {
  INTERVIEW: "We would like to meet you. The time and place are below. Please answer if you cannot come.", OFFERED: "We are glad to offer you this post. The office will call you about the terms.", REJECTED: "Thank you for applying. We have chosen someone else for this post, and we wish you well.", SHORTLISTED: "We have read your application and will write again soon.", WITHDRAWN: "", NEW: "",
};
function CandidateView({ id, can, onClose, onChanged }) {
  const load = useCallback(() => hrApi.candidate(id), [id]);
  const { data: person, error, reload } = useData(load);
  const { data: departments } = useData(loadDepartments);
  const [form, setForm] = useState({ stage: "", note: "", score: "", interviewAt: "", interviewPlace: "", tell: false, message: "" });
  const [hire, setHire] = useState({ employeeNo: "", joinedOn: todayLocal(), departmentId: "" });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => { const value = e.target.type === "checkbox" ? e.target.checked : e.target.value; setForm((previous) => ({ ...previous, [key]: value, ...(key === "stage" ? { message: MESSAGES[value] || "" } : {}) })); };
  const run = async (work) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
      setForm({ stage: "", note: "", score: "", interviewAt: "", interviewPlace: "", tell: false, message: "" });
      reload();
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const cv = async () => { try { if (/\.pdf$/i.test(person.cvName)) await openBlob(`/hr/candidates/${id}/cv`, person.cvName); else await saveBlob(`/hr/candidates/${id}/cv`, person.cvName); } catch (err) { setProblem(friendlyError(err)); } };
  return (
    <ViewModal title={person ? person.fullName : "Application"} onClose={onClose} wide>
      <ErrorBanner message={error || problem} />
      {person && (
        <div className="space-y-4 text-sm text-slate-700">
          <p className="flex flex-wrap items-center gap-3"><StageBadge stage={person.stage} /><a href={`mailto:${person.email}`} className="text-blue-700 underline">{person.email}</a>{person.phone && <a href={`tel:${person.phone}`} className="text-blue-700 underline">{person.phone}</a>}{person.cvName ? <button onClick={cv} className={linkButton}>Open the CV</button> : <span>No CV</span>}</p>
          {person.cover && <p className="whitespace-pre-line rounded-lg bg-slate-50 p-3">{person.cover}</p>}
          {person.interviewAt && <p>Interview {formatDateTime(person.interviewAt)}, {person.interviewPlace}</p>}
          {person.hiredNo && <p className="rounded-lg bg-green-50 p-3 text-green-900">Hired with employee number {person.hiredNo}. Set the salary under Employees, and make the account under Users.</p>}
          {person.stage === "OFFERED" && can("hr.approve") && <form className="grid gap-3 rounded-lg border border-green-200 p-3 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); run(() => hrApi.hireCandidate(id, hire)); }}><label>Employee number *<input id="hi-no" required maxLength={40} value={hire.employeeNo} onChange={(e) => setHire({ ...hire, employeeNo: e.target.value })} className={inputClass} /></label><label>Joins on *<input type="date" required value={hire.joinedOn} onChange={(e) => setHire({ ...hire, joinedOn: e.target.value })} className={inputClass} /></label>{person.personType === "TEACHER" && <label>Department<select value={hire.departmentId} onChange={(e) => setHire({ ...hire, departmentId: e.target.value })} className={inputClass}><option value="">None</option>{(departments || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}<div className="sm:col-span-3"><button type="submit" disabled={busy} className={primaryButton}>Hire as {person.title}</button></div></form>}
          {person.stage !== "HIRED" && can("hr.update") && (
            <form className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => hrApi.moveCandidate(id, { ...form, score: form.score ? Number(form.score) : null, interviewAt: form.interviewAt ? new Date(form.interviewAt).toISOString() : "" })); }}>
              <label>Move to<select id="mv-stage" value={form.stage} onChange={set("stage")} className={inputClass}><option value="">Stay here</option>{Object.entries(STAGES).filter(([key]) => key !== "HIRED" && key !== person.stage).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}</select></label>
              <label>Score, 1 to 10<input id="mv-score" type="number" min={1} max={10} value={form.score} onChange={set("score")} className={inputClass} /></label>
              {form.stage === "INTERVIEW" && <><label>When *<input id="mv-when" type="datetime-local" required value={form.interviewAt} onChange={set("interviewAt")} className={inputClass} /></label><label>Place or link *<input id="mv-place" required maxLength={300} value={form.interviewPlace} onChange={set("interviewPlace")} className={inputClass} /></label></>}
              <label className="sm:col-span-2">Note for the office<textarea id="mv-note" rows={2} maxLength={2000} value={form.note} onChange={set("note")} className={inputClass} /></label>
              {form.stage && (person.canEmail ? <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={form.tell} onChange={set("tell")} /> Email this to the candidate</label> : <p className="text-slate-500 sm:col-span-2">Email cannot be sent to this address from here, so tell the person yourself. The candidate also sees the stage on the private link.</p>)}
              {form.tell && <label className="sm:col-span-2">Message *<textarea rows={3} required maxLength={3000} value={form.message} onChange={set("message")} className={inputClass} /></label>}
              <div><button type="submit" disabled={busy || (!form.stage && !form.note.trim() && !form.score)} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Saving…" : "Save"}</button></div>
            </form>
          )}
          <section><h3 className="font-semibold text-slate-800">What happened</h3><ol className="mt-1 space-y-2">{person.notes.map((note) => <li key={note.id} className="border-l-2 border-slate-200 pl-3"><span className="text-xs text-slate-500">{formatDateTime(note.at)}, {note.by}</span><span className="block">{note.stage && <span className="font-medium">{STAGES[note.stage][0]}. </span>}{note.score && `Score ${note.score} of 10. `}<span className="whitespace-pre-line">{note.note}</span></span></li>)}</ol></section>
        </div>
      )}
    </ViewModal>
  );
}

function Vacancy({ id, can, onClose, onChanged }) {
  const load = useCallback(() => hrApi.vacancy(id), [id]);
  const { data: vacancy, error, isLoading, reload } = useData(load);
  const [open, setOpen] = useState("");
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const refresh = () => { reload(); onChanged(); };
  const remove = async (person) => {
    if (!window.confirm(`Delete the application of ${person.fullName}, with the CV and notes?`)) return;
    try {
      await hrApi.removeCandidate(person.id);
      refresh();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  };
  return (
    <section className="rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4 pb-2"><h2 className="font-bold text-slate-800">{vacancy ? `Applications for ${vacancy.title}` : "Applications"}</h2><span className="flex gap-2">{can("hr.create") && vacancy?.status !== "CLOSED" && <button onClick={() => setAdding(true)} className={secondaryButton}>Add one by hand</button>}<button onClick={onClose} className={secondaryButton}>Back to vacancies</button></span></div>
      <ErrorBanner message={error || notice} />
      <DataTable columns={["Candidate", "Sent", "Score", "Stage", "Actions"]} isLoading={isLoading} hasRows={(vacancy?.list || []).length > 0} emptyMessage="No application yet." minWidth="min-w-[700px]">
        {(vacancy?.list || []).map((person) => (
          <tr key={person.id} className="border-b border-slate-100"><td className="px-4 py-3"><p className="font-medium text-slate-800">{person.fullName}</p><p className="text-xs text-slate-500">{person.email}{person.phone ? `, ${person.phone}` : ""}</p></td><td className="px-4 py-3 text-slate-700">{formatDateTime(person.createdAt)}</td><td className="px-4 py-3 text-slate-700">{person.average === null ? "-" : `${person.average} of 10`}</td><td className="px-4 py-3"><StageBadge stage={person.stage} />{person.stage === "INTERVIEW" && <span className="block text-xs text-slate-500">{formatDateTime(person.interviewAt)}</span>}</td><td className="px-4 py-3"><span className="flex gap-3"><button onClick={() => setOpen(person.id)} aria-label={`Open ${person.fullName}`} className={linkButton}>Open</button>{can("hr.delete") && <button onClick={() => remove(person)} aria-label={`Delete the application of ${person.fullName}`} className={dangerButton}>Delete</button>}</span></td></tr>
        ))}
      </DataTable>
      {open && <CandidateView id={open} can={can} onClose={() => setOpen("")} onChanged={refresh} />}
      {adding && vacancy && <AddForm vacancy={vacancy} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); refresh(); }} />}
    </section>
  );
}

export default function RecruitmentPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(hrApi.vacancies);
  const [form, setForm] = useState(null);
  const [picked, setPicked] = useState("");
  const [notice, setNotice] = useState("");
  if (isReady && !can("hr.read")) return <NoAccess />;
  const link = data?.code && typeof window !== "undefined" ? `${window.location.origin}/careers/${data.code}` : "";
  const vacancies = data?.vacancies || [];
  return (
    <SystemShell title="Recruitment" subtitle="Vacancies, applications, interviews, and hiring into the employee list." crumbs={hrCrumbs} actions={can("hr.create") && <button onClick={() => setForm({})} className={primaryButton}>New vacancy</button>}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {link && <p className="text-sm text-slate-600">Open vacancies show on the careers page, where anyone can apply: <a href={link} target="_blank" rel="noreferrer" className="break-all text-blue-700 underline">{link}</a>. Applications are deleted one year after a vacancy closes.</p>}
      {picked ? <Vacancy key={picked} id={picked} can={can} onClose={() => setPicked("")} onChanged={reload} /> : (
        <section className="rounded-xl border border-slate-200 bg-white">
          <DataTable columns={["Post", "Apply until", "Applications", "Hired", "State", "Actions"]} isLoading={isLoading} hasRows={vacancies.length > 0} emptyMessage="No vacancy yet." minWidth="min-w-[760px]">
            {vacancies.map((item) => (
              <tr key={item.id} className="border-b border-slate-100"><td className="px-4 py-3"><p className="font-medium text-slate-800">{item.title}</p><p className="text-xs text-slate-500">{[item.department, JOBS[item.jobType]].filter(Boolean).join(", ")}</p></td><td className="px-4 py-3 text-slate-700">{item.closesOn}</td><td className="px-4 py-3 text-slate-700">{item.candidates}{item.fresh > 0 && <span className="block text-xs text-blue-800">{item.fresh} new</span>}</td><td className="px-4 py-3 text-slate-700">{item.hired} of {item.places}</td><td className="px-4 py-3 text-slate-700">{item.status === "OPEN" && !item.isOpen ? "Time is over" : STATES[item.status]}</td><td className="px-4 py-3"><span className="flex gap-3"><button onClick={() => setPicked(item.id)} aria-label={`Applications for ${item.title}`} className={linkButton}>Applications</button>{can("hr.update") && <button onClick={() => setForm({ item })} aria-label={`Change ${item.title}`} className={linkButton}>Change</button>}</span></td></tr>
            ))}
          </DataTable>
        </section>
      )}
      {form && <VacancyForm item={form.item} onClose={() => setForm(null)} onSaved={(text) => { setForm(null); setNotice(text); reload(); }} />}
    </SystemShell>
  );
}
