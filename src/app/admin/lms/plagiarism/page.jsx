"use client";

import Link from "next/link";
import { classHref, dhakaTime, lmsApi } from "@/lib/lmsApi";
import { DataTable, ErrorBanner, NoAccess, SystemShell, linkButton, useData } from "@/components/erp/ui";

// Similarity checks, per assignment. The check compares students' answers with each other: shared
// five-word phrases (copying) and, through the AI, the same meaning in other words (rewording).
const STATUS = {
  NONE: ["Not checked", "bg-slate-100 text-slate-600"], PENDING: ["Checking...", "bg-violet-50 text-violet-800"],
  DONE: ["Checked", "bg-emerald-50 text-emerald-800"], FAILED: ["Check failed", "bg-red-50 text-red-700"],
};

export default function SimilarityPage() {
  const { data, error } = useData(lmsApi.overview);
  if (error && /permission/i.test(error)) return <NoAccess message={error} />;
  const rows = (data?.assignments || []).filter((a) => a.submissionType !== "PAPER" && a.status === "PUBLISHED");
  return (
    <SystemShell title="Similarity checks" subtitle="Find answers that share passages or say the same thing in other words." crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <ErrorBanner message={error} />
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
        <p className="font-semibold text-slate-800">How it works</p>
        <ul className="mt-1 list-disc space-y-1 pl-5">
          <li><b>Shared phrases:</b> the share of one answer’s five-word phrases that also appear in another. High numbers usually mean copied text.</li>
          <li><b>Same meaning:</b> the AI compares what answers say, to catch reworded copies. It runs on your own server; students’ work does not leave it.</li>
          <li>Typed answers, PDFs and Word files are compared. Photos of handwriting cannot be read.</li>
          <li>It compares students of the same assignment with each other, not with the internet. Similar is not always copied: read both before deciding.</li>
        </ul>
      </div>
      <DataTable columns={["Assignment", "Class", "Handed in", "Similarity", ""]} hasRows={rows.length > 0} isLoading={!data && !error} emptyMessage="No published online assignments yet." minWidth="min-w-[680px]">
        {rows.map((a) => {
          const [label, style] = STATUS[a.similarityStatus] || STATUS.NONE;
          return (
            <tr key={a.id} className="border-b border-slate-100">
              <td className="px-3 py-2 font-medium text-slate-900">{a.title}</td>
              <td className="px-3 py-2 text-slate-700">{a.classLabel}<span className="block text-xs text-slate-500">{a.section}</span></td>
              <td className="px-3 py-2 text-slate-700">{a.handedIn}</td>
              <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>{a.similarityCheckedAt && <span className="block text-xs text-slate-500">{dhakaTime(a.similarityCheckedAt)}</span>}</td>
              <td className="px-3 py-2"><Link href={classHref(a.classId, "assignments", `&assignment=${a.id}`)} className={linkButton}>{a.similarityStatus === "DONE" ? "See results" : "Open to check"}</Link></td>
            </tr>
          );
        })}
      </DataTable>
    </SystemShell>
  );
}
