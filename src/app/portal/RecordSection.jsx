"use client";

import { useCallback, useState } from "react";
import { portalApi } from "@/lib/identityServices";
import { Attendance, EmergencyCard, Finance, HealthTables, HealthView, Institutions, Performance } from "@/components/erp/LifelongViews";
import { ErrorBanner, useData } from "@/components/erp/ui";

// The student's whole record at every institution: for the student, or a guardian for their ward.
// Picking one school shows the same views (classes, results, attendance, fees) for that school only.
const TABS = [["study", "Studies"], ["attendance", "Attendance"], ["fees", "Fees and payments"], ["health", "Health"]];

export default function RecordSection({ student }) {
  const [school, setSchool] = useState(null);
  const load = useCallback(() => portalApi.record(student || undefined, school || undefined), [student, school]);
  const { data, error } = useData(load);
  const [tab, setTab] = useState("study");
  if (data && !data.enrolled) return null;
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <h2 className="font-bold text-slate-800">My record</h2>
        <p className="text-sm text-slate-500">{data?.identity.permanentId ? `Permanent Student ID ${data.identity.permanentId}. It stays the same at every school.` : "Every school, class, result, fee and health record in one place."}</p>
      </div>
      <ErrorBanner message={error} />
      {data && (
        <>
          <Institutions enrollments={data.enrollments} hidden={0} schools={data.schools} selected={school} onSelect={setSchool} />
          <div className="flex flex-wrap gap-2 border-b border-slate-200" role="tablist">
            {TABS.map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`}>{label}</button>
            ))}
          </div>
          {tab === "study" && <Performance performance={data.performance} terms={data.terms} />}
          {tab === "attendance" && <Attendance attendance={data.attendance} />}
          {tab === "fees" && <Finance finance={data.finance} />}
          {tab === "health" && (
            <>
              <EmergencyCard emergency={data.emergency} />
              {data.health && <HealthView health={data.health}><HealthTables health={data.health} onRemove={null} /></HealthView>}
              <p className="text-xs text-slate-500">To correct anything here, tell your school office.</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
