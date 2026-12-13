"use client";

import Link from "next/link";
import { ErrorBanner, linkButton, useData } from "@/components/erp/ui";
import { integrationsApi } from "@/lib/securityApi";
import { AreaBadge } from "../settings/_components/areaState";
import ApiShell from "./_components/ApiShell";

// Asked for often, and not there. Said plainly, so nobody looks for a switch that does not exist.
const NOT_THERE = ["Webhooks that tell another system when something happens", "GraphQL", "Google Workspace and Microsoft 365", "SAP, Oracle and other business systems", "Nagad, SSLCommerz and card payment"];

const load = () => integrationsApi.overview();

function Connection({ item }) {
  return (
    <li className="flex flex-col rounded-xl border border-slate-200 bg-white p-5">
      <span className="flex items-start justify-between gap-2"><span className="font-semibold text-slate-800">{item.label}</span><AreaBadge state={item.state} /></span>
      <span className="mt-1 text-sm text-slate-500">{item.about}</span>
      <span className="mt-3 break-words text-sm text-slate-700">{item.detail}</span>
      {item.link && <Link href={item.link} className={`${linkButton} mt-3 text-sm`}>Open</Link>}
    </li>
  );
}

function Traffic({ data }) {
  const paid = data.payments.reduce((sum, item) => sum + item.completed, 0);
  const unpaid = data.payments.reduce((sum, item) => sum + item.failed, 0);
  const { email, sms } = data.messages;
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-800">In the last {data.days} days</h2>
      <dl className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
        {[["Online payments", `${paid} completed`, `${unpaid} not completed`], ["Emails", `${email.sent} sent`, `${email.failed} failed`], ["SMS", `${sms.sent} sent`, `${sms.failed} failed`]].map(([label, good, bad]) => (
          <div key={label}><dt className="text-slate-500">{label}</dt><dd className="text-lg font-bold text-slate-900">{good}</dd><dd className="text-slate-600">{bad}</dd></div>
        ))}
      </dl>
    </section>
  );
}

export default function ApiDashboard() {
  const { data, error } = useData(load);
  return (
    <ApiShell title="API & Integration" subtitle="What CERIMS is connected to, and how each connection stands now.">
      <ErrorBanner message={error} />
      {!data && !error && <p role="status" className="text-sm text-slate-500">Loading...</p>}
      {data && (
        <>
          <ul aria-label="Connections" className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{data.connections.map((item) => <Connection key={item.key} item={item} />)}</ul>
          <Traffic data={data} />
        </>
      )}
      <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
        <h2 className="font-semibold text-slate-800">CERIMS does not connect to these</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-600">{NOT_THERE.map((item) => <li key={item}>{item}</li>)}</ul>
      </section>
    </ApiShell>
  );
}
