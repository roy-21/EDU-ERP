"use client";

import { useCallback, useState } from "react";
import { transportApi } from "@/lib/transportApi";
import { useMe } from "@/lib/useMe";
import { todayLocal } from "@/components/erp/ExamParts";
import { PassCode, TransportBadge, printPass, transportCrumbs } from "@/components/erp/TransportParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, ViewModal, dangerButton, filterClass, inputClass, linkButton, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const FILTERS = [["", "All passes"], ["ASKED", "Waiting"], ["ACTIVE", "Running"], ["ENDED", "Ended"], ["CANCELLED", "Stopped"], ["REJECTED", "Not approved"]];

function GiveForm({ routes, onClose, onSaved }) {
  const [search, setSearch] = useState("");
  const load = useCallback(() => (search.trim().length < 2 ? Promise.resolve([]) : transportApi.people(search.trim())), [search]);
  const { data: people } = useData(load);
  const [holder, setHolder] = useState(null);
  const [form, setForm] = useState({ routeId: "", stopId: "", validFrom: todayLocal(), validTo: "", fee: "", note: "" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value, ...(key === "routeId" ? { stopId: "" } : {}) }));
  const route = routes.find((item) => item.id === form.routeId);
  const submit = async () => {
    if (!holder) throw new Error("Choose who the pass is for.");
    const pass = await transportApi.givePass({ ...form, holderKind: holder.kind, holderId: holder.id });
    onSaved(`${pass.holderName} has pass ${pass.code}${pass.invoiceNumber ? `, billed ${money(pass.fee)} as ${pass.invoiceNumber}` : ""}.`);
  };
  return (
    <FormModal title="Give a pass" submitLabel="Give pass" onSubmit={submit} onClose={onClose}>
      <div className="sm:col-span-2">
        {holder ? <p className="flex items-center justify-between rounded-lg bg-slate-50 p-3 text-sm text-slate-800"><span><span className="font-medium">{holder.name}</span> {holder.no}, {holder.kind.toLowerCase()}</span><button type="button" onClick={() => setHolder(null)} className={linkButton}>Change</button></p> : <>
          <label className="text-sm font-medium text-slate-700">Student or teacher *<input id="ps-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name or number" className={inputClass} /></label>
          <ul className="mt-2 max-h-40 overflow-y-auto text-sm">{(people || []).map((person) => <li key={person.id}><button type="button" onClick={() => setHolder(person)} className="w-full rounded p-2 text-left text-slate-700 hover:bg-slate-50">{person.name} <span className="text-slate-500">{person.no}, {person.kind.toLowerCase()}</span></button></li>)}</ul>
        </>}
      </div>
      <SelectField id="ps-route" label="Route *" value={form.routeId} onChange={set("routeId")} options={[{ value: "", label: "Choose" }, ...routes.filter((item) => item.isActive).map((item) => ({ value: item.id, label: `${item.name}${item.capacity ? `, ${item.passes} of ${item.capacity} taken` : ""}` }))]} />
      <SelectField id="ps-stop" label="Stop *" value={form.stopId} onChange={set("stopId")} options={[{ value: "", label: "Choose" }, ...(route?.stops || []).map((stop) => ({ value: stop.id, label: `${stop.name}${stop.toCampusAt ? `, ${stop.toCampusAt}` : ""}` }))]} />
      <TextField id="ps-from" label="Valid from" type="date" value={form.validFrom} onChange={set("validFrom")} />
      <TextField id="ps-to" label="Valid until *" type="date" value={form.validTo} onChange={set("validTo")} />
      <TextField id="ps-fee" label="Fee in all (Tk). Empty: fare times months" type="number" min="0" step="0.01" value={form.fee} onChange={set("fee")} />
      <TextField id="ps-note" label="Note" value={form.note} maxLength={300} onChange={set("note")} />
      <p className="text-sm text-slate-600 sm:col-span-2">A student gets an invoice for the fee, due in 15 days. Teachers are not billed.</p>
    </FormModal>
  );
}

