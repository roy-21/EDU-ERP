"use client";

import { useCallback, useState } from "react";
import api from "@/lib/api";
import { DataTable, ErrorBanner, NoAccess, SystemShell, filterClass, secondaryButton, useData } from "@/components/erp/ui";

// Early warning: students who may be slipping away, why, and what to do. Scores come from stated rules
// over the school's own records (worked out by ai-api from ids and figures only); a dated snapshot is
// kept each day, so a trend shows and, later, a model can be trained on real outcomes.

const LEVEL = {
  HIGH: ["▲", "High", "bg-red-50 text-red-800"], MEDIUM: ["●", "Medium", "bg-amber-50 text-amber-900"],
  LOW: ["✓", "Low", "bg-emerald-50 text-emerald-800"], NOT_ENOUGH_DATA: ["?", "Not enough data", "bg-slate-100 text-slate-600"],
};
const UNIT = { attendance: "%", attendanceDrop: " points", absenceStreak: " days", coursePercent: "%", weakCourses: "", missingWork: "", feeOverdueDays: " days" };
const SHORT = {
  attendance: "Attendance", attendanceDrop: "Attendance fall", absenceStreak: "Absent in a row", coursePercent: "Exam average",
  weakCourses: "Weak courses", missingWork: "Overdue work", feeOverdueDays: "Fee overdue",
};
const badge = (level) => {
  const [icon, label, style] = LEVEL[level] || LEVEL.NOT_ENOUGH_DATA;
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${style}`}><span aria-hidden>{icon}</span>{label}</span>;
};
const show = (key, v) => (v === null || v === undefined ? "not recorded" : `${v}${UNIT[key]}`);

function History({ id }) {
  const load = useCallback(() => api.get(`/analytics/early-warning/students/${id}`), [id]);
  const { data, error } = useData(load);
  if (!data) return <p className="text-xs text-slate-500">{error || "Loading..."}</p>;
  return (
    <p className="text-xs text-slate-600">
      Earlier scores: {data.slice(0, 10).map((h) => `${String(h.on).slice(0, 10)} ${h.score}`).join(" · ") || "none yet"}
    </p>
  );
}

export default function EarlyWarning() {
  const [filters, setFilters] = useState({ level: "", section: "" });
  const [open, setOpen] = useState(null);
  const key = JSON.stringify(filters);
  const load = useCallback(() => {
    const f = JSON.parse(key);
    return api.get(`/analytics/early-warning?level=${f.level}&section=${f.section}`);
  }, [key]);
  const { data, error, isLoading, reload } = useData(load);
  if (error && /permission|Only teachers/i.test(error)) return <NoAccess message={error} />;
  const method = data?.method;
  return (
    <SystemShell title="Early warning" subtitle="Students who may be slipping away, why, and what to do. Worked out from your own records; nobody outside the school sees it.">
      <ErrorBanner message={error} />
      {data && (
        <>
          <p className="text-sm text-slate-600">{data.scope === "ALL" ? "All students." : "Students of your own classes."} Uses: {data.modules.join(", ") || "no records yet"}.</p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {["HIGH", "MEDIUM", "LOW", "NOT_ENOUGH_DATA"].map((level) => (
              <button key={level} onClick={() => setFilters({ ...filters, level: filters.level === level ? "" : level })}
                className={`rounded-xl border bg-white p-4 text-left ${filters.level === level ? "border-blue-500" : "border-slate-200"}`}>
                {badge(level)}
                <p className="mt-2 text-2xl font-bold text-slate-900">{data.counts[level]}</p>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Section" value={filters.section} onChange={(e) => setFilters({ ...filters, section: e.target.value })} className={`${filterClass} w-64`}>
              <option value="">All sections</option>
              {data.sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            <button onClick={reload} className={secondaryButton}>{isLoading ? "Working out..." : "Work out again"}</button>
          </div>
          <DataTable columns={["Student", "Level", "Score", "Main reasons", "What to do", ""]} hasRows={data.students.length > 0} emptyMessage="No students match." minWidth="min-w-[1000px]">
            {data.students.map((s) => (
              <tr key={s.studentId} className="border-b border-slate-100 align-top">
                <td className="px-4 py-2"><p className="font-medium text-slate-900">{s.name}</p><p className="text-xs text-slate-500">{s.studentNo} · {s.section}</p></td>
                <td className="px-4 py-2">{badge(s.level)}</td>
                <td className="px-4 py-2 tabular-nums">
                  {s.score}
                  {s.previous && s.previous.score !== s.score && (
                    <span className={`block text-xs ${s.score > s.previous.score ? "text-red-700" : "text-emerald-700"}`}>
                      {s.score > s.previous.score ? "▲ worse" : "▼ better"} than {s.previous.score}
                    </span>
                  )}
                  {s.coverage < 1 && <span className="block text-xs text-slate-500">on {Math.round(s.coverage * 100)}% of the data</span>}
                </td>
                <td className="px-4 py-2 text-xs text-slate-700">
                  {s.flags.map((f) => <span key={f.indicator} className="block font-medium text-red-800">⚑ {f.label}</span>)}
                  {s.reasons.length ? s.reasons.map((r) => <span key={r.indicator} className="block">{SHORT[r.indicator]}: {show(r.indicator, r.value)}</span>) : s.flags.length ? null : "—"}
                </td>
                <td className="px-4 py-2 text-xs text-slate-700">{s.actions.map((a) => <span key={a} className="block">• {a}</span>)}</td>
                <td className="px-4 py-2"><button onClick={() => setOpen(open === s.studentId ? null : s.studentId)} className="text-xs font-medium text-blue-700 hover:underline">{open === s.studentId ? "Hide" : "Details"}</button></td>
              </tr>
            )).flatMap((row, k) => {
              const s = data.students[k];
              return open === s.studentId ? [row, (
                <tr key={`${s.studentId}-more`} className="border-b border-slate-100 bg-slate-50">
                  <td colSpan={6} className="space-y-1 px-4 py-3">
                    <p className="text-xs text-slate-700">{Object.keys(SHORT).map((k2) => `${SHORT[k2]}: ${show(k2, s.indicators[k2])}`).join(" · ")}</p>
                    <History id={s.studentId} />
                  </td>
                </tr>
              )] : [row];
            })}
          </DataTable>
        </>
      )}
      {method && (
        <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
          <summary className="cursor-pointer font-semibold text-slate-800">How the score is worked out</summary>
          <p className="mt-2">Each record that is known becomes a concern from 0 to 1 by a fixed rule, is weighted, and the weighted concerns are added up to a score from 0 to 100. Records the school does not keep are left out, and the other weights are scaled up, so a gap neither helps nor hurts a student.</p>
          <ul className="mt-2 list-disc pl-5">
            {Object.entries(method.indicators).map(([k, v]) => <li key={k}>{v.label}: weight {Math.round(v.weight * 100)}%</li>)}
          </ul>
          <p className="mt-2">Red flags: one serious sign raises the level on its own, whatever the average (the score itself does not change):</p>
          <ul className="mt-1 list-disc pl-5">{(method.flags || []).map((f) => <li key={f.label}>⚑ {f.label}: at least {f.level === "HIGH" ? "high" : "medium"}</li>)}</ul>
          <p className="mt-2">High from {method.high}, medium from {method.medium}; with data for under {Math.round(method.minCoverage * 100)}% of the weight, “not enough data”. These are stated rules, not a model trained on outcomes: a score is a reason to talk to a student, never a judgement. Each day’s scores are kept, so a model can be trained and tested once real outcomes are known.</p>
        </details>
      )}
    </SystemShell>
  );
}
