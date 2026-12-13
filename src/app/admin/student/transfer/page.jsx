"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { structureApi, studentsApi, transfersApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import {
  DataTable,
  Detail,
  ErrorBanner,
  NoAccess,
  StatusBadge,
  SystemShell,
  formatDateTime,
  friendlyError,
  inputClass,
  linkButton,
  primaryButton,
  secondaryButton,
  useData,
} from "@/components/erp/ui";

const STANDING = {
  ENROLLED_ELSEWHERE: "Studying at another institution now",
  RELEASED: "Released on transfer; not yet joined anywhere",
  NOT_ENROLLED: "Not studying anywhere now",
  ENROLLED_HERE: "Already a student here",
  WAS_HERE: "Was a student here",
};
const TRANSFER_STATUS = { PENDING: "Waiting for release", RELEASED: "Released", REJECTED: "Rejected", CANCELLED: "Cancelled", COMPLETED: "Joined another institution" };
const OUTCOME = { PROMOTED: "Promoted", CONDITIONAL: "On condition", DETAINED: "Detained", GRADUATED: "Graduated", MOVED: "Moved", LEFT: "Left", TRANSFERRED: "Transferred", IN_PROGRESS: "In progress" };

const loadLists = () => Promise.all([structureApi.list("programs"), structureApi.list("sections")]);

