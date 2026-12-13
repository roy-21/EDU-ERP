"use client";

import { Suspense, useCallback, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { structureApi, studentsApi, transfersApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import { displayValue } from "@/components/erp/DynamicForm";
import PortfolioPanel from "./PortfolioPanel";
import {
  DataTable,
  Detail,
  ErrorBanner,
  NoAccess,
  StatusBadge,
  SystemShell,
  ViewModal,
  dangerButton,
  filterClass,
  formatDateTime,
  friendlyError,
  linkButton,
  primaryButton,
  secondaryButton,
  useData,
} from "@/components/erp/ui";

const STATUS_LABEL = { ACTIVE: "Active", SUSPENDED: "Suspended", GRADUATED: "Graduated", DROPPED: "Dropped", TRANSFERRED: "Transferred", ALUMNI: "Alumni" };
const LEFT = ["DROPPED", "GRADUATED", "ALUMNI", "TRANSFERRED"];
const OUTCOME_STYLE = { PROMOTED: "text-emerald-700", CONDITIONAL: "text-amber-700", DETAINED: "text-red-700", GRADUATED: "text-blue-700", IN_PROGRESS: "text-slate-500", MOVED: "text-slate-600", LEFT: "text-slate-600" };
const HOW_STARTED = { ADMITTED: "Admitted", PROMOTED: "Promoted", CONDITIONAL: "Promoted on condition", REPEATING: "Repeating", MOVED: "Moved", READMITTED: "Re-admitted" };
const EVENT_LABEL = {
  REGISTERED: "Registered", UPDATED: "Updated", CORRECTED: "Corrected (verified identity)", VERIFIED: "Verified", DOCUMENT_ADDED: "Document added",
  DOCUMENT_REMOVED: "Document removed", VIEWED_DOCUMENT: "Opened a document", VIEWED_SENSITIVE: "Viewed sensitive details",
  PORTFOLIO_VERIFIED: "Portfolio item verified", PORTFOLIO_UNVERIFIED: "Portfolio item no longer verified", PORTFOLIO_REMOVED: "Verified portfolio item removed",
  PROFILE_SHARING: "Public profile sharing changed", HEALTH_UPDATED: "Health record updated", VIEWED_HEALTH: "Health record viewed",
  PROMOTED: "Promoted", CONDITIONAL: "Promoted on condition", DETAINED: "Detained", GRADUATED: "Graduated", READMITTED: "Re-admitted",
  STATUS_SUSPENDED: "Suspended", STATUS_DROPPED: "Dropped", STATUS_GRADUATED: "Graduated", STATUS_ALUMNI: "Became alumni", STATUS_ACTIVE: "Active again",
  TRANSFER_REQUESTED: "Transfer requested", TRANSFER_REJECTED: "Transfer rejected", TRANSFERRED_OUT: "Released on transfer", TRANSFERRED_IN: "Joined by transfer",
  CODE_ISSUED: "Transfer code issued", CODE_FAILED: "Wrong transfer code entered", LOOKED_UP: "Looked up by another institution",
  ACCESS_REQUESTED: "Access requested", ACCESS_GRANTED: "Access allowed", ACCESS_REFUSED: "Access refused", VIEWED_RECORD: "Record viewed",
};

function TransferPanel({ student, identity, transfer, canTransfer, onDone, onError }) {
  const [form, setForm] = useState(null);
  const [code, setCode] = useState(null);
  const [busy, setBusy] = useState(false);
  const enrolled = ["ACTIVE", "SUSPENDED"].includes(student.status);
  const open = transfer && ["PENDING", "RELEASED"].includes(transfer.status);
  const run = async (work) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      onError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  if (!canTransfer && !open && transfer?.status !== "COMPLETED") return null;
  return (
    <section className="space-y-2">
      <h3 className="font-semibold text-slate-800">Transfer</h3>
      {transfer?.status === "PENDING" && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          Transfer request <Link href={`/admin/application/${transfer.applicationId}`} className={linkButton}>{transfer.referenceNo}</Link> is waiting for its signatures and release.
        </p>
      )}
      {transfer?.status === "RELEASED" && (
        <div className="space-y-2 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">
          <p>Released on transfer {formatDateTime(transfer.releasedAt)} by {transfer.releasedBy}. Transfer certificate {transfer.tcNumber} is in the documents.</p>
          <p className="text-xs">{transfer.codeIssuedAt ? `A transfer code was issued ${formatDateTime(transfer.codeIssuedAt)}${transfer.codeUsedAt ? " and used" : `, valid until ${formatDateTime(transfer.codeExpiresAt)}`}.` : "No transfer code issued yet."}</p>
          {code && (
            <div className="rounded-lg border border-blue-300 bg-white p-3 text-slate-800">
              <p className="text-xs text-slate-500">Give this to the family with the transfer certificate. It is shown only now; issuing another one cancels it.</p>
              <p className="mt-1 font-mono text-lg font-bold tracking-widest">{code.code}</p>
              <p className="text-xs text-slate-600">Permanent ID {code.permanentId} · works once · until {formatDateTime(code.expiresAt)}</p>
            </div>
          )}
          {canTransfer && <button disabled={busy} onClick={() => run(async () => setCode(await transfersApi.issueCode(student.id)))} className={secondaryButton}>{transfer.codeIssuedAt ? "Issue a new transfer code" : "Issue transfer code"}</button>}
        </div>
      )}
      {transfer?.status === "COMPLETED" && <p className="text-sm text-slate-600">Joined {transfer.joinedInstitution} by transfer on {formatDateTime(transfer.joinedAt)}. The record is now kept by them.</p>}
      {canTransfer && enrolled && !open && (
        !identity.permanentId
          ? <p className="text-sm text-slate-500">Verify the identity before a transfer: the new institution finds the student by the permanent ID.</p>
          : form
            ? (
              <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input aria-label="Reason for leaving" placeholder="Reason for leaving *" value={form.reason} maxLength={500} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={filterClass} />
                  <input aria-label="Institution going to" placeholder="Institution going to (if known)" value={form.destination} maxLength={200} onChange={(e) => setForm({ ...form, destination: e.target.value })} className={filterClass} />
                </div>
                <p className="text-xs text-slate-500">This starts a transfer application. After the institution&apos;s signatures, someone else with transfer rights releases the student; then the transfer certificate is made.</p>
                <div className="flex gap-2">
                  <button disabled={busy || !form.reason.trim()} onClick={() => run(async () => { const app = await transfersApi.requestOut(student.id, form); setForm(null); onDone(`Transfer request ${app.referenceNo} started.`); })} className={`${primaryButton} disabled:opacity-50`}>Start transfer</button>
                  <button onClick={() => setForm(null)} className={secondaryButton}>Cancel</button>
                </div>
              </div>
            )
            : <button onClick={() => setForm({ reason: "", destination: "" })} className={secondaryButton}>Transfer out</button>
      )}
    </section>
  );
}

function EarlierInstitutions({ other }) {
  if (!other) return null;
  if (other.hidden) return <p className="text-sm text-slate-500">Also studied at {other.count} other institution(s). Open their record from Students → Transfers to see it.</p>;
  return (
    <section>
      <h3 className="mb-2 font-semibold text-slate-800">Earlier and other institutions</h3>
      <DataTable columns={["Institution", "Session", "Class", "Result", "GPA", "Attendance"]} hasRows={other.terms.length > 0} emptyMessage={other.enrollments.map((e) => `${e.institution} (${e.status.toLowerCase()})`).join(", ")} minWidth="min-w-[640px]">
        {other.terms.map((t) => (
          <tr key={t.id} className="border-b border-slate-100">
            <td className="px-4 py-2 text-slate-700">{t.institution}</td>
            <td className="px-4 py-2 text-slate-600">{t.session}</td>
            <td className="px-4 py-2 text-slate-600">{t.term} ({t.section})</td>
            <td className="px-4 py-2 text-slate-800">{t.outcome.toLowerCase().replace("_", " ")}</td>
            <td className="px-4 py-2 text-slate-600">{t.gpa ?? "—"}</td>
            <td className="px-4 py-2 text-slate-600">{t.attendancePercent === null ? "—" : `${t.attendancePercent}%`}</td>
          </tr>
        ))}
      </DataTable>
      <p className="mt-1 text-xs text-slate-500">Kept by the institution where it happened; it cannot be changed here.</p>
    </section>
  );
}

function Readmit({ student, sections, onDone, onCancel }) {
  const options = sections.filter((section) => section.programId === student.programId);
  const [sectionId, setSectionId] = useState(options.some((section) => section.id === student.sectionId) ? student.sectionId : "");
  const [reason, setReason] = useState("");
  return (
    <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
      <p className="font-medium text-slate-800">Re-admit {student.fullName}</p>
      <p className="text-xs text-slate-600">A new placement is opened; the earlier ones stay in the history.</p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Section to re-admit into" value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={filterClass}>
          <option value="">Not placed yet</option>
          {options.map((section) => <option key={section.id} value={section.id}>{section.label} · {section.students}/{section.capacity}</option>)}
        </select>
        <input aria-label="Reason for re-admission" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={`${filterClass} flex-1`} />
        <button onClick={() => onDone(sectionId || null, reason)} className={primaryButton}>Re-admit</button>
        <button onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

function ClassHistory({ terms }) {
  const [open, setOpen] = useState(null);
  return (
    <section>
      <h3 className="mb-2 font-semibold text-slate-800">Class History</h3>
      <DataTable columns={["Session", "Class / Section", "Roll", "Joined", "Result", "GPA", "Attendance", "Ended", ""]} hasRows={terms.length > 0} emptyMessage="Not placed in a section yet." minWidth="min-w-[820px]">
        {terms.map((term) => (
          <tr key={term.id} className="border-b border-slate-100 align-top">
            <td className="px-4 py-2 text-slate-700">{term.session}</td>
            <td className="px-4 py-2 text-slate-700">{term.term} ({term.section})</td>
            <td className="px-4 py-2 text-slate-600">{term.rollNo || "—"}</td>
            <td className="px-4 py-2 text-xs text-slate-600">{HOW_STARTED[term.howStarted] || term.howStarted}<br />{term.startedOn}</td>
            <td className={`px-4 py-2 font-medium ${OUTCOME_STYLE[term.outcome] || ""}`}>{term.outcomeLabel}{term.note && <p className="text-xs font-normal text-slate-500">{term.note}</p>}</td>
            <td className="px-4 py-2 text-slate-600">{term.gpa ?? "—"}</td>
            <td className="px-4 py-2 text-slate-600">{term.attendancePercent === null ? "—" : `${term.attendancePercent}%`}</td>
            <td className="px-4 py-2 text-xs text-slate-600">{term.endedOn || "—"}{term.decidedBy && <><br />{term.decidedBy}</>}</td>
            <td className="px-4 py-2">
              {term.results.length > 0 && <button onClick={() => setOpen(open === term.id ? null : term.id)} className={linkButton}>{open === term.id ? "Hide" : "Results"}</button>}
              {open === term.id && (
                <ul className="mt-1 text-xs text-slate-600">
                  {term.results.map((course) => <li key={course.courseCode} className={course.passed === false ? "text-red-600" : ""}>{course.courseTitle}: {course.letter || "—"}{course.percent !== null ? ` (${course.percent}%)` : ""}</li>)}
                </ul>
              )}
            </td>
          </tr>
        ))}
      </DataTable>
    </section>
  );
}
const DOCUMENT_TYPES = [
  ["STUDENT_PHOTO", "Student photograph"], ["FATHER_PHOTO", "Father's photograph"], ["MOTHER_PHOTO", "Mother's photograph"],
  ["BIRTH_CERTIFICATE", "Birth certificate"], ["NID_COPY", "NID copy"], ["PREVIOUS_CERTIFICATE", "Previous certificate or transcript"], ["OTHER", "Other document"],
];
const loadLists = () => Promise.all([structureApi.list("programs"), structureApi.list("sections")]);

const delivery = (result, who) =>
  result.credentials?.delivered
    ? `${who} account ${result.username} created; the sign-in details were emailed.`
    : result.existing
      ? `Linked to the existing guardian account ${result.username}.`
      : `${who} account ${result.username} created, but the email was not sent: ${result.credentials?.reason || "unknown reason"}. Send a new password from the Users page.`;

const toBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
  reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
  reader.readAsDataURL(file);
});

function IdentityBadge({ student }) {
  return student.permanentId
    ? <span className="font-mono text-xs font-semibold text-emerald-700">{student.permanentId}</span>
    : <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-700">Not verified</span>;
}

function Photo({ studentId, document }) {
  const load = useCallback(() => (document ? studentsApi.document(studentId, document.id) : Promise.resolve(null)), [studentId, document]);
  const { data } = useData(load);
  if (!document) return <div className="flex h-28 w-24 items-center justify-center rounded-lg bg-slate-100 text-xs text-slate-400">No photo</div>;
  // The photo comes from an authenticated request as data, which next/image cannot optimise.
  // eslint-disable-next-line @next/next/no-img-element
  return data ? <img src={`data:${data.mimeType};base64,${data.contentBase64}`} alt="Student" className="h-28 w-24 rounded-lg object-cover" /> : <div className="h-28 w-24 animate-pulse rounded-lg bg-slate-100" />;
}

function Documents({ student, documents, hiddenCount, canEdit, onChanged, onError }) {
  const [type, setType] = useState("BIRTH_CERTIFICATE");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const open = async (doc) => {
    try {
      const file = await studentsApi.document(student.id, doc.id);
      const bytes = Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      onError(friendlyError(err));
    }
  };
  const upload = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      await studentsApi.uploadDocument(student.id, { documentType: type, title, fileName: file.name, contentBase64: await toBase64(file) });
      setTitle("");
      onChanged(`${file.name} uploaded.`);
    } catch (err) {
      onError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (doc) => {
    if (!window.confirm(`Remove ${doc.fileName}?`)) return;
    try {
      await studentsApi.removeDocument(student.id, doc.id);
      onChanged(`${doc.fileName} removed.`);
    } catch (err) {
      onError(friendlyError(err));
    }
  };

  return (
    <section>
      <h3 className="mb-2 font-semibold text-slate-800">Documents</h3>
      <DataTable columns={["Document", "File", "Uploaded", ""]} hasRows={documents.length > 0} emptyMessage="No documents uploaded." minWidth="min-w-[520px]">
        {documents.map((doc) => (
          <tr key={doc.id} className="border-b border-slate-100">
            <td className="px-4 py-2 text-slate-700">{doc.typeLabel}{doc.title ? ` · ${doc.title}` : ""}{doc.fromElsewhere && <p className="text-xs text-slate-500">From {doc.institution}</p>}</td>
            <td className="px-4 py-2 text-xs text-slate-600">{doc.fileName} · {Math.ceil(doc.sizeBytes / 1024)} KB</td>
            <td className="px-4 py-2 text-xs text-slate-500">{formatDateTime(doc.createdAt)}</td>
            <td className="space-x-3 px-4 py-2 text-right text-sm">
              <button onClick={() => open(doc)} className={linkButton}>Open</button>
              {canEdit && !doc.fromElsewhere && <button onClick={() => remove(doc)} className={dangerButton}>Remove</button>}
            </td>
          </tr>
        ))}
      </DataTable>
      {hiddenCount > 0 && <p className="mt-1 text-xs text-slate-500">{hiddenCount} more document(s) need permission to see sensitive details.</p>}
      {canEdit && (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <select aria-label="Document type" value={type} onChange={(e) => setType(e.target.value)} className={filterClass}>
            {DOCUMENT_TYPES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
          <input aria-label="Document title" placeholder={type === "OTHER" ? "Title (required)" : "Title (optional)"} value={title} onChange={(e) => setTitle(e.target.value)} className={filterClass} maxLength={150} />
          <label className={`${secondaryButton} cursor-pointer ${busy ? "opacity-50" : ""}`}>
            {busy ? "Uploading..." : "Upload file"}
            <input type="file" accept="image/png,image/jpeg,application/pdf" className="sr-only" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        </div>
      )}
    </section>
  );
}

function StudentDetail({ id, can, sections, onClose, onChanged }) {
  const load = useCallback(() => studentsApi.get(id), [id]);
  const { data, error, reload } = useData(load);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [readmitting, setReadmitting] = useState(false);
  const canEdit = can("student.update");
  const act = async (work, describe) => {
    setActionError("");
    setMessage("");
    try {
      const result = await work();
      setMessage(describe(result));
      reload();
      onChanged();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const s = data?.student;
  const i = data?.identity;
  const parent = (p) => [p?.name, p?.occupation, p?.phone, p?.nid && `NID ${p.nid}`].filter(Boolean).join(" · ") || "—";

  return (
    <ViewModal title={s ? `${s.fullName} (${s.studentNo})` : "Student"} onClose={onClose} wide actions={s && <><Link href={`/admin/student/record?id=${s.id}`} className={secondaryButton}>Lifelong record</Link>{canEdit && <Link href={`/admin/student/admission?id=${s.id}`} className={secondaryButton}>Edit</Link>}</>}>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {actionError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{actionError}</p>}
      {message && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm text-blue-800">{message}</p>}
      {s && (
        <>
          <div className="flex flex-col gap-4 rounded-xl border border-slate-200 p-4 sm:flex-row">
            <Photo studentId={s.id} document={data.documents.find((doc) => doc.type === "STUDENT_PHOTO")} />
            <div className="flex-1 space-y-2">
              <div>
                <p className="text-xs text-slate-500">Permanent Student ID</p>
                {i.permanentId
                  ? <p className="font-mono text-lg font-bold tracking-wide text-emerald-700">{i.permanentId}</p>
                  : <p className="text-sm font-medium text-amber-700">Not issued yet: the identity is not verified.</p>}
                {i.permanentId && <p className="text-xs text-slate-500">Verified {formatDateTime(i.verifiedAt)} by {i.verifiedBy}. It stays the same at every institution.</p>}
              </div>
              {!i.permanentId && (
                data.verification.missing.length
                  ? <p className="text-sm text-slate-600">Still needed: {data.verification.missing.join(", ")}.</p>
                  : <p className="text-sm text-slate-600">Ready to verify: check the details against the birth certificate or NID.</p>
              )}
              {!i.permanentId && can("student.verify") && (
                <button disabled={!data.verification.ready} onClick={() => { const note = window.prompt("What did you check? (for example: birth certificate seen)", "Birth certificate seen"); if (note !== null) act(() => studentsApi.verify(s.id, note), (r) => `Verified. Permanent Student ID ${r.permanentId} issued.`); }} className={`${primaryButton} disabled:opacity-50`}>
                  Verify and issue permanent ID
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Detail label="Name in Bangla" value={i.nameBn || "—"} />
            <Detail label="Date of Birth" value={i.dateOfBirth || "—"} />
            <Detail label="Gender" value={i.gender ? i.gender[0] + i.gender.slice(1).toLowerCase() : "—"} />
            <Detail label="Blood Group" value={i.bloodGroup || "—"} />
            <Detail label="Birth Registration" value={i.birthRegNo || "—"} />
            <Detail label="NID" value={i.nid || "—"} />
            <Detail label="Nationality" value={i.nationality || "—"} />
            <Detail label="Religion" value={i.religion || "—"} />
            <Detail label="Program" value={`${s.programCode} · ${s.programName}`} />
            <Detail label="Section" value={s.sectionLabel || "Not placed"} />
            <Detail label="Roll" value={s.rollNo || "—"} />
            <div><p className="text-xs text-slate-500">Status</p><div className="mt-1"><StatusBadge status={STATUS_LABEL[s.status]} /></div>{s.statusReason && <p className="text-xs text-slate-500">{s.statusReason}</p>}</div>
            <Detail label="Admitted" value={s.admissionDate} />
            <Detail label="Email" value={s.email || "—"} />
            <Detail label="Phone" value={s.phone || "—"} />
            <Detail label="Hostel" value={s.hostelStatus || "No hostel record"} />
            <div className="col-span-2"><Detail label="Present Address" value={i.presentAddress || "—"} /></div>
            <div className="col-span-2"><Detail label="Permanent Address" value={i.permanentAddress || "—"} /></div>
            <div className="col-span-2"><Detail label="Father" value={parent(i.father)} /></div>
            <div className="col-span-2"><Detail label="Mother" value={parent(i.mother)} /></div>
            <Detail label="Guardian" value={s.guardian.name ? `${s.guardian.name}${s.guardian.relationship ? ` (${s.guardian.relationship})` : ""}` : "—"} />
            <Detail label="Guardian Contact" value={[s.guardian.phone, s.guardian.email].filter(Boolean).join(" · ") || "—"} />
            <Detail label="Emergency Contact" value={[i.emergencyContact.name, i.emergencyContact.relationship, i.emergencyContact.phone].filter(Boolean).join(" · ") || "—"} />
            <Detail label="Portal Account" value={s.username || "None"} />
            <div className="col-span-2"><Detail label="Medical Information" value={i.sensitiveHidden ? (i.hasMedicalNotes ? "Recorded (sensitive)" : "—") : i.medicalNotes || "—"} /></div>
            <div className="col-span-2"><Detail label="Special Needs" value={i.sensitiveHidden ? (i.hasSpecialNeeds ? "Recorded (sensitive)" : "—") : i.specialNeeds || "—"} /></div>
            {data.admission.previousEducation.length > 0 && (
              <div className="col-span-2 md:col-span-4"><Detail label="Previous Education" value={data.admission.previousEducation.map((row) => [row.institution, row.className, row.year, row.result].filter(Boolean).join(", ")).join(" · ")} /></div>
            )}
            {data.admission.customFields.map((field) => <Detail key={field.id} label={field.label} value={displayValue(field, data.admission.customAnswers[field.id])} />)}
          </div>
          {i.sensitiveHidden && <p className="text-xs text-slate-500">Birth registration, NID and medical details are hidden: they need permission to see sensitive details.</p>}

          {canEdit && (
            <div className="flex flex-wrap gap-2">
              {!s.username && <button onClick={() => act(() => studentsApi.createAccount(s.id), (r) => delivery(r, "Student"))} disabled={!s.email} className={`${secondaryButton} disabled:opacity-50`} title={s.email ? "" : "Add an email first"}>Create Portal Account</button>}
              {s.guardian.email && <button onClick={() => act(() => studentsApi.createGuardianAccount(s.id), (r) => delivery(r, "Guardian"))} className={secondaryButton}>Give Guardian Portal Access</button>}
              {s.status === "ACTIVE" && ["SUSPENDED", "GRADUATED", "DROPPED"].map((status) => (
                <button key={status} onClick={() => { const reason = window.prompt(`Reason for marking ${s.fullName} as ${STATUS_LABEL[status].toLowerCase()}:`); if (reason) act(() => studentsApi.setStatus(s.id, status, reason), () => `${s.fullName} is now ${STATUS_LABEL[status].toLowerCase()}.`); }} className={status === "GRADUATED" ? secondaryButton : `${dangerButton} rounded-lg border border-red-200 px-3 py-2 text-sm`}>
                  Mark {STATUS_LABEL[status]}
                </button>
              ))}
              {s.status === "SUSPENDED" && <button onClick={() => act(() => studentsApi.setStatus(s.id, "ACTIVE", ""), () => `${s.fullName} is active again.`)} className={secondaryButton}>End Suspension</button>}
              {s.status === "GRADUATED" && <button onClick={() => { const reason = window.prompt(`Note for ${s.fullName} becoming an alumnus (for example the batch):`, "Alumni"); if (reason) act(() => studentsApi.setStatus(s.id, "ALUMNI", reason), () => `${s.fullName} is now an alumnus.`); }} className={secondaryButton}>Mark Alumni</button>}
              {LEFT.includes(s.status) && !readmitting && <button onClick={() => setReadmitting(true)} className={secondaryButton}>Re-admit</button>}
            </div>
          )}

          {readmitting && (
            <Readmit student={s} sections={sections} onCancel={() => setReadmitting(false)}
              onDone={(sectionId, reason) => { setReadmitting(false); act(() => studentsApi.setStatus(s.id, "ACTIVE", reason, sectionId), () => `${s.fullName} is re-admitted.`); }} />
          )}

          <TransferPanel student={s} identity={i} transfer={data.transfer} canTransfer={can("student.transfer")}
            onDone={(text) => { setMessage(text); setActionError(""); reload(); onChanged(); }} onError={(text) => { setActionError(text); setMessage(""); }} />

          <ClassHistory terms={data.enrollmentHistory} />

          <EarlierInstitutions other={data.otherInstitutions} />

          <PortfolioPanel studentId={s.id} canVerify={can("student.verify_portfolio")}
            onMessage={(text) => { setMessage(text); setActionError(""); }} onError={(text) => { setActionError(text); setMessage(""); }} />

          <Documents student={s} documents={data.documents} hiddenCount={data.hiddenDocuments} canEdit={canEdit}
            onChanged={(text) => { setMessage(text); setActionError(""); reload(); }} onError={(text) => { setActionError(text); setMessage(""); }} />

          <section>
            <h3 className="mb-2 font-semibold text-slate-800">Attendance {data.attendance.overallPercent !== null ? `· ${data.attendance.overallPercent}% overall` : ""}</h3>
            <DataTable columns={["Course", "Attended", "Absent", "%"]} hasRows={data.attendance.classes.length > 0} emptyMessage="No attendance taken yet." minWidth="min-w-[420px]">
              {data.attendance.classes.map((row) => (
                <tr key={row.classId} className="border-b border-slate-100">
                  <td className="px-4 py-2 text-slate-700">{row.courseCode} · {row.courseTitle}</td>
                  <td className="px-4 py-2 text-slate-600">{row.attended}</td>
                  <td className="px-4 py-2 text-slate-600">{row.absent}</td>
                  <td className={`px-4 py-2 font-medium ${row.percent !== null && row.percent < 75 ? "text-red-600" : "text-slate-800"}`}>{row.percent ?? "—"}</td>
                </tr>
              ))}
            </DataTable>
          </section>

          <section>
            <h3 className="mb-2 font-semibold text-slate-800">Published Results {data.transcript.cgpa !== null ? `· CGPA ${data.transcript.cgpa.toFixed(2)} of ${data.transcript.scale}` : ""}</h3>
            {data.transcript.terms.length === 0 && <p className="text-sm text-slate-500">No published results yet.</p>}
            {data.transcript.terms.map((term) => (
              <div key={`${term.session}-${term.term}`} className="mb-3">
                <p className="text-sm font-medium text-slate-700">{term.session} · {term.term} · GPA {term.gpa?.toFixed(2)} ({term.credits} credits)</p>
                <DataTable columns={["Course", "Credits", "%", "Grade", "Point"]} hasRows={term.courses.length > 0} minWidth="min-w-[420px]">
                  {term.courses.map((course) => (
                    <tr key={course.courseCode} className="border-b border-slate-100">
                      <td className="px-4 py-2 text-slate-700">{course.courseCode} · {course.courseTitle}</td>
                      <td className="px-4 py-2 text-slate-600">{course.credits}</td>
                      <td className="px-4 py-2 text-slate-600">{course.percent}</td>
                      <td className={`px-4 py-2 font-medium ${course.passed ? "text-slate-800" : "text-red-600"}`}>{course.letter}</td>
                      <td className="px-4 py-2 text-slate-600">{course.gradePoint.toFixed(2)}</td>
                    </tr>
                  ))}
                </DataTable>
              </div>
            ))}
          </section>

          {data.history && (
            <section>
              <button onClick={() => setShowHistory(!showHistory)} className={linkButton}>{showHistory ? "Hide" : "Show"} identity history ({data.history.length})</button>
              {showHistory && (
                <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
                  {data.history.map((event) => (
                    <li key={event.id} className="px-3 py-2">
                      <p className="text-slate-700"><span className="font-medium">{EVENT_LABEL[event.action] || event.action}</span> · {event.detail}</p>
                      <p className="text-xs text-slate-500">{formatDateTime(event.createdAt)} · {event.actorEmail}{event.institution ? ` · ${event.institution}` : ""}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </ViewModal>
  );
}

function StudentInformation() {
  const router = useRouter();
  const params = useSearchParams();
  const { can, isReady } = useMe();
  const [filters, setFilters] = useState({ search: "", programId: "", sectionId: "", status: "ACTIVE", identity: "" });
  const load = useCallback(() => studentsApi.list(filters), [filters]);
  const { data: students, error, isLoading, reload } = useData(load);
  const { data: lists } = useData(loadLists);
  const [selected, setSelected] = useState([]);
  const [target, setTarget] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const openId = params.get("open") || "";
  const setOpen = (id) => router.replace(id ? `/admin/student/information?open=${id}` : "/admin/student/information", { scroll: false });

  if (isReady && !can("student.read")) return <NoAccess />;
  const [programs, sections] = lists || [[], []];
  const canEdit = can("student.update");
  const chosen = (students || []).filter((s) => selected.includes(s.id));
  const sameProgram = chosen.length > 0 && chosen.every((s) => s.programId === chosen[0].programId);

  const move = async () => {
    setActionError("");
    try {
      const result = await studentsApi.move(selected, target);
      setNotice(`Moved ${result.moved} student(s).`);
      setSelected([]);
      setTarget("");
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  return (
    <SystemShell
      title="Students"
      subtitle="Every student's record. The permanent Student ID is the student's for life, at any institution; the institution's student ID is the same in hostel and the portal."
      actions={can("student.create") && (lists && programs.length === 0
        ? <span className={`${primaryButton} opacity-50`}>Admit Student</span>
        : <Link href="/admin/student/admission" className={primaryButton}>Admit Student</Link>)}
    >
      {lists && programs.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Add a department and program in Academic Structure first.</p>}
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search students" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Search name, ID, permanent ID, roll, birth registration" className={`${filterClass} min-w-[16rem] flex-1`} />
        <select aria-label="Filter by program" value={filters.programId} onChange={(e) => setFilters({ ...filters, programId: e.target.value, sectionId: "" })} className={filterClass}>
          <option value="">All programs</option>
          {programs.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
        </select>
        <select aria-label="Filter by section" value={filters.sectionId} onChange={(e) => setFilters({ ...filters, sectionId: e.target.value })} className={filterClass}>
          <option value="">All sections</option>
          {sections.filter((s) => !filters.programId || s.programId === filters.programId).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <select aria-label="Filter by status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={filterClass}>
          <option value="">Any status</option>
          {Object.entries(STATUS_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="Filter by identity" value={filters.identity} onChange={(e) => setFilters({ ...filters, identity: e.target.value })} className={filterClass}>
          <option value="">Verified or not</option>
          <option value="VERIFIED">Permanent ID issued</option>
          <option value="UNVERIFIED">Not verified yet</option>
        </select>
      </div>

      {canEdit && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
          <span>{selected.length} selected.</span>
          {sameProgram ? (
            <>
              <select aria-label="Move to section" value={target} onChange={(e) => setTarget(e.target.value)} className={filterClass}>
                <option value="">Move to section...</option>
                {sections.filter((s) => s.programId === chosen[0].programId).map((s) => <option key={s.id} value={s.id}>{s.label} · {s.students}/{s.capacity}</option>)}
              </select>
              <button onClick={move} disabled={!target} className={`${primaryButton} disabled:opacity-50`}>Move</button>
            </>
          ) : (
            <span className="text-amber-700">Pick students of one program to move them together.</span>
          )}
          <button onClick={() => setSelected([])} className={linkButton}>Clear</button>
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Select", "Student ID", "Permanent ID", "Name", "Program / Section", "Status", "Portal", "Open"]} isLoading={isLoading && !students} hasRows={(students || []).length > 0} emptyMessage="No students match." minWidth="min-w-[980px]">
          {(students || []).map((s) => (
            <tr key={s.id} className="border-b border-slate-100">
              <td className="px-4 py-3">{canEdit && <input type="checkbox" aria-label={`Select ${s.fullName}`} checked={selected.includes(s.id)} onChange={(e) => setSelected(e.target.checked ? [...selected, s.id] : selected.filter((id) => id !== s.id))} />}</td>
              <td className="px-4 py-3 font-mono text-xs text-slate-700">{s.studentNo}{s.rollNo && <p className="font-sans text-slate-500">Roll {s.rollNo}</p>}</td>
              <td className="px-4 py-3"><IdentityBadge student={s} /></td>
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{s.fullName}</p><p className="text-xs text-slate-500">{s.nameBn || s.email || s.phone || ""}</p></td>
              <td className="px-4 py-3 text-slate-600"><p>{s.programCode}</p><p className="text-xs">{s.sectionLabel || "Not placed"}</p></td>
              <td className="px-4 py-3"><StatusBadge status={STATUS_LABEL[s.status]} /></td>
              <td className="px-4 py-3 text-xs text-slate-600">{s.username || "—"}</td>
              <td className="px-4 py-3"><button onClick={() => setOpen(s.id)} aria-label={`Open ${s.fullName}`} className={linkButton}>Open</button></td>
            </tr>
          ))}
        </DataTable>
      </section>

      {openId && <StudentDetail key={openId} id={openId} can={can} sections={sections} onClose={() => setOpen("")} onChanged={reload} />}
    </SystemShell>
  );
}

export default function StudentInformationPage() {
  return (
    <Suspense fallback={null}>
      <StudentInformation />
    </Suspense>
  );
}
