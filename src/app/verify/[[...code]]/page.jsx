import CertificateCheck from "@/components/erp/CertificateCheck";

export const metadata = { title: "Check a certificate", robots: { index: false } };

// Public: /verify asks for a code, /verify/CODE (from the QR) checks it at once.
export default async function VerifyPage({ params, searchParams }) {
  const { code } = await params;
  const { q } = await searchParams;
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-xl space-y-5 rounded-xl border border-slate-200 bg-white p-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Check a certificate</h1>
          <p className="mt-1 text-sm text-slate-600">CERIMS: Centralized Education Resource and Information Management System</p>
        </div>
        <CertificateCheck code={code?.[0] ? decodeURIComponent(code[0]) : ""} viaQr={q === "1"} />
      </div>
    </main>
  );
}
