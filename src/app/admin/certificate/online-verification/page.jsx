"use client";

import { certificateApi } from "@/lib/certificateApi";
import { useMe } from "@/lib/useMe";
import CertificateCheck from "@/components/erp/CertificateCheck";
import { certificateCrumbs } from "@/components/erp/CertificateParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, formatDateTime, useData } from "@/components/erp/ui";

const RESULT = { VALID: "Genuine", REVOKED: "Revoked", CHANGED: "Changed record" };

export default function VerificationPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(certificateApi.summary);
  if (isReady && !can("certificate.read")) return <NoAccess />;
  const checks = data?.recentChecks || [];
  return (
    <SystemShell title="Checking certificates" subtitle="Anyone can check a certificate by scanning its QR code, or with its code at the address below. No sign-in is needed." crumbs={certificateCrumbs}>
      <ErrorBanner message={error} />
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-sm text-slate-700">Public page: <a href="/verify" target="_blank" rel="noreferrer" className="font-medium text-blue-700 underline">/verify</a>. It shows the name, the certificate, the date and who signed it, and nothing else about the person.</p>
        <CertificateCheck onChecked={reload} />
      </section>
      <section className="rounded-xl border border-slate-200 bg-white">
        <h2 className="p-4 font-bold text-slate-800">Last 50 checks</h2>
        <DataTable columns={["When", "Certificate", "How", "Answer"]} isLoading={isLoading} hasRows={checks.length > 0} emptyMessage="Nobody has checked a certificate yet." minWidth="min-w-[560px]">
          {checks.map((item) => (
            <tr key={`${item.at}-${item.holderName}`} className="border-b border-slate-100">
              <td className="px-4 py-2 text-slate-600">{formatDateTime(item.at)}</td>
              <td className="px-4 py-2 text-slate-800">{item.title} of {item.holderName}</td>
              <td className="px-4 py-2 text-slate-600">{item.via === "QR" ? "Scanned the QR" : "Typed the code"}</td>
              <td className={`px-4 py-2 font-medium ${item.result === "VALID" ? "text-green-800" : "text-red-700"}`}>{RESULT[item.result]}</td>
            </tr>
          ))}
        </DataTable>
        <p className="p-4 text-xs text-slate-500">Who checked is not recorded.</p>
      </section>
    </SystemShell>
  );
}
