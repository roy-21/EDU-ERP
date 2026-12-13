"use client";

import Link from "next/link";
import { ErrorBanner, useData } from "@/components/erp/ui";
import { systemService } from "@/lib/erpServices";
import { AreaBadge } from "./areaState";

const loadOverview = () => systemService.getSettingsOverview();

// An area that is set up somewhere else: how it stands now, who sets it up, and the way there.
export default function ManagedArea({ area, title, description, link, children }) {
  const { data, error } = useData(loadOverview);
  const found = data?.areas.find((item) => item.key === area);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">{title}</h1>
        <p className="mt-1 text-sm text-slate-500">{description}</p>
      </div>
      <ErrorBanner message={error} />
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700 sm:p-6">
        {!error && (found ? <p className="flex flex-wrap items-center gap-2" role="status"><AreaBadge state={found.state} /><span className="font-medium text-slate-900">{found.detail}</span></p> : <p role="status" className="text-slate-500">Loading...</p>)}
        {children}
        {link && <p><Link href={link.href} className="font-medium text-blue-700 hover:underline">{link.label}</Link></p>}
      </div>
    </div>
  );
}
