"use client";

import { useCallback, useState } from "react";
import { studentsApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import FieldDesigner, { finishFields } from "@/components/erp/FieldDesigner";
import { ErrorBanner, NoAccess, SystemShell, friendlyError, primaryButton, useData } from "@/components/erp/ui";

const MODES = [["REQUIRED", "Required"], ["OPTIONAL", "Optional"], ["HIDDEN", "Not asked"]];
const GROUPS = ["Personal", "Parents", "Admission", "Additional"];

function Settings({ initial }) {
  const [modes, setModes] = useState(() => Object.fromEntries(initial.fields.map((field) => [field.key, field.mode])));
  const [customFields, setCustomFields] = useState(initial.customFields);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const save = async () => {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const saved = await studentsApi.saveAdmissionForm({ fields: modes, customFields: finishFields(customFields.filter((field) => field.label.trim())) });
      setCustomFields(saved.customFields);
      setNotice("Saved. The admission form uses these settings now.");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
        Always asked: {initial.alwaysRequired.join(" and ")}. Required documents are checked when the identity is verified, not at admission,
        so a student can be admitted before every paper is in. Verification also always needs the date of birth, the gender and a birth registration number or NID.
      </p>
      {GROUPS.map((group) => (
        <section key={group} className="rounded-xl border border-slate-200 bg-white">
          <h2 className="border-b border-slate-100 px-5 py-3 font-semibold text-slate-800">{group}</h2>
          <ul className="divide-y divide-slate-100">
            {initial.fields.filter((field) => field.group === group).map((field) => (
              <li key={field.key} className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-slate-700">
                  {field.label}
                  {field.document && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">upload</span>}
                  {field.sensitive && <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">sensitive</span>}
                </span>
                <div className="flex gap-1" role="radiogroup" aria-label={field.label}>
                  {MODES.map(([mode, text]) => (
                    <label key={mode} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium ${modes[field.key] === mode ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 text-slate-600 hover:bg-slate-50"}`}>
                      <input type="radio" name={field.key} value={mode} checked={modes[field.key] === mode} onChange={() => setModes({ ...modes, [field.key]: mode })} className="sr-only" />
                      {text}
                    </label>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <h2 className="font-semibold text-slate-800">This institution&apos;s own fields</h2>
          <p className="text-xs text-slate-500">Shown at the end of the admission form, for example transport, house or hostel preference. Saved answers keep the version they were given in.</p>
        </div>
        <FieldDesigner fields={customFields} onChange={setCustomFields} lockedIds={initial.customFields.map((field) => field.id)} />
      </section>
      <button onClick={save} disabled={saving} className={`${primaryButton} disabled:opacity-50`}>{saving ? "Saving..." : "Save the admission form"}</button>
    </div>
  );
}

export default function AdmissionFormSetupPage() {
  const { can, isReady } = useMe();
  const load = useCallback(() => studentsApi.admissionForm(), []);
  const { data, error } = useData(load);
  if (isReady && !can("student.manage_admission_form")) return <NoAccess />;
  return (
    <SystemShell
      title="Admission Form Setup"
      subtitle="Choose which admission fields are required, optional or not asked at this institution, and add your own."
      crumbs={[{ href: "/admin/student/information", label: "Students" }]}
    >
      <ErrorBanner message={error} />
      {!data && !error && <p className="text-sm text-slate-500">Loading...</p>}
      {data && <Settings initial={data} />}
    </SystemShell>
  );
}
