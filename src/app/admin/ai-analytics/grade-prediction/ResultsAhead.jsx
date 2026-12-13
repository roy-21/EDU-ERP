"use client";

import { useCallback, useState } from "react";
import { useSearchParams } from "next/navigation";
import { analyticsApi } from "@/lib/analyticsApi";
import { Outlook, RangeBar, analyticsCrumbs, noRight, percent } from "@/components/erp/AnalyticsParts";
import { DataTable, NoAccess, SystemShell, linkButton, useData } from "@/components/erp/ui";

function Method({ method, passMark }) {
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700"><summary className="cursor-pointer font-semibold text-slate-800">How it is worked out, and how far to trust it</summary>
      <div className="mt-3 space-y-2">
        <p>Marks already given are certain. Only the exams still to come are forecast; the two are added by weight. The bar shows the range, the dot the expected result, the thin line the pass mark ({passMark}%).</p>
        {method.kind === "TRAINED"
          ? <p>The forecast has learned from {method.trainedOn} points in finished courses of {method.students} students here: marks so far, earlier results, attendance and how the course usually ends. Tested on students it had not seen, it was off by {method.modelError} points on the part still to come (the simple rule by {method.ruleError}).</p>
          : <p>The part still to come is taken from a simple rule: the marks so far in this course, pulled towards the student&apos;s average in earlier courses. {method.isTested ? `Tried on ${method.trainedOn} points in finished courses here, it was off by ${method.ruleError} points on that part.` : "There are too few finished results here to test it yet, so the range is wide."} {method.trainedOn < method.needed ? `From ${method.needed} such points the system tries to learn from your own results, and does so only if that is more exact.` : method.modelError !== null ? `Learning from your own results was tried and was no better (${method.modelError} points), so the rule stays.` : ""}</p>}
        <p>This is a reason to help a student, never a mark. Do not tell a student that they will fail.</p>
      </div>
    </details>
  );
}

export default function ResultsAhead() {
  const params = useSearchParams();
  const [chosen, setChosen] = useState(params.get("class") || "");
  const load = useCallback(() => analyticsApi.results(chosen), [chosen]);
  const { data, error, isLoading, reload } = useData(load);
  if (noRight(error)) return <NoAccess message={error} />;
  const klass = data?.classes.find((item) => item.id === chosen);
  return (
    <SystemShell title="Results Ahead" subtitle="The result each student can expect in the courses running now, from marks so far and earlier results." crumbs={analyticsCrumbs}>
      {data && <Method method={data.method} passMark={data.passMark} />}
      <DataTable columns={["Course", "Section", "Teacher", "Marked so far", "Expected average", "Likely to fail", "May fail"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} emptyMessage="No course is running whose results are still open." hasRows={Boolean(data?.classes.length)} minWidth="min-w-[860px]">
        {data?.classes.map((item) => <tr key={item.id} className={`border-b border-slate-100 ${item.id === chosen ? "bg-blue-50" : ""}`}><td className="px-4 py-3"><button aria-pressed={item.id === chosen} onClick={() => setChosen(item.id === chosen ? "" : item.id)} className={`${linkButton} text-left`}>{item.course}</button></td><td className="px-4 py-3 text-slate-600">{item.section}</td><td className="px-4 py-3 text-slate-600">{item.teacher}</td><td className="px-4 py-3">{item.marked}%</td><td className="px-4 py-3">{percent(item.expected)}</td><td className={`px-4 py-3 ${item.likelyFail ? "font-medium text-red-700" : "text-slate-600"}`}>{item.likelyFail}</td><td className="px-4 py-3 text-slate-600">{item.mayFail}</td></tr>)}
      </DataTable>
      {klass && data?.students && <section aria-label="Students" className="rounded-xl border border-slate-200 bg-white"><h2 className="p-5 pb-3 font-semibold text-slate-800">{klass.course}, {klass.section}</h2>
        <DataTable columns={["Student", "Marks so far", "Earlier average", "Attendance", "Expected result", "Outlook"]} hasRows={Boolean(data.students.length)} emptyMessage="No student in this section." minWidth="min-w-[880px]">
          {data.students.map((row) => <tr key={row.id} className="border-b border-slate-100"><td className="px-4 py-2 font-medium text-slate-800">{row.name} <span className="font-normal text-slate-500">{row.studentNo}</span></td><td className="px-4 py-2">{row.soFar === null ? "—" : <>{row.soFar}% <span className="text-slate-500">({row.share}% of the course marked)</span></>}</td><td className="px-4 py-2">{percent(row.before)}</td><td className="px-4 py-2">{percent(row.attendance)}</td><td className="px-4 py-2"><RangeBar low={row.low} high={row.high} value={row.expected} line={data.passMark} /></td><td className="px-4 py-2"><Outlook value={row.outlook} /></td></tr>)}
        </DataTable></section>}
    </SystemShell>
  );
}
