"use client";

import { useCallback, useState } from "react";
import { portalApi } from "@/lib/identityServices";
import { fileToBase64 } from "@/lib/assistantApi";
import { DataTable, ErrorBanner, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import RequestForm from "@/components/workflow/RequestForm";

// Requests in the portal: transcript, certificate, ID card, hostel seat, scholarship and
// grievance. The student, or a guardian for their ward, applies; the institution's signature
// flow and decision happen in Application Management, and the progress shows here. Below them are
// the requests the institution designed itself.

const STATUS = {
  PENDING: "bg-amber-100 text-amber-800",
  APPROVED: "bg-blue-100 text-blue-800",
  COMPLETED: "bg-green-100 text-green-800",
  REJECTED: "bg-red-100 text-red-800",
  CANCELLED: "bg-slate-100 text-slate-700",
};
const OWN_LABEL = { IN_PROGRESS: "In progress", APPROVED: "Approved", REJECTED: "Rejected", CANCELLED: "Withdrawn" };
const OWN_TONE = { IN_PROGRESS: STATUS.PENDING, APPROVED: STATUS.COMPLETED, REJECTED: STATUS.REJECTED, CANCELLED: STATUS.CANCELLED };
const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";

function Field({ field, value, onChange }) {
  const common = { id: `rq-${field.key}`, value: value ?? "", onChange: (e) => onChange(e.target.value), className: input };
  if (field.type === "select") {
    return <select {...common}><option value="">Choose…</option>{field.options.map((option) => <option key={option}>{option}</option>)}</select>;
  }
  if (field.type === "textarea") return <textarea rows={3} maxLength={field.max} {...common} />;
  if (field.type === "number") return <input type="number" min={field.min} max={field.max} step={1} {...common} />;
  if (field.type === "amount") return <input type="number" min={0} step="0.01" {...common} />;
  if (field.type === "date") return <input type="date" {...common} />;
  return <input maxLength={field.max} {...common} />;
}

function NewRequest({ kinds, student, onClose, onDone }) {
  const [kindId, setKindId] = useState(kinds[0]?.id || "");
  const [answers, setAnswers] = useState({});
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const kind = kinds.find((item) => item.id === kindId);
  if (!kind) return null;
  const missing = kind.fields.some((field) => field.required && !String(answers[field.key] ?? "").trim());

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const body = { kind: kind.id, answers };
      if (file) Object.assign(body, { documentName: file.name, documentBase64: await fileToBase64(file) });
      const request = await portalApi.applyRequest(body, student || undefined);
      onDone(`Sent as ${request.application?.referenceNo}. You can follow it here.`);
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="What do you need?">
        {kinds.map((item) => (
          <button key={item.id} type="button" role="radio" aria-checked={item.id === kindId} onClick={() => { setKindId(item.id); setAnswers({}); setFile(null); }}
            className={`rounded-lg border px-3 py-2 text-sm ${item.id === kindId ? "border-blue-500 bg-blue-50 font-medium text-blue-800" : "border-slate-200 text-slate-700 hover:border-slate-300"}`}>
            <span aria-hidden="true">{item.icon}</span> {item.label}
          </button>
        ))}
      </div>
      <ErrorBanner message={problem} />
      <div className="grid gap-3 sm:grid-cols-2">
        {kind.fields.map((field) => (
          <label key={field.key} htmlFor={`rq-${field.key}`} className={`text-sm text-slate-700 ${field.type === "textarea" ? "sm:col-span-2" : ""}`}>
            {field.label}{field.required ? "" : " (optional)"}
            <Field field={field} value={answers[field.key]} onChange={(value) => setAnswers({ ...answers, [field.key]: value })} />
            {field.help && <span className="mt-0.5 block text-xs text-slate-500">{field.help}</span>}
          </label>
        ))}
        {kind.document && (
          <label className="text-sm text-slate-700 sm:col-span-2">{kind.document.label}
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block text-sm" />
          </label>
        )}
      </div>
      <p className="text-xs text-slate-500">Decided by: {kind.decisionLabel}, after any signatures your institution needs.</p>
      <div className="flex gap-2">
        <button type="submit" disabled={busy || missing || (kind.document?.required && !file)} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Sending…" : "Send request"}</button>
        <button type="button" onClick={onClose} className={secondaryButton}>Cancel</button>
      </div>
    </form>
  );
}

