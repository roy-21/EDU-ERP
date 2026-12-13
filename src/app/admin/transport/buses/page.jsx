"use client";

import { useState } from "react";
import { transportApi } from "@/lib/transportApi";
import { useMe } from "@/lib/useMe";
import { TransportBadge, transportCrumbs } from "@/components/erp/TransportParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, linkButton, primaryButton, useData } from "@/components/erp/ui";

const KINDS = [["BUS", "Bus"], ["MINIBUS", "Minibus"], ["MICROBUS", "Microbus"], ["OTHER", "Other"]];
const PAPERS = [["insuranceUntil", "Insurance until", "insurance_until"], ["fitnessUntil", "Fitness certificate until", "fitness_until"], ["taxUntil", "Tax token until", "tax_until"], ["permitUntil", "Route permit until", "permit_until"]];

function BusForm({ item, onClose, onSaved }) {
  const [form, setForm] = useState({
    regNo: item?.regNo || "", name: item?.name || "", kind: item?.kind || "BUS", model: item?.model || "", capacity: String(item?.capacity || ""), status: item?.status || "ACTIVE", note: item?.note || "",
    ...Object.fromEntries(PAPERS.map(([key, , column]) => [key, item?.papers.find((paper) => paper.key === column)?.until || ""])),
  });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  return (
    <FormModal title={item ? `Change ${item.regNo}` : "Add a bus"} onSubmit={async () => { const bus = await transportApi.saveBus(item?.id, form); onSaved(`${bus.regNo} saved.`); }} onClose={onClose}>
      <TextField id="bs-reg" label="Registration number *" value={form.regNo} maxLength={40} onChange={set("regNo")} />
      <TextField id="bs-name" label="Name people know it by" value={form.name} maxLength={60} onChange={set("name")} />
      <SelectField id="bs-kind" label="Kind" value={form.kind} onChange={set("kind")} options={KINDS.map(([value, label]) => ({ value, label }))} />
      <TextField id="bs-seats" label="Seats *" type="number" min="1" max="200" value={form.capacity} onChange={set("capacity")} />
      <TextField id="bs-model" label="Model" value={form.model} maxLength={80} onChange={set("model")} />
      <SelectField id="bs-state" label="State" value={form.status} onChange={set("status")} options={[{ value: "ACTIVE", label: "Running" }, { value: "WORKSHOP", label: "In the workshop" }, { value: "RETIRED", label: "Retired" }]} />
      {PAPERS.map(([key, label]) => <TextField key={key} id={`bs-${key}`} label={label} type="date" value={form[key]} onChange={set(key)} />)}
      <TextField id="bs-note" label="Note" value={form.note} maxLength={500} onChange={set("note")} wide />
    </FormModal>
  );
}

export default function BusesPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(transportApi.buses);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  if (isReady && !can("transport.read")) return <NoAccess />;
  return (
    <SystemShell title="Buses" subtitle="Every vehicle, its seats, and how long its papers are valid." crumbs={transportCrumbs} actions={can("transport.create") && <button onClick={() => setModal({})} className={primaryButton}>Add a bus</button>}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Bus", "Seats", "Routes", "Papers", "State", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="No bus yet. Add the first one." minWidth="min-w-[860px]">
          {(data || []).map((bus) => (
            <tr key={bus.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{bus.regNo}</p><p className="text-xs text-slate-500">{[bus.name, bus.model].filter(Boolean).join(", ")}</p></td>
              <td className="px-4 py-3 text-slate-700">{bus.capacity}</td><td className="px-4 py-3 text-slate-700">{bus.routes || "None"}</td>
              <td className="px-4 py-3"><ul className="space-y-1 text-xs text-slate-700">{bus.papers.map((paper) => <li key={paper.key} className="flex items-center gap-2"><span className="w-28">{paper.label}</span>{paper.state === "OK" ? paper.until : <TransportBadge state={paper.state} />}{paper.state !== "OK" && paper.until}</li>)}</ul></td>
              <td className="px-4 py-3"><TransportBadge state={bus.status} /></td>
              <td className="px-4 py-3">{can("transport.update") && <button onClick={() => setModal({ item: bus })} aria-label={`Change ${bus.regNo}`} className={linkButton}>Change</button>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal && <BusForm item={modal.item} onClose={() => setModal(null)} onSaved={(text) => { setModal(null); setNotice(text); reload(); }} />}
    </SystemShell>
  );
}
