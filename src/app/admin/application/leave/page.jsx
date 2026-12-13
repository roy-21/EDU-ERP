"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { applicationsApi } from "@/lib/applicationsApi";
import { hrApi } from "@/lib/operationsApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, FormModal, StatGrid, SystemShell, filterClass, formatDateTime, inputClass, primaryButton, useData } from "@/components/erp/ui";
import { AppStatus } from "../_components/applicationViews";

// Every kind of leave in one place: student leave (applied in the portal by the student or a
// guardian), staff and teacher leave (HR), and leave of the AI Assistant's responsible persons.
// Each is an application with its own signature flow; the list shows where each one stands.

const CRUMBS = [{ href: "/admin/application", label: "Application Management" }];
const KINDS = [
  ["STUDENT_LEAVE", "Student", "🎓"],
  ["HR_LEAVE", "Staff / teacher", "🧑‍💼"],
  ["AI_LEAVE", "AI Assistant responsible person", "🤖"],
];
const ALL_KINDS = KINDS.map(([id]) => id).join(",");
const kindOf = (type) => KINDS.find(([id]) => id === type) || [type, type, "📄"];
// Today on the user's own calendar (toISOString would give the UTC date, a day behind before 6 am in Dhaka).
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
const textarea = "w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-blue-500";

