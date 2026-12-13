"use client";

import Link from "next/link";
import { scholarshipApi } from "@/lib/scholarshipApi";
import { useMe } from "@/lib/useMe";
import { KIND_LABEL, ScholarshipBadge, awardLabel } from "@/components/erp/ScholarshipParts";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, linkButton, money, secondaryButton, useData } from "@/components/erp/ui";

const PAGES = [["programs", "Scholarships offered"], ["eligibility", "Who qualifies"], ["applications", "Applications"], ["disbursements", "Awards and payments"], ["sponsors", "Sponsors"]];

export default function ScholarshipPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading } = useData(scholarshipApi.summary);
  const { data: programs } = useData(scholarshipApi.programs);
  if (isReady && !can("scholarship.read")) return <NoAccess />;
  const largest = Math.max(1, ...(data?.kinds || []).map((item) => item.amount));
  return (
    <SystemShell title="Scholarships" subtitle="What is offered, who has it, and where the money comes from." actions={PAGES.map(([href, label]) => <Link key={href} href={`/admin/scholarship/${href}`} className={secondaryButton}>{label}</Link>)}>
      <ErrorBanner message={error} />
      <StatGrid isLoading={isLoading} stats={[
        { label: "Open now", value: data?.open }, { label: "Applications waiting", value: data?.waiting, color: "text-amber-700" }, { label: "Students with a scholarship", value: data?.students },
        { label: "Waived from fees", value: money(data?.waived || 0) }, { label: "Paid to students", value: money(data?.paid || 0) }, { label: "To pay by today", value: money(data?.dueNow || 0), color: "text-amber-700" }, { label: "Received from sponsors", value: money(data?.received || 0), color: "text-green-700" },
      ]} />
      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white lg:col-span-2">
          <h2 className="p-4 pb-2 font-bold text-slate-800">Offered now</h2>
          <DataTable columns={["Scholarship", "Gives", "Places", "Waiting", "State"]} hasRows={(programs || []).length > 0} emptyMessage="No scholarship yet. Add the first under Scholarships offered." minWidth="min-w-[640px]">
            {(programs || []).slice(0, 8).map((item) => (
              <tr key={item.id} className="border-b border-slate-100">
                <td className="px-4 py-3"><Link href="/admin/scholarship/programs" className={linkButton}>{item.name}</Link><p className="text-xs text-slate-500">{KIND_LABEL[item.kind]}{item.sponsorName ? `, ${item.sponsorName}` : ""}</p></td>
                <td className="px-4 py-3 text-slate-700">{awardLabel(item)}</td>
                <td className="px-4 py-3 text-slate-700">{item.given}{item.seats ? ` of ${item.seats}` : ""}</td>
                <td className="px-4 py-3 text-slate-700">{item.waiting}</td>
                <td className="px-4 py-3"><ScholarshipBadge status={item.state} /></td>
              </tr>
            ))}
          </DataTable>
        </section>
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-slate-800">Given, by kind</h2>
          {data && !data.kinds.length && <p className="text-sm text-slate-500">Nothing has been given yet.</p>}
          <ul className="space-y-3 text-sm">
            {(data?.kinds || []).map((item) => (
              <li key={item.kind}>
                <span className="flex justify-between gap-2 text-slate-700"><span>{KIND_LABEL[item.kind]} ({item.awards})</span><span className="font-medium text-slate-800">{money(item.amount)}</span></span>
                <span className="mt-1 block h-2 rounded bg-slate-100" aria-hidden="true"><span className="block h-2 rounded bg-blue-600" style={{ width: `${Math.max(2, (item.amount / largest) * 100)}%` }} /></span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </SystemShell>
  );
}
