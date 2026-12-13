"use client";

import Link from "next/link";
import { useState } from "react";
import { classHref, dhakaTime, lmsApi } from "@/lib/lmsApi";
import { DataTable, ErrorBanner, NoAccess, SystemShell, inputClass, linkButton, useData } from "@/components/erp/ui";

// Every assignment of the classes this person can see. New ones are set from a class's page.
const STATE = (a) => {
  if (a.status === "DRAFT") return ["Draft", "bg-slate-100 text-slate-700"];
  if (new Date(a.dueAt) > new Date()) return ["Open", "bg-emerald-50 text-emerald-800"];
  if (a.handedIn > a.graded) return ["To mark", "bg-violet-50 text-violet-800"];
  return ["Past due", "bg-slate-100 text-slate-600"];
};

export default function AllAssignments() {
  const { data, error } = useData(lmsApi.overview);
  const [search, setSearch] = useState("");
  const [show, setShow] = useState("");
  if (error && /permission/i.test(error)) return <NoAccess message={error} />;
  const rows = (data?.assignments || []).filter((a) => {
    const text = `${a.title} ${a.classLabel} ${a.section}`.toLowerCase();
    return (!search || text.includes(search.toLowerCase())) && (!show || STATE(a)[0] === show);
  });
  return (
    <SystemShell title="All assignments" subtitle="Every assignment of your classes. To set a new one, open its class." crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <ErrorBanner message={error} />
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search" placeholder="Search title or class" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} w-64`} />
        <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)} className={`${inputClass} w-44`}>
          <option value="">All</option><option>Open</option><option>To mark</option><option>Past due</option><option>Draft</option>
        </select>
        <Link href="/admin/lms" className={`${linkButton} self-center`}>Set a new assignment: choose a class →</Link>
      </div>
      <DataTable columns={["Assignment", "Class", "Due", "Handed in", "Marked", ""]} hasRows={rows.length > 0} isLoading={!data && !error} emptyMessage="No assignments." minWidth="min-w-[760px]">
        {rows.map((a) => {
          const [label, style] = STATE(a);
          return (
            <tr key={a.id} className="border-b border-slate-100">
              <td className="px-3 py-2"><Link href={classHref(a.classId, "assignments", `&assignment=${a.id}`)} className={linkButton}>{a.title}</Link><span className="block text-xs text-slate-500">{a.maxMarks} marks</span></td>
              <td className="px-3 py-2 text-slate-700">{a.classLabel}<span className="block text-xs text-slate-500">{a.section}</span></td>
              <td className="px-3 py-2 text-slate-700">{dhakaTime(a.dueAt)}</td>
              <td className="px-3 py-2 text-slate-700">{a.handedIn} / {a.students}{a.late ? <span className="block text-xs text-amber-700">{a.late} late</span> : null}</td>
              <td className="px-3 py-2 text-slate-700">{a.graded}</td>
              <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span></td>
            </tr>
          );
        })}
      </DataTable>
    </SystemShell>
  );
}