const openFile = (file) => {
  const bytes = Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

function AdmitForm({ record, permanentId }) {
  const router = useRouter();
  const { data } = useData(loadLists);
  const [programs, sections] = data || [[], []];
  const [form, setForm] = useState({ programId: "", sectionId: "", rollNo: "", admissionDate: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [approval, setApproval] = useState(null);
  const programId = form.programId || programs.find((p) => p.status === "ACTIVE")?.id || "";
  const admit = async () => {
    setBusy(true);
    setError("");
    try {
      const student = await studentsApi.create({ permanentId, programId, sectionId: form.sectionId || null, rollNo: form.rollNo, admissionDate: form.admissionDate || undefined });
      if (student.approval) setApproval(student.approval);
      else router.push(`/admin/student/information?open=${student.id}`);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  };
  if (approval) {
    return (
      <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        {approval.title} is waiting for approval as <Link href={`/admin/application/${approval.id}`} className="font-medium underline">{approval.referenceNo}</Link>. The student joins when someone else approves it.
      </p>
    );
  }
  return (
    <section className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
      <h3 className="font-semibold text-slate-800">Admit {record.identity.nameEn} by transfer</h3>
      <p className="text-xs text-slate-600">The same permanent ID and identity are enrolled here; the earlier history stays with it. The guardian is copied from the previous institution, and you can edit it afterwards.</p>
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <label className="text-sm text-slate-700">Program / class
          <select value={programId} onChange={(e) => setForm({ ...form, programId: e.target.value, sectionId: "" })} className={inputClass}>
            {programs.filter((p) => p.status === "ACTIVE").map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-700">Section
          <select value={form.sectionId} onChange={(e) => setForm({ ...form, sectionId: e.target.value })} className={inputClass}>
            <option value="">Not placed yet</option>
            {sections.filter((s) => s.programId === programId).map((s) => <option key={s.id} value={s.id}>{s.label} · {s.students}/{s.capacity}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-700">Roll number<input value={form.rollNo} maxLength={20} onChange={(e) => setForm({ ...form, rollNo: e.target.value })} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Admission date<input type="date" value={form.admissionDate} onChange={(e) => setForm({ ...form, admissionDate: e.target.value })} className={inputClass} /></label>
      </div>
      <button onClick={admit} disabled={busy || !programId} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Admitting..." : "Admit this student"}</button>
    </section>
  );
}

function Record({ permanentId, canAdmit }) {
  const load = useCallback(() => transfersApi.record(permanentId), [permanentId]);
  const { data, error } = useData(load);
  const [open, setOpen] = useState(null);
  const [fileError, setFileError] = useState("");
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading the record...</p>;
  const i = data.identity;
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Detail label="Name" value={`${i.nameEn}${i.nameBn ? ` (${i.nameBn})` : ""}`} />
          <Detail label="Permanent Student ID" value={i.permanentId} />
          <Detail label="Date of Birth" value={i.dateOfBirth || "—"} />
          <Detail label="Gender" value={i.gender || "—"} />
          <Detail label="Birth Registration" value={i.birthRegNo || "—"} />
          <Detail label="Blood Group" value={i.bloodGroup || "—"} />
          <Detail label="Father" value={i.father?.name || "—"} />
          <Detail label="Mother" value={i.mother?.name || "—"} />
        </div>
      </section>
      <section>
        <h3 className="mb-2 font-semibold text-slate-800">Institutions</h3>
        <DataTable columns={["Institution", "Student ID", "Program", "Admitted", "Status"]} hasRows={data.enrollments.length > 0} minWidth="min-w-[640px]">
          {data.enrollments.map((e, index) => (
            <tr key={index} className="border-b border-slate-100">
              <td className="px-4 py-2 text-slate-800">{e.institution}{e.here ? " (here)" : ""}</td>
              <td className="px-4 py-2 font-mono text-xs">{e.studentNo}</td>
              <td className="px-4 py-2 text-slate-600">{e.program}</td>
              <td className="px-4 py-2 text-slate-600">{e.admittedOn}</td>
              <td className="px-4 py-2 text-slate-600">{e.status.toLowerCase()}{e.statusReason ? ` · ${e.statusReason}` : ""}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      <section>
        <h3 className="mb-2 font-semibold text-slate-800">Class history</h3>
        <DataTable columns={["Institution", "Session", "Class", "Result", "GPA", "Attendance", ""]} hasRows={data.terms.length > 0} emptyMessage="No classes recorded elsewhere." minWidth="min-w-[720px]">
          {data.terms.map((t) => (
            <tr key={t.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-2 text-slate-700">{t.institution}</td>
              <td className="px-4 py-2 text-slate-600">{t.session}</td>
              <td className="px-4 py-2 text-slate-600">{t.term} ({t.section})</td>
              <td className="px-4 py-2 font-medium text-slate-800">{OUTCOME[t.outcome] || t.outcome}{t.note && <p className="text-xs font-normal text-slate-500">{t.note}</p>}</td>
              <td className="px-4 py-2 text-slate-600">{t.gpa ?? "—"}</td>
              <td className="px-4 py-2 text-slate-600">{t.attendancePercent === null ? "—" : `${t.attendancePercent}%`}</td>
              <td className="px-4 py-2">
                {t.results.length > 0 && <button onClick={() => setOpen(open === t.id ? null : t.id)} className={linkButton}>{open === t.id ? "Hide" : "Results"}</button>}
                {open === t.id && <ul className="mt-1 text-xs text-slate-600">{t.results.map((c) => <li key={c.courseCode}>{c.courseTitle}: {c.letter || "—"}</li>)}</ul>}
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
      <section>
        <h3 className="mb-2 font-semibold text-slate-800">Documents</h3>
        <ErrorBanner message={fileError} onDismiss={() => setFileError("")} />
        <ul className="space-y-1 text-sm">
          {data.documents.map((d) => (
            <li key={d.id}>
              <button onClick={async () => { try { openFile(await transfersApi.document(permanentId, d.id)); } catch (err) { setFileError(friendlyError(err)); } }} className={linkButton}>{d.title || d.fileName}</button>
              <span className="text-xs text-slate-500"> · {d.type.replace(/_/g, " ").toLowerCase()} · {d.institution}</span>
            </li>
          ))}
          {data.documents.length === 0 && <li className="text-slate-500">No documents you may see.</li>}
        </ul>
      </section>
      {data.canAdmit && canAdmit ? <AdmitForm record={data} permanentId={permanentId} /> : data.admitBlockedBy && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{data.admitBlockedBy}</p>}
    </div>
  );
}

function AdmitByTransfer({ canAdmit }) {
  const [permanentId, setPermanentId] = useState("");
  const [found, setFound] = useState(null);
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (work) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const look = () => run(async () => { setFound(null); setFound(await transfersApi.lookup(permanentId.trim())); });
  const access = (withCode) => run(async () => {
    const result = await transfersApi.requestAccess({ permanentId: found.permanentId, ...(withCode ? { transferCode: code } : { note }) });
    setMessage(result.access === "GRANTED" ? "The record is open." : "Request sent. The institution holding the student will approve or refuse it.");
    setCode("");
    setFound(await transfersApi.lookup(found.permanentId));
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm font-medium text-slate-700">Permanent Student ID
          <input value={permanentId} onChange={(e) => setPermanentId(e.target.value)} onKeyDown={(e) => e.key === "Enter" && permanentId.trim() && look()} placeholder="BD-2026-XXXX-XXXX" className={`${inputClass} font-mono uppercase`} />
        </label>
        <button onClick={look} disabled={busy || !permanentId.trim()} className={`${primaryButton} disabled:opacity-50`}>Find</button>
      </div>
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{message}</p>}
      {found && (
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Detail label="Permanent ID" value={found.permanentId} />
            <Detail label="Name" value={found.name} />
            <Detail label="Born" value={found.birthYear || "—"} />
            <Detail label="Now" value={STANDING[found.standing]} />
          </div>
          {found.studentHereId && <Link href={`/admin/student/information?open=${found.studentHereId}`} className={linkButton}>Open their record here</Link>}
          {!found.studentHereId && found.access !== "GRANTED" && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-medium text-slate-800">The family has a transfer code</p>
                <p className="text-xs text-slate-500">The previous institution gives it with the transfer certificate. It opens the record at once and works one time.</p>
                <input aria-label="Transfer code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXX-XXXXX" className={`${inputClass} font-mono uppercase`} />
                <button onClick={() => access(true)} disabled={busy || !code.trim()} className={`${primaryButton} disabled:opacity-50`}>Open with the code</button>
              </div>
              <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-medium text-slate-800">No code</p>
                <p className="text-xs text-slate-500">Ask the institution holding the student to let you see the record.</p>
                {found.access === "REQUESTED"
                  ? <p className="text-sm text-amber-700">Your request is waiting for their answer.</p>
                  : <>
                    <input aria-label="Note for the request" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Why, e.g. the family applied for admission" className={inputClass} />
                    <button onClick={() => access(false)} disabled={busy} className={secondaryButton}>Ask for access</button>
                  </>}
              </div>
            </div>
          )}
        </section>
      )}
      {found?.access === "GRANTED" && !found.studentHereId && <Record key={found.permanentId} permanentId={found.permanentId} canAdmit={canAdmit} />}
    </div>
  );
}

function Requests({ data, canDecide, onChanged }) {
  const [error, setError] = useState("");
  const decide = async (request, decision) => {
    const note = decision === "REJECT" ? window.prompt(`Why refuse ${request.institution}?`) : "";
    if (decision === "REJECT" && !note) return;
    try {
      await transfersApi.decide(request.id, decision, note);
      onChanged(decision === "APPROVE" ? `${request.institution} may now see ${request.studentName}'s record.` : "Refused.");
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  const withdraw = async (request) => {
    try {
      await transfersApi.withdraw(request.id);
      onChanged("Request withdrawn.");
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  return (
    <div className="space-y-5">
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      <section>
        <h3 className="mb-2 font-semibold text-slate-800">Other institutions asking to see your students&apos; records</h3>
        <DataTable columns={["Student", "Asked by", "Note", "When", "Status", ""]} hasRows={data.incomingRequests.length > 0} emptyMessage="No requests." minWidth="min-w-[760px]">
          {data.incomingRequests.map((r) => (
            <tr key={r.id} className="border-b border-slate-100">
              <td className="px-4 py-2"><p className="font-medium text-slate-800">{r.studentName}</p><p className="font-mono text-xs text-slate-500">{r.permanentId}</p></td>
              <td className="px-4 py-2 text-slate-700">{r.institution}<p className="text-xs text-slate-500">{r.requestedBy}</p></td>
              <td className="px-4 py-2 text-xs text-slate-600">{r.note || "—"}</td>
              <td className="px-4 py-2 text-xs text-slate-500">{formatDateTime(r.createdAt)}</td>
              <td className="px-4 py-2 text-sm text-slate-700">{r.status.toLowerCase()}{r.decisionNote && <p className="text-xs text-slate-500">{r.decisionNote}</p>}</td>
              <td className="space-x-3 px-4 py-2 text-right">
                {r.status === "PENDING" && canDecide && (
                  <>
                    <button onClick={() => decide(r, "APPROVE")} className={linkButton}>Allow</button>
                    <button onClick={() => decide(r, "REJECT")} className="font-medium text-red-600 hover:text-red-800">Refuse</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
      <section>
        <h3 className="mb-2 font-semibold text-slate-800">Your requests to other institutions</h3>
        <DataTable columns={["Student", "Asked", "When", "Status", ""]} hasRows={data.myRequests.length > 0} emptyMessage="No requests." minWidth="min-w-[640px]">
          {data.myRequests.map((r) => (
            <tr key={r.id} className="border-b border-slate-100">
              <td className="px-4 py-2"><p className="font-medium text-slate-800">{r.studentName}</p><p className="font-mono text-xs text-slate-500">{r.permanentId}</p></td>
              <td className="px-4 py-2 text-slate-700">{r.institution}</td>
              <td className="px-4 py-2 text-xs text-slate-500">{formatDateTime(r.createdAt)}</td>
              <td className="px-4 py-2 text-sm text-slate-700">{r.status.toLowerCase()}{r.decisionNote && <p className="text-xs text-slate-500">{r.decisionNote}</p>}</td>
              <td className="px-4 py-2 text-right">{r.status === "PENDING" && <button onClick={() => withdraw(r)} className={linkButton}>Withdraw</button>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
    </div>
  );
}

function TransfersOut({ transfers }) {
  return (
    <DataTable columns={["Student", "Permanent ID", "Going to", "Application", "TC", "Status", ""]} hasRows={transfers.length > 0} emptyMessage="No student has been transferred out. Start a transfer from the student's record." minWidth="min-w-[900px]">
      {transfers.map((t) => (
        <tr key={t.id} className="border-b border-slate-100">
          <td className="px-4 py-2"><p className="font-medium text-slate-800">{t.studentName}</p><p className="font-mono text-xs text-slate-500">{t.studentNo}</p></td>
          <td className="px-4 py-2 font-mono text-xs">{t.permanentId}</td>
          <td className="px-4 py-2 text-slate-600">{t.destination || "—"}<p className="text-xs text-slate-500">{t.reason}</p></td>
          <td className="px-4 py-2">{t.applicationId ? <Link href={`/admin/application/${t.applicationId}`} className={linkButton}>{t.referenceNo}</Link> : "—"}</td>
          <td className="px-4 py-2 font-mono text-xs">{t.tcNumber || "—"}</td>
          <td className="px-4 py-2"><StatusBadge status={TRANSFER_STATUS[t.status]} />{t.joinedInstitution && <p className="text-xs text-slate-500">{t.joinedInstitution}, {formatDateTime(t.joinedAt)}</p>}</td>
          <td className="px-4 py-2 text-right">{t.studentId && <Link href={`/admin/student/information?open=${t.studentId}`} className={linkButton}>Open</Link>}</td>
        </tr>
      ))}
    </DataTable>
  );
}

export default function TransfersPage() {
  const { can, isReady } = useMe();
  const [tab, setTab] = useState("admit");
  const [notice, setNotice] = useState("");
  const load = useCallback(() => transfersApi.list(), []);
  const { data, error, reload } = useData(load);
  if (isReady && !can("student.transfer") && !can("student.create")) return <NoAccess />;
  const waiting = data?.incomingRequests.filter((r) => r.status === "PENDING").length || 0;
  const tabs = [["admit", "Admit by transfer"], ["requests", `Access requests${waiting ? ` (${waiting})` : ""}`], ["out", "Transferred out"]];
  return (
    <SystemShell
      title="Transfers"
      subtitle="A student keeps one record for life. To take a student from another institution, find them by their permanent Student ID; to send one away, start a transfer from their record."
      crumbs={[{ href: "/admin/student/information", label: "Students" }]}
    >
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap gap-2 border-b border-slate-200" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setNotice(""); }} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{label}</button>
        ))}
      </div>
      {tab === "admit" && (can("student.create") ? <AdmitByTransfer canAdmit={can("student.create")} /> : <p className="text-sm text-slate-500">Admitting needs permission to add students.</p>)}
      {tab === "requests" && data && <Requests data={data} canDecide={can("student.transfer")} onChanged={(text) => { setNotice(text); reload(); }} />}
      {tab === "out" && data && <TransfersOut transfers={data.transfers} />}
    </SystemShell>
  );
}
