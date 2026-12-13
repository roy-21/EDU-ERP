"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback } from "react";
import { paymentResult, paymentResultReceiptUrl } from "@/lib/libraryApi";
import { useData } from "@/components/erp/ui";

// Where bKash sends the reader back after paying library fines. The secret in the address is the
// only key: it shows this one payment and its receipt.
const STATUS = {
  Completed: ["Payment successful", "Your library fines are paid. You can borrow again.", "border-green-300 bg-green-50 text-green-900"],
  Initiated: ["Payment being confirmed", "bKash has not confirmed it yet. This page updates when you reload it; the library also checks it every few minutes.", "border-amber-300 bg-amber-50 text-amber-900"],
  Cancelled: ["Payment cancelled", "Nothing was paid. Your fines are still due.", "border-slate-300 bg-white text-slate-800"],
  Failed: ["Payment failed", "Nothing was paid. Your fines are still due.", "border-red-300 bg-red-50 text-red-900"],
  Expired: ["Payment not finished", "The payment was not completed in time. Your fines are still due.", "border-slate-300 bg-white text-slate-800"],
  Review: ["Being checked by the library", "bKash took the payment, but the library has to check it before it counts.", "border-amber-300 bg-amber-50 text-amber-900"],
};
const taka = (value) => `৳${Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

export default function LibraryPaymentResult() {
  const { secret } = useParams();
  const load = useCallback(() => paymentResult(secret), [secret]);
  const { data, error, isLoading } = useData(load);
  const [title, text, style] = STATUS[data?.status] || STATUS.Initiated;
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-lg space-y-4">
        {isLoading && <p className="text-sm text-slate-600">Checking the payment...</p>}
        {error && <p className="rounded-lg bg-red-50 p-4 text-sm text-red-800">This payment could not be found.</p>}
        {data && (
          <>
            <p className="text-sm font-medium text-slate-600">{data.institution} Library</p>
            <section className={`space-y-2 rounded-xl border-2 p-5 ${style}`}>
              <h1 className="text-xl font-bold">{title}</h1>
              <p className="text-sm">{data.message || text}</p>
            </section>
            <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-5 text-sm">
              <p className="text-slate-600">{data.readerName} ({data.readerNo})</p>
              <ul className="divide-y divide-slate-100">
                {data.fines.map((fine, index) => <li key={index} className="flex justify-between gap-3 py-1.5"><span>{fine.title}</span><span className="tabular-nums">{taka(fine.amount)}</span></li>)}
              </ul>
              <p className="flex justify-between border-t border-slate-200 pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{taka(data.amount)}</span></p>
              {data.receiptNo && <p className="text-slate-700">Receipt <span className="font-mono">{data.receiptNo}</span> · bKash <span className="font-mono">{data.trxId}</span></p>}
            </section>
            <div className="flex flex-wrap gap-2">
              {data.receiptNo && <a href={paymentResultReceiptUrl(secret)} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">Download receipt (PDF)</a>}
              <Link href={data.portalPath} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">Back to my library</Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
