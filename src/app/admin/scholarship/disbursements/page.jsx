"use client";

import { useCallback, useState } from "react";
import { scholarshipApi } from "@/lib/scholarshipApi";
import { saveCsv } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { todayLocal } from "@/components/erp/ExamParts";
import { METHOD_LABEL, ScholarshipBadge, awardLabel, methodOptions, scholarshipCrumbs } from "@/components/erp/ScholarshipParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, dangerButton, filterClass, friendlyError, linkButton, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

function PayForm({ payments, onClose, onDone }) {
  const [form, setForm] = useState({ method: "BANK", reference: "", paidOn: todayLocal() });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const total = payments.reduce((sum, item) => sum + item.amount, 0);
  const submit = async () => onDone(await scholarshipApi.pay({ ...form, ids: payments.map((item) => item.id) }));
  return (
    <FormModal title={`Mark ${payments.length} payment(s) paid, ${money(total)}`} submitLabel="Mark paid" onSubmit={submit} onClose={onClose}>
      <SelectField id="pay-method" label="How" value={form.method} onChange={set("method")} options={methodOptions} />
      <TextField id="pay-ref" label={form.method === "CASH" ? "Voucher no." : "Transaction or cheque no. *"} value={form.reference} maxLength={100} onChange={set("reference")} />
      <TextField id="pay-on" label="Paid on" type="date" max={todayLocal()} value={form.paidOn} onChange={set("paidOn")} />
      <p className="text-sm text-slate-600 sm:col-span-2">This records money you have already sent: nothing is transferred from here. Each student is told.</p>
    </FormModal>
  );
}

function Payments({ canPay, onChanged }) {
  const [filters, setFilters] = useState({ status: "DUE", search: "" });
  const load = useCallback(() => scholarshipApi.payments(filters), [filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [chosen, setChosen] = useState([]);
  const [paying, setPaying] = useState(false);
  const [problem, setProblem] = useState("");
  const rows = data || [];
  const due = rows.filter((item) => item.status === "DUE");
  const picked = due.filter((item) => chosen.includes(item.id));
  const undo = async (item) => {
    const reason = window.prompt(`Why is the payment of ${money(item.amount)} to ${item.studentName} taken back?`);
    if (!reason) return;
    setProblem("");
    try {
      await scholarshipApi.undo(item.id, reason);
      onChanged("The payment is due again.");
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <section className="space-y-3">
      <ErrorBanner message={error || problem} />
      <div className="flex flex-wrap gap-3">
        <select aria-label="Payments" value={filters.status} onChange={(e) => { setFilters({ ...filters, status: e.target.value }); setChosen([]); }} className={filterClass}><option value="DUE">To pay</option><option value="PAID">Paid</option><option value="CANCELLED">Cancelled</option><option value="">All</option></select>
        <input aria-label="Find" placeholder="Student or scholarship" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} className={filterClass} />
        {canPay && due.length > 0 && <button onClick={() => setChosen(due.filter((item) => item.dueOn <= todayLocal()).map((item) => item.id))} className={secondaryButton}>Choose all due by today</button>}
        {canPay && <button disabled={!picked.length} onClick={() => setPaying(true)} className={`${primaryButton} disabled:opacity-50`}>Mark {picked.length} paid</button>}
        <button disabled={!rows.length} onClick={() => saveCsv("scholarship-payments.csv", ["Student no.", "Name", "Scholarship", "Amount", "Due on", "State", "Paid on", "Method", "Reference"], rows.map((item) => [item.studentNo, item.studentName, item.programName, item.amount, item.dueOn, item.status, item.paidOn || "", item.method, item.reference]))} className={`${secondaryButton} disabled:opacity-50`}>Save as CSV</button>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Choose", "Student", "Scholarship", "Amount", "Due on", "State", "Actions"]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage="No payment here." minWidth="min-w-[820px]">
          {rows.map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-4 py-3">{item.status === "DUE" && canPay && <input type="checkbox" aria-label={`Choose ${item.studentName}, ${item.dueOn}`} checked={chosen.includes(item.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, item.id] : chosen.filter((id) => id !== item.id))} />}</td>
              <td className="px-4 py-3 text-slate-800">{item.studentName}<span className="block text-xs text-slate-500">{item.studentNo}</span></td>
              <td className="px-4 py-3 text-slate-700">{item.programName}</td>
              <td className="px-4 py-3 font-medium text-slate-800">{money(item.amount)}</td>
              <td className={`whitespace-nowrap px-4 py-3 ${item.isLate ? "font-medium text-red-700" : "text-slate-700"}`}>{item.dueOn}{item.isLate ? " (late)" : ""}</td>
              <td className="px-4 py-3"><ScholarshipBadge status={item.status} /><span className="mt-1 block text-xs text-slate-500">{item.status === "PAID" ? `${METHOD_LABEL[item.method]}${item.reference ? ` ${item.reference}` : ""}, ${item.paidOn}` : item.note}</span></td>
              <td className="px-4 py-3">{item.status === "PAID" && canPay && <button onClick={() => undo(item)} aria-label={`Take back the payment to ${item.studentName}`} className={dangerButton}>Take back</button>}</td>
            </tr>
          ))}
        </DataTable>
      </div>
      {paying && <PayForm payments={picked} onClose={() => setPaying(false)} onDone={(done) => { setPaying(false); setChosen([]); onChanged(`${done.paid} payment(s) marked paid, ${money(done.total)}.`); reload(); }} />}
    </section>
  );
}

