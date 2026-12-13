"use client";

import { DataTable, money, useData } from "@/components/erp/ui";
import { integrationsApi } from "@/lib/securityApi";
import ApiShell from "../_components/ApiShell";
import BkashGatewayPanel from "../_components/BkashGatewayPanel";

const load = () => integrationsApi.overview();

function Payments() {
  const { data, error, isLoading, reload } = useData(load);
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="font-semibold text-slate-800">Online payments in the last 30 days</h2>
        <p className="mt-1 text-sm text-slate-500">Test payments are counted, but their money is not added to the amount.</p>
      </div>
      <DataTable columns={["For", "Completed", "Not completed", "Still open", "Amount received"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} hasRows={Boolean(data)} emptyMessage="" minWidth="min-w-[560px]">
        {(data?.payments || []).map((item) => (
          <tr key={item.label} className="border-b border-slate-100 tabular-nums">
            <td className="px-4 py-3 font-medium text-slate-900">{item.label}</td><td className="px-4 py-3">{item.completed}</td><td className="px-4 py-3">{item.failed}</td><td className="px-4 py-3">{item.open}</td><td className="px-4 py-3">{money(item.amount)}</td>
          </tr>
        ))}
      </DataTable>
    </section>
  );
}

export default function PaymentGatewayPage() {
  return (
    <ApiShell title="Online Payment" subtitle="bKash is the one online payment CERIMS has.">
      <BkashGatewayPanel />
      <Payments />
    </ApiShell>
  );
}
