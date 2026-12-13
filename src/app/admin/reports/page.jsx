"use client";

import { useCallback } from "react";
import Link from "next/link";
import { useMe } from "@/lib/useMe";
import { reportsApi } from "@/lib/reportsApi";
import { Bars, showValue } from "@/components/erp/ReportParts";
import { ErrorBanner, NoAccess, SystemShell, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const GROUPS = [["student", "Students", "student-report"], ["teacher", "Teachers", "teacher-report"], ["department", "Departments", "department-report"], ["attendance", "Attendance", "attendance-report"], ["admission", "Admissions", "admission-report"], ["finance", "Finance", "finance-report"]];
const CHARTS = [
  { dataset: "students", title: "Active students by program", href: "/admin/reports/student-report", spec: { dataset: "students", groupBy: ["program"], measures: [{ fn: "count" }], filters: [{ key: "status", op: "eq", value: "Active" }] } },
  { dataset: "payments", title: "Fees received, month by month", href: "/admin/reports/finance-report", spec: { dataset: "payments", groupBy: ["paid_on:month"], measures: [{ fn: "sum", key: "amount" }], filters: [{ key: "status", op: "eq", value: "Confirmed" }, { key: "paid_on", op: "last", value: "365" }] } },
  { dataset: "attendance", title: "Attendance, month by month", href: "/admin/reports/attendance-report", spec: { dataset: "attendance", groupBy: ["held_on:month"], measures: [{ fn: "avg", key: "present" }], filters: [{ key: "held_on", op: "last", value: "365" }] } },
  { dataset: "standing", title: "Average CGPA by program", href: "/admin/reports/student-report", spec: { dataset: "standing", groupBy: ["program"], measures: [{ fn: "avg", key: "cgpa" }], filters: [{ key: "cgpa", op: "gte", value: "0" }] } },
  { dataset: "invoices", title: "Fees not paid, by program", href: "/admin/reports/finance-report", spec: { dataset: "invoices", groupBy: ["program"], measures: [{ fn: "sum", key: "unpaid" }], filters: [{ key: "unpaid", op: "gte", value: "0.01" }] } },
  { dataset: "students", title: "Admissions by year", href: "/admin/reports/admission-report", spec: { dataset: "students", groupBy: ["admitted_on:year"], measures: [{ fn: "count" }] } },
];

function Chart({ chart }) {
  const load = useCallback(() => reportsApi.run(chart.spec), [chart]);
  const { data, error, isLoading } = useData(load);
  const column = data?.columns.at(-1);
  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-3 flex items-start justify-between gap-3"><h2 className="font-semibold text-slate-800">{chart.title}</h2><Link href={chart.href} aria-label={`Open ${chart.title}`} className={linkButton}>Open</Link></div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : isLoading || !data ? <p className="text-sm text-slate-500">Reading…</p> : data.rows.length > 1 ? <Bars result={data} title={column.label} /> : data.rows.length ? <p className="text-sm text-slate-700">{data.rows[0][0]}: <strong className="text-2xl font-semibold text-slate-800">{showValue(data.rows[0].at(-1), column.type)}</strong></p> : <p className="text-sm text-slate-500">No data yet.</p>}
    </section>
  );
}

export default function ReportsPage() {
  const { can, isReady } = useMe();
  const { data: catalog, error } = useData(reportsApi.catalog);
  const { data: saved } = useData(reportsApi.saved);
  if (isReady && !can("reports.read")) return <NoAccess />;
  const has = (key) => catalog?.datasets.some((dataset) => dataset.key === key);
  return (
    <SystemShell title="Reports" subtitle="Numbers from the institution's own records, as they are now. Each report can be saved as Excel, CSV or PDF." actions={<><Link href="/admin/reports/power-bi" className={secondaryButton}>Power BI</Link><Link href="/admin/reports/custom-report-builder" className={primaryButton}>Make a report</Link></>}>
      <ErrorBanner message={error} />
      {catalog && !catalog.datasets.length && <NoAccess message="Your role can open reports, but not the data of any module. Ask your administrator." />}
      <nav aria-label="Reports by subject" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {GROUPS.map(([key, label, path]) => { const own = (catalog?.presets || []).filter((preset) => preset.group === key); return own.length ? <Link key={key} href={`/admin/reports/${path}`} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-400"><span className="font-semibold text-slate-800">{label}</span><span className="mt-1 block text-sm text-slate-600">{own.map((preset) => preset.title).join(", ")}</span></Link> : null; })}
      </nav>
      {saved?.length > 0 && <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-800">Kept reports</h2><ul className="mt-3 flex flex-wrap gap-2">{saved.map((item) => <li key={item.id}><Link href={`/admin/reports/custom-report-builder?saved=${item.id}`} className={`${secondaryButton} inline-block`}>{item.title}{item.isMine ? "" : ` (${item.owner})`}</Link></li>)}</ul></section>}
      <div className="grid gap-4 lg:grid-cols-2">{CHARTS.filter((chart) => has(chart.dataset)).map((chart) => <Chart key={chart.title} chart={chart} />)}</div>
    </SystemShell>
  );
}
