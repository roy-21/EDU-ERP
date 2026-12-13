"use client";

import { useState } from "react";
import { transportApi } from "@/lib/transportApi";
import { useMe } from "@/lib/useMe";
import { TransportBadge, transportCrumbs } from "@/components/erp/TransportParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, linkButton, primaryButton, useData } from "@/components/erp/ui";

function DriverForm({ item, onClose, onSaved }) {
  const { data: accounts } = useData(transportApi.driverAccounts);
  const [form, setForm] = useState({ name: item?.name || "", job: item?.job || "DRIVER", phone: item?.phone || "", licenceNo: item?.licenceNo || "", licenceUntil: item?.licenceUntil || "", userId: item?.userId || "", note: item?.note || "", isActive: item?.isActive !== false });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const driver = form.job === "DRIVER";
  return (
    <FormModal title={item ? `Change ${item.name}` : "Add a driver or helper"} onSubmit={async () => { await transportApi.saveDriver(item?.id, form); onSaved(`${form.name} saved.`); }} onClose={onClose}>
      <TextField id="dr-name" label="Name *" value={form.name} maxLength={150} onChange={set("name")} />
      <SelectField id="dr-job" label="Job" value={form.job} onChange={set("job")} options={[{ value: "DRIVER", label: "Driver" }, { value: "HELPER", label: "Helper" }]} />
      <TextField id="dr-phone" label="Phone" value={form.phone} maxLength={20} onChange={set("phone")} />
      <TextField id="dr-licence" label={driver ? "Licence number *" : "Licence number"} value={form.licenceNo} maxLength={40} onChange={set("licenceNo")} />
      <TextField id="dr-until" label={driver ? "Licence valid until *" : "Licence valid until"} type="date" value={form.licenceUntil} onChange={set("licenceUntil")} />
      <SelectField id="dr-user" label="Account, to start trips from a phone" value={form.userId} onChange={set("userId")} options={[{ value: "", label: "None" }, ...(accounts || []).map((user) => ({ value: user.id, label: `${user.name} (${user.username})` }))]} />
      <TextField id="dr-note" label="Note" value={form.note} maxLength={500} onChange={set("note")} wide />
      <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive")(e.target.checked)} /> Works here now</label>
    </FormModal>
  );
}

export default function DriversPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(transportApi.drivers);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  if (isReady && !can("transport.read")) return <NoAccess />;
  return (
    <SystemShell title="Drivers and helpers" subtitle="Licences, phones, and the account each one uses to start trips." crumbs={transportCrumbs} actions={can("transport.create") && can("transport.update") && <button onClick={() => setModal({})} className={primaryButton}>Add a driver</button>}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <p className="text-sm text-slate-600">A driver with an account opens <span className="font-medium">Drive</span> on a phone, starts the trip, and the bus shows on the map until the trip ends.</p>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Name", "Phone", "Licence", "Routes", "Account", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="No driver yet." minWidth="min-w-[820px]">
          {(data || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.name}</p><p className="text-xs text-slate-500">{item.job === "DRIVER" ? "Driver" : "Helper"}{item.isActive ? "" : ", left"}</p></td>
              <td className="px-4 py-3 text-slate-700">{item.phone || "-"}</td>
              <td className="px-4 py-3 text-slate-700">{item.licenceNo || "-"}{item.job === "DRIVER" && <span className="mt-1 flex items-center gap-2 text-xs">{item.licenceUntil}<TransportBadge state={item.licenceState} /></span>}</td>
              <td className="px-4 py-3 text-slate-700">{item.routes || "None"}</td><td className="px-4 py-3 text-slate-700">{item.username || "None"}</td>
              <td className="px-4 py-3">{can("transport.update") && <button onClick={() => setModal({ item })} aria-label={`Change ${item.name}`} className={linkButton}>Change</button>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal && <DriverForm item={modal.item} onClose={() => setModal(null)} onSaved={(text) => { setModal(null); setNotice(text); reload(); }} />}
    </SystemShell>
  );
}
