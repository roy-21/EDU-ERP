"use client";

import { useState } from "react";
import { certificateApi } from "@/lib/certificateApi";
import { certificateCrumbs } from "@/components/erp/CertificateParts";
import { ErrorBanner, SystemShell, formatDateTime, friendlyError, linkButton, primaryButton, useData } from "@/components/erp/ui";

// The certificates that wait for the signature of whoever is signed in.
export default function SignPage() {
  const { data, error, reload } = useData(certificateApi.toSign);
  const [left, setLeft] = useState([]);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const waiting = data?.waiting || [];
  const chosen = waiting.filter((item) => !left.includes(item.id));
  const run = async (work, text) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
      setNotice(text);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const refuse = (item) => {
    const reason = window.prompt(`Why will you not sign ${item.title} of ${item.holderName}? The office sees your reason.`);
    if (reason?.trim()) run(() => certificateApi.cancel(item.id, reason), "The office sees that you did not sign it.");
  };
  return (
    <SystemShell title="Certificates to sign" subtitle="Only you can sign these. Read each one before you sign." crumbs={certificateCrumbs} actions={waiting.length > 0 && <button disabled={busy || !chosen.length} onClick={() => window.confirm(`Sign ${chosen.length} certificate(s) in your name?`) && run(() => certificateApi.sign(chosen.map((item) => item.id)), `${chosen.length} signed.`)} className={`${primaryButton} disabled:opacity-50`}>Sign {chosen.length}</button>}>
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {data && waiting.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">{data.isSignatory ? "Nothing waits for your signature." : "You are not a signatory of certificates. The office adds signatories in Certificates, Signatories."}</p>}
      <ul className="space-y-3">
        {waiting.map((item) => (
          <li key={item.id} className="flex gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <input type="checkbox" aria-label={`Sign ${item.title} of ${item.holderName}`} checked={!left.includes(item.id)} onChange={(e) => setLeft(e.target.checked ? left.filter((id) => id !== item.id) : [...left, item.id])} className="mt-1" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium text-slate-800">{item.title}: {item.holderName}{item.holderNo ? ` (${item.holderNo})` : ""}</p>
              <p className="whitespace-pre-line text-sm text-slate-700">{item.body}</p>
              <p className="text-xs text-slate-500">No. {item.number}, dated {item.issuedOn}, prepared by {item.createdBy}</p>
            </div>
            <button disabled={busy} onClick={() => refuse(item)} className={`self-start text-sm ${linkButton}`}>Do not sign</button>
          </li>
        ))}
      </ul>
      {data?.signed.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-slate-800">What you signed</h2>
          <ul className="mt-2 divide-y divide-slate-100 text-sm text-slate-700">
            {data.signed.map((item) => <li key={`${item.at}-${item.holderName}-${item.title}`} className="py-2">{formatDateTime(item.at)}: {item.title} of {item.holderName}{item.status === "REVOKED" ? " (revoked later)" : ""}</li>)}
          </ul>
        </section>
      )}
    </SystemShell>
  );
}
