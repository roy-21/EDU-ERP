import Link from "next/link";
import MyChannels from "@/components/erp/MyChannels";
import { LookCard } from "@/components/LookChoices";
import MySecurity from "@/components/erp/MySecurity";

export default function PortalSecurityPage() {
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-3xl px-4 py-4">
          <Link href="/portal" className="text-sm text-blue-700 hover:underline">← Back to the portal</Link>
          <h1 className="mt-1 text-lg font-bold text-slate-800">Settings and Security</h1>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-6 p-4"><LookCard /><MyChannels /><MySecurity /></main>
    </div>
  );
}
