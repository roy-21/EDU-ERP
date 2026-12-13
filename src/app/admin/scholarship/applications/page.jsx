"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { scholarshipApi } from "@/lib/scholarshipApi";
import { useMe } from "@/lib/useMe";
import { RuleList, ScholarshipBadge, scholarshipCrumbs } from "@/components/erp/ScholarshipParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, filterClass, linkButton, money, useData } from "@/components/erp/ui";
import { showDate } from "@/lib/dates";

export default function ScholarshipApplicationsPage() {
  const { can, isReady } = useMe();
  const { data: programs } = useData(scholarshipApi.programs);
  const [filters, setFilters] = useState({ programId: "", status: "PENDING", search: "" });
  const load = useCallback(() => scholarshipApi.applications(filters), [filters]);
  const { data, error, isLoading } = useData(load);
  if (isReady && !can("scholarship.read")) return <NoAccess />;
  const set = (key) => (e) => setFilters((previous) => ({ ...previous, [key]: e.target.value }));
  return (
    <SystemShell title="Scholarship applications" subtitle="Sent by students and guardians from the portal. Open one to sign or decide it." crumbs={scholarshipCrumbs}>
      <ErrorBanner message={error} />
      <div className="flex flex-wrap gap-3">
        <select aria-label="Scholarship" value={filters.programId} onChange={set("programId")} className={filterClass}><option value="">Every scholarship</option>{(programs || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        <select aria-label="State" value={filters.status} onChange={set("status")} className={filterClass}><option value="">Every state</option><option value="PENDING">Waiting</option><option value="COMPLETED">Awarded</option><option value="APPROVED">Approved, not awarded yet</option><option value="REJECTED">Rejected</option><option value="CANCELLED">Withdrawn</option></select>
        <input aria-label="Find" placeholder="Name, student no. or reference" value={filters.search} onChange={set("search")} className={filterClass} />
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Application", "Student", "Family income", "Rules when applying", "State", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="No application here." minWidth="min-w-[900px]">
          {(data || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.programName}</p><p className="text-xs text-slate-500">{item.referenceNo}, {showDate(item.createdAt)}{item.hasDocument ? ", with a document" : ""}</p></td>
              <td className="px-4 py-3 text-slate-700">{item.studentName}<span className="block text-xs text-slate-500">{item.studentNo}</span></td>
              <td className="px-4 py-3 text-slate-700">{item.income === null ? "-" : money(item.income)}</td>
              <td className="px-4 py-3">{item.rules.length ? <RuleList rules={item.rules} /> : <span className="text-xs text-slate-500">A free request, without rules</span>}</td>
              <td className="px-4 py-3"><ScholarshipBadge status={item.status} /><span className="mt-1 block text-xs text-slate-500">{item.status === "PENDING" ? item.step && `With: ${item.step}` : item.awarded ? money(item.awarded) : item.decisionNote}</span></td>
              <td className="px-4 py-3">{item.applicationId && <Link href={`/admin/application/${item.applicationId}`} aria-label={`Open ${item.referenceNo}`} className={linkButton}>{item.status === "PENDING" ? "Open and decide" : "Open"}</Link>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
    </SystemShell>
  );
}