function Awards({ canEnd, onChanged }) {
  const [filters, setFilters] = useState({ status: "", search: "" });
  const load = useCallback(() => scholarshipApi.awards(filters), [filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const end = async (item) => {
    const reason = window.prompt(`Why does ${item.programName} of ${item.studentName} end? What was given stays; payments still to come are cancelled.`);
    if (!reason) return;
    setProblem("");
    try {
      await scholarshipApi.endAward(item.id, reason);
      onChanged("The scholarship has ended.");
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <section className="space-y-3">
      <ErrorBanner message={error || problem} />
      <div className="flex flex-wrap gap-3">
        <select aria-label="Awards" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={filterClass}><option value="">All</option><option value="ACTIVE">Running</option><option value="USED">Given in full</option><option value="ENDED">Ended early</option></select>
        <input aria-label="Find" placeholder="Student or scholarship" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} className={filterClass} />
      </div>
      <div className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Student", "Scholarship", "Waived", "Paid", "Still to pay", "State", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="Nobody has a scholarship yet." minWidth="min-w-[860px]">
          {(data || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-4 py-3 text-slate-800">{item.studentName}<span className="block text-xs text-slate-500">{item.studentNo}, {item.study}</span></td>
              <td className="px-4 py-3 text-slate-700">{item.programName}<span className="block text-xs text-slate-500">{awardLabel(item)}{item.endsOn ? `, until ${item.endsOn}` : ""}</span></td>
              <td className="px-4 py-3 text-slate-700">{money(item.waived)}</td><td className="px-4 py-3 text-slate-700">{money(item.paid)}</td><td className="px-4 py-3 text-slate-700">{money(item.due)}</td>
              <td className="px-4 py-3"><ScholarshipBadge status={item.status} />{item.endReason && <span className="mt-1 block text-xs text-slate-500">{item.endReason}</span>}</td>
              <td className="px-4 py-3">{item.status === "ACTIVE" && canEnd && <button onClick={() => end(item)} aria-label={`End the scholarship of ${item.studentName}`} className={dangerButton}>End</button>}</td>
            </tr>
          ))}
        </DataTable>
      </div>
    </section>
  );
}

export default function DisbursementsPage() {
  const { can, isReady } = useMe();
  const [tab, setTab] = useState("payments");
  const [notice, setNotice] = useState("");
  if (isReady && !can("scholarship.read")) return <NoAccess />;
  return (
    <SystemShell title="Awards and payments" subtitle="Who has a scholarship, what came off their fees, and the money to pay them." crumbs={scholarshipCrumbs}>
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <div role="tablist" className="flex gap-4 border-b border-slate-200 text-sm">
        {[["payments", "Payments to students"], ["awards", "Awards"]].map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`-mb-px border-b-2 px-1 pb-2 ${tab === id ? "border-blue-600 font-medium text-blue-700" : "border-transparent text-slate-600"}`}>{label}</button>)}
      </div>
      {tab === "payments" ? <Payments canPay={can("scholarship.manage_payments")} onChanged={setNotice} /> : <Awards canEnd={can("scholarship.approve")} onChanged={setNotice} />}
    </SystemShell>
  );
}
