"use client";

import { useCallback, useState } from "react";
import { structureApi, studentsApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import { BulkResult, PickTable, useBulk } from "@/components/erp/ImportParts";
import { inputClass, primaryButton, useData } from "@/components/erp/ui";

const NOW = { ACTIVE: "Studying", SUSPENDED: "Suspended", DROPPED: "Left", GRADUATED: "Graduated", ALUMNI: "Alumni" };
const loadSections = () => structureApi.list("sections");

export default function StatusDesk() {
  const { can } = useMe();
  return can("student.update") ? <Desk /> : null;
}

function Desk() {
  const { data: sections } = useData(loadSections);
  const [sectionId, setSectionId] = useState("");
  const [from, setFrom] = useState("ACTIVE");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [picked, setPicked] = useState(() => new Set());
  const load = useCallback(() => (sectionId ? studentsApi.list({ sectionId, status: from }) : Promise.resolve([])), [sectionId, from]);
  const { data, error, isLoading, reload } = useData(load);
  const bulk = useBulk();
  const rows = sectionId ? data || [] : [];
  const go = async () => {
    const chosen = rows.filter((row) => picked.has(row.id));
    if (!chosen.length || !window.confirm(`Change ${chosen.length} student${chosen.length === 1 ? "" : "s"} to "${NOW[to]}"?`)) return;
    await bulk.run(chosen, (row) => `${row.studentNo} ${row.fullName}`, (row) => studentsApi.setStatus(row.id, to, reason));
    setPicked(new Set());
    reload();
  };
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white py-5">
      <div className="px-5"><h2 className="font-semibold text-slate-800">Change the status of many students</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm font-medium text-slate-700">Section<select id="bs-section" value={sectionId} onChange={(e) => { setSectionId(e.target.value); setPicked(new Set()); bulk.clear(); }} className={inputClass}><option value="">Choose a section</option>{sections?.map((section) => <option key={section.id} value={section.id}>{section.label}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Status now<select id="bs-from" value={from} onChange={(e) => { setFrom(e.target.value); setTo(""); setPicked(new Set()); }} className={inputClass}>{Object.entries(NOW).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">New status<select id="bs-to" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass}><option value="">Choose</option>{Object.entries(NOW).filter(([value]) => value !== from).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          <label className="text-sm font-medium text-slate-700">Reason<input id="bs-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} className={inputClass} /></label>
        </div>
        <button onClick={go} disabled={!picked.size || !to || bulk.busy} className={`${primaryButton} mt-4`}>Change {picked.size || ""} student{picked.size === 1 ? "" : "s"}</button>
      </div>
      <div className="px-5"><BulkResult bulk={bulk} word="changed" /></div>
      {sectionId && <PickTable columns={["Student ID", "Name", "Roll"]} rows={rows} cells={(row) => [row.studentNo, row.fullName, row.rollNo]} picked={picked} setPicked={setPicked} label={(row) => row.fullName} isLoading={isLoading} loadError={error} onRetry={reload} emptyMessage="No student here has this status." minWidth="min-w-[560px]" />}
    </section>
  );
}
