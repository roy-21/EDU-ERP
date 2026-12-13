"use client";

import { Suspense, useCallback, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { structureApi, studentsApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import DynamicFields from "@/components/erp/DynamicForm";
import {
  ErrorBanner,
  Field,
  NoAccess,
  SystemShell,
  dangerButton,
  friendlyError,
  inputClass,
  linkButton,
  primaryButton,
  secondaryButton,
  useData,
} from "@/components/erp/ui";

const BLOOD_GROUPS = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const UPLOADS = [
  { key: "photo", type: "STUDENT_PHOTO", accept: "image/png,image/jpeg" },
  { key: "fatherPhoto", type: "FATHER_PHOTO", accept: "image/png,image/jpeg" },
  { key: "motherPhoto", type: "MOTHER_PHOTO", accept: "image/png,image/jpeg" },
  { key: "birthCertificate", type: "BIRTH_CERTIFICATE", accept: "image/png,image/jpeg,application/pdf" },
  { key: "previousCertificate", type: "PREVIOUS_CERTIFICATE", accept: "image/png,image/jpeg,application/pdf" },
];
const emptyParent = { name: "", nid: "", occupation: "", phone: "" };
const isMasked = (value) => typeof value === "string" && value.includes("•");

const toBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
  reader.readAsDataURL(file);
});

const loadPage = (id) => Promise.all([
  studentsApi.admissionForm(), structureApi.list("programs"), structureApi.list("sections"), id ? studentsApi.get(id) : Promise.resolve(null),
]);

const startingForm = (record, programs) => {
  const i = record?.identity;
  const s = record?.student;
  return {
    fullName: s?.fullName || "", nameBn: i?.nameBn || "", dateOfBirth: i?.dateOfBirth || "", gender: i?.gender || "",
    birthRegNo: i?.birthRegNo || "", nid: i?.nid || "", bloodGroup: i?.bloodGroup || "", nationality: i?.nationality || (record ? "" : "Bangladeshi"),
    religion: i?.religion || "", address: i?.presentAddress || "", permanentAddress: i?.permanentAddress || "", phone: i?.phone || "", email: i?.email || "",
    father: { ...emptyParent, ...(i?.father || {}) }, mother: { ...emptyParent, ...(i?.mother || {}) },
    guardian: { name: s?.guardian?.name || "", phone: s?.guardian?.phone || "", email: s?.guardian?.email || "", relationship: s?.guardian?.relationship || "" },
    emergencyContact: { name: "", relationship: "", phone: "", ...(i?.emergencyContact || {}) },
    medicalNotes: i?.medicalNotes || "", specialNeeds: i?.specialNeeds || "",
    programId: s?.programId || programs.find((p) => p.status === "ACTIVE")?.id || "", sectionId: s?.sectionId || "",
    rollNo: record?.admission?.rollNo || "", admissionDate: "", studentNo: "",
    previousEducation: record?.admission?.previousEducation || [], customAnswers: record?.admission?.customAnswers || {},
  };
};

