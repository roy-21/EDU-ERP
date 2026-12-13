"use client";

import { useCallback, useState } from "react";
import { teacherWorkApi } from "@/lib/peopleApi";
import { useMe } from "@/lib/useMe";
import { LOAD, LoadState, TeacherLoad } from "@/components/erp/TeacherWorkParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, StatGrid, SystemShell, TextField, ViewModal, filterClass, linkButton, secondaryButton, useData } from "@/components/erp/ui";

function OneTeacher({ teacher, onClose }) {
  const load = useCallback(() => teacherWorkApi.one(teacher.id), [teacher.id]);
  const { data, error } = useData(load);
  return <ViewModal title={`${teacher.name} (${teacher.employeeNo})`} wide onClose={onClose}><ErrorBanner message={error} />{data ? <TeacherLoad data={data} /> : !error && <p role="status" className="text-sm text-slate-600">Loading…</p>}</ViewModal>;
}

function Limits({ limits, onClose, onSaved }) {
  const [form, setForm] = useState({ maxHours: String(limits.maxHours), maxCredits: String(limits.maxCredits) });
  return (
    <FormModal title="The most for one teacher" submitLabel="Save" onClose={onClose} onSubmit={async () => { await teacherWorkApi.saveLimits({ maxHours: Number(form.maxHours), maxCredits: Number(form.maxCredits) }); onSaved(); }}>
      <TextField id="limit-hours" label="Class hours a week *" type="number" min="1" max="60" step="0.1" required value={form.maxHours} onChange={(maxHours) => setForm({ ...form, maxHours })} />
      <TextField id="limit-credits" label="Credits in a session *" type="number" min="1" max="60" step="0.1" required value={form.maxCredits} onChange={(maxCredits) => setForm({ ...form, maxCredits })} />
      <p className="text-sm text-slate-600 sm:col-span-2">Teachers above either limit are marked here. It stops nobody from being given a class.</p>
    </FormModal>
  );
}

export default function TeacherWorkloadPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(teacherWorkApi.list);
  const [filters, setFilters] = useState({ state: "", department: "" });
  const [open, setOpen] = useState(null);
  const [editing, setEditing] = useState(false);
  if (!isReady) return null;
  if (!can("teacher.view_workload")) return <NoAccess />;
  const all = data?.teachers || [], departments = [...new Set(all.map((row) => row.department))].sort();
  const rows = all.filter((row) => (!filters.state || row.state === filters.state) && (!filters.department || row.department === filters.department)).sort((a, b) => b.hours - a.hours || b.credits - a.credits);
  const withHours = all.filter((row) => row.hasRoutine);
  return (
    <SystemShell title="Teacher Workload" subtitle="Classes, hours, exam duty, marking and leave of each teacher in the current session, counted from the records." actions={data && <button onClick={() => setEditing(true)} className={secondaryButton}>Set the Limits</button>}>
      <ErrorBanner message={error} />
      <StatGrid isLoading={!data} stats={[
        { label: "Teachers", value: all.length }, { label: "Over the limit", value: all.filter((row) => row.state === "OVER").length, color: all.some((row) => row.state === "OVER") ? "text-red-700" : "" },
        { label: "Without a class", value: all.filter((row) => row.state === "FREE").length }, { label: "Average hours a week", value: withHours.length ? Math.round((withHours.reduce((sum, row) => sum + row.hours, 0) / withHours.length) * 10) / 10 : "—" },
        { label: "Classes without a teacher", value: data?.classesWithoutTeacher, color: data?.classesWithoutTeacher ? "text-amber-800" : "" },
      ]} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Load" value={filters.state} onChange={(e) => setFilters({ ...filters, state: e.target.value })} className={filterClass}><option value="">Any load</option>{Object.entries(LOAD).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}</select>
        <select aria-label="Department" value={filters.department} onChange={(e) => setFilters({ ...filters, department: e.target.value })} className={`${filterClass} max-w-full`}><option value="">All departments</option>{departments.map((name) => <option key={name} value={name}>{name}</option>)}</select>
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Teacher", "Load", "Hours a week", "Credits", "Classes", "Students", "Exam duty", "Papers to mark", "Leave, 30 days"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} hasRows={rows.length > 0} emptyMessage="No teachers match." minWidth="min-w-[980px]">
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100">
              <td className="px-4 py-3"><button onClick={() => setOpen(row)} className={`${linkButton} text-left`}>{row.name}</button><span className="block text-xs text-slate-500">{[row.designation, row.department].filter(Boolean).join(", ")}{row.onLeave ? ", on leave" : ""}</span></td>
              <td className="px-4 py-3"><LoadState state={row.state} /></td>
              <td className="px-4 py-3">{row.hasRoutine ? <span className="flex items-center gap-2"><span aria-hidden className="h-2 w-20 rounded-full bg-slate-100"><span className={`block h-2 rounded-full ${row.hours > data.limits.maxHours ? "bg-red-600" : "bg-blue-600"}`} style={{ width: `${Math.min(100, (row.hours / data.limits.maxHours) * 100)}%` }} /></span>{row.hours}</span> : <span className="text-slate-500">{row.classes ? "No routine" : "—"}</span>}</td>
              <td className="px-4 py-3">{row.credits}</td><td className="px-4 py-3">{row.classes}</td><td className="px-4 py-3">{row.students}</td><td className="px-4 py-3">{row.duties || "—"}</td>
              <td className="px-4 py-3">{row.papersWaiting ? `${row.papersWaiting}${row.marksMissing ? ` (${row.marksMissing} marks)` : ""}` : "—"}</td><td className="px-4 py-3">{row.leaveDays ? `${row.leaveDays} days` : "—"}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      {open && <OneTeacher teacher={open} onClose={() => setOpen(null)} />}
      {editing && <Limits limits={data.limits} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
    </SystemShell>
  );
}
