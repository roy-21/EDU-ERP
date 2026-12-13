"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { studentAnalyticsApi } from "@/lib/peopleApi";
import { useMe } from "@/lib/useMe";
import { percent } from "@/components/erp/AnalyticsParts";
import ColumnChart from "@/components/erp/ColumnChart";
import { dayLabel } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, filterClass, linkButton, useData } from "@/components/erp/ui";
import OneStudent from "./OneStudent";

const RISK = { HIGH: ["▲ High", "text-red-700"], MEDIUM: ["● Medium", "text-amber-800"], LOW: ["✓ Low", "text-emerald-800"], NOT_ENOUGH_DATA: ["Not enough data", "text-slate-500"] };
const weekLabel = (value) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const SORTS = {
  no: ["Student ID", (a, b) => a.studentNo.localeCompare(b.studentNo)],
  cgpa: ["Lowest CGPA first", (a, b) => (a.cgpa ?? 99) - (b.cgpa ?? 99)],
  attendance: ["Lowest attendance first", (a, b) => (a.attendance ?? 101) - (b.attendance ?? 101)],
  risk: ["Highest risk first", (a, b) => Object.keys(RISK).indexOf(a.risk || "NOT_ENOUGH_DATA") - Object.keys(RISK).indexOf(b.risk || "NOT_ENOUGH_DATA")],
};
const box = "min-w-0 rounded-xl border border-slate-200 bg-white p-5";

export default function StudentAnalyticsPage() {
  const { can, isReady } = useMe();
  const [section, setSection] = useState("");
  const [sort, setSort] = useState("no");
  const [text, setText] = useState("");
  const [most, setMost] = useState(50);
  const [openId, setOpenId] = useState(null);
  const load = useCallback(() => studentAnalyticsApi.overview(section), [section]);
  const { data, error, isLoading, reload } = useData(load);
  if (!isReady) return null;
  if (!can("student.read")) return <NoAccess />;
  const wanted = text.trim().toLowerCase();
  const rows = (data?.students || []).filter((row) => !wanted || `${row.name} ${row.studentNo}`.toLowerCase().includes(wanted)).sort(SORTS[sort][1]);
  const totals = data?.totals;
  return (
    <SystemShell title="Student Analytics" subtitle="Attendance and results of the students together, and the trend of each one. Counted from your own records.">
      {openId ? <OneStudent id={openId} onBack={() => setOpenId(null)} /> : <>
        <ErrorBanner message={error} />
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)} className={`${filterClass} max-w-full`}>
            <option value="">{data?.scope === "MY_CLASSES" ? "All my sections" : "All sections"}</option>
            {(data?.sections || []).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
          {data && <p className="text-sm text-slate-600">{data.scope === "ALL" ? "Every active student." : "Students of your own classes."}</p>}
        </div>
        <StatGrid isLoading={!data} stats={[{ label: "Active students", value: totals?.students }, { label: `Average CGPA out of ${data?.scale ?? 4}`, value: totals?.cgpa ?? "—" }, { label: "Average attendance", value: percent(totals?.attendance) }, { label: "High risk", value: totals?.riskKnown ? totals.highRisk : "—", color: totals?.highRisk ? "text-red-700" : "" }]} />
        {data && <p className="text-sm text-slate-600">{totals.withResults} of {totals.students} have a published result. {totals.riskOn ? `Risk is from Early Warning, last worked out ${dayLabel(totals.riskOn)}.` : "Risk appears after Early Warning was opened once."} {can("ai-analytics.read", "ai-analytics.view_all") && <Link href="/admin/ai-analytics/risk-score" className="text-blue-700 underline">Open Early Warning</Link>}</p>}
        {data && <div className="grid gap-6 lg:grid-cols-2">
          <div className={box}><ColumnChart title="Students at each CGPA" rows={data.spread.map((row) => ({ label: `${row.from}–${row.to}`, value: totals.withResults ? row.n : null }))} empty="No published results yet." /></div>
          <div className={box}><ColumnChart title="Attendance, week by week" rows={data.weeks.map((row) => ({ label: weekLabel(row.week), value: row.percent }))} most={100} unit="%" empty="No attendance in the last 12 weeks." /></div>
        </div>}
        {data?.bySection.length > 1 && <section className="rounded-xl border border-slate-200 bg-white">
          <h2 className="px-5 pt-5 font-semibold text-slate-800">Section by section</h2>
          <DataTable columns={["Section", "Students", "Average CGPA", "Attendance", "High risk"]} hasRows minWidth="min-w-[560px]">
            {data.bySection.map((row) => <tr key={row.id} className="border-b border-slate-100"><td className="px-4 py-2"><button onClick={() => setSection(row.id)} className={`${linkButton} text-left`}>{row.label}</button></td><td className="px-4 py-2">{row.students}</td><td className="px-4 py-2">{row.cgpa ?? "—"}</td><td className="px-4 py-2">{percent(row.attendance)}</td><td className="px-4 py-2">{totals.riskKnown ? row.highRisk : "—"}</td></tr>)}
          </DataTable>
        </section>}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto font-semibold text-slate-800">Students</h2>
            <input aria-label="Name or student ID" placeholder="Name or student ID" value={text} onChange={(e) => setText(e.target.value)} className={filterClass} />
            <select aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value)} className={filterClass}>{Object.entries(SORTS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}</select>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white">
            <DataTable columns={["Student", "Section", "CGPA", "Failed", "Attendance", "Risk"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} hasRows={rows.length > 0} emptyMessage="No students here." minWidth="min-w-[700px]">
              {rows.slice(0, most).map((row) => <tr key={row.id} className="border-b border-slate-100"><td className="px-4 py-2"><button onClick={() => { setOpenId(row.id); window.scrollTo({ top: 0 }); }} className={`${linkButton} text-left`}>{row.name}</button><span className="block text-xs text-slate-500">{row.studentNo}</span></td><td className="px-4 py-2 text-slate-600">{row.section}</td><td className="px-4 py-2">{row.cgpa ?? "—"}</td><td className="px-4 py-2">{row.failed || "—"}</td><td className="px-4 py-2">{percent(row.attendance)}</td><td className={`whitespace-nowrap px-4 py-2 ${row.risk ? RISK[row.risk][1] : "text-slate-500"}`}>{row.risk ? RISK[row.risk][0] : "—"}</td></tr>)}
            </DataTable>
          </div>
          {rows.length > most && <button onClick={() => setMost(most + 100)} className={linkButton}>Show more ({rows.length - most})</button>}
        </section>
      </>}
    </SystemShell>
  );
}
