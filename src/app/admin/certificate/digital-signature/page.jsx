"use client";

/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { certificateApi } from "@/lib/certificateApi";
import { useMe } from "@/lib/useMe";
import { certificateCrumbs } from "@/components/erp/CertificateParts";
import { todayLocal } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, linkButton, primaryButton, useData } from "@/components/erp/ui";

const readPicture = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error("The picture could not be read."));
  reader.readAsDataURL(file);
});

function SignatoryForm({ item, onClose, onSaved }) {
  const { data: accounts } = useData(certificateApi.accounts);
  const [form, setForm] = useState({ name: item?.name || "", designation: item?.designation || "", userId: item?.userId || "", validUntil: item?.validUntil || "", isActive: item?.isActive !== false });
  const [signature, setSignature] = useState(undefined);
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const shown = signature === undefined ? item?.signature : signature;
  const submit = async () => {
    await certificateApi.saveSignatory(item?.id, { ...form, ...(signature !== undefined ? { signature } : {}) });
    onSaved();
  };
  return (
    <FormModal title={item ? `Change ${item.name}` : "Add a signatory"} onSubmit={submit} onClose={onClose}>
      <TextField id="sg-name" label="Name on the certificate *" value={form.name} maxLength={150} onChange={set("name")} />
      <TextField id="sg-role" label="Designation * (e.g. Principal)" value={form.designation} maxLength={150} onChange={set("designation")} />
      <SelectField id="sg-user" label="Their account here" value={form.userId} onChange={set("userId")} options={[{ value: "", label: "None: signs the printed paper" }, ...(accounts || []).map((a) => ({ value: a.id, label: `${a.name} (${a.username})` }))]} />
      <TextField id="sg-until" label="May sign until (empty: no end)" type="date" value={form.validUntil} onChange={set("validUntil")} />
      <div className="sm:col-span-2">
        <label className="block text-sm font-medium text-slate-700">Picture of the signature (PNG or JPG, up to 300 KB)
          <input type="file" accept="image/png,image/jpeg" onChange={async (e) => e.target.files?.[0] && setSignature(await readPicture(e.target.files[0]))} className="mt-1 block text-sm" />
        </label>
        {shown && <div className="mt-2 flex items-center gap-3"><img src={shown} alt={`Signature of ${form.name}`} className="h-14 rounded border border-slate-200 bg-white object-contain p-1" /><button type="button" onClick={() => setSignature(null)} className={linkButton}>Remove picture</button></div>}
        <p className="mt-1 text-xs text-slate-500">It is printed only on certificates this person has signed with their own account.</p>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive")(e.target.checked)} /> Signs certificates now</label>
    </FormModal>
  );
}

export default function SignatoriesPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(certificateApi.signatories);
  const [modal, setModal] = useState(null);
  if (isReady && !can("certificate.read")) return <NoAccess />;
  const canManage = can("certificate.approve");
  const state = (item) => {
    if (!item.isActive) return ["Not signing", "text-slate-500"];
    if (item.validUntil && item.validUntil < todayLocal()) return [`Ended ${item.validUntil}`, "text-red-700"];
    if (item.userId && !item.accountActive) return ["Their account is switched off", "text-red-700"];
    return [item.validUntil ? `Until ${item.validUntil}` : "Signs now", "text-green-800"];
  };
  return (
    <SystemShell title="Signatories" subtitle="Who signs certificates. A person with an account signs here themself; nobody can sign for them." crumbs={certificateCrumbs} actions={canManage && <button onClick={() => setModal({})} className={primaryButton}>Add a signatory</button>}>
      <ErrorBanner message={error} />
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Name", "How they sign", "Signature", "State", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="Nobody yet. Without a signatory, certificates are issued at once." minWidth="min-w-[760px]">
          {(data || []).map((item) => {
            const [text, tone] = state(item);
            return (
              <tr key={item.id} className="border-b border-slate-100">
                <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.name}</p><p className="text-xs text-slate-500">{item.designation}</p></td>
                <td className="px-4 py-3 text-slate-700">{item.userId ? `With the account of ${item.accountName}` : "On the printed paper"}</td>
                <td className="px-4 py-3">{item.signature ? <img src={item.signature} alt={`Signature of ${item.name}`} className="h-10 object-contain" /> : <span className="text-slate-500">No picture</span>}</td>
                <td className={`px-4 py-3 ${tone}`}>{text}</td>
                <td className="px-4 py-3">{canManage && <button onClick={() => setModal({ item })} aria-label={`Change ${item.name}`} className={linkButton}>Change</button>}</td>
              </tr>
            );
          })}
        </DataTable>
      </section>
      <section className="space-y-1 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
        <h2 className="font-bold text-slate-800">How the digital signature works</h2>
        <p>When the last person has signed, the certificate is sealed with your institution&rsquo;s own key (Ed25519). The public check works the seal out again, so a certificate whose name, text or date was changed afterwards no longer passes.</p>
        <p>The seal proves that the record comes from this system and is unchanged. It is not a certificate from a licensed certifying authority under Bangladesh&rsquo;s ICT Act.</p>
      </section>
      {modal && <SignatoryForm item={modal.item} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
    </SystemShell>
  );
}