function Section({ title, hint, children }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-800">{title}</h2>
      {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

function Input({ id, label, value, onChange, type = "text", disabled, note, wide, ...props }) {
  return (
    <div className={wide ? "sm:col-span-2 lg:col-span-3" : ""}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">{label}</label>
      <input id={id} type={type} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={inputClass} {...props} />
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  );
}

function AdmissionForm({ settings, programs, sections, record, canSeeSensitive }) {
  const router = useRouter();
  const editing = Boolean(record);
  const [form, setForm] = useState(() => startingForm(record, programs));
  const [files, setFiles] = useState({});
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(null);

  const modes = Object.fromEntries(settings.fields.map((field) => [field.key, field.mode]));
  const show = (key) => modes[key] !== "HIDDEN";
  const label = (key, text) => `${text}${modes[key] === "REQUIRED" ? " *" : ""}`;
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value, ...(key === "programId" ? { sectionId: "" } : {}) }));
  const setIn = (group, key) => (value) => setForm((previous) => ({ ...previous, [group]: { ...previous[group], [key]: value } }));
  // A sensitive number already on file that this user may not see stays as it is.
  const locked = (value) => editing && !canSeeSensitive && isMasked(value);
  const lockNote = "Recorded. Changing it needs permission to see sensitive details.";

  const checkNow = async () => {
    if (!form.birthRegNo && !form.nid && !(form.fullName && form.dateOfBirth)) return;
    try {
      const result = await studentsApi.checkDuplicates({
        fullName: form.fullName || undefined, nameBn: form.nameBn || undefined, dateOfBirth: form.dateOfBirth || undefined,
        birthRegNo: locked(form.birthRegNo) ? undefined : form.birthRegNo || undefined, nid: locked(form.nid) ? undefined : form.nid || undefined,
        excludeIdentityId: record?.identity?.id,
      });
      setDuplicate(result.clear ? null : result);
      setConfirmed(false);
    } catch {
      // A half-typed number is reported when the form is saved.
    }
  };

  const body = () => {
    const parent = (value) => {
      const result = { name: value.name, occupation: value.occupation, phone: value.phone };
      if (!locked(value.nid)) result.nid = value.nid;
      return result;
    };
    const result = {
      fullName: form.fullName, programId: form.programId, sectionId: form.sectionId || null,
      guardian: form.guardian,
    };
    const optional = {
      nameBn: form.nameBn, dateOfBirth: form.dateOfBirth || null, gender: form.gender, bloodGroup: form.bloodGroup, nationality: form.nationality,
      religion: form.religion, address: form.address, permanentAddress: form.permanentAddress, phone: form.phone, email: form.email,
      rollNo: form.rollNo, emergencyContact: form.emergencyContact,
      previousEducation: form.previousEducation.filter((row) => row.institution.trim()),
    };
    const fieldOf = { address: "presentAddress", emergencyContact: "emergencyContact", previousEducation: "previousEducation" };
    for (const [key, value] of Object.entries(optional)) if (show(fieldOf[key] || key)) result[key] = value;
    for (const key of ["birthRegNo", "nid", "medicalNotes", "specialNeeds"]) if (show(key) && !locked(form[key])) result[key] = form[key];
    result.father = parent(form.father);
    result.mother = parent(form.mother);
    if (settings.customFields.length) result.customAnswers = form.customAnswers;
    if (!editing) {
      if (form.studentNo) result.studentNo = form.studentNo;
      if (form.admissionDate) result.admissionDate = form.admissionDate;
    }
    if (confirmed) result.confirmNotDuplicate = true;
    return result;
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const student = editing ? await studentsApi.update(record.student.id, body()) : await studentsApi.create(body());
      // Where the institution wants approval first, nobody is admitted yet, so there is no record to put files on.
      if (student.approval) {
        setDone({ approval: student.approval, files: UPLOADS.filter((upload) => files[upload.key]).map((upload) => files[upload.key].name) });
        window.scrollTo({ top: 0 });
        return;
      }
      const failed = [];
      for (const upload of UPLOADS) {
        const file = files[upload.key];
        if (!file) continue;
        try {
          await studentsApi.uploadDocument(student.id, { documentType: upload.type, fileName: file.name, contentBase64: await toBase64(file) });
        } catch (err) {
          failed.push(`${file.name}: ${friendlyError(err)}`);
        }
      }
      if (failed.length) setDone({ student, failed });
      else router.push(`/admin/student/information?open=${student.id}`);
    } catch (err) {
      if (err.details?.code === "POSSIBLE_DUPLICATE" || err.details?.code === "EXISTS_ELSEWHERE" || err.details?.code === "ALREADY_HERE") {
        setDuplicate({ message: err.message, ...err.details });
        setError("");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        setError(friendlyError(err));
      }
    } finally {
      setSaving(false);
    }
  };

  if (done?.approval) {
    return (
      <div role="status" className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="font-semibold">{done.approval.title} is waiting for approval as {done.approval.referenceNo}.</p>
        <p>The student is admitted, with a student number, when someone else approves it. Until then nothing is in the student list.</p>
        {done.files.length > 0 && <p className="font-medium">These files were not kept. Upload them on the student&apos;s record after the approval: {done.files.join(", ")}.</p>}
        <Link href={`/admin/application/${done.approval.id}`} className={linkButton}>Follow the request</Link>
      </div>
    );
  }
  if (done) {
    return (
      <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <p className="font-semibold">{done.student.fullName} ({done.student.studentNo}) is saved, but some files were not uploaded:</p>
        <ul className="list-disc pl-5">{done.failed.map((line) => <li key={line}>{line}</li>)}</ul>
        <Link href={`/admin/student/information?open=${done.student.id}`} className={linkButton}>Open the student&apos;s record to add them</Link>
      </div>
    );
  }

  const programSections = sections.filter((s) => s.programId === form.programId);
  const fileInput = (key, text) => {
    const upload = UPLOADS.find((item) => item.key === key);
    const existing = record?.documents?.find((doc) => doc.type === upload.type);
    return show(key) && (
      <div>
        <label htmlFor={`file-${key}`} className="mb-1 block text-sm font-medium text-slate-700">{label(key, text)}</label>
        <input id={`file-${key}`} type="file" accept={upload.accept} onChange={(e) => setFiles({ ...files, [key]: e.target.files?.[0] || null })} className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm" />
        <p className="mt-1 text-xs text-slate-500">{existing ? `On file: ${existing.fileName}. A new file replaces it.` : "JPG or PNG" + (upload.accept.includes("pdf") ? " or PDF" : "") + ", up to 5 MB."}</p>
      </div>
    );
  };

  return (
    <form onSubmit={save} className="space-y-5" noValidate>
      {duplicate && (
        <div role="alert" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">{duplicate.message}</p>
          {duplicate.code === "ALREADY_HERE" && <Link href={`/admin/student/information?open=${duplicate.studentId}`} className={linkButton}>Open {duplicate.studentNo}</Link>}
          {duplicate.code === "EXISTS_ELSEWHERE" && <Link href="/admin/student/transfer" className={linkButton}>Admit by transfer</Link>}
          {duplicate.candidates?.length > 0 && (
            <>
              <ul className="space-y-1">
                {duplicate.candidates.map((c, index) => (
                  <li key={c.studentId || index} className="rounded-lg bg-white px-3 py-2">
                    {c.where === "THIS_INSTITUTION"
                      ? <><Link href={`/admin/student/information?open=${c.studentId}`} className={linkButton}>{c.name} ({c.studentNo})</Link> · admitted here · {c.status.toLowerCase()}</>
                      : <>{c.name} · at another institution</>}
                    {" "}· born {c.dateOfBirth}{c.fatherName ? ` · father ${c.fatherName}` : ""}
                  </li>
                ))}
              </ul>
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                I have checked: this is a different child. Save anyway (this is recorded).
              </label>
            </>
          )}
        </div>
      )}
      <ErrorBanner message={error} onDismiss={() => setError("")} />

      <Section title="Personal information" hint="The person's lifelong identity. It follows the student to any institution.">
        <Input id="ad-name" label="Full name (English) *" value={form.fullName} onChange={set("fullName")} onBlur={checkNow} maxLength={150} required />
        {show("nameBn") && <Input id="ad-name-bn" label={label("nameBn", "Name in Bangla")} value={form.nameBn} onChange={set("nameBn")} maxLength={150} lang="bn" />}
        {show("dateOfBirth") && <Input id="ad-dob" type="date" label={label("dateOfBirth", "Date of birth")} value={form.dateOfBirth} onChange={set("dateOfBirth")} onBlur={checkNow} />}
        {show("gender") && (
          <Field id="ad-gender" label={label("gender", "Gender")}>
            <select id="ad-gender" value={form.gender} onChange={(e) => set("gender")(e.target.value)} className={inputClass}>
              <option value="">Not given</option><option value="MALE">Male</option><option value="FEMALE">Female</option><option value="OTHER">Other</option>
            </select>
          </Field>
        )}
        {show("birthRegNo") && <Input id="ad-brn" label={label("birthRegNo", "Birth registration number")} value={form.birthRegNo} onChange={set("birthRegNo")} onBlur={checkNow} inputMode="numeric" maxLength={20} disabled={locked(form.birthRegNo)} note={locked(form.birthRegNo) ? lockNote : "17 digits, as on the birth certificate."} />}
        {show("nid") && <Input id="ad-nid" label={label("nid", "National ID (NID)")} value={form.nid} onChange={set("nid")} onBlur={checkNow} inputMode="numeric" maxLength={20} disabled={locked(form.nid)} note={locked(form.nid) ? lockNote : "If the student has one."} />}
        {show("bloodGroup") && (
          <Field id="ad-blood" label={label("bloodGroup", "Blood group")}>
            <select id="ad-blood" value={form.bloodGroup} onChange={(e) => set("bloodGroup")(e.target.value)} className={inputClass}>
              {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group || "Not known"}</option>)}
            </select>
          </Field>
        )}
        {show("nationality") && <Input id="ad-nationality" label={label("nationality", "Nationality")} value={form.nationality} onChange={set("nationality")} maxLength={60} />}
        {show("religion") && <Input id="ad-religion" label={label("religion", "Religion")} value={form.religion} onChange={set("religion")} maxLength={40} note="Optional to share." />}
        {show("phone") && <Input id="ad-phone" label={label("phone", "Phone")} value={form.phone} onChange={set("phone")} maxLength={30} />}
        {show("email") && <Input id="ad-email" type="email" label={label("email", "Email (portal sign-in goes here)")} value={form.email} onChange={set("email")} maxLength={255} />}
        {show("presentAddress") && <Input id="ad-address" label={label("presentAddress", "Present address")} value={form.address} onChange={set("address")} maxLength={500} wide />}
        {show("permanentAddress") && <Input id="ad-paddress" label={label("permanentAddress", "Permanent address")} value={form.permanentAddress} onChange={set("permanentAddress")} maxLength={500} wide />}
        {fileInput("photo", "Student photograph")}
      </Section>

      <Section title="Parents and guardian">
        {[["father", "Father"], ["mother", "Mother"]].map(([who, name]) => (
          <div key={who} className="space-y-3 rounded-lg border border-slate-100 p-3 sm:col-span-2 lg:col-span-3">
            <p className="text-sm font-semibold text-slate-700">{name}</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {show(`${who}Name`) && <Input id={`ad-${who}-name`} label={label(`${who}Name`, "Full name")} value={form[who].name} onChange={setIn(who, "name")} maxLength={150} />}
              {show(`${who}Nid`) && <Input id={`ad-${who}-nid`} label={label(`${who}Nid`, "NID")} value={form[who].nid} onChange={setIn(who, "nid")} inputMode="numeric" maxLength={20} disabled={locked(form[who].nid)} note={locked(form[who].nid) ? lockNote : undefined} />}
              {show(`${who}Occupation`) && <Input id={`ad-${who}-job`} label={label(`${who}Occupation`, "Occupation")} value={form[who].occupation} onChange={setIn(who, "occupation")} maxLength={100} />}
              {show(`${who}Phone`) && <Input id={`ad-${who}-phone`} label={label(`${who}Phone`, "Contact number")} value={form[who].phone} onChange={setIn(who, "phone")} maxLength={30} />}
            </div>
            {fileInput(`${who}Photo`, `${name}'s photograph`)}
          </div>
        ))}
        {show("guardian") && (
          <div className="space-y-3 rounded-lg border border-slate-100 p-3 sm:col-span-2 lg:col-span-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-slate-700">{label("guardian", "Guardian (contact for the institution and the guardian portal)")}</p>
              <span className="flex gap-3 text-sm">
                <button type="button" className={linkButton} onClick={() => setForm({ ...form, guardian: { ...form.guardian, name: form.father.name, phone: form.father.phone, relationship: "Father" } })}>Same as father</button>
                <button type="button" className={linkButton} onClick={() => setForm({ ...form, guardian: { ...form.guardian, name: form.mother.name, phone: form.mother.phone, relationship: "Mother" } })}>Same as mother</button>
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Input id="ad-g-name" label="Name" value={form.guardian.name} onChange={setIn("guardian", "name")} maxLength={150} />
              <Input id="ad-g-rel" label="Relationship" value={form.guardian.relationship} onChange={setIn("guardian", "relationship")} maxLength={50} />
              <Input id="ad-g-phone" label="Phone" value={form.guardian.phone} onChange={setIn("guardian", "phone")} maxLength={30} />
              <Input id="ad-g-email" type="email" label="Email" value={form.guardian.email} onChange={setIn("guardian", "email")} maxLength={255} />
            </div>
          </div>
        )}
      </Section>

      <Section title="Academic and admission" hint="This institution's enrollment. The institution's own student ID and roll number stay separate from the permanent Student ID.">
        <Field id="ad-program" label="Program / class *">
          <select id="ad-program" value={form.programId} onChange={(e) => set("programId")(e.target.value)} className={inputClass}>
            {programs.filter((p) => p.status === "ACTIVE" || p.id === form.programId).map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        </Field>
        <Field id="ad-section" label="Section and academic year">
          <select id="ad-section" value={form.sectionId} onChange={(e) => set("sectionId")(e.target.value)} className={inputClass}>
            <option value="">Not placed yet</option>
            {programSections.map((s) => <option key={s.id} value={s.id}>{s.termLabel} {s.termNo} ({s.name}), {s.sessionName} · {s.students}/{s.capacity}</option>)}
          </select>
        </Field>
        {show("rollNo") && <Input id="ad-roll" label={label("rollNo", "Roll number")} value={form.rollNo} onChange={set("rollNo")} maxLength={20} />}
        {!editing && <Input id="ad-date" type="date" label="Admission date (blank = today)" value={form.admissionDate} onChange={set("admissionDate")} />}
        {!editing && <Input id="ad-no" label="Institution student ID (blank = generated)" value={form.studentNo} onChange={set("studentNo")} maxLength={40} />}
        {show("previousEducation") && (
          <div className="space-y-2 sm:col-span-2 lg:col-span-3">
            <p className="text-sm font-medium text-slate-700">{label("previousEducation", "Previous education")}</p>
            {form.previousEducation.map((row, index) => (
              <div key={index} className="grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                {[["institution", "Institution"], ["className", "Class"], ["year", "Year"], ["result", "Result"]].map(([key, text]) => (
                  <input key={key} aria-label={`${text} ${index + 1}`} placeholder={text} value={row[key]} onChange={(e) => set("previousEducation")(form.previousEducation.map((item, at) => (at === index ? { ...item, [key]: e.target.value } : item)))} className={inputClass} />
                ))}
                <button type="button" onClick={() => set("previousEducation")(form.previousEducation.filter((_, at) => at !== index))} className={dangerButton}>Remove</button>
              </div>
            ))}
            <button type="button" onClick={() => set("previousEducation")([...form.previousEducation, { institution: "", className: "", year: "", result: "" }])} className={linkButton}>+ Add previous institution</button>
          </div>
        )}
        {fileInput("birthCertificate", "Birth certificate (copy)")}
        {fileInput("previousCertificate", "Previous certificate or transcript")}
      </Section>

      <Section title="Additional information" hint="Medical and special needs details are visible only to staff allowed to see sensitive details.">
        {show("emergencyContact") && (
          <>
            <Input id="ad-e-name" label={label("emergencyContact", "Emergency contact name")} value={form.emergencyContact.name} onChange={setIn("emergencyContact", "name")} maxLength={150} />
            <Input id="ad-e-rel" label="Relationship" value={form.emergencyContact.relationship} onChange={setIn("emergencyContact", "relationship")} maxLength={50} />
            <Input id="ad-e-phone" label="Emergency phone" value={form.emergencyContact.phone} onChange={setIn("emergencyContact", "phone")} maxLength={30} />
          </>
        )}
        {[["medicalNotes", "Medical information (conditions, allergies, medicines)"], ["specialNeeds", "Special educational needs"]].map(([key, text]) => show(key) && (
          <div key={key} className="sm:col-span-2 lg:col-span-3">
            <label htmlFor={`ad-${key}`} className="mb-1 block text-sm font-medium text-slate-700">{label(key, text)}</label>
            {editing && !canSeeSensitive && record.identity[key === "medicalNotes" ? "hasMedicalNotes" : "hasSpecialNeeds"]
              ? <p className="text-sm text-slate-500">{lockNote}</p>
              : <textarea id={`ad-${key}`} rows={2} maxLength={2000} value={form[key]} onChange={(e) => set(key)(e.target.value)} className={inputClass} />}
          </div>
        ))}
      </Section>

      {settings.customFields.length > 0 && (
        <Section title="More about the student" hint="Fields this institution asks for.">
          <DynamicFields fields={settings.customFields} values={form.customAnswers} onChange={set("customAnswers")} idPrefix="ad-custom" />
        </Section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={saving || (duplicate?.candidates?.length > 0 && !confirmed) || ["EXISTS_ELSEWHERE", "ALREADY_HERE"].includes(duplicate?.code)} className={`${primaryButton} disabled:opacity-50`}>
          {saving ? "Saving..." : editing ? "Save changes" : "Admit student"}
        </button>
        <Link href={editing ? `/admin/student/information?open=${record.student.id}` : "/admin/student/information"} className={secondaryButton}>Cancel</Link>
        {!editing && <p className="text-xs text-slate-500">The permanent Student ID is issued once the office verifies the identity.</p>}
      </div>
    </form>
  );
}

