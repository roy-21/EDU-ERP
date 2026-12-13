"use client";

import { useEffect, useState } from "react";
import { certificateApi } from "@/lib/certificateApi";

const RESULT = {
  VALID: ["✓", "This certificate is genuine", "border-green-300 bg-green-50 text-green-900"],
  REVOKED: ["✕", "This certificate is no longer valid: the institution took it back", "border-red-300 bg-red-50 text-red-900"],
  CHANGED: ["!", "The record of this certificate was changed after it was issued. Do not rely on it; ask the institution.", "border-red-300 bg-red-50 text-red-900"],
};
const nice = (value) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function CheckResult({ data }) {
  const [icon, text, tone] = RESULT[data.result];
  return (
    <div className="space-y-4">
      <p role="status" className={`flex items-start gap-3 rounded-xl border p-4 font-medium ${tone}`}><span aria-hidden className="text-xl leading-6">{icon}</span>{text}</p>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {[["Given to", data.holderName], ["Certificate", data.title], ["Institution", data.institution], ["Number", data.number], ["Date", data.issuedOn && nice(data.issuedOn)], ["Signed by", (data.signatures || []).map((item) => `${item.name}, ${item.designation}`).join("; ")]]
          .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="font-medium text-slate-900">{value}</dd></div>)}
      </dl>
      {data.result === "VALID" && <p className="text-sm text-slate-600">Compare the name and the certificate with the paper you were shown.</p>}
    </div>
  );
}

// Asks for a code, or checks the one it was given.
export default function CertificateCheck({ code: given = "", viaQr = false, onChecked }) {
  const [code, setCode] = useState(given);
  const [state, setState] = useState({ status: given ? "busy" : "idle" });
  const check = async (value, qr) => {
    try {
      const data = await certificateApi.check(value.trim(), qr);
      setState({ status: "done", data });
      onChecked?.();
    } catch (err) {
      setState({ status: "error", message: err.message });
    }
  };
  useEffect(() => {
    if (given) Promise.resolve().then(() => check(given, viaQr));
    // Only for the code in the address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [given, viaQr]);
  return (
    <div className="space-y-5">
      <form onSubmit={(event) => { event.preventDefault(); if (code.trim()) { setState({ status: "busy" }); check(code, false); } }} className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-sm font-medium text-slate-700">Code on the certificate
          <input id="verify-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="ABCD-EFGH-JKLM" autoComplete="off" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono uppercase tracking-wider outline-none focus:border-blue-500" />
        </label>
        <button type="submit" disabled={!code.trim() || state.status === "busy"} className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">{state.status === "busy" ? "Checking…" : "Check"}</button>
      </form>
      {state.status === "error" && <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{state.message}</p>}
      {state.status === "done" && <CheckResult data={state.data} />}
    </div>
  );
}
