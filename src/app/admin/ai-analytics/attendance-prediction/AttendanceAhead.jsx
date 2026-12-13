"use client";

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import { analyticsApi } from "@/lib/analyticsApi";
import { dayLabel } from "@/components/erp/ExamParts";
import { Outlook, RangeBar, analyticsCrumbs, noRight, percent } from "@/components/erp/AnalyticsParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, inputClass, linkButton, useData } from "@/components/erp/ui";

function Section({ id, forecast }) {
  const [minimum, setMinimum] = useState("75");
  const line = Number(minimum) >= 1 && Number(minimum) <= 100 ? Number(minimum) : 75;
  const load = useCallback(() => new Promise((resolve) => setTimeout(resolve, 250)).then(() => analyticsApi.section(id, line)), [id, line]);
  const { data, error } = useData(load);
  return (
    <section aria-label="Section" className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-end justify-between gap-3"><h2 className="font-semibold text-slate-800">{data?.label || forecast?.label || "Section"}</h2><label className="text-sm font-medium text-slate-700">Attendance a student needs (%)<input id="at-minimum" type="number" min={1} max={100} value={minimum} onChange={(e) => setMinimum(e.target.value)} className={`${inputClass} !w-28`} /></label></div>
      <ErrorBanner message={error} />
      {forecast?.enough && <div><h3 className="text-sm font-medium text-slate-700">The next {forecast.days.length} class days</h3>
        <ul className="mt-3 grid gap-x-8 gap-y-2 md:grid-cols-2">{forecast.days.map((day) => <li key={day.on} className="flex items-center gap-3 text-sm text-slate-700"><span className="w-24 whitespace-nowrap">{dayLabel(day.on).replace(/ \d{4}$/, "")}</span><span className="flex-1"><RangeBar low={day.low} high={day.high} value={day.expected} /></span></li>)}</ul>
        <p className="mt-3 text-sm text-slate-600">Tried on this section&apos;s last {forecast.trials} class days, the forecast was off by {forecast.error} points on average. {forecast.usesWeekday ? "Some weekdays differ here, so that is counted." : "The weekday makes no clear difference here."}</p></div>}
      {data && <>
        <p className="text-sm text-slate-600">About {data.classesLeft} more {data.classesLeft === 1 ? "class" : "classes"} until {dayLabel(data.endsOn)}, at the pace of the last four weeks. &ldquo;At the end&rdquo; is where the student lands if the last ten classes go on like that.</p>
        <DataTable columns={["Student", "Now", "Last 10 classes", "At the end", "Must still attend", "Outlook"]} hasRows={Boolean(data.students.length)} emptyMessage="No student in this section." minWidth="min-w-[760px]">
          {data.students.map((row) => <tr key={row.id} className="border-b border-slate-100"><td className="px-4 py-2 font-medium text-slate-800">{row.name} <span className="font-normal text-slate-500">{row.studentNo}</span></td><td className="px-4 py-2">{percent(row.now)}</td><td className="px-4 py-2">{percent(row.recent)}</td><td className="px-4 py-2">{percent(row.atEnd)}</td><td className="px-4 py-2">{row.needed === null ? "—" : row.needed > data.classesLeft ? "More than are left" : `${row.needed} of ${data.classesLeft}`}</td><td className="px-4 py-2"><Outlook value={row.outlook} /></td></tr>)}
        </DataTable></>}
    </section>
  );
}

export default function AttendanceAhead() {
  const params = useSearchParams();
  const { data, error, isLoading, reload } = useData(analyticsApi.attendance);
  const [chosen, setChosen] = useState(params.get("section") || "");
  if (noRight(error)) return <NoAccess message={error} />;
  const rows = data ? [...(data.all ? [{ ...data.all, label: "All sections together" }] : []), ...data.sections] : [];
  return (
    <SystemShell title="Attendance Ahead" subtitle="What attendance will be on the next class days, worked out from each section's own past." crumbs={analyticsCrumbs}>
      <DataTable columns={["Section", "Last 10 class days", "The 10 before", "Expected next", "Change"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} emptyMessage="No section of yours has a class this session." hasRows={Boolean(rows.length)} minWidth="min-w-[780px]">
        {rows.map((row) => { const change = row.enough && row.before !== null ? Math.round((row.now - row.before) * 10) / 10 : null; return (
          <tr key={row.id} className="border-b border-slate-100"><td className="px-4 py-3">{row.id === "ALL" ? <span className="font-medium text-slate-800">{row.label}</span> : <button aria-expanded={chosen === row.id} onClick={() => setChosen(chosen === row.id ? "" : row.id)} className={`${linkButton} text-left`}>{row.label}</button>}</td>
            {row.enough ? <><td className="px-4 py-3">{percent(row.now)}</td><td className="px-4 py-3">{percent(row.before)}</td><td className="px-4 py-3"><RangeBar low={Math.max(0, row.expected - row.margin)} high={Math.min(100, row.expected + row.margin)} value={row.expected} /></td><td className={`whitespace-nowrap px-4 py-3 ${change !== null && change <= -5 ? "font-medium text-red-700" : "text-slate-600"}`}>{change === null ? "—" : change > 0 ? `▲ ${change} points` : change < 0 ? `▼ ${-change} points` : "No change"}</td></> : <td colSpan={4} className="px-4 py-3 text-slate-500">{row.classDays ? `${row.classDays} class days so far. A forecast needs 15.` : "Attendance has not been taken yet."}</td>}</tr>); })}
      </DataTable>
      {chosen && <Section key={chosen} id={chosen} forecast={data?.sections.find((row) => row.id === chosen)} />}
    </SystemShell>
  );
}
