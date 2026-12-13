"use client";

import { useCallback, useState } from "react";
import { scholarshipApi } from "@/lib/scholarshipApi";
import { useMe } from "@/lib/useMe";
import { todayLocal } from "@/components/erp/ExamParts";
import { METHOD_LABEL, SPONSOR_LABEL, methodOptions, scholarshipCrumbs } from "@/components/erp/ScholarshipParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, ViewModal, dangerButton, friendlyError, linkButton, money, primaryButton, useData } from "@/components/erp/ui";

function SponsorForm({ item, onClose, onSaved }) {
  const [form, setForm] = useState({ name: item?.name || "", kind: item?.kind || "NGO", contactName: item?.contactName || "", email: item?.email || "", phone: item?.phone || "", note: item?.note || "", isActive: item?.isActive !== false });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  return (
    <FormModal title={item ? `Change ${item.name}` : "Add a sponsor"} onSubmit={async () => { await scholarshipApi.saveSponsor(item?.id, form); onSaved(`${form.name} saved.`); }} onClose={onClose}>
      <TextField id="sn-name" label="Name *" value={form.name} maxLength={150} onChange={set("name")} />
      <SelectField id="sn-kind" label="Kind" value={form.kind} onChange={set("kind")} options={Object.entries(SPONSOR_LABEL).map(([value, label]) => ({ value, label }))} />
      <TextField id="sn-contact" label="Contact person" value={form.contactName} maxLength={150} onChange={set("contactName")} />
      <TextField id="sn-phone" label="Phone" value={form.phone} maxLength={20} onChange={set("phone")} />
      <TextField id="sn-email" label="Email" type="email" value={form.email} onChange={set("email")} />
      <TextField id="sn-note" label="Note" value={form.note} maxLength={1000} onChange={set("note")} />
      <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive")(e.target.checked)} /> Supports scholarships now</label>
    </FormModal>
  );
}

function FundForm({ sponsor, onClose, onSaved }) {
  const [form, setForm] = useState({ amount: "", receivedOn: todayLocal(), method: "BANK", reference: "", note: "" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  return (
    <FormModal title={`Money received from ${sponsor.name}`} onSubmit={async () => { await scholarshipApi.addFund(sponsor.id, form); onSaved(`${money(Number(form.amount))} from ${sponsor.name} recorded.`); }} onClose={onClose}>
      <TextField id="fd-amount" label="Amount (Tk) *" type="number" min="1" step="0.01" value={form.amount} onChange={set("amount")} />
      <TextField id="fd-on" label="Received on" type="date" max={todayLocal()} value={form.receivedOn} onChange={set("receivedOn")} />
      <SelectField id="fd-method" label="How" value={form.method} onChange={set("method")} options={methodOptions} />
      <TextField id="fd-ref" label="Transaction or cheque no." value={form.reference} maxLength={100} onChange={set("reference")} />
      <TextField id="fd-note" label="Note" value={form.note} maxLength={500} onChange={set("note")} />
    </FormModal>
  );
}

function FundList({ id, canManage, onClose, onChanged }) {
  const load = useCallback(() => scholarshipApi.sponsor(id), [id]);
  const { data, error, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const cancel = async (item) => {
    const reason = window.prompt("Why is this entry wrong?");
    if (!reason) return;
    try {
      await scholarshipApi.cancelFund(id, item.id, reason);
      reload();
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <ViewModal title={data ? `${data.name}: money received` : "Sponsor"} onClose={onClose} wide>
      <ErrorBanner message={error || problem} />
      {data && <>
        <p className="text-sm text-slate-700">{[data.contactName, data.phone, data.email].filter(Boolean).join(", ") || "No contact details"}{data.note ? `. ${data.note}` : ""}</p>
        <DataTable columns={["Date", "Amount", "How", "Recorded by", "Actions"]} hasRows={data.funds.length > 0} emptyMessage="Nothing received yet." minWidth="min-w-[560px]">
          {data.funds.map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-4 py-2 text-slate-700">{item.receivedOn}</td>
              <td className={`px-4 py-2 font-medium ${item.cancelledAt ? "text-slate-500 line-through" : "text-slate-800"}`}>{money(item.amount)}</td>
              <td className="px-4 py-2 text-slate-700">{METHOD_LABEL[item.method]} {item.reference}<span className="block text-xs text-slate-500">{item.cancelledAt ? `Cancelled: ${item.cancelReason}` : item.note}</span></td>
              <td className="px-4 py-2 text-slate-700">{item.recordedBy}</td>
              <td className="px-4 py-2">{canManage && !item.cancelledAt && <button onClick={() => cancel(item)} aria-label={`Cancel the entry of ${money(item.amount)}`} className={dangerButton}>Cancel entry</button>}</td>
            </tr>
          ))}
        </DataTable>
      </>}
    </ViewModal>
  );
}

export default function SponsorsPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(scholarshipApi.sponsors);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  if (isReady && !can("scholarship.read")) return <NoAccess />;
  const canManage = can("scholarship.manage_payments");
  const saved = (text) => { setModal(null); setNotice(text); reload(); };
  return (
    <SystemShell title="Sponsors" subtitle="Who pays for scholarships: what they gave, what it was used for, and what is left." crumbs={scholarshipCrumbs} actions={can("scholarship.create") && <button onClick={() => setModal({ type: "form" })} className={primaryButton}>Add a sponsor</button>}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Sponsor", "Scholarships", "Received", "Used", "Promised, not paid yet", "Left", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="No sponsor yet. A scholarship without one is paid for by the institution." minWidth="min-w-[900px]">
          {(data || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.name}</p><p className="text-xs text-slate-500">{SPONSOR_LABEL[item.kind]}{item.isActive ? "" : ", not supporting now"}</p></td>
              <td className="px-4 py-3 text-slate-700">{item.programs}<span className="block text-xs text-slate-500">{item.students} student(s)</span></td>
              <td className="px-4 py-3 text-slate-700">{money(item.received)}</td><td className="px-4 py-3 text-slate-700">{money(item.waived + item.paid)}</td><td className="px-4 py-3 text-slate-700">{money(item.due)}</td>
              <td className={`px-4 py-3 font-medium ${item.balance < 0 ? "text-red-700" : "text-green-800"}`}>{money(item.balance)}{item.balance < 0 && <span className="block text-xs">More was given than received</span>}</td>
              <td className="px-4 py-3"><span className="flex flex-wrap gap-3">
                {canManage && <button onClick={() => setModal({ type: "fund", item })} aria-label={`Record money from ${item.name}`} className={linkButton}>Record money</button>}
                <button onClick={() => setModal({ type: "list", item })} aria-label={`Money from ${item.name}`} className={linkButton}>Entries</button>
                {can("scholarship.update") && <button onClick={() => setModal({ type: "form", item })} aria-label={`Change ${item.name}`} className={linkButton}>Change</button>}
              </span></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal?.type === "form" && <SponsorForm item={modal.item} onClose={() => setModal(null)} onSaved={saved} />}
      {modal?.type === "fund" && <FundForm sponsor={modal.item} onClose={() => setModal(null)} onSaved={saved} />}
      {modal?.type === "list" && <FundList id={modal.item.id} canManage={canManage} onClose={() => setModal(null)} onChanged={reload} />}
    </SystemShell>
  );
}
