"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { COMPLAINT_STATUS, KIND, OFFICE_PAGE, PRIORITY, complaintsApi, describeEvent } from "@/lib/complaintsApi";
import { useRealtime } from "@/lib/realtime";
import { ErrorBanner, StatGrid, SystemShell, formatDateTime, friendlyError } from "@/components/erp/ui";
import { Pill } from "./_components/CasesPage";

// The grievance cell at a glance: what is open per kind of case, what is overdue or due first, how
// quickly the office answers and decides, and what happened last. Everything is live.

const SECTIONS = [
  { kind: "RESULT", href: OFFICE_PAGE.RESULT, text: "Exam marks the family thinks are wrong." },
  { kind: "ATTENDANCE", href: OFFICE_PAGE.ATTENDANCE, text: "Absent or late marks the family disputes." },
  { kind: "PAYMENT", href: OFFICE_PAGE.PAYMENT, text: "Payments that do not show or went to the wrong invoice." },
  { kind: "COMPLAINT", href: OFFICE_PAGE.COMPLAINT, text: "Anything else, in the family's own words." },
  { kind: "APPEAL", href: OFFICE_PAGE.APPEAL, text: "Second looks at decided cases." },
];

const hours = (value) => (value === null || value === undefined ? "—" : value < 1 ? "under an hour" : value < 48 ? `${Math.round(value)} h` : `${Math.round(value / 24)} days`);

