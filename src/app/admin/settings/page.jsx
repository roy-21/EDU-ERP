"use client";

import Link from "next/link";
import { ErrorBanner, StatGrid, useData } from "@/components/erp/ui";
import { systemService } from "@/lib/erpServices";
import { AreaBadge } from "./_components/areaState";
import { settingsMenu } from "./_components/settingsData";

const loadOverview = () => systemService.getSettingsOverview();

function Counts({ areas }) {
  const of = (state) => areas.filter((item) => item.state === state).length;
  return (
    <StatGrid isLoading={false} stats={[
      { label: "Set up", value: `${of("READY")} of ${areas.length}` },
      { label: "Partly set up", value: of("PARTLY") },
      { label: "Not set up", value: of("EMPTY") },
      { label: "Needs a look", value: of("ATTENTION"), color: of("ATTENTION") ? "text-red-700" : undefined },
    ]} />
  );
}

function Area({ item, area }) {
  return (
    <Link href={item.href} className="flex flex-col rounded-xl border border-slate-200 bg-white p-5 transition hover:border-blue-300 hover:shadow-md">
      <span className="flex items-start justify-between gap-2">
        <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-blue-50 text-2xl" aria-hidden="true">{item.icon}</span>
        {area && <AreaBadge state={area.state} />}
      </span>
      <span className="mt-4 font-semibold text-slate-800">{item.title}</span>
      <span className="mt-2 text-sm text-slate-500">{item.description}</span>
      {area && <span className="mt-3 text-sm text-slate-700">{area.detail}</span>}
      {area && !area.inUse && <span className="mt-1 text-xs text-slate-500">Saved only. Nothing in CERIMS uses it yet.</span>}
    </Link>
  );
}

export default function SettingsDashboard() {
  const { data, error } = useData(loadOverview);
  const areas = data?.areas;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Settings</h1>
        <p className="mt-1 text-sm text-slate-500">Your institution&apos;s settings, and how each one stands now.</p>
      </div>
      <ErrorBanner message={error} />
      {!error && !areas && <p role="status" className="text-sm text-slate-500">Loading...</p>}
      {data?.maintenance && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><strong>Maintenance mode is on.</strong> Only admins of your institution can use CERIMS until it is switched off in General Settings.</p>}
      {areas && <Counts areas={areas} />}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {settingsMenu.map((item) => <Area key={item.key} item={item} area={areas?.find((found) => found.key === item.key)} />)}
      </div>
    </div>
  );
}
