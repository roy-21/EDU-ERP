"use client";

import { useCallback, useState } from "react";
import { lib, openBlob } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import QuickForm, { label } from "@/components/erp/QuickForm";
import { DataTable, ErrorBanner, Field, NoAccess, SystemShell, filterClass, friendlyError, inputClass, linkButton, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { showDateTime } from "@/lib/dates";

const PAY_STYLE = { Completed: "bg-green-100 text-green-800", Initiated: "bg-amber-100 text-amber-900", Review: "bg-red-100 text-red-800" };

// Fines readers paid online with bKash. A payment whose browser never came back is checked by the
// hourly jobs, or now with "Check with bKash". "Review" means bKash took money that could not be
// applied as it was (the fine was settled another way meanwhile): it may need a refund.
function OnlinePayments({ canCheck, onError }) {
  const { data, isLoading, reload } = useData(lib.onlinePayments);
  const rows = data?.payments || [];
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-slate-800">Paid online (bKash)</h2>
        {data && <p className="text-sm text-slate-600">{data.availability.bkash ? `Readers can pay online${data.availability.sandbox ? " — sandbox (test money only)" : ""}.` : "Online payment is off: set up bKash below."}</p>}
      </div>
      <div className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["When", "Reader", "Fines", "Amount", "Status", "Receipt / bKash", ""]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage="No online payments yet.">
          {rows.map((payment) => (
            <tr key={payment.id} className="border-b border-slate-100">
              <td className="px-4 py-3">{showDateTime(payment.createdAt)}</td>
              <td className="px-4 py-3">{payment.borrowerName}<span className="block text-xs text-slate-500">{label(payment.borrowerType)} · {payment.borrowerNo}</span></td>
              <td className="px-4 py-3">{payment.loans}</td>
              <td className="px-4 py-3 font-medium">{money(payment.amount)}</td>
              <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${PAY_STYLE[payment.status] || "bg-slate-100 text-slate-700"}`}>{payment.status}</span>
                {payment.reviewReason && <span className="block text-xs text-red-700">{payment.reviewReason}</span>}
                {payment.environment === "sandbox" && <span className="block text-xs text-slate-500">sandbox</span>}</td>
              <td className="px-4 py-3 font-mono text-xs">{payment.receiptNo || "—"}{payment.trxId && <span className="block">{payment.trxId}</span>}</td>
              <td className="px-4 py-3">
                {payment.status === "Initiated" && canCheck && <button onClick={() => lib.verifyPayment(payment.id).then(reload).catch((err) => onError(friendlyError(err)))} className={linkButton}>Check with bKash</button>}
                {payment.status === "Completed" && <button onClick={() => openBlob(lib.paymentReceipt(payment.id), `fine-receipt-${payment.receiptNo}.pdf`).catch((err) => onError(friendlyError(err)))} className={linkButton}>Receipt</button>}
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
    </section>
  );
}

// The institution's bKash merchant account. It is the same account hostel rent uses, so saving here
// changes it there too. Saved secrets are never shown; an empty field keeps the saved value.
function BkashSettings({ onError, onSaved }) {
  const { data, reload } = useData(lib.bkashConfig);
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
      <summary className="cursor-pointer font-bold text-slate-800">bKash account for online payments <span className="ml-2 text-sm font-normal text-slate-600">{data.health}</span></summary>
      <p className="mt-2 text-sm text-slate-600">The institution has one bKash merchant account, shared with hostel rent. Get the sandbox details from bKash first; production needs the server setting that allows real money.</p>
      {!data.encryptionKeySet && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">The server has no encryption key (HOSTEL_SECRET_KEY), so credentials cannot be saved yet.</p>}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field id="bk-environment" label="Environment">
          <select id="bk-environment" value={values.environment} onChange={set("environment")} className={inputClass}>
            <option value="sandbox">Sandbox (test money)</option><option value="production" disabled={!data.productionAllowed}>Production (real money)</option>
          </select>
        </Field>
        <label className="flex items-center gap-2 self-end text-sm font-medium text-slate-700"><input type="checkbox" checked={values.enabled} onChange={set("enabled")} /> Readers may pay online</label>
        {secret("username", "Username", data.hasUsername)}
        {secret("password", "Password", data.hasPassword)}
        {secret("appKey", "App key", data.hasAppKey)}
        {secret("appSecret", "App secret", data.hasAppSecret)}
      </div>
      {data.lastTestMessage && <p className="mt-2 text-xs text-slate-500">Last test: {data.lastTestMessage}</p>}
      <div className="mt-3 flex gap-2">
        <button disabled={busy} onClick={() => run(() => lib.saveBkash(values), "bKash settings saved.")} className={primaryButton}>Save</button>
        <button disabled={busy || data.health === "Not Configured"} onClick={() => run(() => lib.testBkash(), "Connection tested.")} className={secondaryButton}>Test connection</button>
      </div>
    </details>
  );
}

// Fines and charges: late days, damage and lost books. One is settled once: paid at the desk,
// waived with a reason, or sent to a student's fee account for Finance to collect.
export default function FinesPage() {
  const { can, hasModule, isReady } = useMe();
  const [view, setView] = useState("FINES");
  const load = useCallback(() => lib.loans({ state: view === "ACCRUING" ? "OVERDUE" : view }), [view]);
  const { data, error, isLoading, reload } = useData(load);
  const [waiving, setWaiving] = useState(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (isReady && !can("library.read")) return <NoAccess />;
  const rows = data || [];
  const total = rows.reduce((sum, row) => sum + row.fineAmount, 0);

  const settle = async (loan, action, question, done) => {
    if (!window.confirm(question)) return;
    setActionError("");
    try {
      await lib.settleFine(loan.id, action);
      setNotice(done);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  return (
    <SystemShell title="Library Fines" subtitle="Fines are fixed when a book comes back or is lost. Books still out show the fine so far." crumbs={[{ href: "/admin/library", label: "Library" }]}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Which fines" value={view} onChange={(e) => setView(e.target.value)} className={filterClass}>
          <option value="FINES">Unpaid</option><option value="ACCRUING">Still out and overdue</option><option value="SETTLED">Paid, waived or sent to fee accounts</option>
        </select>
        {rows.length > 0 && <p className="text-sm text-slate-600">{rows.length} loans · {money(total)}</p>}
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Borrower", "Book", "Due", "Returned", "Late fine", "Other charge", "Total", "Status", "Actions"]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage="Nothing here.">
          {rows.map((loan) => (
            <tr key={loan.id} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium text-slate-800">{loan.borrowerName}<span className="block text-xs text-slate-500">{label(loan.borrowerType)} · {loan.borrowerNo}</span></td>
              <td className="px-4 py-3">{loan.bookTitle}{loan.accessionNo && <span className="block font-mono text-xs text-slate-500">{loan.accessionNo}</span>}</td>
              <td className="px-4 py-3">{loan.dueOn}</td>
              <td className="px-4 py-3">{loan.returnedOn ? `${loan.returnedOn}${loan.state === "LOST" ? " (lost)" : ""}` : "Not yet"}</td>
              <td className="px-4 py-3">{money(loan.lateFine)}<span className="block text-xs text-slate-500">{loan.lateDays} days</span></td>
              <td className="px-4 py-3">{loan.extraCharge > 0 ? money(loan.extraCharge) : "—"}{loan.chargeNote && <span className="block text-xs text-slate-500">{loan.chargeNote}</span>}</td>
              <td className="px-4 py-3 font-medium">{money(loan.fineAmount)}</td>
              <td className="px-4 py-3">{loan.fineStatus === "INVOICED" ? "In fee account" : label(loan.fineStatus)}{loan.fineNote && <span className="block text-xs text-slate-500">{loan.fineNote}</span>}</td>
              <td className="px-4 py-3">
                {loan.fineStatus === "DUE" && (
                  <div className="flex flex-wrap gap-3">
                    {can("library.create", "library.update") && <button onClick={() => settle(loan, "PAID", `Mark ${money(loan.fineAmount)} from ${loan.borrowerName} as paid?`, "Fine marked paid.")} className={linkButton}>Mark Paid</button>}
                    {can("library.create", "library.update") && hasModule("finance") && loan.borrowerType === "STUDENT" && (
                      <button onClick={() => settle(loan, "INVOICED", `Add ${money(loan.fineAmount)} to ${loan.borrowerName}'s fee account? Finance will collect it like other fees.`, "Sent to the student's fee account.")} className={linkButton}>To Fee Account</button>
                    )}
                    {can("library.approve") && <button onClick={() => setWaiving(loan)} className={linkButton}>Waive</button>}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
      <OnlinePayments canCheck={can("library.create", "library.update")} onError={setActionError} />
      {can("library.approve") && <BkashSettings onError={setActionError} onSaved={setNotice} />}
      {waiving && (
        <QuickForm title={`Waive ${money(waiving.fineAmount)} for ${waiving.borrowerName}`} submitLabel="Waive Fine" onClose={() => setWaiving(null)}
          fields={[{ name: "note", label: "Reason *", wide: true }]}
          onSubmit={async (body) => { await lib.settleFine(waiving.id, "WAIVED", body.note); setWaiving(null); setNotice("Fine waived."); reload(); }} />
      )}
    </SystemShell>
  );
}