export default function ObjectionDashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const load = useCallback(() => complaintsApi.summary().then((result) => { setData(result); setError(""); }).catch((err) => setError(friendlyError(err))), []);
  useEffect(() => {
    load();
  }, [load]);
  useRealtime((event) => {
    if (event.type === "complaint" || event.type === "ready") load();
  });

  const t = data?.totals || {};
  const d = data?.last90Days || {};
  const stats = [
    { label: "Being handled", value: t.active ?? 0 },
    { label: "Open, no reply yet", value: t.open ?? 0, color: t.open ? "text-amber-700" : undefined },
    { label: "Overdue", value: t.overdue ?? 0, color: t.overdue ? "text-red-600" : undefined },
    { label: "From voice calls, open", value: t.voiceActive ?? 0 },
  ];
  const byKind = Object.fromEntries((data?.kinds || []).map((k) => [k.kind, k]));

  return (
    <SystemShell title="Objection Management" subtitle="Complaints, challenges to results, attendance and payments, and appeals from guardians and students, followed until they are decided.">
      <ErrorBanner message={error} />
      <StatGrid stats={stats} isLoading={!data && !error} />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {SECTIONS.map((s) => {
          const k = byKind[s.kind];
          return (
            <Link key={s.kind} href={s.href} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-300 hover:shadow-sm">
              <p className="font-semibold text-slate-900">{KIND[s.kind][0]}s</p>
              <p className="mt-0.5 text-xs text-slate-500">{s.text}</p>
              {k && (
                <p className="mt-3 text-sm text-slate-700">
                  <span className="font-semibold">{k.open + k.inProgress}</span> being handled
                  {k.overdue > 0 && <span className="font-medium text-red-700"> · {k.overdue} overdue</span>}
                  <span className="text-slate-500"> · {k.resolved + k.closed} decided</span>
                </p>
              )}
            </Link>
          );
        })}
        <Link href="/admin/objection/resolution" className="rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-300 hover:shadow-sm">
          <p className="font-semibold text-slate-900">Resolution centre</p>
          <p className="mt-0.5 text-xs text-slate-500">Every open case of every kind, by due date.</p>
          <p className="mt-3 text-sm text-slate-700"><span className="font-semibold">{t.active ?? 0}</span> waiting{t.overdue ? <span className="font-medium text-red-700"> · {t.overdue} overdue</span> : null}</p>
        </Link>
        <Link href="/admin/objection/ai-notices" className="rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-300 hover:shadow-sm">
          <p className="font-semibold text-slate-900">AI voice notices</p>
          <p className="mt-0.5 text-xs text-slate-500">Cases the voice assistant opened during calls.</p>
          <p className="mt-3 text-sm text-slate-700"><span className="font-semibold">{t.voiceActive ?? 0}</span> being handled</p>
        </Link>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-semibold text-slate-900">Due first</h2>
          {data && data.dueSoon.length === 0 && <p className="mt-2 text-sm text-slate-500">Nothing is waiting.</p>}
          <ul className="mt-2 divide-y divide-slate-100">
            {(data?.dueSoon || []).map((c) => (
              <li key={c.id} className="py-2">
                <Link href={c.link} className="block hover:bg-slate-50">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900">{c.subject}</span>
                    <span className="flex gap-1"><Pill map={KIND} value={c.kind} /><Pill map={PRIORITY} value={c.priority} /></span>
                  </span>
                  <span className="block text-xs text-slate-500">
                    {c.referenceNo} · {c.studentName} · {COMPLAINT_STATUS[c.status][0].toLowerCase()}
                    {c.dueOn && <> · due {c.dueOn}</>}
                    {c.overdue && <span className="font-medium text-red-700"> · overdue</span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-semibold text-slate-900">Last 90 days</h2>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-slate-500">Cases raised</dt><dd className="text-right font-medium">{d.raised ?? 0}</dd>
            <dt className="text-slate-500">Decided</dt><dd className="text-right font-medium">{d.resolved ?? 0}{d.resolved ? ` (${d.resolvedOnTime} on time)` : ""}</dd>
            <dt className="text-slate-500">Time to first reply</dt><dd className="text-right font-medium">{hours(d.avgFirstResponseHours)}</dd>
            <dt className="text-slate-500">Time to decide</dt><dd className="text-right font-medium">{d.avgResolveDays === null || d.avgResolveDays === undefined ? "—" : d.avgResolveDays < 1 ? "under a day" : `${d.avgResolveDays} days`}</dd>
            <dt className="text-slate-500">Families&apos; rating</dt><dd className="text-right font-medium">{d.avgRating ? `${d.avgRating} / 5 (${d.rated})` : "—"}</dd>
          </dl>
          {d.outcomes?.length > 0 && (
            <table className="mt-3 w-full text-sm">
              <caption className="mb-1 text-left text-xs font-medium text-slate-600">Decisions on challenges and appeals</caption>
              <thead><tr className="text-left text-xs text-slate-500"><th className="font-medium">Kind</th><th className="text-right font-medium">Accepted</th><th className="text-right font-medium">Partly</th><th className="text-right font-medium">Not accepted</th></tr></thead>
              <tbody>
                {["RESULT", "ATTENDANCE", "PAYMENT", "APPEAL", "COMPLAINT"].filter((kind) => d.outcomes.some((o) => o.kind === kind)).map((kind) => {
                  const n = (outcome) => d.outcomes.find((o) => o.kind === kind && o.outcome === outcome)?.count || 0;
                  return <tr key={kind} className="border-t border-slate-100"><td className="py-1">{KIND[kind][0]}</td><td className="text-right">{n("ACCEPTED")}</td><td className="text-right">{n("PARTLY")}</td><td className="text-right">{n("REJECTED")}</td></tr>;
                })}
              </tbody>
            </table>
          )}
          {data?.activeByCategory?.length > 0 && (
            <p className="mt-3 text-xs text-slate-600">Open by topic: {data.activeByCategory.map((c) => `${c.label} ${c.count}`).join(" · ")}</p>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="font-semibold text-slate-900">What happened last</h2>
        {data && data.recent.length === 0 && <p className="mt-2 text-sm text-slate-500">No cases yet.</p>}
        <ul className="mt-2 divide-y divide-slate-100 text-sm">
          {(data?.recent || []).map((r, i) => (
            <li key={`${r.case.id}-${i}`} className="py-2">
              <span className="font-medium text-slate-800">{r.authorName}</span> {describeEvent(r, true)} on{" "}
              <Link href={r.case.link} className="text-blue-700 hover:underline">{r.case.referenceNo}</Link>
              <span className="text-slate-500"> · {r.case.subject} · {formatDateTime(r.createdAt)}</span>
            </li>
          ))}
        </ul>
      </section>
    </SystemShell>
  );
}
