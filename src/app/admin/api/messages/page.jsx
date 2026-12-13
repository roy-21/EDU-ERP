"use client";

import { ErrorBanner, useData } from "@/components/erp/ui";
import { integrationsApi } from "@/lib/securityApi";
import { AreaBadge } from "../../settings/_components/areaState";
import ApiShell from "../_components/ApiShell";

const load = () => integrationsApi.overview();

function Channel({ item, counts, days, how }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm">
      <div className="flex items-start justify-between gap-2"><h2 className="font-semibold text-slate-800">{item.label}</h2><AreaBadge state={item.state} /></div>
      <p className="mt-1 text-slate-600">{item.detail}</p>
      <dl className="mt-4 grid grid-cols-2 gap-4">
        <div><dt className="text-slate-500">Sent in {days} days</dt><dd className="text-lg font-bold text-slate-900">{counts.sent}</dd></div>
        <div><dt className="text-slate-500">Failed in {days} days</dt><dd className={`text-lg font-bold ${counts.failed ? "text-red-700" : "text-slate-900"}`}>{counts.failed}</dd></div>
      </dl>
      <p className="mt-4 border-t border-slate-100 pt-3 text-slate-600">{how}</p>
    </section>
  );
}

function Channels({ data }) {
  const of = (key) => data.connections.find((item) => item.key === key);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Channel item={of("email")} counts={data.messages.email} days={data.days} how="One email account, set on the server, serves every institution. “Sent” means the mail server took it; it can still bounce later." />
      <Channel item={of("sms")} counts={data.messages.sms} days={data.days} how="The SMS provider is set on the server. “Sent” means the provider took it, not that the phone received it." />
    </div>
  );
}

export default function MessagesPage() {
  const { data, error } = useData(load);
  return (
    <ApiShell title="Email & SMS" subtitle="Messages CERIMS sends to people outside it.">
      <ErrorBanner message={error} />
      {!data && !error && <p role="status" className="text-sm text-slate-500">Loading...</p>}
      {data && <Channels data={data} />}
    </ApiShell>
  );
}
