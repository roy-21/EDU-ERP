"use client";

import { Suspense, useCallback, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { studentsApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import { Attendance, EmergencyCard, Finance, HealthTables, HealthView, Institutions, Performance } from "@/components/erp/LifelongViews";
import { ErrorBanner, NoAccess, SystemShell, dangerButton, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

function ProfileForm({ studentId, profile, onSaved, onError }) {
  const [form, setForm] = useState(() => ({
    allergies: profile.allergies.length ? profile.allergies : [],
    conditions: profile.conditions.length ? profile.conditions : [],
    medications: profile.medications, emergencyInstructions: profile.emergencyInstructions, disabilities: profile.disabilities, doctor: profile.doctor,
  }));
  const [busy, setBusy] = useState(false);
  const setRow = (key, index, patch) => setForm({ ...form, [key]: form[key].map((row, at) => (at === index ? { ...row, ...patch } : row)) });
  const save = async () => {
    setBusy(true);
    try {
      await studentsApi.saveHealthProfile(studentId, { ...form, allergies: form.allergies.filter((a) => a.name.trim()), conditions: form.conditions.filter((c) => c.name.trim()) });
      onSaved("Health profile saved.");
    } catch (err) {
      onError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3">
      <p className="text-sm font-medium text-slate-700">Allergies</p>
      {form.allergies.map((a, index) => (
        <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr_3fr_auto]">
          <input aria-label={`Allergy ${index + 1}`} placeholder="Allergy, e.g. peanuts" value={a.name} onChange={(e) => setRow("allergies", index, { name: e.target.value })} className={inputClass} />
          <select aria-label={`Severity ${index + 1}`} value={a.severity || "MILD"} onChange={(e) => setRow("allergies", index, { severity: e.target.value })} className={inputClass}>
            <option value="MILD">Mild</option><option value="MODERATE">Moderate</option><option value="SEVERE">Severe</option>
          </select>
          <input aria-label={`Reaction ${index + 1}`} placeholder="Reaction" value={a.reaction || ""} onChange={(e) => setRow("allergies", index, { reaction: e.target.value })} className={inputClass} />
          <button onClick={() => setForm({ ...form, allergies: form.allergies.filter((_, at) => at !== index) })} className={dangerButton}>Remove</button>
        </div>
      ))}
      <button onClick={() => setForm({ ...form, allergies: [...form.allergies, { name: "", severity: "MILD", reaction: "" }] })} className={linkButton}>+ Add allergy</button>
      <p className="text-sm font-medium text-slate-700">Conditions</p>
      {form.conditions.map((c, index) => (
        <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr_3fr_auto]">
          <input aria-label={`Condition ${index + 1}`} placeholder="Condition, e.g. asthma" value={c.name} onChange={(e) => setRow("conditions", index, { name: e.target.value })} className={inputClass} />
          <input aria-label={`Since ${index + 1}`} placeholder="Since" value={c.since || ""} onChange={(e) => setRow("conditions", index, { since: e.target.value })} className={inputClass} />
          <input aria-label={`Notes ${index + 1}`} placeholder="Notes" value={c.notes || ""} onChange={(e) => setRow("conditions", index, { notes: e.target.value })} className={inputClass} />
          <button onClick={() => setForm({ ...form, conditions: form.conditions.filter((_, at) => at !== index) })} className={dangerButton}>Remove</button>
        </div>
      ))}
      <button onClick={() => setForm({ ...form, conditions: [...form.conditions, { name: "", since: "", notes: "" }] })} className={linkButton}>+ Add condition</button>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[["medications", "Medicines"], ["emergencyInstructions", "What to do in an emergency"], ["disabilities", "Disabilities"], ["doctor", "Doctor (name, phone)"]].map(([key, label]) => (
          <label key={key} className="text-sm text-slate-700">{label}<textarea rows={2} maxLength={1000} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputClass} /></label>
        ))}
      </div>
      <button onClick={save} disabled={busy} className={`${primaryButton} disabled:opacity-50`}>Save health profile</button>
    </div>
  );
}

