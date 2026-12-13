"use client";

import Link from "next/link";
import { SystemShell, linkButton } from "@/components/erp/ui";

// Coding tasks are planned, not built: running students' code needs an isolated sandbox.
export default function CodingTasks() {
  return (
    <SystemShell title="Coding tasks" subtitle="Planned" crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="text-base font-semibold">💻 Coding tasks with automatic test cases are planned.</p>
        <p>Running a student’s program means running code nobody has checked. To do that safely it must run in a locked-down sandbox (for example Judge0, or isolated containers with no network and strict time and memory limits), apart from the server that holds students’ records. Until that sandbox is set up, this feature stays off.</p>
        <p className="font-medium">What is planned:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Tasks in C, C++, Java, Python and JavaScript, with sample and hidden test cases.</li>
          <li>Marks from the share of test cases passed, within time and memory limits.</li>
          <li>The similarity check for code, and AI feedback drafts on code quality.</li>
        </ul>
        <p>For now, set programming work as an ordinary assignment: students hand in their code as a file or typed text, and the similarity check and AI feedback drafts work on it.</p>
      </div>
      <Link href="/admin/lms" className={linkButton}>← Assignment & LMS</Link>
    </SystemShell>
  );
}
