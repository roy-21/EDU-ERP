"use client";

import { useState } from "react";
import { analyticsApi } from "@/lib/analyticsApi";
import AdviceList from "@/components/erp/Advice";
import { analyticsCrumbs, noRight } from "@/components/erp/AnalyticsParts";
import { ErrorBanner, NoAccess, SystemShell, filterClass, useData } from "@/components/erp/ui";

export default function AdvicePage() {
  const { data: loaded, error, isLoading } = useData(analyticsApi.advice);
  const [fresh, setFresh] = useState(null);
  const [kind, setKind] = useState("");
  const [state, setState] = useState("open");
  if (noRight(error)) return <NoAccess message={error} />;
  const data = fresh || loaded;
  const items = data?.advice.filter((item) => (!kind || item.kind === kind) && (state === "open" ? !item.mark : Boolean(item.mark))) || [];
  return (
    <SystemShell title="What to Do Next" subtitle="Each piece of advice comes from one stated rule over your own records. Nothing is guessed." crumbs={analyticsCrumbs}>
      <ErrorBanner message={error} />
      {data && <>
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Kind of advice" value={kind} onChange={(e) => setKind(e.target.value)} className={filterClass}><option value="">Everything</option>{Object.entries(data.rules).map(([key, rule]) => { const count = data.advice.filter((item) => item.kind === key).length; return <option key={key} value={key}>{rule.label} ({count})</option>; })}</select>
          <select aria-label="State" value={state} onChange={(e) => setState(e.target.value)} className={filterClass}><option value="open">To do</option><option value="marked">Done or put off</option></select>
          {data.scope !== "ALL" && <span className="text-sm text-slate-600">Only your own classes.</span>}
        </div>
        <AdviceList items={items} onChanged={setFresh} empty={state === "open" ? "Nothing to do here: no rule found anything in the records." : "Nothing is marked."} />
        <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700"><summary className="cursor-pointer font-semibold text-slate-800">The rules</summary><dl className="mt-3 space-y-2">{Object.entries(data.rules).map(([key, rule]) => <div key={key}><dt className="font-medium">{rule.label}</dt><dd>{rule.rule}</dd></div>)}</dl><p className="mt-3">&ldquo;Done&rdquo; keeps it quiet for 30 days, &ldquo;In a week&rdquo; for 7. If the rule is still true then, it shows again.</p></details>
      </>}
      {isLoading && !data && <p role="status" className="text-sm text-slate-600">Reading the records…</p>}
    </SystemShell>
  );
}