function DecideForm({ pass, onClose, onSaved }) {
  const [form, setForm] = useState({ decision: "APPROVE", fee: String(pass.fee), reason: "" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  return (
    <FormModal title={`Request of ${pass.holderName}`} submitLabel="Save decision" onSubmit={async () => { await transportApi.decide(pass.id, form); onSaved(form.decision === "APPROVE" ? `Pass of ${pass.holderName} approved.` : `Request of ${pass.holderName} not approved.`); }} onClose={onClose}>
      <p className="text-sm text-slate-700 sm:col-span-2">{pass.routeName}, from {pass.stopName}. {pass.validFrom} to {pass.validTo}.{pass.note ? ` ${pass.note}` : ""}</p>
      <SelectField id="pd-decision" label="Decision" value={form.decision} onChange={set("decision")} options={[{ value: "APPROVE", label: "Approve" }, { value: "REJECT", label: "Do not approve" }]} />
      {form.decision === "APPROVE" ? <TextField id="pd-fee" label="Fee in all (Tk), 0 for free" type="number" min="0" step="0.01" value={form.fee} onChange={set("fee")} /> : <TextField id="pd-reason" label="Reason, shown to the student *" value={form.reason} maxLength={300} onChange={set("reason")} />}
    </FormModal>
  );
}

function StopForm({ pass, onClose, onSaved }) {
  const [reason, setReason] = useState("");
  return <FormModal title={`Stop the pass of ${pass.holderName}`} submitLabel="Stop pass" onSubmit={async () => { await transportApi.stopPass(pass.id, reason); onSaved(`Pass ${pass.code} stopped.${pass.unpaid ? " Its invoice stays; cancel it in Finance if it is no longer owed." : ""}`); }} onClose={onClose}><TextField id="pt-reason" label="Reason *" value={reason} maxLength={300} onChange={setReason} wide /></FormModal>;
}

function PassView({ id, onClose }) {
  const load = useCallback(() => transportApi.pass(id), [id]);
  const { data: pass, error } = useData(load);
  return (
    <ViewModal title={pass ? `Pass ${pass.code}` : "Pass"} onClose={onClose} actions={pass?.qr && <button onClick={() => printPass(pass)} className={secondaryButton}>Print card</button>}>
      <ErrorBanner message={error} />
      {pass && <div className="flex flex-wrap gap-4 text-sm text-slate-700">{pass.qr && <PassCode pass={pass} />}<div className="space-y-1"><p className="font-medium text-slate-900">{pass.holderName}, {pass.holderNo}</p><p>{pass.routeName}, {pass.stopName}</p><p>{pass.validFrom} to {pass.validTo}</p><p><TransportBadge state={pass.status} /></p>{pass.invoiceNumber && <p>Invoice {pass.invoiceNumber}: {pass.unpaid ? `${money(pass.unpaid)} not paid` : "nothing left to pay"}</p>}{pass.reason && <p>{pass.reason}</p>}</div></div>}
    </ViewModal>
  );
}

export default function PassesPage() {
  const { can, isReady } = useMe();
  const { data: routes } = useData(transportApi.routes);
  const [filters, setFilters] = useState({ status: "", routeId: "", search: "" });
  const load = useCallback(() => transportApi.passes(filters), [filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  if (isReady && !can("transport.read")) return <NoAccess />;
  const saved = (text) => { setModal(null); setNotice(text); reload(); };
  const filter = (key) => (e) => setFilters((previous) => ({ ...previous, [key]: e.target.value }));
  return (
    <SystemShell title="Bus passes" subtitle="Requests from students, passes with their QR code, and what is owed." crumbs={transportCrumbs} actions={can("transport.create") && <button onClick={() => setModal({ type: "give" })} className={primaryButton}>Give a pass</button>}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        <select aria-label="State" value={filters.status} onChange={filter("status")} className={filterClass}>{FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        <select aria-label="Route" value={filters.routeId} onChange={filter("routeId")} className={filterClass}><option value="">All routes</option>{(routes || []).map((route) => <option key={route.id} value={route.id}>{route.name}</option>)}</select>
        <input aria-label="Search passes" placeholder="Name, number or pass code" value={filters.search} onChange={filter("search")} className={filterClass} />
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Holder", "Route and stop", "Valid", "Fee", "State", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="No pass here." minWidth="min-w-[860px]">
          {(data || []).map((pass) => (
            <tr key={pass.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{pass.holderName}</p><p className="text-xs text-slate-500">{pass.holderNo}</p></td>
              <td className="px-4 py-3 text-slate-700">{pass.routeName}<span className="block text-xs text-slate-500">{pass.stopName}</span></td>
              <td className="px-4 py-3 text-slate-700">{pass.validFrom} to {pass.validTo}</td>
              <td className="px-4 py-3 text-slate-700">{pass.fee ? money(pass.fee) : "Free"}{pass.unpaid > 0 && <span className="block text-xs text-red-700">{money(pass.unpaid)} not paid</span>}</td>
              <td className="px-4 py-3"><TransportBadge state={pass.status} /></td>
              <td className="px-4 py-3"><span className="flex flex-wrap gap-3">
                {pass.status === "ASKED" && can("transport.approve") && <button onClick={() => setModal({ type: "decide", pass })} aria-label={`Decide the request of ${pass.holderName}`} className={linkButton}>Decide</button>}
                {pass.status !== "ASKED" && <button onClick={() => setModal({ type: "view", pass })} aria-label={`Pass of ${pass.holderName}`} className={linkButton}>Open</button>}
                {pass.status === "ACTIVE" && can("transport.update") && <button onClick={() => setModal({ type: "stop", pass })} aria-label={`Stop the pass of ${pass.holderName}`} className={dangerButton}>Stop</button>}
              </span></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal?.type === "give" && <GiveForm routes={routes || []} onClose={() => setModal(null)} onSaved={saved} />}
      {modal?.type === "decide" && <DecideForm pass={modal.pass} onClose={() => setModal(null)} onSaved={saved} />}
      {modal?.type === "stop" && <StopForm pass={modal.pass} onClose={() => setModal(null)} onSaved={saved} />}
      {modal?.type === "view" && <PassView id={modal.pass.id} onClose={() => setModal(null)} />}
    </SystemShell>
  );
}
