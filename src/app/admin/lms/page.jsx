"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { classHref, dhakaTime, lmsApi } from "@/lib/lmsApi";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, linkButton, useData } from "@/components/erp/ui";

// Module 7's home: the person's classes, work waiting to be marked, and what is due.
const TOOLS = [
  { href: "/admin/lms/submissions", icon: "📥", title: "To mark", text: "Handed-in work and quiz answers waiting for you, across classes." },
  { href: "/admin/lms/assignments", icon: "📝", title: "All assignments", text: "Every assignment of your classes, with who handed in." },
  { href: "/admin/lms/mcq", icon: "📊", title: "Question bank", text: "Questions per course: multiple choice, true/false, short answer." },
  { href: "/admin/lms/ai-quiz", icon: "🤖", title: "AI question writer", text: "The AI writes questions from a lesson; teachers approve them." },
  { href: "/admin/lms/rubric", icon: "📏", title: "Rubrics", text: "Mark by criteria and levels; the marks follow." },
  { href: "/admin/lms/plagiarism", icon: "🔍", title: "Similarity checks", text: "Find answers that share phrases or say the same thing." },
  { href: "/admin/lms/auto-grading", icon: "⚡", title: "Automatic marking", text: "What is marked by itself, and what waits for a teacher." },
  { href: "/admin/lms/coding", icon: "💻", title: "Coding tasks", text: "Planned: needs a safe place to run students' code." },
];

export default function LmsHome() {
  const { data: classes, error: classError } = useData(lmsApi.classes);
  const load = useCallback(() => lmsApi.overview(), []);
  const { data, error } = useData(load);
  const [now] = useState(() => Date.now());
  if ((classError || error) && /permission/i.test(classError || error)) return <NoAccess message={classError || error} />;
  const assignments = data?.assignments || [];
  const quizzes = data?.quizzes || [];
  const toMark = assignments.reduce((sum, a) => sum + (a.handedIn - a.graded), 0) + quizzes.reduce((sum, q) => sum + q.toMark, 0);
  const dueSoon = assignments.filter((a) => a.status === "PUBLISHED" && new Date(a.dueAt).getTime() > now && new Date(a.dueAt).getTime() < now + 7 * 86_400_000);
  const stats = [
    { label: "My classes", value: classes ? classes.length : "—" },
    { label: "Assignments", value: assignments.length },
    { label: "Due in 7 days", value: dueSoon.length, color: "text-amber-700" },
    { label: "Waiting to be marked", value: toMark, color: toMark ? "text-violet-700" : "text-slate-800" },
    { label: "Quizzes", value: quizzes.length },
  ];
  return (
    <SystemShell title="Assignment & LMS" subtitle="Set work, run timed quizzes, mark with rubrics and AI help, and send the marks to exam results.">
      <ErrorBanner message={classError || error} />
      <StatGrid stats={stats} isLoading={!data} />

      <section className="space-y-2">
        <h2 className="font-semibold text-slate-800">Classes</h2>
        {classes && classes.length === 0 && (
          <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
            You have no classes yet. A class is a course taught to a section by a teacher; they are set up in Academics → Classes. Teachers see their own classes here; heads with “see every class” permission see all.
          </p>
        )}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(classes || []).map((c) => (
            <Link key={c.id} href={classHref(c.id)} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-300">
              <p className="font-semibold text-slate-900">{c.label}</p>
              <p className="text-xs text-slate-500">{c.section}{c.teacher ? ` · ${c.teacher}` : ""}</p>
              <p className="mt-2 text-sm text-slate-700">{c.assignments} assignment(s) · {c.quizzes} quiz(zes){c.canManage ? "" : " · view only"}</p>
            </Link>
          ))}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-slate-800">Due soon</h2>
        <DataTable columns={["Assignment", "Class", "Due", "Handed in"]} hasRows={dueSoon.length > 0} isLoading={!data && !error} emptyMessage="Nothing is due in the next 7 days." minWidth="min-w-[600px]">
          {dueSoon.map((a) => (
            <tr key={a.id} className="border-b border-slate-100">
              <td className="px-3 py-2"><Link href={classHref(a.classId, "assignments", `&assignment=${a.id}`)} className={linkButton}>{a.title}</Link></td>
              <td className="px-3 py-2 text-slate-700">{a.classLabel}<span className="block text-xs text-slate-500">{a.section}</span></td>
              <td className="px-3 py-2 text-slate-700">{dhakaTime(a.dueAt)}</td>
              <td className="px-3 py-2 text-slate-700">{a.handedIn} / {a.students}</td>
            </tr>
          ))}
        </DataTable>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-slate-800">Tools</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {TOOLS.map((t) => (
            <Link key={t.href} href={t.href} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-300">
              <p className="font-semibold text-slate-900">{t.icon} {t.title}</p>
              <p className="mt-1 text-sm text-slate-600">{t.text}</p>
            </Link>
          ))}
        </div>
      </section>
    </SystemShell>
  );
}
