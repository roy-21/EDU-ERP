"use client";

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import { analyticsApi } from "@/lib/analyticsApi";
import { analyticsCrumbs, noRight, percent } from "@/components/erp/AnalyticsParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, linkButton, useData } from "@/components/erp/ui";

const KIND = { QUIZ: "Quiz questions", RUBRIC: "Assignment rubric", EXAM: "Whole exam" };

export default function LearningGaps() {
  const params = useSearchParams();
  const [chosen, setChosen] = useState(params.get("class") || "");
  const [open, setOpen] = useState("");
  const load = useCallback(() => analyticsApi.gaps(chosen), [chosen]);
  const { data, error, isLoading, reload } = useData(load);
  if (noRight(error)) return <NoAccess message={error} />;
  const klass = data?.classes.find((item) => item.id === chosen);
  return (
    <SystemShell title="Learning Gaps" subtitle="What a class has not understood yet, from quiz questions by topic, assignment rubrics and exams." crumbs={analyticsCrumbs}>
      <ErrorBanner message={error} />
      <DataTable columns={["Course", "Section", "Teacher", "Topics measured", "Under half", "Weakest topic"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} emptyMessage="No class of yours this session." hasRows={Boolean(data?.classes.length)} minWidth="min-w-[820px]">
        {data?.classes.map((item) => <tr key={item.id} className={`border-b border-slate-100 ${item.id === chosen ? "bg-blue-50" : ""}`}><td className="px-4 py-3"><button aria-pressed={item.id === chosen} onClick={() => { setChosen(item.id === chosen ? "" : item.id); setOpen(""); }} className={`${linkButton} text-left`}>{item.course}</button></td><td className="px-4 py-3 text-slate-600">{item.section}</td><td className="px-4 py-3 text-slate-600">{item.teacher}</td><td className="px-4 py-3">{item.topics || (item.exams ? "Only whole exams" : "None yet")}</td><td className={`px-4 py-3 ${item.weakTopics ? "font-medium text-red-700" : "text-slate-600"}`}>{item.topics ? item.weakTopics : "—"}</td><td className="px-4 py-3 text-slate-600">{item.weakest ? `${item.weakest.topic} (${item.weakest.average}%)` : "—"}</td></tr>)}
      </DataTable>
      {klass && data?.topics && <section aria-label="Topics" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-800">{klass.course}, {klass.section}</h2>
        {!data.topics.length && <p className="text-sm text-slate-600">Nothing is marked in this class yet. Give the questions of a quiz a topic, and the topics show up here once students have taken it.</p>}
        <ul className="space-y-3">{data.topics.map((item) => { const key = `${item.kind}:${item.topic}`; return (
          <li key={key} className="text-sm">
            <div className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,16rem)_1fr_9rem]"><span className="min-w-0"><span className="block truncate font-medium text-slate-800" title={item.topic}>{item.topic}</span><span className="text-xs text-slate-500">{KIND[item.kind]}, {item.students} student{item.students === 1 ? "" : "s"}</span></span>
              <span className="flex items-center gap-2"><span className="h-3 min-w-0.5 rounded-r bg-blue-600" style={{ width: `calc((100% - 4rem) * ${item.average / 100})` }} /><span className="text-slate-800">{item.average}%</span></span>
              {item.weak.length ? <button aria-expanded={open === key} onClick={() => setOpen(open === key ? "" : key)} className={`${linkButton} text-left`}>{item.weak.length} under half</button> : <span className="text-slate-500">All over half</span>}</div>
            {open === key && <p className="mt-2 rounded-lg bg-slate-50 p-3 text-slate-700">{item.weak.map((row) => `${row.name} (${percent(row.percent)})`).join(", ")}</p>}
          </li>); })}</ul>
        <p className="text-sm text-slate-600">A quiz taken more than once counts with its newest attempt. Students who were absent from an exam are left out.</p>
      </section>}
    </SystemShell>
  );
}
