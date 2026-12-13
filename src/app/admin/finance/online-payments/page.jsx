"use client";

import { useCallback, useState } from "react";
import { financeApi } from "@/lib/operationsApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, Field, NoAccess, SystemShell, filterClass, friendlyError, inputClass, linkButton, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { showDateTime } from "@/lib/dates";

const PAY_STYLE = { Completed: "bg-green-100 text-green-800", Initiated: "bg-amber-100 text-amber-900", Review: "bg-red-100 text-red-800" };

// The institution's bKash merchant account, shared with hostel rent and library fines: saving here
// changes it there too. Saved secrets are never shown; an empty field keeps the saved value.
function BkashSettings({ onError, onSaved }) {
  const { data, reload } = useData(financeApi.bkashConfig);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const values = form || { environment: data.environment, enabled: data.enabled, username: "", password: "", appKey: "", appSecret: "" };
  const set = (key) => (e) => setForm({ ...values, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const run = async (work, message) => {
    setBusy(true);
    onError("");
    try {
      await work();
      setForm(null);
      reload();
      onSaved(message);
    } catch (err) {
      onError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const secret = (key, title, has) => (
    <Field id={`bk-${key}`} label={`${title}${has ? " (saved — leave empty to keep)" : ""}`}>
      <input id={`bk-${key}`} type={key === "username" ? "text" : "password"} autoComplete="off" value={values[key]} onChange={set(key)} className={inputClass} />
    </Field>
  );
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-4">
      <summary className="cursor-pointer font-bold text-slate-800">bKash account <span className="ml-2 text-sm font-normal text-slate-600">{data.health}</span></summary>
      <p className="mt-2 text-sm text-slate-600">One bKash merchant account for the institution, also used for hostel rent and library fines. Test with sandbox details first; production needs the server setting that allows real money.</p>
      {!data.encryptionKeySet && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">The server has no encryption key (HOSTEL_SECRET_KEY), so credentials cannot be saved yet.</p>}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="bk-environment" label="Environment">
          <select id="bk-environment" value={values.environment} onChange={set("environment")} className={inputClass}>
            <option value="sandbox">Sandbox (test money)</option><option value="production" disabled={!data.productionAllowed}>Production (real money)</option>
          </select>
        </Field>
        <label className="flex items-center gap-2 self-end text-sm font-medium text-slate-700"><input type="checkbox" checked={values.enabled} onChange={set("enabled")} /> Online payment is on</label>
        {secret("username", "Username", data.hasUsername)}
        {secret("password", "Password", data.hasPassword)}
        {secret("appKey", "App key", data.hasAppKey)}
        {secret("appSecret", "App secret", data.hasAppSecret)}
      </div>
      {data.lastTestMessage && <p className="mt-2 text-xs text-slate-500">Last test: {data.lastTestMessage}</p>}
      <div className="mt-3 flex gap-2">
        <button disabled={busy} onClick={() => run(() => financeApi.saveBkash(values), "bKash settings saved.")} className={primaryButton}>Save</button>
        <button disabled={busy || data.health === "Not Configured"} onClick={() => run(() => financeApi.testBkash(), "Connection tested.")} className={secondaryButton}>Test connection</button>
      </div>
    </details>
  );
}

// Fees guardians and students paid online with bKash. Each completed one is already a BKASH receipt on
// the invoice. "Waiting" ones are checked every few minutes, or now with "Check with bKash". "Review"
// means bKash took money that could not be applied (the invoice was cancelled or paid meanwhile):
// it may need a refund.
export default function OnlineFeePaymentsPage() {
  const { can, isReady } = useMe();
  const [status, setStatus] = useState("");
  const load = useCallback(() => financeApi.onlinePayments(status), [status]);
  const { data, error, isLoading, reload } = useData(load);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  if (isReady && !can("finance.read")) return <NoAccess />;
  const rows = data?.payments || [];
  const verify = (id) => financeApi.verifyOnline(id).then((p) => { setNotice(`bKash says: ${p.status}.`); reload(); }).catch((err) => setActionError(friendlyError(err)));

  return (
    <SystemShell title="Online Fee Payments" subtitle="Tuition and fees paid with bKash from the guardian and student portal." crumbs={[{ href: "/admin/finance", label: "Finance" }]}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {data && (
        <p className="text-sm text-slate-600">
          {data.availability.bkash ? `Guardians and students can pay online${data.availability.sandbox ? " — sandbox (test money only)" : ""}.` : "Online payment is off. Set up the bKash account below."}
        </p>
      )}
      <label className="flex items-center gap-2 text-sm text-slate-700">Show
        <select value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
          <option value="">All</option>
          {["Completed", "Initiated", "Review", "Failed", "Cancelled", "Expired"].map((s) => <option key={s} value={s}>{s === "Initiated" ? "Waiting for bKash" : s}</option>)}
        </select>
      </label>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["When", "Student", "Invoice", "Paid by", "Amount", "Status", "Receipt / bKash", ""]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage="No online payments yet." minWidth="min-w-[1000px]">
          {rows.map((p) => (
            <tr key={p.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3">{showDateTime(p.createdAt)}</td>
              <td className="px-4 py-3">{p.studentName}<span className="block text-xs text-slate-500">{p.studentNo}</span></td>
              <td className="px-4 py-3">{p.invoiceTitle}<span className="block font-mono text-xs text-slate-500">{p.invoiceNumber}</span></td>
              <td className="px-4 py-3">{p.payerName || "—"}<span className="block text-xs text-slate-500">{p.payerRole ? p.payerRole.charAt(0) + p.payerRole.slice(1).toLowerCase() : ""}</span></td>
              <td className="px-4 py-3 font-medium">{money(p.amount)}</td>
              <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PAY_STYLE[p.status] || "bg-slate-100 text-slate-700"}`}>{p.status === "Initiated" ? "Waiting" : p.status}</span>
                {p.reviewReason && <span className="block text-xs text-red-700">{p.reviewReason}</span>}
                {p.environment === "sandbox" && <span className="block text-xs text-slate-500">sandbox</span>}</td>
              <td className="px-4 py-3 font-mono text-xs">{p.receiptNumber || "—"}{p.trxId && <span className="block">{p.trxId}</span>}</td>
              <td className="px-4 py-3">{p.status === "Initiated" && can("finance.update") && <button onClick={() => verify(p.id)} className={linkButton}>Check with bKash</button>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      {can("finance.approve") && <BkashSettings onError={setActionError} onSaved={(m) => { setNotice(m); reload(); }} />}
    </SystemShell>
  );
}
