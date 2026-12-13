"use client";

import Link from "next/link";
import { classHref, dhakaTime, lmsApi } from "@/lib/lmsApi";
import { DataTable, ErrorBanner, NoAccess, SystemShell, linkButton, useData } from "@/components/erp/ui";

// Work waiting for a teacher, across classes: handed-in assignments not yet marked, and quiz
// attempts with short answers to mark. Multiple-choice and true/false answers mark themselves.
export default function ToMark() {
  const { data, error } = useData(lmsApi.overview);
  if (error && /permission/i.test(error)) return <NoAccess message={error} />;
  const work = (data?.assignments || []).filter((a) => a.handedIn > a.graded);
  const quizzes = (data?.quizzes || []).filter((q) => q.toMark > 0);
  const marked = (data?.assignments || []).filter((a) => a.graded > a.returned);
  return (
    <SystemShell title="To mark" subtitle="Everything waiting for you to mark or return, across your classes." crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <ErrorBanner message={error} />
      <section className="space-y-2">
        <h2 className="font-semibold text-slate-800">Assignments</h2>
        <DataTable columns={["Assignment", "Class", "Due", "Waiting"]} hasRows={work.length > 0} isLoading={!data && !error} emptyMessage="No handed-in work is waiting. 🎉" minWidth="min-w-[600px]">
          {work.map((a) => (
            <tr key={a.id} className="border-b border-slate-100">
              <td className="px-3 py-2"><Link href={classHref(a.classId, "assignments", `&assignment=${a.id}`)} className={linkButton}>{a.title}</Link></td>
              <td className="px-3 py-2 text-slate-700">{a.classLabel}<span className="block text-xs text-slate-500">{a.section}</span></td>
              <td className="px-3 py-2 text-slate-700">{dhakaTime(a.dueAt)}</td>
              <td className="px-3 py-2"><span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-800">{a.handedIn - a.graded} to mark</span></td>
            </tr>
          ))}
        </DataTable>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold text-slate-800">Quiz short answers</h2>
        <DataTable columns={["Quiz", "Class", "Closes", "Waiting"]} hasRows={quizzes.length > 0} isLoading={!data && !error} emptyMessage="No quiz answers are waiting." minWidth="min-w-[600px]">
          {quizzes.map((q) => (
            <tr key={q.id} className="border-b border-slate-100">
              <td className="px-3 py-2"><Link href={classHref(q.classId, "quizzes")} className={linkButton}>{q.title}</Link></td>
              <td className="px-3 py-2 text-slate-700">{q.classLabel}</td>
              <td className="px-3 py-2 text-slate-700">{dhakaTime(q.closesAt)}</td>
              <td className="px-3 py-2"><span className="rounded-full bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-800">{q.toMark} attempt(s)</span></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {marked.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-slate-800">Marked but not returned</h2>
          <p className="text-sm text-slate-600">Students do not see these marks until you return them.</p>
          <ul className="space-y-1 text-sm">
            {marked.map((a) => <li key={a.id}><Link href={classHref(a.classId, "assignments", `&assignment=${a.id}`)} className={linkButton}>{a.title}</Link> <span className="text-slate-500">· {a.classLabel} · {a.graded - a.returned} to return</span></li>)}
          </ul>
        </section>
      )}
    </SystemShell>
  );
}
