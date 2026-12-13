"use client";

import { useRef, useState } from "react";
import { certificateApi } from "@/lib/certificateApi";
import { COLOURS } from "@/lib/certificatePaper";
import { useMe } from "@/lib/useMe";
import { CertificatePaper, certificateCrumbs } from "@/components/erp/CertificateParts";
import { todayLocal } from "@/components/erp/ExamParts";
import { ErrorBanner, NoAccess, SelectField, SystemShell, TextField, dangerButton, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const SAMPLE = { name: "Amina Rahman", studentId: "BSC-2026-0001", program: "BSc in Computer Science", department: "Computer Science", section: "Semester 8, section A", session: "2026", guardian: "Abdur Rahman", dateOfBirth: "4 May 2004", admitted: "1 January 2023", cgpa: "3.75", institution: "Your institution", date: "today", purpose: "higher studies" };
const filled = (body) => body.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (whole, field) => SAMPLE[field] ?? whole);

function Editor({ template, fields, signatories, onClose, onSaved }) {
  const [form, setForm] = useState({ name: template?.name || "", title: template?.title || "", body: template?.body || "This is to certify that {{name}} ", layout: template?.layout || "LANDSCAPE", colour: template?.colour || "BLUE", signatoryIds: template?.signatoryIds || [], isActive: template?.isActive !== false });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const words = useRef(null);
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const insert = (key) => {
    const box = words.current;
    const at = box ? box.selectionStart : form.body.length;
    set("body")(`${form.body.slice(0, at)}{{${key}}}${form.body.slice(box ? box.selectionEnd : at)}`);
  };
  const save = async () => {
    setBusy(true);
    setProblem("");
    try {
      await certificateApi.saveTemplate(template?.id, form);
      onSaved();
    } catch (err) {
      setProblem(friendlyError(err));
      setBusy(false);
    }
  };
  const chosen = form.signatoryIds.map((id) => signatories.find((item) => item.id === id)).filter(Boolean);
  return (
    <section className="grid gap-5 rounded-xl border border-slate-200 bg-white p-4 lg:grid-cols-2">
      <div className="space-y-3">
        <h2 className="font-bold text-slate-800">{template ? `Change ${template.name}` : "New template"}</h2>
        <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
        <TextField id="ct-name" label="Name of the template *" value={form.name} maxLength={100} onChange={set("name")} />
        <TextField id="ct-title" label="Heading on the certificate *" value={form.title} maxLength={150} onChange={set("title")} />
        <label className="block text-sm font-medium text-slate-700">Text *
          <textarea ref={words} id="ct-body" rows={7} maxLength={3000} value={form.body} onChange={(e) => set("body")(e.target.value)} className={`${inputClass} mt-1`} />
        </label>
        <div>
          <p className="text-sm text-slate-600">Put in a word that is filled in for each person:</p>
          <div className="mt-1 flex flex-wrap gap-1">{fields.map((item) => <button key={item.key} type="button" onClick={() => insert(item.key)} className="rounded-full border border-slate-300 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50">{item.label}</button>)}</div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField id="ct-layout" label="Paper" value={form.layout} onChange={set("layout")} options={[{ value: "LANDSCAPE", label: "A4, wide" }, { value: "PORTRAIT", label: "A4, tall" }]} />
          <SelectField id="ct-colour" label="Colour" value={form.colour} onChange={set("colour")} options={Object.entries(COLOURS).map(([value, [label]]) => ({ value, label }))} />
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-slate-700">Signatures, left to right (up to four)</legend>
          {signatories.length === 0 && <p className="text-sm text-slate-500">Add the people who sign on the Signatories page. Without one, certificates are issued at once.</p>}
          {signatories.filter((item) => item.isActive || form.signatoryIds.includes(item.id)).map((item) => (
            <label key={item.id} className="flex items-center gap-2 py-1 text-sm text-slate-700">
              <input type="checkbox" checked={form.signatoryIds.includes(item.id)} onChange={(e) => set("signatoryIds")(e.target.checked ? [...form.signatoryIds, item.id] : form.signatoryIds.filter((id) => id !== item.id))} />
              {item.name}, {item.designation}{item.userId ? "" : " (signs on paper)"}
            </label>
          ))}
        </fieldset>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive")(e.target.checked)} /> In use</label>
        <div className="flex gap-2">
          <button disabled={busy} onClick={save} className={`${primaryButton} disabled:opacity-50`}>Save template</button>
          <button onClick={onClose} className={secondaryButton}>Cancel</button>
        </div>
        <p className="text-xs text-slate-500">Certificates made before keep the words they had.</p>
      </div>
      <div className="space-y-2">
        <p className="text-sm text-slate-600">With made-up details:</p>
        <CertificatePaper certificate={{ title: form.title || "Heading", body: filled(form.body), layout: form.layout, colour: form.colour, institution: SAMPLE.institution, issuedOn: todayLocal(), signatures: chosen.map((item) => ({ name: item.name, designation: item.designation, picture: item.signature })) }} />
      </div>
    </section>
  );
}

export default function TemplatesPage() {
  const { can, isReady } = useMe();
  const { data, error, reload } = useData(certificateApi.templates);
  const { data: signatories } = useData(certificateApi.signatories);
  const [editing, setEditing] = useState(null);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  if (isReady && !can("certificate.read")) return <NoAccess />;
  const canManage = can("certificate.approve");
  const run = async (work, text) => {
    setProblem("");
    try {
      await work();
      setNotice(text);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const templates = data?.templates || [];
  return (
    <SystemShell title="Certificate templates" subtitle="The words and look of each kind of certificate." crumbs={certificateCrumbs} actions={canManage && !editing && <button onClick={() => setEditing({})} className={primaryButton}>New template</button>}>
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {editing && data && signatories && <Editor key={editing.id || "new"} template={editing.id ? editing : null} fields={data.fields} signatories={signatories} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setNotice("Template saved."); reload(); }} />}
      {data && templates.length === 0 && !editing && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-center">
          <p className="text-slate-700">No templates yet.</p>
          {canManage && <button onClick={() => run(certificateApi.addReadyMade, "Four templates added. Change their words as you like.")} className={`${secondaryButton} mx-auto`}>Start with four ready-made ones</button>}
        </section>
      )}
      {!editing && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {templates.map((item) => (
            <article key={item.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <CertificatePaper certificate={{ title: item.title, body: filled(item.body), layout: item.layout, colour: item.colour, institution: SAMPLE.institution, issuedOn: todayLocal(), signatures: item.signatoryIds.map((id) => (signatories || []).find((s) => s.id === id)).filter(Boolean).map((s) => ({ name: s.name, designation: s.designation })) }} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><p className="font-medium text-slate-800">{item.name}</p><p className="text-xs text-slate-500">{item.issued} made{item.isActive ? "" : " · not in use"}</p></div>
                {canManage && <span className="flex gap-3 text-sm"><button onClick={() => setEditing(item)} aria-label={`Change ${item.name}`} className={linkButton}>Change</button><button onClick={() => window.confirm(`Delete the template ${item.name}? Certificates made from it stay.`) && run(() => certificateApi.deleteTemplate(item.id), "Template deleted.")} aria-label={`Delete ${item.name}`} className={dangerButton}>Delete</button></span>}
              </div>
            </article>
          ))}
        </div>
      )}
    </SystemShell>
  );
}
