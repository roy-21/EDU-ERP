"use client";

import { useCallback, useState } from "react";
import { portalApi } from "@/lib/identityServices";
import { fileToBase64 } from "@/lib/assistantApi";
import { DataTable, ErrorBanner, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Leave in the portal: the student, or a guardian for their ward, applies; the institution's
// signature flow and decision happen in Application Management, and the status shows here.

const STATUS = {
  PENDING: ["Waiting", "bg-amber-100 text-amber-800"],
  APPROVED: ["Approved", "bg-green-100 text-green-800"],
  REJECTED: ["Rejected", "bg-red-100 text-red-800"],
  CANCELLED: ["Withdrawn", "bg-slate-100 text-slate-700"],
};
const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";
// Today on the user's own calendar (toISOString would give the UTC date, a day behind before 6 am in Dhaka).
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export default function LeaveSection({ student, me }) {
  const load = useCallback(() => portalApi.leaves(student || undefined), [student]);
  const { data, error, reload } = useData(load);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ leaveType: "SICK", fromDate: today(), toDate: today(), reason: "" });
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const body = { ...form };
      if (file) Object.assign(body, { documentName: file.name, documentBase64: await fileToBase64(file) });
      const leave = await portalApi.applyLeave(body, student || undefined);
      setNotice(`Sent as ${leave.application?.referenceNo}. You can follow it here.`);
      setOpen(false);
      setForm({ leaveType: "SICK", fromDate: today(), toDate: today(), reason: "" });
      setFile(null);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const withdraw = async (id) => {
    setProblem("");
    try {
      await portalApi.withdrawLeave(id, student || undefined);
      setNotice("Withdrawn.");
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };

  const leaves = data?.leaves || [];
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-slate-800">Leave</h2>
        {!open && <button onClick={() => setOpen(true)} className={primaryButton}>{me?.isGuardian ? "Apply for leave for this student" : "Apply for leave"}</button>}
      </div>
      <ErrorBanner message={error || problem} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {open && (
        <form onSubmit={submit} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-2">
          <label className="text-sm text-slate-700">Kind of leave
            <select value={form.leaveType} onChange={set("leaveType")} className={input}>
              {(data?.types || []).map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}
            </select>
          </label>
          <span className="hidden sm:block" />
          <label className="text-sm text-slate-700">From<input type="date" value={form.fromDate} onChange={set("fromDate")} className={input} /></label>
          <label className="text-sm text-slate-700">To (last day)<input type="date" value={form.toDate} min={form.fromDate} onChange={set("toDate")} className={input} /></label>
          <label className="text-sm text-slate-700 sm:col-span-2">Reason
            <textarea rows={3} maxLength={1000} value={form.reason} onChange={set("reason")} className={input} />
          </label>
          <label className="text-sm text-slate-700 sm:col-span-2">Doctor&rsquo;s note or other document (optional — PDF or picture, up to 3 MB)
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block text-sm" />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <button type="submit" disabled={busy || !form.reason.trim() || form.toDate < form.fromDate} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Sending…" : "Send application"}</button>
            <button type="button" onClick={() => setOpen(false)} className={secondaryButton}>Cancel</button>
          </div>
        </form>
      )}
      <DataTable columns={["Reference", "Leave", "Dates", "Status", ""]} hasRows={leaves.length > 0} emptyMessage="No leave applications yet." minWidth="min-w-[560px]">
        {leaves.map((leave) => {
          const [label, tone] = STATUS[leave.status] || [leave.status, "bg-slate-100 text-slate-700"];
          const changed = leave.approvedFrom && (leave.approvedFrom !== leave.fromDate || leave.approvedTo !== leave.toDate);
          return (
            <tr key={leave.id} className="border-b border-slate-100 align-top">
              <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{leave.application?.referenceNo || "—"}</td>
              <td className="px-4 py-3 text-slate-700">{leave.leaveTypeLabel} · {leave.days} day{leave.days === 1 ? "" : "s"}<span className="block text-xs text-slate-500">{leave.reason}</span>
                {leave.appliedByRole === "GUARDIAN" && <span className="block text-xs text-slate-400">Applied by {leave.appliedBy} (guardian)</span>}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{leave.fromDate} → {leave.toDate}
                {changed && <span className="block text-xs font-medium text-blue-700">Approved: {leave.approvedFrom} → {leave.approvedTo}</span>}</td>
              <td className="px-4 py-3">
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>
                {leave.status === "PENDING" && leave.application?.currentStep && <span className="mt-1 block text-xs text-slate-500">Waiting for: {leave.application.currentStep}</span>}
                {leave.decisionNote && <span className="mt-1 block text-xs text-slate-500">{leave.decidedBy}: {leave.decisionNote}</span>}
              </td>
              <td className="px-4 py-3">{leave.status === "PENDING" && <button onClick={() => withdraw(leave.id)} className="text-sm font-medium text-red-600">Withdraw</button>}</td>
            </tr>
          );
        })}
      </DataTable>
    </section>
  );
}
