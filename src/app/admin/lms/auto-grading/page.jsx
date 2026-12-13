"use client";

import Link from "next/link";
import { SystemShell, linkButton } from "@/components/erp/ui";

// What marks itself and what waits for a teacher. Nothing here to set up: it is how the module works.
const ROWS = [
  ["Multiple choice and true/false in quizzes", "Marked the moment the student hands in (or when time runs out).", "Automatic"],
  ["Short answers in quizzes", "Wait in “To mark”, with the model answer beside the student's.", "Teacher"],
  ["Late penalty", "Taken off automatically by the days late and the assignment's rule; the teacher may waive it.", "Automatic"],
  ["Rubric marking", "The teacher picks a level per criterion; the marks are worked out and scaled to full marks.", "Teacher + automatic"],
  ["Feedback drafts", "On request, the AI reads the work and drafts marks and feedback. Only the teacher sees it, and decides.", "AI draft, teacher decides"],
  ["Best of several quiz attempts", "The best marked attempt counts in the gradebook.", "Automatic"],
  ["Exam marks", "From the gradebook, chosen work is scaled and written to an exam's marks sheet, after a preview.", "Teacher"],
];

export default function AutoMarking() {
  return (
    <SystemShell title="Automatic marking" subtitle="What marks itself, and what always waits for a teacher." crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead><tr className="border-b border-slate-200 text-slate-500"><th className="px-4 py-2">What</th><th className="px-4 py-2">How</th><th className="px-4 py-2">Who</th></tr></thead>
          <tbody>
            {ROWS.map(([what, how, who]) => (
              <tr key={what} className="border-b border-slate-100 align-top"><td className="px-4 py-2 font-medium text-slate-900">{what}</td><td className="px-4 py-2 text-slate-700">{how}</td><td className="px-4 py-2 text-slate-700">{who}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-sm text-slate-600">The AI never gives a mark on its own: every mark a student sees was set or accepted by a teacher. See <Link href="/admin/lms/submissions" className={linkButton}>what is waiting to be marked</Link>.</p>
    </SystemShell>
  );
}
