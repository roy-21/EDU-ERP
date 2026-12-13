"use client";

import { useState } from "react";
import Link from "next/link";
import { ErrorBanner, StatGrid, filterClass, linkButton, useData } from "@/components/erp/ui";
import { integrationsApi } from "@/lib/securityApi";
import { useMe } from "@/lib/useMe";
import ApiShell from "../_components/ApiShell";

const load = () => integrationsApi.rest();
const number = (value) => value.toLocaleString("en-GB");

function Areas({ areas }) {
  const [text, setText] = useState("");
  const word = text.trim().toLowerCase();
  const shown = areas.map((item) => ({ ...item, addresses: item.addresses.filter((one) => `${one.method} ${one.path}`.toLowerCase().includes(word)) })).filter((item) => item.addresses.length);
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-slate-800">Addresses</h2>
        <input aria-label="Search addresses" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search, e.g. students" className={filterClass} />
      </div>
      {!shown.length && <p className="text-sm text-slate-500">Nothing matches.</p>}
      {shown.map((item) => (
        <details key={`${item.area}|${Boolean(word)}`} open={Boolean(word)} className="rounded-lg border border-slate-200 text-sm">
          <summary className="cursor-pointer px-4 py-3"><span className="font-medium text-slate-900">/{item.area}</span> <span className="text-slate-500">{item.addresses.length} addresses, {number(item.requests)} requests{item.failed ? `, ${number(item.failed)} failed` : ""}</span></summary>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {item.addresses.map((one) => (
              <li key={`${one.method} ${one.path}`} className="flex flex-wrap items-baseline gap-x-3 px-4 py-2">
                <span className="w-16 shrink-0 text-xs font-semibold text-slate-600">{one.method}</span>
                <code className="min-w-0 flex-1 basis-48 break-all font-mono text-xs text-slate-800">{one.path}</code>
                <span className="text-xs tabular-nums text-slate-500">{one.requests ? number(one.requests) : "—"}</span>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </section>
  );
}

function Rest({ data }) {
  const { can } = useMe();
  return (
    <>
      <StatGrid isLoading={false} stats={[{ label: "Addresses", value: number(data.total) }, { label: "Requests in 7 days", value: number(data.requests) }]} />
      <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
        <h2 className="font-semibold text-slate-800">How another program uses it</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Every address starts with <code className="break-all font-mono text-xs">{data.base}</code>.</li>
          <li>Sign in with POST /auth/login. Send the token it gives with every request: <code className="break-all font-mono text-xs">Authorization: Bearer …</code>. A token lasts 8 hours, or 30 days when the sign-in also sends <code className="font-mono text-xs">&quot;remember&quot;: true</code>.</li>
          <li>The program may do only what that account may do. Give it an account and a role of its own.</li>
          <li>An account with two-step sign-in needs a person with a phone, so it does not suit a program.</li>
          <li>There are no separate API keys.</li>
        </ul>
        {can("monitoring.read") && <Link href="/admin/monitoring/api-monitoring" className={`${linkButton} mt-3 inline-block`}>Speed and failures of requests</Link>}
      </section>
      <Areas areas={data.areas} />
    </>
  );
}

export default function RestApiPage() {
  const { data, error } = useData(load);
  return (
    <ApiShell title="REST API" subtitle="Every address this server answers, and how often your institution used it in the last 7 days.">
      <ErrorBanner message={error} />
      {!data && !error && <p role="status" className="text-sm text-slate-500">Loading...</p>}
      {data && <Rest data={data} />}
    </ApiShell>
  );
}
