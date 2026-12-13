"use client";

import { useCallback } from "react";
import Link from "next/link";
import { studentAnalyticsApi } from "@/lib/peopleApi";
import { useMe } from "@/lib/useMe";
import { percent } from "@/components/erp/AnalyticsParts";
import ColumnChart from "@/components/erp/ColumnChart";
import { dayLabel } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, StatGrid, secondaryButton, useData } from "@/components/erp/ui";

const monthLabel = (value) => new Date(`${value}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" });
const shortDay = (value) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const KIND = { QUIZ: "Quiz questions", RUBRIC: "Marked work", EXAM: "Exam" };
const box = "min-w-0 rounded-xl border border-slate-200 bg-white p-5";

export default function OneStudent({ id, onBack }) {
  const { can } = useMe();
  const load = useCallback(() => studentAnalyticsApi.one(id), [id]);
  const { data, error } = useData(load);
  return (
    <div className="space-y-6">
      <button onClick={onBack} className={secondaryButton}>← All students</button>
      <ErrorBanner message={error} />
      {!data && !error && <p role="status" className="text-sm text-slate-600">Loading…</p>}
      {data && <>
        <div>
          <h2 className="text-xl font-bold text-slate-800">{data.student.name}</h2>
          <p className="text-sm text-slate-600">{data.student.studentNo} · {data.student.section} · {data.student.department}</p>
        </div>
        <StatGrid stats={[{ label: `CGPA out of ${data.scale}`, value: data.cgpa ?? "—" }, { label: "Attendance, all classes", value: percent(data.attendance) }, { label: "Credits with results", value: data.credits }, { label: "Courses failed", value: data.failed, color: data.failed ? "text-red-700" : "" }]} />
        <div className="grid gap-6 lg:grid-cols-2">
          <div className={box}><ColumnChart title="Attendance, month by month" rows={data.months.map((row) => ({ label: monthLabel(row.month), value: row.percent }))} most={100} unit="%" empty="No attendance in the last year." /></div>
          <div className={box}><ColumnChart title="GPA, term by term" rows={data.terms.map((row) => ({ label: row.label, value: row.gpa }))} most={data.scale} empty="No published results yet." /></div>
          <div className={box}>
            <ColumnChart title="Early Warning score, latest days" rows={data.risk.slice(-12).map((row) => ({ label: shortDay(row.on), value: row.score }))} most={100} empty="No score yet. Open Early Warning once to work the scores out." />
            {data.risk.length > 0 && <p className="mt-3 text-sm text-slate-600">A higher score means more to worry about. Latest: {data.risk.at(-1).level.replaceAll("_", " ").toLowerCase()}, {dayLabel(data.risk.at(-1).on)}.</p>}
          </div>
          <div className={box}>
            <h3 className="font-semibold text-slate-800">Not understood yet, this section&apos;s courses</h3>
            {data.weak.length ? (
              <ul className="mt-3 space-y-2 text-sm">
                {data.weak.map((row, index) => <li key={index} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-2"><span className="text-slate-800">{row.topic}<span className="block text-xs text-slate-500">{row.course} · {KIND[row.kind]}</span></span><span className="whitespace-nowrap text-slate-700">{row.percent}% <span className="text-slate-500">(class {row.classAverage}%)</span></span></li>)}
              </ul>
            ) : <p className="mt-3 text-sm text-slate-500">Nothing under 50% in what has been marked.</p>}
          </div>
        </div>
        <section className="rounded-xl border border-slate-200 bg-white">
          <h3 className="px-5 pt-5 font-semibold text-slate-800">Published results</h3>
          <DataTable columns={["Course", "Term", "Marks", "Grade", "Result"]} hasRows={data.courses.length > 0} emptyMessage="No published results yet." minWidth="min-w-[600px]">
            {data.courses.map((row) => <tr key={`${row.code}-${row.session}-${row.term}`} className="border-b border-slate-100"><td className="px-4 py-2 font-medium text-slate-800">{row.code} {row.title}</td><td className="px-4 py-2 text-slate-600">{row.term}, {row.session}</td><td className="px-4 py-2">{row.percent}%</td><td className="px-4 py-2">{row.letter}</td><td className={`px-4 py-2 ${row.passed ? "text-slate-700" : "font-medium text-red-700"}`}>{row.passed ? "Passed" : "Failed"}</td></tr>)}
          </DataTable>
        </section>
        {can("ai-analytics.read", "ai-analytics.view_all") && <p className="text-sm text-slate-600">What may come next: <Link href="/admin/ai-analytics/grade-prediction" className="text-blue-700 underline">expected results</Link> and <Link href="/admin/ai-analytics/attendance-prediction" className="text-blue-700 underline">attendance ahead</Link>.</p>}
      </>}
    </div>
  );
}