function EntryForms({ studentId, onSaved, onError }) {
  const [vaccine, setVaccine] = useState({ vaccine: "", dose: "", givenOn: today(), givenBy: "" });
  const [checkup, setCheckup] = useState({ checkedOn: today(), heightCm: "", weightKg: "", vision: "", bloodPressure: "", dental: "", findings: "", advice: "", checkedBy: "" });
  const run = async (work, text, reset) => {
    try {
      await work();
      reset();
      onSaved(text);
    } catch (err) {
      onError(friendlyError(err));
    }
  };
  const field = (state, setState, key, label, type = "text") => (
    <label key={key} className="text-sm text-slate-700">{label}<input type={type} value={state[key]} onChange={(e) => setState({ ...state, [key]: e.target.value })} className={inputClass} /></label>
  );
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <div className="space-y-2 rounded-lg border border-slate-200 p-3">
        <p className="text-sm font-medium text-slate-700">Record a vaccination</p>
        <div className="grid grid-cols-2 gap-2">
          {field(vaccine, setVaccine, "vaccine", "Vaccine *")}{field(vaccine, setVaccine, "dose", "Dose")}
          {field(vaccine, setVaccine, "givenOn", "Given on *", "date")}{field(vaccine, setVaccine, "givenBy", "Given by")}
        </div>
        <button disabled={!vaccine.vaccine.trim()} onClick={() => run(() => studentsApi.addVaccination(studentId, vaccine), "Vaccination recorded.", () => setVaccine({ ...vaccine, vaccine: "", dose: "" }))} className={`${secondaryButton} disabled:opacity-50`}>Add vaccination</button>
      </div>
      <div className="space-y-2 rounded-lg border border-slate-200 p-3">
        <p className="text-sm font-medium text-slate-700">Record a health checkup</p>
        <div className="grid grid-cols-3 gap-2">
          {field(checkup, setCheckup, "checkedOn", "Date *", "date")}{field(checkup, setCheckup, "heightCm", "Height (cm)", "number")}{field(checkup, setCheckup, "weightKg", "Weight (kg)", "number")}
          {field(checkup, setCheckup, "vision", "Vision")}{field(checkup, setCheckup, "bloodPressure", "Blood pressure")}{field(checkup, setCheckup, "dental", "Dental")}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{field(checkup, setCheckup, "findings", "Findings")}{field(checkup, setCheckup, "advice", "Advice")}{field(checkup, setCheckup, "checkedBy", "Checked by")}</div>
        <button onClick={() => run(() => studentsApi.addCheckup(studentId, checkup), "Checkup recorded.", () => setCheckup({ ...checkup, heightCm: "", weightKg: "", vision: "", bloodPressure: "", dental: "", findings: "", advice: "" }))} className={secondaryButton}>Add checkup</button>
      </div>
    </div>
  );
}

function Record() {
  const id = useSearchParams().get("id") || "";
  const { can, isReady } = useMe();
  const [school, setSchool] = useState(null);
  const load = useCallback(() => studentsApi.lifelong(id, school), [id, school]);
  const { data, error, reload } = useData(load);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [editing, setEditing] = useState(false);
  if (isReady && !can("student.read")) return <NoAccess />;
  const record = data;
  const current = Boolean(record?.enrollments.some((e) => e.here && ["ACTIVE", "SUSPENDED"].includes(e.status)));
  const canEditHealth = can("student.health") && current;
  const saved = (text) => { setMessage(text); setProblem(""); setEditing(false); reload(); };
  const remove = async (kind, entry) => {
    if (!window.confirm(`Remove this ${kind === "vaccinations" ? `vaccination (${entry.vaccine})` : `checkup (${entry.checkedOn})`}? The removal is logged.`)) return;
    try {
      await studentsApi.removeHealthEntry(id, kind, entry.id);
      saved("Removed.");
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };

  return (
    <SystemShell
      title={record ? `${record.identity.nameEn}: Lifelong Record` : "Lifelong Record"}
      subtitle={record ? `${record.identity.permanentId ? `Permanent ID ${record.identity.permanentId}` : "Identity not verified yet"}${record.identity.nameBn ? ` · ${record.identity.nameBn}` : ""}${record.identity.dateOfBirth ? ` · born ${record.identity.dateOfBirth}` : ""}` : "Everything the student did at every institution."}
      crumbs={[{ href: "/admin/student/information", label: "Students" }]}
      actions={<Link href={`/admin/student/information?open=${id}`} className={secondaryButton}>Back to the student</Link>}
    >
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{message}</p>}
      {!data && !error && <p className="text-sm text-slate-500">Loading...</p>}
      {record && (
        <div className="space-y-8">
          <EmergencyCard emergency={record.emergency} />
          <Institutions enrollments={record.enrollments} hidden={record.hiddenInstitutions} schools={record.schools} selected={school} onSelect={setSchool} />
          <Performance performance={record.performance} terms={record.terms} />
          <Attendance attendance={record.attendance} />
          {record.finance ? <Finance finance={record.finance} /> : <p className="text-sm text-slate-500">Fees and payments need finance permission.</p>}
          {record.health ? (
            <HealthView health={record.health}>
              {canEditHealth && !editing && <button onClick={() => setEditing(true)} className={secondaryButton}>Edit health profile</button>}
              {canEditHealth && editing && <ProfileForm studentId={id} profile={record.health.profile} onSaved={saved} onError={setProblem} />}
              <HealthTables health={record.health} onRemove={canEditHealth ? remove : null} />
              {canEditHealth && <EntryForms studentId={id} onSaved={saved} onError={setProblem} />}
              {!current && <p className="text-xs text-slate-500">Only the institution where the student studies now adds to the health record.</p>}
              <p className="text-xs text-slate-500">Opening the health record is logged in the student&apos;s identity history.</p>
            </HealthView>
          ) : <p className="text-sm text-slate-500">The full health record needs the health records permission. The emergency card above is for everyone looking after the student.</p>}
        </div>
      )}
    </SystemShell>
  );
}

export default function LifelongRecordPage() {
  return (
    <Suspense fallback={null}>
      <Record />
    </Suspense>
  );
}
