"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { applicationsApi } from "@/lib/applicationsApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, StatGrid, SystemShell, filterClass, formatDateTime, useData } from "@/components/erp/ui";
import { FlowEditor } from "@/components/workflow/FlowDesigner";
import RequestForm from "@/components/workflow/RequestForm";
import { AppStatus } from "./_components/applicationViews";

// Application Management: applications waiting for my signature or approval, my own
// applications, every application (for those allowed), and the flow of each application type.

const KIND_PAGES = [
  ["/admin/application/leave", "📅", "Leave (all kinds)"],
  ["/admin/application/transcript", "📑", "Transcript requests"],
  ["/admin/application/certificate", "🎓", "Certificate requests"],
  ["/admin/application/id-card", "🪪", "ID card requests"],
  ["/admin/application/hostel", "🏠", "Hostel seat applications"],
  ["/admin/application/scholarship", "🏅", "Scholarship applications"],
  ["/admin/application/objection", "⚖️", "Grievances & objections"],
];

function ApplicationTable({ rows, isLoading, emptyMessage, showApplicant = true }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-1">
      <DataTable columns={["Reference", "Application", ...(showApplicant ? ["Applicant"] : []), "Now with", "Progress", "Status", "Submitted"]}
        isLoading={isLoading} hasRows={rows.length > 0} emptyMessage={emptyMessage}>
        {rows.map((item) => (
          <tr key={item.id} className="border-b border-slate-100 align-top">
            <td className="whitespace-nowrap px-4 py-3"><Link href={`/admin/application/${item.id}`} className="font-medium text-blue-600 hover:text-blue-800">{item.referenceNo}</Link></td>
            <td className="max-w-sm px-4 py-3"><span className="font-medium text-slate-800">{item.title}</span><span className="block text-xs text-slate-500">{item.typeLabel}</span></td>
            {showApplicant && <td className="px-4 py-3 text-slate-700">{item.applicantName}</td>}
            <td className="px-4 py-3 text-slate-600">{item.currentStep ? <>{item.currentStep.label}<span className="block text-xs text-slate-400">since {formatDateTime(item.currentStep.since)}</span>{item.currentStep.overdue && <span className="mt-1 inline-block rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">Late, was due {formatDateTime(item.currentStep.dueAt)}</span>}</> : "—"}</td>
            <td className="whitespace-nowrap px-4 py-3 text-slate-600">{item.stepCount ? `${item.stepsDone} of ${item.stepCount} signed` : "Decision only"}</td>
            <td className="px-4 py-3"><AppStatus status={item.status} /></td>
            <td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatDateTime(item.createdAt)}</td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

// The institution's own requests that this person may send.
function StartRequest({ onSent }) {
  const { data } = useData(applicationsApi.startable);
  const [chosen, setChosen] = useState(null);
  if (!data?.length) return null;
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
      <h2 className="font-bold text-slate-800">Start a request</h2>
      {chosen ? (
        <RequestForm key={chosen.id} workflow={chosen} send={applicationsApi.start} onClose={() => setChosen(null)} onSent={(sent) => { setChosen(null); onSent(sent); }} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => setChosen(item)} className="h-full w-full rounded-lg border border-slate-200 bg-white p-3 text-left text-sm hover:border-blue-300">
                <span className="font-medium text-slate-800"><span aria-hidden="true">{item.icon}</span> {item.name}</span>
                {item.description && <span className="mt-1 block text-xs text-slate-500">{item.description}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function ApplicationManagementPage() {
  const { isReady, can } = useMe();
  const [tab, setTab] = useState("inbox");
  const [filters, setFilters] = useState({ status: "", search: "" });
  const [notice, setNotice] = useState("");
  const [flowType, setFlowType] = useState("");
  const summary = useData(applicationsApi.summary);
  const loadList = useCallback(() => (tab === "flows" ? Promise.resolve([]) : applicationsApi.list(tab, filters)), [tab, filters]);
  const list = useData(loadList);

  if (!isReady) return null;
  const s = summary.data;
  const flowTypes = (s?.types || []).filter((type) => type.canManageFlow);
  const tabs = [
    ["inbox", `Waiting for me${s ? ` (${s.waitingForMe})` : ""}`],
    ["mine", "My applications"],
    ...(s?.canSeeAll ? [["all", "All applications"]] : []),
    ...(flowTypes.length ? [["flows", "Signature flows"]] : []),
  ];
  const stats = s ? [
    { label: "Waiting for my signature or decision", value: s.waitingForMe, color: s.waitingForMe ? "text-amber-700" : undefined },
    { label: "My applications", value: s.mine },
    { label: "Mine in progress", value: s.mineInProgress },
  ] : [];

  return (
    <SystemShell title="Application Management" subtitle="Every application with its reference number, who has signed, who it waits for, and the decision.">
      <ErrorBanner message={summary.error || list.error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <StatGrid stats={stats} isLoading={summary.isLoading} />
      <div role="tablist" className="flex flex-wrap gap-2 border-b border-slate-200">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`px-4 py-2 text-sm font-medium ${tab === id ? "border-b-2 border-blue-600 text-blue-700" : "text-slate-500 hover:text-slate-700"}`}>{label}</button>
        ))}
      </div>

      {tab === "flows" ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">Who signs or approves each kind of application, in order, before the final decision. A person is never asked to sign their own application.{can("workflow.read") && <> Workflows of your own are in <Link href="/admin/workflow" className="font-medium text-blue-600">Workflow Engine</Link>.</>}</p>
          <label className="block text-sm font-medium text-slate-700">Kind of application
            <select aria-label="Kind of application" value={flowType || flowTypes[0]?.id} onChange={(e) => { setFlowType(e.target.value); setNotice(""); }} className={`${filterClass} mt-1 block`}>
              {flowTypes.map((type) => <option key={type.id} value={type.id}>{type.label} — decided by {type.decisionLabel}</option>)}
            </select>
          </label>
          {flowTypes.filter((type) => type.id === (flowType || flowTypes[0]?.id)).map((type) => (
            <section key={type.id} className="rounded-xl border border-slate-200 bg-slate-50 p-4"><FlowEditor type={type.id} canGate={can("workflow.update", "application.manage_flows")} onSaved={setNotice} /></section>
          ))}
        </div>
      ) : (
        <>
          {tab === "mine" && <StartRequest onSent={(sent) => { setNotice(`Sent as ${sent.referenceNo}. Follow it here.`); list.reload(); summary.reload(); }} />}
          <div className="flex flex-wrap gap-2">
            <input aria-label="Search" placeholder="Search reference, title or applicant" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} className={filterClass} />
            {tab !== "inbox" && (
              <select aria-label="Status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={filterClass}>
                <option value="">Any status</option><option value="IN_PROGRESS">In progress</option><option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option><option value="CANCELLED">Cancelled</option>
              </select>
            )}
          </div>
          <ApplicationTable rows={list.data || []} isLoading={list.isLoading} showApplicant={tab !== "mine"}
            emptyMessage={tab === "inbox" ? "Nothing is waiting for your signature or decision." : "No applications."} />
          {tab === "mine" && (
            <p className="text-sm text-slate-500">Responsible persons of the AI Assistant apply for leave from <Link href="/admin/voice-ai/assistant/leave" className="font-medium text-blue-600">Voice &amp; Message Assistant → Leave</Link>.</p>
          )}
        </>
      )}

      <section className="space-y-2 pt-4">
        <h2 className="font-bold text-slate-800">By kind of application</h2>
        <p className="text-sm text-slate-500">Students and guardians apply in the student portal; staff apply for leave on the Leave page. Every one of these follows the flow above.</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {KIND_PAGES.map(([href, icon, label]) => (
            <Link key={href} href={href} className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-700 hover:border-blue-300">
              <span className="text-xl" aria-hidden="true">{icon}</span><span className="mt-1 block">{label}</span>
            </Link>
          ))}
        </div>
      </section>
    </SystemShell>
  );
}
