"use client";

import Link from "next/link";
import { useCallback } from "react";
import { research } from "@/lib/researchApi";
import ResearchWorkspace from "@/components/erp/ResearchWorkspace";
import { ErrorBanner, SystemShell, linkButton, useData } from "@/components/erp/ui";

// Module 15 for staff and teachers: research papers. Who may post, read, hide or delete papers and
// block people is given by the institution (roles, or per-person overrides on the users page, or
// the Access page here).
export default function ResearchPage() {
  const load = useCallback(() => Promise.all([research.me(), research.summary().catch(() => null)]), []);
  const { data, error, reload } = useData(load);
  const [me, summary] = data || [];
  const blocked = me?.blocks.find((b) => b.scope === "ALL");

  return (
    <SystemShell title="Research Papers" subtitle="Post your research, read your colleagues' and students', and share papers with a public link."
      actions={me && (me.canManagePapers || me.canManageAccess) && (
        <div className="flex gap-3 text-sm">
          {me.canManagePapers && <Link href="/admin/research/moderation" className={linkButton}>Moderation</Link>}
          {me.canManageAccess && <Link href="/admin/research/access" className={linkButton}>Who has access</Link>}
        </div>
      )}>
      <ErrorBanner message={error} />
      {blocked && <p className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">You are blocked from the research module: {blocked.reason}</p>}
      {me && !blocked && !me.canUse && (
        <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">You do not have access to research papers yet. The institution gives it: permission to post papers (Research Management › Create) and to read them (Research Management › View).</p>
      )}
      {summary && me?.canUse && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[["Papers posted", summary.posted], ["Public", summary.public], ["Authors", summary.authors], ["Reads", summary.reads]].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-slate-200 bg-white p-3"><p className="text-xs text-slate-500">{k}</p><p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{v}</p></div>
          ))}
        </div>
      )}
      {me?.canUse && <ResearchWorkspace me={me} onChanged={reload} />}
    </SystemShell>
  );
}
