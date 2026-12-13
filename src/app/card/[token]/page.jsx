import CardCheck from "./CardCheck";

export const metadata = { title: "Check a student ID card", robots: { index: false } };

// Public: the QR code on a student ID card opens this.
export default async function CardPage({ params }) {
  const { token } = await params;
  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10">
      <div className="mx-auto max-w-xl space-y-5 rounded-xl border border-slate-200 bg-white p-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Check a student ID card</h1>
          <p className="mt-1 text-sm text-slate-600">CERIMS: Centralized Education Resource and Information Management System</p>
        </div>
        <CardCheck token={decodeURIComponent(token)} />
      </div>
    </main>
  );
}