function AdmissionPage() {
  const params = useSearchParams();
  const id = params.get("id") || "";
  const { can, isReady } = useMe();
  const load = useCallback(() => loadPage(id), [id]);
  const { data, error } = useData(load);
  if (isReady && !can(id ? "student.update" : "student.create")) return <NoAccess />;
  const [settings, programs, sections, record] = data || [];
  return (
    <SystemShell
      title={record ? `Edit ${record.student.fullName}` : "Student Admission"}
      subtitle={record ? `${record.student.studentNo}${record.identity.permanentId ? ` · Permanent ID ${record.identity.permanentId}` : " · identity not verified yet"}` : "Admit a student. They are checked against every student already registered, so nobody gets two records."}
      crumbs={[{ href: "/admin/student/information", label: "Students" }]}
      actions={can("student.manage_admission_form") && <Link href="/admin/student/admission-form" className={secondaryButton}>Set up this form</Link>}
    >
      <ErrorBanner message={error} />
      {!data && !error && <p className="text-sm text-slate-500">Loading...</p>}
      {data && programs.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Add a department and program in Academic Structure first.</p>}
      {data && programs.length > 0 && (
        <AdmissionForm key={id || "new"} settings={settings} programs={programs} sections={sections} record={record} canSeeSensitive={can("student.view_sensitive")} />
      )}
    </SystemShell>
  );
}

export default function StudentAdmissionPage() {
  return (
    <Suspense fallback={null}>
      <AdmissionPage />
    </Suspense>
  );
}
