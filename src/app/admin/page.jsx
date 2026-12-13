"use client";

import Link from "next/link";
import { ArrowRight, Plus, RefreshCw } from "lucide-react";
import api from "@/lib/api";
import { useData } from "@/components/erp/ui";

// Home after signing in: one card per module the institution subscribes to and this person may open,
// with live figures. A hostel on its own sees its hostel; a school sees its students, fees and classes.
const KIND_LABEL = { EDUCATION: "Education", ACCOMMODATION: "Accommodation", OTHER: "" };
const TONE = { warn: "text-amber-700", good: "text-emerald-700" };
const loadSummary = () => api.get("/dashboard/summary");

export default function AdminDashboardPage() {
  const { data, error, isLoading, reload } = useData(loadSummary);
  const institution = data?.institution;
  return (
    <div className="space-y-6">
      <div className="keep-colours rounded-2xl bg-gradient-to-r from-blue-700 via-indigo-700 to-purple-800 p-6 text-white shadow-lg lg:p-8">
        <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-100">
              {institution ? [institution.type, KIND_LABEL[institution.kind]].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" · ") : "Dashboard"}
            </p>
            <h1 className="mt-2 text-2xl font-extrabold tracking-tight lg:text-3xl">{institution?.name || "Welcome"}</h1>
            <p className="mt-1 max-w-2xl text-sm text-blue-100">
              {data ? `${data.cards.length} module${data.cards.length === 1 ? "" : "s"} you can open. Figures are live.` : "Loading your modules..."}
            </p>
          </div>
          <button onClick={reload} className="inline-flex items-center gap-2 rounded-xl bg-white/15 px-4 py-2 text-sm font-semibold hover:bg-white/25">
            <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin" : ""}`} /> Refresh
          </button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      {data?.authorityRequests > 0 && (
        <Link href="/admin/institution/authorities" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900 hover:border-blue-400">
          <span><strong>{data.authorityRequests} education authorit{data.authorityRequests === 1 ? "y asks" : "ies ask"} to link with your institution.</strong> Nothing is shared until you accept.</span>
          <span className="inline-flex items-center gap-1 font-semibold">Answer <ArrowRight className="h-4 w-4" /></span>
        </Link>
      )}

      {data?.profile && data.profile.percent < 100 && (
        <Link href="/admin/institution/profile" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 hover:border-amber-400">
          <span>
            <strong>Your institution profile is {data.profile.percent}% complete.</strong> Add {data.profile.missing.slice(0, 4).join(", ").toLowerCase()}
            {data.profile.missing.length > 4 ? " and more" : ""}, so regional planning counts you correctly.
          </span>
          <span className="inline-flex items-center gap-1 font-semibold">Complete it <ArrowRight className="h-4 w-4" /></span>
        </Link>
      )}

      {data && data.cards.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          You have no modules to open yet. Ask your administrator to give you access to the parts of the system you work in.
        </p>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(data?.cards || []).map((card) => (
          <Link key={card.moduleId} href={card.href} className="group flex flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-blue-400 hover:shadow-md">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-800 group-hover:text-blue-700"><span aria-hidden className="mr-2">{card.icon}</span>{card.title}</h2>
              <ArrowRight className="h-4 w-4 text-slate-400 group-hover:text-blue-600" />
            </div>
            {card.figures.length > 0 ? (
              <dl className="mt-4 grid grid-cols-2 gap-3">
                {card.figures.map((f) => (
                  <div key={f.label}>
                    <dt className="text-xs text-slate-500">{f.label}</dt>
                    <dd className={`text-lg font-bold ${TONE[f.tone] && f.value && f.value !== "৳0" ? TONE[f.tone] : "text-slate-800"}`}>{f.value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="mt-3 text-sm text-slate-500">Open the module</p>
            )}
          </Link>
        ))}
      </div>

      {data?.notSubscribed > 0 && (
        <Link href="/admin/settings/subscription" className="flex items-center gap-3 rounded-xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-600 hover:border-blue-400 hover:text-blue-700">
          <Plus className="h-5 w-5" />
          {data.notSubscribed} more module{data.notSubscribed === 1 ? "" : "s"} can be added to your subscription, for example attendance, exams, library or the AI assistant.
        </Link>
      )}
    </div>
  );
}