function OwnRequests({ workflows, requests, onStart, onWithdraw }) {
  if (!workflows.length && !requests.length) return null;
  return (
    <div className="space-y-3 border-t border-slate-100 pt-3">
      <h3 className="text-sm font-bold text-slate-800">More requests of your institution</h3>
      {workflows.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {workflows.map((item) => (
            <button key={item.id} onClick={() => onStart(item)} title={item.description} className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 hover:border-blue-300"><span aria-hidden="true">{item.icon}</span> {item.name}</button>
          ))}
        </div>
      )}
      {requests.length > 0 && (
        <ul className="divide-y divide-slate-100 text-sm">
          {requests.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <span className="text-slate-700"><span aria-hidden="true">{item.icon}</span> <span className="font-medium text-slate-800">{item.kindLabel}</span>
                <span className="block text-xs text-slate-500">{item.referenceNo} · {new Date(item.createdAt).toLocaleDateString()}{item.mine ? "" : ` · sent by ${item.appliedBy}`}</span>
                {item.decisionNote && <span className="block text-xs text-slate-500">{item.decidedBy}: {item.decisionNote}</span>}
              </span>
              <span className="text-right">
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${OWN_TONE[item.status]}`}>{OWN_LABEL[item.status]}</span>
                {item.status === "IN_PROGRESS" && item.currentStep && <span className="mt-1 block text-xs text-slate-500">Waiting for: {item.currentStep}</span>}
                {item.status === "IN_PROGRESS" && item.mine && <button onClick={() => onWithdraw(item.id)} aria-label={`Withdraw ${item.referenceNo}`} className="mt-1 text-sm font-medium text-red-600">Withdraw</button>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function RequestsSection({ student, me }) {
  const load = useCallback(() => portalApi.requests(student || undefined), [student]);
  const { data, error, reload } = useData(load);
  const [open, setOpen] = useState(false);
  const [workflow, setWorkflow] = useState(null);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");

  const withdraw = async (id, call = portalApi.withdrawRequest) => {
    setProblem("");
    try {
      await call(id, student || undefined);
      setNotice("Withdrawn.");
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };

  const requests = data?.requests || [];
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-bold text-slate-800">Requests &amp; applications</h2>
          <p className="text-xs text-slate-500">{data?.kinds?.length ? data.kinds.map((k) => k.label).join(", ") : "Requests to the office."}</p>
        </div>
        {!open && data?.kinds?.length > 0 && <button onClick={() => { setOpen(true); setNotice(""); }} className={primaryButton}>{me?.isGuardian ? "New request for this student" : "New request"}</button>}
      </div>
      <ErrorBanner message={error || problem} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {open && <NewRequest kinds={data.kinds} student={student} onClose={() => setOpen(false)} onDone={(text) => { setOpen(false); setNotice(text); reload(); }} />}
      <DataTable columns={["Reference", "Request", "Status", ""]} hasRows={requests.length > 0} emptyMessage="No requests yet." minWidth="min-w-[560px]">
        {requests.map((request) => (
          <tr key={request.id} className="border-b border-slate-100 align-top">
            <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{request.application?.referenceNo || "—"}</td>
            <td className="px-4 py-3 text-slate-700"><span aria-hidden="true">{request.icon}</span> {request.title}
              <span className="block text-xs text-slate-500">{request.kindLabel} · {new Date(request.createdAt).toLocaleDateString()}</span>
              {request.appliedByRole === "GUARDIAN" && <span className="block text-xs text-slate-400">Applied by {request.appliedBy} (guardian)</span>}</td>
            <td className="px-4 py-3">
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS[request.status] || STATUS.CANCELLED}`}>{request.statusLabel}</span>
              {request.status === "PENDING" && request.application?.currentStep && <span className="mt-1 block text-xs text-slate-500">Waiting for: {request.application.currentStep}</span>}
              {request.status === "APPROVED" && <span className="mt-1 block text-xs text-slate-500">Approved — being prepared.</span>}
              {request.decisionNote && <span className="mt-1 block text-xs text-slate-500">{request.decidedBy}: {request.decisionNote}</span>}
              {request.completionNote && <span className="mt-1 block text-xs font-medium text-green-800">{request.completionNote}</span>}
            </td>
            <td className="px-4 py-3">{request.status === "PENDING" && <button onClick={() => withdraw(request.id)} className="text-sm font-medium text-red-600">Withdraw</button>}</td>
          </tr>
        ))}
      </DataTable>
      {workflow
        ? <RequestForm key={workflow.id} workflow={workflow} send={(id, body) => portalApi.startWorkflow(id, body, student || undefined)} onClose={() => setWorkflow(null)}
            onSent={(sent) => { setWorkflow(null); setNotice(`Sent as ${sent.referenceNo}. You can follow it here.`); reload(); }} />
        : <OwnRequests workflows={data?.workflows || []} requests={data?.workflowRequests || []} onStart={(item) => { setWorkflow(item); setNotice(""); }}
            onWithdraw={(id) => withdraw(id, portalApi.withdrawWorkflow)} />}
    </section>
  );
}
