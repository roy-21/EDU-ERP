"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { certificateApi } from "@/lib/certificateApi";
import { printCertificates } from "@/lib/certificatePaper";
import { useMe } from "@/lib/useMe";
import { CERT_STATUS, CertBadge, CertificatePaper, CertificateView } from "@/components/erp/CertificateParts";
import { todayLocal } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, ViewModal, filterClass, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Making certificates: a template, the people, a look at the result, then make them.
function Make({ start, onClose, onSaved }) {
  const { data: setup } = useData(certificateApi.templates);
  const { data: sections } = useData(certificateApi.sections);
  const templates = (setup?.templates || []).filter((item) => item.isActive);
  const [templateId, setTemplateId] = useState("");
  const template = templates.find((item) => item.id === templateId) || templates.find((item) => start?.wanted && item.name.toLowerCase().includes(start.wanted.toLowerCase().split(" ")[0])) || templates[0];
  const [who, setWho] = useState("STUDENT");
  const [sectionId, setSectionId] = useState("");
  const [search, setSearch] = useState("");
  const [people, setPeople] = useState(null);
  const [chosen, setChosen] = useState(start ? [{ id: start.studentId, fullName: start.studentName, studentNo: start.studentNo }] : []);
  const [holderName, setHolderName] = useState("");
  const [purpose, setPurpose] = useState(start?.purpose || "");
  const [issuedOn, setIssuedOn] = useState(todayLocal());
  const [words, setWords] = useState("");
  const [preview, setPreview] = useState(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const find = async (filters) => {
    setProblem("");
    try {
      setPeople(await certificateApi.people(filters));
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const body = { templateId: template?.id, studentIds: who === "STUDENT" ? chosen.map((item) => item.id) : [], holderName: who === "GUEST" ? holderName : "", purpose, issuedOn, words: words || undefined, requestId: start?.id };
  const count = who === "GUEST" ? (holderName.trim() ? 1 : 0) : chosen.length;
  const run = async (isPreview) => {
    setBusy(true);
    setProblem("");
    try {
      const result = await certificateApi.make({ ...body, ...(isPreview ? { preview: true } : {}) });
      if (isPreview) setPreview(result);
      else onSaved(result.certificates);
    } catch (err) {
      setPreview(null);
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const change = (work) => (value) => { setPreview(null); work(value); };
  const toggle = change((person) => setChosen(chosen.some((item) => item.id === person.id) ? chosen.filter((item) => item.id !== person.id) : [...chosen, person]));

  return (
    <ViewModal title={start ? `Certificate for ${start.studentName}` : "Make certificates"} onClose={onClose} wide
      actions={<>
        <button disabled={busy || !count || !template} onClick={() => run(true)} className={`${secondaryButton} disabled:opacity-50`}>See it first</button>
        <button disabled={busy || !preview} onClick={() => run(false)} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Working…" : `Make ${count || ""} certificate${count === 1 ? "" : "s"}`}</button>
      </>}>
      <div className="space-y-4">
        <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
        {setup && templates.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">There is no template in use. Make one on the <Link href="/admin/certificate/templates" className="font-medium underline">Templates</Link> page first.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium text-slate-700">Template
            <select aria-label="Template" value={template?.id || ""} onChange={(e) => change(setTemplateId)(e.target.value)} className={`${inputClass} mt-1`}>{templates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          </label>
          <label className="text-sm font-medium text-slate-700">Date on the certificate<input type="date" value={issuedOn} onChange={(e) => change(setIssuedOn)(e.target.value)} className={`${inputClass} mt-1`} /></label>
          {template?.fields.includes("purpose") && <label className="text-sm font-medium text-slate-700 sm:col-span-2">Purpose<input id="cert-purpose" value={purpose} maxLength={300} onChange={(e) => change(setPurpose)(e.target.value)} className={`${inputClass} mt-1`} /></label>}
        </div>
        {!start && (
          <div className="flex gap-4 text-sm text-slate-700">
            <label className="flex items-center gap-2"><input type="radio" name="cert-who" checked={who === "STUDENT"} onChange={() => change(setWho)("STUDENT")} /> Students</label>
            <label className="flex items-center gap-2"><input type="radio" name="cert-who" checked={who === "GUEST"} onChange={() => change(setWho)("GUEST")} /> Someone else</label>
          </div>
        )}
        {who === "GUEST" && <label className="block text-sm font-medium text-slate-700">Name on the certificate<input id="cert-holder" value={holderName} maxLength={150} onChange={(e) => change(setHolderName)(e.target.value)} className={`${inputClass} mt-1`} /></label>}
        {who === "STUDENT" && !start && (
          <div className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap gap-2">
              <select aria-label="Section" value={sectionId} onChange={(e) => { setSectionId(e.target.value); if (e.target.value) find({ sectionId: e.target.value }); }} className={`${filterClass} min-w-0 flex-1`}>
                <option value="">Choose a section…</option>
                {(sections || []).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
              </select>
              <input aria-label="Student ID or name" placeholder="or find by ID or name" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && search.trim() && find({ search: search.trim() })} className={`${filterClass} min-w-0 flex-1`} />
              <button disabled={!search.trim()} onClick={() => find({ search: search.trim() })} className={`${secondaryButton} disabled:opacity-50`}>Find</button>
            </div>
            {people && (
              <>
                {people.length > 0 && <button onClick={() => change(setChosen)(people.every((item) => chosen.some((c) => c.id === item.id)) ? [] : people)} className={`text-sm ${linkButton}`}>{people.every((item) => chosen.some((c) => c.id === item.id)) ? "Choose nobody" : `Choose all ${people.length}`}</button>}
                <ul className="max-h-48 overflow-y-auto">
                  {people.length === 0 && <li className="text-sm text-slate-500">Nobody found.</li>}
                  {people.map((item) => (
                    <li key={item.id}><label className="flex items-center gap-2 py-1 text-sm text-slate-700"><input type="checkbox" checked={chosen.some((c) => c.id === item.id)} onChange={() => toggle(item)} />{item.fullName} <span className="text-slate-500">{item.studentNo}{item.status !== "ACTIVE" ? ` · ${item.status.toLowerCase()}` : ""}</span></label></li>
                  ))}
                </ul>
              </>
            )}
            <p className="text-sm text-slate-600">{chosen.length} chosen{chosen.length ? `: ${chosen.slice(0, 5).map((item) => item.fullName).join(", ")}${chosen.length > 5 ? "…" : ""}` : ""}</p>
          </div>
        )}
        {preview && (
          <div className="space-y-2">
            <p className="text-sm text-slate-700">{preview.count === 1 ? "This is how it will look." : `The first of ${preview.count}.`} The number and the QR code are added when it is made.</p>
            <CertificatePaper certificate={{ ...preview.preview[0], layout: template.layout, colour: template.colour, issuedOn, institution: preview.institution, signatures: preview.signatures }} />
            {preview.count === 1 && (
              <label className="block text-sm font-medium text-slate-700">Change the text for this one certificate, if needed
                <textarea rows={4} maxLength={3000} value={words || preview.preview[0].body} onChange={(e) => setWords(e.target.value)} onBlur={() => words && run(true)} className={`${inputClass} mt-1`} />
              </label>
            )}
          </div>
        )}
      </div>
    </ViewModal>
  );
}

export default function CertificatePage() {
  const { can, isReady } = useMe();
  const [filters, setFilters] = useState({ status: "", search: "" });
  const key = JSON.stringify(filters);
  const load = useCallback(() => certificateApi.list(JSON.parse(key)), [key]);
  const { data, error, isLoading, reload } = useData(load);
  const { data: summary, reload: reloadSummary } = useData(certificateApi.summary);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  if (isReady && !can("certificate.read")) return <NoAccess />;
  const refresh = () => { reload(); reloadSummary(); };
  const made = (items) => {
    const waiting = items.filter((item) => item.status === "WAITING").length;
    setModal(null);
    setNotice(waiting ? `${items.length} made. ${waiting} wait for signatures; the signatories are told.` : `${items.length} issued. Students find theirs in the portal.`);
    refresh();
  };
  const stop = async (item) => {
    const revoke = item.status === "ISSUED";
    const reason = window.prompt(revoke ? `Why is ${item.title} of ${item.holderName} revoked? Anyone who checks it will see that it is not valid.` : `Why is ${item.title} of ${item.holderName} stopped?`);
    if (!reason?.trim()) return;
    setProblem("");
    try {
      await (revoke ? certificateApi.revoke : certificateApi.cancel)(item.id, reason);
      setModal(null);
      setNotice(revoke ? "Revoked." : "Stopped.");
      refresh();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const printAll = async () => {
    setProblem("");
    try {
      const issued = (data || []).filter((item) => item.status === "ISSUED").slice(0, 50);
      printCertificates(await Promise.all(issued.map((item) => certificateApi.get(item.id))));
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const requests = summary?.requests || [];
  return (
    <SystemShell title="Certificates" subtitle="Made from templates, signed by the right people, and checked by anyone with the code on the paper." actions={
      <>
        <Link href="/admin/certificate/templates" className={secondaryButton}>Templates</Link>
        <Link href="/admin/certificate/digital-signature" className={secondaryButton}>Signatories</Link>
        <Link href="/admin/certificate/sign" className={secondaryButton}>To sign</Link>
        <Link href="/admin/certificate/online-verification" className={secondaryButton}>Checks</Link>
        {can("certificate.create") && <button onClick={() => setModal({ type: "make" })} className={primaryButton}>Make certificates</button>}
      </>
    }>
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <StatGrid isLoading={!summary} stats={[
        { label: "Issued", value: summary?.issued }, { label: "Waiting for signatures", value: summary?.waiting }, { label: "Revoked", value: summary?.revoked }, { label: "Checked in 30 days", value: summary?.checks },
      ]} />
      {requests.length > 0 && can("certificate.create") && (
        <section className="rounded-xl border border-blue-200 bg-blue-50 p-4">
          <h2 className="font-bold text-slate-800">Approved requests without a certificate</h2>
          <ul className="mt-2 divide-y divide-blue-100">
            {requests.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm text-slate-700">
                <span><strong>{item.studentName}</strong> ({item.studentNo}): {item.wanted}{item.purpose ? `, for ${item.purpose}` : ""}</span>
                <button onClick={() => setModal({ type: "make", start: item })} className={secondaryButton}>Make it</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        <select aria-label="Status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={filterClass}>
          <option value="">Every status</option>
          {Object.entries(CERT_STATUS).map(([id, [label]]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <input aria-label="Search" placeholder="Name, ID, heading or code" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} className={filterClass} />
        <button disabled={!(data || []).some((item) => item.status === "ISSUED")} onClick={printAll} className={`${secondaryButton} disabled:opacity-50`}>Print the issued ones shown</button>
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Number", "Holder", "Certificate", "Date", "Status", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="No certificates here." minWidth="min-w-[820px]">
          {(data || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-4 py-3 font-mono text-xs text-slate-600">{item.number}</td>
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.holderName}</p><p className="text-xs text-slate-500">{item.holderNo || "guest"}</p></td>
              <td className="px-4 py-3 text-slate-700">{item.title}</td>
              <td className="px-4 py-3 text-slate-600">{item.issuedOn}</td>
              <td className="px-4 py-3"><CertBadge status={item.status} />{item.status === "WAITING" && <p className="mt-1 text-xs text-slate-500">{item.signatures.filter((s) => !s.signedAt && !s.onPaper).map((s) => s.name).join(", ")}</p>}{item.statusNote && <p className="mt-1 max-w-xs text-xs text-slate-600">{item.statusNote}</p>}</td>
              <td className="px-4 py-3">
                <span className="flex gap-3">
                  <button onClick={() => setModal({ type: "view", id: item.id })} aria-label={`Open ${item.number}`} className={linkButton}>Open</button>
                  {item.status === "ISSUED" && can("certificate.approve") && <button onClick={() => stop(item)} aria-label={`Revoke ${item.number}`} className="font-medium text-red-700 hover:text-red-900">Revoke</button>}
                  {item.status === "WAITING" && can("certificate.create", "certificate.approve") && <button onClick={() => stop(item)} aria-label={`Stop ${item.number}`} className="font-medium text-red-700 hover:text-red-900">Stop</button>}
                </span>
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal?.type === "make" && <Make start={modal.start} onClose={() => setModal(null)} onSaved={made} />}
      {modal?.type === "view" && <CertificateView id={modal.id} load={certificateApi.get} onClose={() => setModal(null)} />}
    </SystemShell>
  );
}
