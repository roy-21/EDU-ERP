"use client";

import { useEffect, useState } from "react";
import { analyticsApi } from "@/lib/analyticsApi";
import { reportsApi } from "@/lib/reportsApi";
import { useMe } from "@/lib/useMe";
import { analyticsCrumbs } from "@/components/erp/AnalyticsParts";
import { Filters, ReportOf } from "@/components/erp/ReportParts";
import { ErrorBanner, NoAccess, SystemShell, friendlyError, inputClass, linkButton, primaryButton, useData } from "@/components/erp/ui";

const EXAMPLES = ["How many active students does each program have?", "Which 5 students have the lowest attendance?", "গত ৩০ দিনে কত টাকা ফি জমা হয়েছে?", "Kon bibhag e shobcheye beshi chhatro fail koreche?"];
const FN = { count: "the number", sum: "the total of", avg: "the average of", min: "the lowest", max: "the highest" };

const inWords = (spec, dataset) => {
  const label = (key) => { const [name, part] = key.split(":"); return `${dataset.columns.find((column) => column.key === name)?.label || name}${part ? ` (${part})` : ""}`.toLowerCase(); };
  const what = spec.measures?.length ? spec.measures.map((item) => `${FN[item.fn]}${item.key ? ` ${label(item.key)}` : ""}`).join(", ") : spec.columns.map(label).join(", ");
  return `${dataset.label}: ${what}${spec.groupBy?.length ? `, for each ${spec.groupBy.map(label).join(" and ")}` : ""}${spec.top ? `, the first ${spec.top}` : ""}.`;
};

function Waiting() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => { const timer = setInterval(() => setSeconds((value) => value + 1), 1000); return () => clearInterval(timer); }, []);
  return <p className="text-sm text-slate-600"><span role="status">Reading the question.</span> {seconds} seconds. On a computer without a graphics card this takes one to two minutes.</p>;
}

export default function AskPage() {
  const { can, isReady } = useMe();
  const { data: catalog, error } = useData(reportsApi.catalog);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  const [filters, setFilters] = useState([]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  if (isReady && !can("reports.read")) return <NoAccess message="To ask questions you also need the right to see reports. Ask your administrator." />;
  const ask = async (e) => {
    e.preventDefault();
    setBusy(true);
    setProblem("");
    setAnswer(null);
    try { const result = await analyticsApi.ask(question); setAnswer(result); setFilters(result.spec?.filters || []); } catch (err) { setProblem(friendlyError(err)); }
    setBusy(false);
  };
  const dataset = answer?.spec ? catalog?.datasets.find((item) => item.key === answer.spec.dataset) : null;
  const text = dataset ? JSON.stringify({ ...answer.spec, filters }) : "";
  return (
    <SystemShell title="Ask a Question" subtitle="Ask about your data in Bangla or English. The local model chooses a report; the figures come from your records." crumbs={analyticsCrumbs}>
      <form onSubmit={ask} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <label className="block text-sm font-medium text-slate-700">Your question<input id="nq-question" value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} className={inputClass} /></label>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2"><button disabled={busy || question.trim().length < 5} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Reading…" : "Ask"}</button>{EXAMPLES.map((item) => <button key={item} type="button" disabled={busy} onClick={() => setQuestion(item)} className={`${linkButton} text-left`}>{item}</button>)}</div>
        {busy && <Waiting />}
        <p className="text-xs text-slate-500">Names of people in your question are taken out before the model sees it.</p>
      </form>
      <ErrorBanner message={problem || error} />
      {answer && !answer.understood && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">That could not be turned into a report. Say what you want to know, of whom and from when, for example &ldquo;average attendance by section in the last 30 days&rdquo;. Only what you may see in Reports can be asked.</p>}
      {dataset && <>
        <section aria-label="How it was read" className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <div><h2 className="font-semibold text-slate-800">This is how the question was read</h2><p className="mt-1 text-sm text-slate-700">{inWords(answer.spec, dataset)}</p><p className="mt-1 text-sm text-slate-600">The model can misread a question. Check this line and the filters before you use the answer; change them if they are wrong.</p></div>
          <Filters dataset={dataset} keys={[...new Set([...(answer.spec.filters || []).map((item) => item.key), ...dataset.columns.filter((column) => ["choice", "date"].includes(column.type)).map((column) => column.key).slice(0, 4)])]} filters={filters} onChange={setFilters} />
        </section>
        <ReportOf key={text} text={text} title={answer.question} dataset={dataset} />
      </>}
    </SystemShell>
  );
}
