"use client";

import { useState } from "react";
import Link from "next/link";
import { analyticsApi } from "@/lib/analyticsApi";
import { useMe } from "@/lib/useMe";
import AdviceList from "@/components/erp/Advice";
import { noRight } from "@/components/erp/AnalyticsParts";
import { ErrorBanner, NoAccess, SystemShell, linkButton, useData } from "@/components/erp/ui";

const PAGES = [
  ["risk-score", "Early warning", "Students who may be slipping away, and why."],
  ["attendance-prediction", "Attendance ahead", "Where each section is heading, and who will miss the line."],
  ["grade-prediction", "Results ahead", "The result each student can expect, with its range."],
  ["learning-gap", "Learning gaps", "Topics a class has not understood yet."],
  ["natural-language-query", "Ask a question", "Ask about your data in Bangla or English.", "reports.read"],
  ["teacher-analytics", "Teachers", "Load, attendance and results of their classes.", "ai-analytics.view_all"],
  ["department-analytics", "Departments", "Departments side by side.", "ai-analytics.view_all"],
  ["university-analytics", "Whole institution", "How the years and months compare.", "ai-analytics.view_all"],
];

export default function AnalyticsPage() {
  const { can, isReady } = useMe();
  const { data: loaded, error, isLoading } = useData(analyticsApi.advice);
  const [fresh, setFresh] = useState(null);
  if ((isReady && !can("ai-analytics.read") && !can("ai-analytics.view_all")) || noRight(error)) return <NoAccess message={error || undefined} />;
  const data = fresh || loaded, open = data?.advice.filter((item) => !item.mark) || [];
  return (
    <SystemShell title="AI Analytics" subtitle="What your own records say about what comes next, and what to do about it.">
      <ErrorBanner message={error} />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {PAGES.filter(([, , , needs]) => !needs || can(needs)).map(([path, title, about]) => <li key={path}><Link href={`/admin/ai-analytics/${path}`} className="block h-full rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-400"><span className="font-semibold text-slate-800">{title}</span><span className="mt-1 block text-sm text-slate-600">{about}</span></Link></li>)}
      </ul>
      <section className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-800">What to do next{open.length ? ` (${open.length})` : ""}</h2><Link href="/admin/ai-analytics/recommendation" className={linkButton}>All advice and its rules</Link></div>
        {isLoading && !data ? <p role="status" className="text-sm text-slate-600">Reading the records…</p> : data && <AdviceList items={open.slice(0, 5)} onChanged={setFresh} empty="Nothing needs doing: no rule found anything in the records." />}
      </section>
    </SystemShell>
  );
}
