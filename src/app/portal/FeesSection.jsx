"use client";

import { useState } from "react";
import { portalApi } from "@/lib/identityServices";
import { DataTable, money, primaryButton, secondaryButton } from "@/components/erp/ui";
import { showDate } from "@/lib/dates";

const ONLINE_STYLE = { Completed: "text-green-700", Initiated: "text-amber-700", Review: "text-red-700", Failed: "text-red-700" };
const ONLINE_LABEL = { Completed: "Paid", Initiated: "Waiting for bKash", Review: "Being checked by the office", Failed: "Failed", Cancelled: "Cancelled", Expired: "Not finished", Created: "Starting" };

// One invoice's "Pay with bKash": the whole balance or a part, then off to bKash.
function PayBox({ invoice, student, online, onCancel }) {
  const [amount, setAmount] = useState(String(invoice.outstanding));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      const { checkoutUrl } = await portalApi.payFee(invoice.id, Number(amount), student || undefined);
      window.location.assign(checkoutUrl);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2 rounded-lg border border-pink-200 bg-pink-50/60 p-3 text-sm">
      <p className="font-medium text-slate-800">Pay {invoice.title} ({invoice.invoiceNumber}) with bKash</p>
      {online.sandbox && <p className="text-xs text-amber-800">Sandbox: test money only, nothing real is charged.</p>}
      <label className="flex flex-wrap items-center gap-2 text-slate-700">Amount (BDT)
        <input type="number" min={online.minAmount || 1} max={invoice.outstanding} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)}
          className="w-36 rounded border border-slate-300 px-2 py-1" aria-label="Amount to pay" />
        <span className="text-xs text-slate-500">up to {money(invoice.outstanding)}</span>
      </label>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={go} disabled={busy || !(Number(amount) > 0)} className="rounded-lg bg-pink-600 px-4 py-2 font-medium text-white hover:bg-pink-700 disabled:opacity-50">
          {busy ? "Opening bKash..." : `Pay ${money(Number(amount) || 0)} with bKash`}
        </button>
        <button type="button" onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

// Tuition and fees: what is owed, receipts, and paying online when the school has bKash set up.
export default function FeesSection({ fees, student }) {
  const [paying, setPaying] = useState(null);
  const online = fees.online || { bkash: false };
  const recentOnline = (fees.onlinePayments || []).filter((p) => p.status !== "Cancelled" && p.status !== "Expired").slice(0, 5);
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="font-bold text-slate-800">Tuition &amp; Fees</h2>
        <p className="text-sm text-slate-600">Due <strong className="text-orange-600">{money(fees.totalOutstanding)}</strong>{fees.totalOverdue > 0 && <> · overdue <strong className="text-red-600">{money(fees.totalOverdue)}</strong></>}</p>
      </div>
      <p className="text-xs text-slate-500">{online.bkash ? "Pay online with bKash, all at once or in parts, or at the accounts office." : "Pay at the accounts office. Online payment is not set up by the school yet."}</p>
      <DataTable columns={["Invoice", "Title", "Due date", "Amount", "Paid", "Due now", "Status", ""]} hasRows={fees.invoices.length > 0} emptyMessage="No fee invoices." minWidth="min-w-[720px]">
        {fees.invoices.map((item) => (
          <tr key={item.id} className="border-b border-slate-100">
            <td className="px-4 py-2 font-mono text-xs">{item.invoiceNumber}</td>
            <td className="px-4 py-2">{item.title}</td>
            <td className="px-4 py-2">{item.dueDate}</td>
            <td className="px-4 py-2">{money(item.amountDue)}</td>
            <td className="px-4 py-2">{money(item.paidAmount)}</td>
            <td className="px-4 py-2 font-semibold">{money(item.outstanding)}</td>
            <td className={`px-4 py-2 font-medium ${item.state === "OVERDUE" ? "text-red-600" : item.state === "PAID" ? "text-green-700" : "text-slate-700"}`}>{item.state.charAt(0) + item.state.slice(1).toLowerCase()}</td>
            <td className="px-4 py-2">
              {online.bkash && item.outstanding > 0 && item.state !== "CANCELLED" && paying?.id !== item.id && (
                <button type="button" onClick={() => setPaying(item)} className={primaryButton}>Pay online</button>
              )}
            </td>
          </tr>
        ))}
      </DataTable>
      {paying && <PayBox key={paying.id} invoice={paying} student={student} online={online} onCancel={() => setPaying(null)} />}
      {recentOnline.length > 0 && (
        <div className="text-xs text-slate-600">
          <p className="font-medium text-slate-700">Online payments</p>
          <ul className="mt-1 space-y-0.5">
            {recentOnline.map((p) => (
              <li key={p.id}>
                {showDate(p.createdAt)} · {p.invoiceTitle} · {money(p.amount)} · <span className={`font-medium ${ONLINE_STYLE[p.status] || ""}`}>{ONLINE_LABEL[p.status] || p.status}</span>
                {p.receiptNumber && <> · receipt <span className="font-mono">{p.receiptNumber}</span></>}{p.payerName && <> · by {p.payerName}</>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {fees.payments.length > 0 && (
        <p className="text-xs text-slate-500">Receipts: {fees.payments.slice(0, 6).map((pay) => `${pay.receiptNumber} (${money(pay.amount)}, ${pay.paidOn}${pay.method === "BKASH" ? ", bKash" : ""})`).join(" · ")}</p>
      )}
    </section>
  );
}