// Staff and teachers apply here with HR's leave types and their remaining days.
function StaffLeaveForm({ me, onClose, onDone }) {
  const [form, setForm] = useState({ leaveTypeId: me.balances[0]?.id || "", fromDate: today(), toDate: today(), reason: "" });
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  return (
    <FormModal title="Apply for leave" submitLabel="Submit application" submitDisabled={!form.leaveTypeId || !form.reason.trim() || form.toDate < form.fromDate} onClose={onClose}
      onSubmit={async () => {
        const leave = await hrApi.applyLeave(form);
        onDone(`Submitted as ${leave.application?.referenceNo || "an application"}. It goes through the signature flow, then HR decides.`);
      }}>
      <p className="text-sm text-slate-600 sm:col-span-2">{me.employee.fullName} ({me.employee.employeeNo})</p>
      <div className="sm:col-span-2">
        <label htmlFor="s-type" className="mb-1 block text-sm font-medium text-slate-700">Leave type</label>
        <select id="s-type" value={form.leaveTypeId} onChange={set("leaveTypeId")} className={inputClass}>
          {me.balances.map((type) => (
            <option key={type.id} value={type.id}>{type.name}{type.remaining === null ? "" : ` — ${type.remaining} of ${type.daysPerYear} days left`}{type.isPaid ? "" : " (unpaid)"}</option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="s-from" className="mb-1 block text-sm font-medium text-slate-700">From</label>
        <input id="s-from" type="date" value={form.fromDate} onChange={set("fromDate")} className={inputClass} />
      </div>
      <div>
        <label htmlFor="s-to" className="mb-1 block text-sm font-medium text-slate-700">To (last day)</label>
        <input id="s-to" type="date" value={form.toDate} min={form.fromDate} onChange={set("toDate")} className={inputClass} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="s-reason" className="mb-1 block text-sm font-medium text-slate-700">Reason</label>
        <textarea id="s-reason" rows={3} maxLength={500} value={form.reason} onChange={set("reason")} className={textarea} />
      </div>
    </FormModal>
  );
}

export default function LeaveApplicationsPage() {
  const { can, isReady } = useMe();
  const [tab, setTab] = useState("inbox");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [applying, setApplying] = useState(false);
  const [notice, setNotice] = useState("");
  const summary = useData(applicationsApi.summary);
  const staff = useData(useCallback(() => hrApi.me().catch(() => null), []));
  const canSeeAll = (summary.data?.types || []).some((type) => KINDS.some(([id]) => id === type.id) && (can("application.view_all") || can(type.decisionPermission)));
  const scope = tab === "all" && !canSeeAll ? "inbox" : tab;
  const load = useCallback(() => applicationsApi.list(scope, { type: kind || ALL_KINDS, status: scope === "inbox" ? "" : status, search }), [scope, kind, status, search]);
  const list = useData(load);

  if (!isReady) return null;
  const rows = list.data || [];
  const tabs = [["inbox", "Waiting for me"], ...(canSeeAll ? [["all", "All leave"]] : []), ["mine", "My leave"]];
  const stats = KINDS.map(([id, label, icon]) => ({ label: `${icon} ${label}`, value: rows.filter((item) => item.type === id).length }));

  return (
    <SystemShell title="Leave Applications" crumbs={CRUMBS}
      subtitle="Student, staff and teacher, and AI Assistant leave — each with its reference number, signatures and decision."
      actions={staff.data ? <button onClick={() => setApplying(true)} className={primaryButton}>Apply for leave</button> : null}>
      <ErrorBanner message={list.error || summary.error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600 sm:grid-cols-3">
        <p><span className="font-medium text-slate-800">Students:</span> the student or their guardian applies in the student portal.</p>
        <p><span className="font-medium text-slate-800">Staff &amp; teachers:</span> {staff.data ? "use “Apply for leave” above." : "your account must be linked to your HR record to apply."}</p>
        <p><span className="font-medium text-slate-800">AI Assistant:</span> responsible persons apply in{" "}
          {can("voice-ai.answer_questions") ? <Link href="/admin/voice-ai/assistant/leave" className="font-medium text-blue-600">Voice &amp; Message Assistant → Leave</Link> : "the AI Assistant's Leave page"}.</p>
      </div>

      <div role="tablist" className="flex flex-wrap gap-2 border-b border-slate-200">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`px-4 py-2 text-sm font-medium ${tab === id ? "border-b-2 border-blue-600 text-blue-700" : "text-slate-500 hover:text-slate-700"}`}>{label}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Kind of leave" value={kind} onChange={(e) => setKind(e.target.value)} className={filterClass}>
          <option value="">Every kind of leave</option>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        {scope !== "inbox" && (
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
            <option value="">Any status</option><option value="IN_PROGRESS">In progress</option><option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option><option value="CANCELLED">Cancelled</option>
          </select>
        )}
        <input aria-label="Search" placeholder="Search name or reference" value={search} onChange={(e) => setSearch(e.target.value)} className={filterClass} />
      </div>
      <StatGrid stats={stats} isLoading={list.isLoading} />

      <div className="rounded-xl border border-slate-200 bg-white p-1">
        <DataTable columns={["Reference", "Kind", "Leave", "For", "Now with", "Status", "Submitted"]} isLoading={list.isLoading} hasRows={rows.length > 0}
          emptyMessage={scope === "inbox" ? "No leave is waiting for your signature or decision." : "No leave applications."}>
          {rows.map((item) => {
            const [, label, icon] = kindOf(item.type);
            return (
              <tr key={item.id} className="border-b border-slate-100 align-top">
                <td className="whitespace-nowrap px-4 py-3"><Link href={`/admin/application/${item.id}`} className="font-medium text-blue-600 hover:text-blue-800">{item.referenceNo}</Link></td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{icon} {label}</td>
                <td className="max-w-sm px-4 py-3"><span className="font-medium text-slate-800">{item.title}</span><span className="line-clamp-2 block text-xs text-slate-500">{item.summary}</span></td>
                <td className="px-4 py-3 text-slate-700">{item.applicantName}</td>
                <td className="px-4 py-3 text-slate-600">{item.currentStep ? item.currentStep.label : "—"}{item.stepCount ? <span className="block text-xs text-slate-400">{item.stepsDone}/{item.stepCount} signed</span> : null}</td>
                <td className="px-4 py-3"><AppStatus status={item.status} /></td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatDateTime(item.createdAt)}</td>
              </tr>
            );
          })}
        </DataTable>
      </div>
      {applying && staff.data && <StaffLeaveForm me={staff.data} onClose={() => setApplying(false)} onDone={(text) => { setApplying(false); setNotice(text); list.reload(); }} />}
    </SystemShell>
  );
}
