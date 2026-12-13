"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { applicationsApi } from "@/lib/applicationsApi";
import { DataTable, ErrorBanner, StatGrid, SystemShell, filterClass, formatDateTime, useData } from "@/components/erp/ui";

// The office's page for one kind of student request (transcript, certificate, ID card, hostel
// seat, scholarship, grievance). Students apply in the portal; each request is an application,
// so signing and the decision happen on the application page, and after approval it is marked
// done there. Approved requests still to be issued come first.

const CRUMBS = [{ href: "/admin/application", label: "Application Management" }];
const STATUS = {
  PENDING: ["Waiting", "bg-amber-100 text-amber-800"],
  APPROVED: ["Approved — to do", "bg-blue-100 text-blue-800"],
  COMPLETED: ["Done", "bg-green-100 text-green-800"],
  REJECTED: ["Rejected", "bg-red-100 text-red-800"],
  CANCELLED: ["Withdrawn", "bg-slate-100 text-slate-700"],
};

export default function RequestKindPage({ kind, title, subtitle }) {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const load = useCallback(() => applicationsApi.requests(kind, { status, search }), [kind, status, search]);
  const { data, error, isLoading } = useData(load);
  const rows = data?.requests || [];
  const counts = data?.counts || {};
  const stats = [
    { label: "Waiting for signatures or decision", value: counts.PENDING || 0 },
    { label: `Approved, not yet done`, value: counts.APPROVED || 0 },
    { label: "Done", value: counts.COMPLETED || 0 },
    { label: "Rejected or withdrawn", value: (counts.REJECTED || 0) + (counts.CANCELLED || 0) },
  ];

  return (
    <SystemShell title={title} crumbs={CRUMBS} subtitle={subtitle}>
      <ErrorBanner message={error} />
      <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600">
        Students (or their guardians) apply in the student portal under <span className="font-medium">Requests &amp; applications</span>. Each request goes through
        the signature flow set for it in <Link href="/admin/application" className="font-medium text-blue-600">Applications &amp; Signatures → Signature flows</Link>,
        then {data?.kind?.decisionLabel || "the office"} decides. Open a request to sign, decide{data?.kind ? `, or ${data.kind.doneLabel.toLowerCase()}` : ""}.
      </p>
      {!error && (
        <>
          <StatGrid stats={stats} isLoading={isLoading && !data} />
          <div className="flex flex-wrap gap-2">
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
              <option value="">Any status</option>
              {Object.entries(STATUS).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
            </select>
            <input aria-label="Search" placeholder="Search student, ID or reference" value={search} onChange={(e) => setSearch(e.target.value)} className={filterClass} />
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-1">
            <DataTable columns={["Reference", "Student", "Request", "Now", "Status", "Submitted"]} isLoading={isLoading} hasRows={rows.length > 0}
              emptyMessage="No requests yet.">
              {rows.map((request) => {
                const [label, tone] = STATUS[request.status] || [request.status, STATUS.CANCELLED[1]];
                return (
                  <tr key={request.id} className="border-b border-slate-100 align-top">
                    <td className="whitespace-nowrap px-4 py-3">
                      {request.application ? <Link href={`/admin/application/${request.application.id}`} className="font-medium text-blue-600 hover:text-blue-800">{request.application.referenceNo}</Link> : "—"}
                    </td>
                    <td className="px-4 py-3"><span className="font-medium text-slate-800">{request.studentName}</span><span className="block text-xs text-slate-500">{request.studentNo}</span></td>
                    <td className="max-w-sm px-4 py-3"><span className="text-slate-800">{request.title}</span>
                      <span className="line-clamp-2 block text-xs text-slate-500">{request.answers.map((item) => `${item.label}: ${item.value}`).join(" · ")}</span></td>
                    <td className="px-4 py-3 text-slate-600">
                      {request.status === "PENDING" ? request.application?.currentStep || "—"
                        : request.status === "COMPLETED" ? <span className="text-green-800">{request.completionNote}</span>
                        : request.status === "APPROVED" ? <span className="font-medium text-blue-800">{request.doneLabel}</span>
                        : request.decisionNote || "—"}
                    </td>
                    <td className="px-4 py-3"><span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span></td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatDateTime(request.createdAt)}</td>
                  </tr>
                );
              })}
            </DataTable>
          </div>
        </>
      )}
    </SystemShell>
  );
}
