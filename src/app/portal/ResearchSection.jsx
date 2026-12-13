"use client";

import { useCallback } from "react";
import { research } from "@/lib/researchApi";
import ResearchWorkspace from "@/components/erp/ResearchWorkspace";
import { useData } from "@/components/erp/ui";

// Module 15 in the student portal. Shown only to students the institution has given research
// access (or who have papers here); a blocked student is told why.
export default function ResearchSection() {
  const load = useCallback(() => research.me().catch(() => null), []);
  const { data: me, reload } = useData(load);
  if (!me) return null;
  const blocked = me.blocks.find((b) => b.scope === "ALL");
  if (!me.canUse && !blocked) return null;
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div>
        <h2 className="font-bold text-slate-800">Research</h2>
        <p className="text-sm text-slate-500">Post your research papers, read others&apos;, and share a paper with a public link.</p>
      </div>
      {blocked ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">You are blocked from the research module: {blocked.reason}</p> : <ResearchWorkspace me={me} onChanged={reload} />}
    </section>
  );
}
