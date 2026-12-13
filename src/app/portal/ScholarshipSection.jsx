"use client";

import { useCallback, useState } from "react";
import { fileToBase64 } from "@/lib/assistantApi";
import { portalApi } from "@/lib/identityServices";
import { scholarshipApi } from "@/lib/scholarshipApi";
import { KIND_LABEL, METHOD_LABEL, RuleList, ScholarshipBadge, awardLabel } from "@/components/erp/ScholarshipParts";
import { ErrorBanner, friendlyError, inputClass, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

function ApplyForm({ program, student, onClose, onSent }) {
  const [form, setForm] = useState({ income: "", result: "", reason: "" });
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((previous) => ({ ...previous, [key]: e.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      const body = { kind: "SCHOLARSHIP", programId: program.id, answers: form };
      if (file) Object.assign(body, { documentName: file.name, documentBase64: await fileToBase64(file) });
      const sent = await portalApi.applyRequest(body, student || undefined);
      onSent(`Sent as ${sent.application?.referenceNo}. Follow it under Requests & applications.`);
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="mt-3 space-y-3 border-t border-slate-200 pt-3">
      <ErrorBanner message={problem} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm text-slate-700">Family income a month (Tk) *<input id="sc-income" type="number" min={0} required value={form.income} onChange={set("income")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Last result, if you want to add it<input id="sc-result" maxLength={50} value={form.result} onChange={set("result")} className={inputClass} /></label>
        <label className="text-sm text-slate-700 sm:col-span-2">Why you are applying *<textarea id="sc-reason" rows={3} required maxLength={1500} value={form.reason} onChange={set("reason")} className={inputClass} /></label>
        <label className="text-sm text-slate-700 sm:col-span-2">Marksheet or proof of income (PDF or picture, up to 3 MB)<input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block max-w-full text-sm" /></label>
      </div>
      <div className="flex gap-2"><button type="submit" disabled={busy || !form.income || !form.reason.trim()} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Sending…" : "Send application"}</button><button type="button" onClick={onClose} className={secondaryButton}>Cancel</button></div>
    </form>
  );
}

// Scholarships a student can apply for, and the ones the student has.
export default function ScholarshipSection({ student }) {
  const load = useCallback(() => scholarshipApi.mine(student || undefined), [student]);
  const { data, error, reload } = useData(load);
  const [applying, setApplying] = useState("");
  const [notice, setNotice] = useState("");
  if (error) return <ErrorBanner message={error} />;
  if (!data || (!data.open.length && !data.awards.length)) return null;
  return (
    <section id="scholarships" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-bold text-slate-800">Scholarships</h2>
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {data.awards.map((item) => (
        <div key={item.id} className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-slate-700">
          <p className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium text-slate-800">{item.programName}</span><ScholarshipBadge status={item.status} /></p>
          <p>{item.type === "PAYMENT" ? `${money(item.paid)} paid, ${money(item.due)} to come` : `${awardLabel(item)}${item.endsOn ? `, on fees billed until ${item.endsOn}` : ""}. ${money(item.waived)} came off so far.`}</p>
          {item.payments.length > 0 && <ul className="mt-1 text-xs text-slate-600">{item.payments.map((row) => <li key={row.dueOn}>{money(row.amount)}: {row.status === "PAID" ? `paid ${row.paidOn}, ${METHOD_LABEL[row.method]}` : `expected ${row.dueOn}`}</li>)}</ul>}
        </div>
      ))}
      {data.open.length > 0 && <h3 className="text-sm font-bold text-slate-800">Open now</h3>}
      <ul className="space-y-3">
        {data.open.map((item) => (
          <li key={item.id} className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <p className="font-medium text-slate-800">{item.name} <span className="font-normal text-slate-500">{KIND_LABEL[item.kind]}{item.sponsorName ? `, ${item.sponsorName}` : ""}</span></p>
                <p className="text-slate-700">{item.award}{item.left !== null ? ` · ${item.left} place(s) left` : ""}{item.closesOn ? ` · apply by ${item.closesOn}` : ""}</p>
                {item.description && <p className="whitespace-pre-line text-slate-600">{item.description}</p>}
                <RuleList rules={item.rules} />
              </div>
              {item.has ? <span className="text-sm font-medium text-green-800">You have it</span> : item.sent ? <ScholarshipBadge status={item.sent} />
                : item.canApply ? data.mayApply && applying !== item.id && <button onClick={() => { setApplying(item.id); setNotice(""); }} aria-label={`Apply for ${item.name}`} className={primaryButton}>Apply</button>
                  : <span className="text-xs text-slate-500">You do not meet a rule</span>}
            </div>
            {applying === item.id && <ApplyForm program={item} student={student} onClose={() => setApplying("")} onSent={(text) => { setApplying(""); setNotice(text); reload(); }} />}
          </li>
        ))}
      </ul>
    </section>
  );
}
