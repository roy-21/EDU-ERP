"use client";

import { useCallback, useState } from "react";
import { structureApi, studentsApi, teachersApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import { BulkResult, PickTable, importCrumbs, useBulk } from "@/components/erp/ImportParts";
import { ErrorBanner, NoAccess, SystemShell, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const loadSections = () => Promise.all([structureApi.list("sections"), structureApi.list("programs")]).then(([sections, programs]) => ({ sections, programs }));
const loadClasses = () => Promise.all([structureApi.list("classes"), teachersApi.list({ status: "ACTIVE" })]).then(([classes, teachers]) => ({ classes, teachers }));

function StudentsToSection() {
  const { data: setup, error: setupError, reload: reloadSetup } = useData(loadSections);
  const [from, setFrom] = useState(":");
  const [to, setTo] = useState("");
  const [picked, setPicked] = useState(() => new Set());
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [kind, id] = from.split(":");
  // "No section yet" is asked of one program, as the whole institution may be too long a list.
  const load = useCallback(() => (id ? studentsApi.list(kind === "none" ? { programId: id, status: "ACTIVE" } : { sectionId: id, status: "ACTIVE" }) : Promise.resolve([])), [kind, id]);
  const { data, error, isLoading, reload } = useData(load);
  const rows = (id ? data || [] : []).filter((row) => kind !== "none" || !row.sectionId);
  const programId = kind === "none" ? id : setup?.sections.find((section) => section.id === id)?.programId;
  const targets = (setup?.sections || []).filter((section) => section.programId === programId && section.id !== id);
  const target = targets.find((section) => section.id === to);
  const go = async () => {
    if (!target || !window.confirm(`Move ${picked.size} student${picked.size === 1 ? "" : "s"} into ${target.label}?`)) return;
    setBusy(true);
    setProblem("");
    setMessage("");
    try { await studentsApi.move([...picked], to); setMessage(`${picked.size} moved into ${target.label}.`); setPicked(new Set()); reload(); reloadSetup(); } catch (err) { setProblem(friendlyError(err)); }
    setBusy(false);
  };
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white py-5">
      <div className="space-y-4 px-5">
        <div className="grid gap-4 md:grid-cols-2">
          <label className="text-sm font-medium text-slate-700">Students from<select id="ba-from" value={from} onChange={(e) => { setFrom(e.target.value); setTo(""); setPicked(new Set()); }} className={inputClass}><option value=":">Choose</option><optgroup label="No section yet">{setup?.programs.map((program) => <option key={program.id} value={`none:${program.id}`}>{program.name}, no section yet</option>)}</optgroup><optgroup label="In a section">{setup?.sections.map((section) => <option key={section.id} value={`section:${section.id}`}>{section.label} · {section.students}</option>)}</optgroup></select></label>
          <label className="text-sm font-medium text-slate-700">Into section<select id="ba-to" value={to} onChange={(e) => setTo(e.target.value)} disabled={!id} className={inputClass}><option value="">Choose</option>{targets.map((section) => <option key={section.id} value={section.id}>{section.label}, {section.capacity ? `${section.students} of ${section.capacity}` : section.students}</option>)}</select></label>
        </div>
        <button onClick={go} disabled={!picked.size || !target || busy} className={primaryButton}>Move {picked.size || ""} student{picked.size === 1 ? "" : "s"}</button>
        <ErrorBanner message={setupError || problem} />
        {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-900">{message}</p>}
      </div>
      {id && <PickTable columns={["Student ID", "Name", "Roll", "Section now"]} rows={rows} cells={(row) => [row.studentNo, row.fullName, row.rollNo, row.sectionLabel || "None"]} picked={picked} setPicked={setPicked} label={(row) => row.fullName} isLoading={isLoading} loadError={error} onRetry={reload} emptyMessage="No student here." minWidth="min-w-[600px]" />}
    </section>
  );
}

function TeacherToClasses() {
  const { data, error, isLoading, reload } = useData(loadClasses);
  const [sessionId, setSessionId] = useState("");
  const [show, setShow] = useState("free");
  const [teacherId, setTeacherId] = useState("");
  const [picked, setPicked] = useState(() => new Set());
  const bulk = useBulk();
  const sessions = [...new Map((data?.classes || []).map((item) => [item.sessionId, item.sessionName])).entries()];
  const session = sessionId || sessions[0]?.[0];
  const rows = (data?.classes || []).filter((item) => item.sessionId === session && (show === "all" || !item.teacherId));
  const teacher = data?.teachers.find((item) => item.id === teacherId);
  const go = async () => {
    const chosen = rows.filter((row) => picked.has(row.id));
    if (!teacher || !window.confirm(`Give ${chosen.length} class${chosen.length === 1 ? "" : "es"} to ${teacher.fullName}?`)) return;
    await bulk.run(chosen, (row) => `${row.courseCode} ${row.sectionLabel}`, (row) => structureApi.update("classes", row.id, { teacherId }));
    setPicked(new Set());
    reload();
  };
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white py-5">
      <div className="space-y-4 px-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="text-sm font-medium text-slate-700">Session<select id="bt-session" value={session || ""} onChange={(e) => { setSessionId(e.target.value); setPicked(new Set()); }} className={inputClass}>{sessions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Classes<select id="bt-show" value={show} onChange={(e) => { setShow(e.target.value); setPicked(new Set()); }} className={inputClass}><option value="free">Without a teacher</option><option value="all">All</option></select></label>
          <label className="text-sm font-medium text-slate-700">Teacher<select id="bt-teacher" value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className={inputClass}><option value="">Choose</option>{data?.teachers.map((item) => <option key={item.id} value={item.id}>{item.fullName} ({item.employeeNo})</option>)}</select></label>
        </div>
        <button onClick={go} disabled={!picked.size || !teacher || bulk.busy} className={primaryButton}>Give {picked.size || ""} class{picked.size === 1 ? "" : "es"}</button>
        <BulkResult bulk={bulk} word="given" />
      </div>
      <PickTable columns={["Course", "Section", "Students", "Teacher now"]} rows={rows} cells={(row) => [`${row.courseCode} ${row.courseTitle}`, row.sectionLabel, row.students, row.teacherName || "None"]} picked={picked} setPicked={setPicked} label={(row) => `${row.courseTitle} ${row.sectionLabel}`} isLoading={isLoading && !data} loadError={error} onRetry={reload} emptyMessage={show === "free" ? "Every class has a teacher." : "No classes yet."} minWidth="min-w-[640px]" />
    </section>
  );
}

export default function BulkAssignmentPage() {
  const { can, isReady } = useMe();
  const [tab, setTab] = useState("");
  const tabs = [["students", "Students into a section", can("student.update")], ["teachers", "A teacher to classes", can("classroom.update") && can("teacher.read")]].filter((item) => item[2]);
  if (isReady && (!can("import-export.read") || !tabs.length)) return <NoAccess />;
  const open = tab || tabs[0]?.[0];
  return (
    <SystemShell title="Assign Many at Once" subtitle="Put students into a section, or give a teacher several classes." crumbs={importCrumbs}>
      <div role="group" aria-label="What to assign" className="flex flex-wrap gap-2">{tabs.map(([key, label]) => <button key={key} aria-pressed={open === key} onClick={() => setTab(key)} className={open === key ? primaryButton : secondaryButton}>{label}</button>)}</div>
      {open === "students" && <StudentsToSection />}
      {open === "teachers" && <TeacherToClasses />}
    </SystemShell>
  );
}
