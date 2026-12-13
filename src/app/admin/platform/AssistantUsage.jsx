"use client";

import { useCallback, useState } from "react";
import { assistantApi } from "@/lib/assistantApi";
import { DataTable, ErrorBanner, StatGrid, filterClass, formatDateTime, useData } from "@/components/erp/ui";

// The platform owner's view of the AI Voice & Message Assistant across institutions: service
// use and health only. The server sends no questions, answers, documents or records.

const n = (value) => Number(value || 0).toLocaleString("en-US");
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const OPERATIONS = { ANSWER: "Answering", RESPELL: "Respelling", DRAFT: "Drafting", EMBED_QUERY: "Meaning search", EMBED_DOCUMENT: "Reading documents" };

export default function AssistantUsage() {
  const [range, setRange] = useState({ from: daysAgo(30), to: daysAgo(0) });
  const load = useCallback(() => assistantApi.platform(range), [range]);
  const { data, error, isLoading } = useData(load);
  const totals = data?.totals;
  const service = data?.service;
  const stats = totals ? [
    { label: "Institutions subscribed", value: totals.institutions },
    { label: "Questions processed", value: n(totals.questions) },
    { label: "AI answers", value: n(totals.aiAnswers) },
    { label: "Escalated", value: n(totals.escalated) },
    { label: "Tokens used", value: n(totals.tokens) },
  ] : [];

  return (
    <section className="space-y-4">
      <ErrorBanner message={error} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm text-slate-600">From<input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className={`${filterClass} block`} /></label>
        <label className="text-sm text-slate-600">To<input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} className={`${filterClass} block`} /></label>
        {service && (
          <p className="text-sm text-slate-600">
            Service: {service.reachable ? "reachable" : "not reachable"} · language model {service.llm ? `on (${service.model})` : "off"} · meaning search {service.embeddings ? "on" : "off"}
          </p>
        )}
      </div>
      <StatGrid stats={stats} isLoading={isLoading} />
      <p className="text-xs text-slate-500">Numbers only. Institutional questions, answers, documents and student records are not shown here.</p>

      <div className="rounded-xl border border-slate-200 bg-white p-1">
        <DataTable columns={["Institution", "Questions", "AI answers", "From documents", "From approved answers", "Live records", "Escalated", "Reviewed", "Approved knowledge", "Avg. answer time", "Tokens", "Models", "Last question"]}
          isLoading={isLoading} hasRows={(data?.institutions || []).length > 0} emptyMessage="No institution uses the assistant yet." minWidth="min-w-[1200px]">
          {(data?.institutions || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-2 font-medium text-slate-800">{item.name}<span className="block text-xs font-normal text-slate-500">{item.subscribed ? "Subscribed" : "Not subscribed"} · {item.status}</span></td>
              <td className="px-4 py-2 tabular-nums">{n(item.questions)}</td>
              <td className="px-4 py-2 tabular-nums">{n(item.aiAnswers)}{item.automaticRate !== null ? <span className="block text-xs text-slate-500">{item.automaticRate}%</span> : null}</td>
              <td className="px-4 py-2 tabular-nums">{n(item.documentAnswers)}</td>
              <td className="px-4 py-2 tabular-nums">{n(item.knowledgeAnswers)}</td>
              <td className="px-4 py-2 tabular-nums">{n(item.liveData)}</td>
              <td className="px-4 py-2 tabular-nums">{n(item.escalated)}{item.openEscalations ? <span className="block text-xs text-amber-700">{item.openEscalations} open</span> : null}</td>
              <td className="px-4 py-2 tabular-nums">{n(item.reviewed)}</td>
              <td className="px-4 py-2 tabular-nums">{n(item.approvedKnowledge)}</td>
              <td className="px-4 py-2 tabular-nums">{item.avgLatencyMs ? `${(item.avgLatencyMs / 1000).toFixed(1)} s` : "—"}</td>
              <td className="px-4 py-2 tabular-nums">{n(item.tokens.total)}<span className="block text-xs text-slate-500">{n(item.tokens.input)} in · {n(item.tokens.output)} out</span></td>
              <td className="px-4 py-2 text-slate-600">{item.models.join(", ") || "—"}</td>
              <td className="whitespace-nowrap px-4 py-2 text-slate-500">{formatDateTime(item.lastQuestionAt)}</td>
            </tr>
          ))}
        </DataTable>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {[["By model", data?.byModel || [], (key) => key], ["By AI operation", data?.byOperation || [], (key) => OPERATIONS[key] || key]].map(([title, rows, label]) => (
          <section key={title} className="rounded-xl border border-slate-200 bg-white p-1">
            <h3 className="px-3 pt-3 font-bold text-slate-800">{title}</h3>
            <DataTable columns={["", "Input", "Output", "Calls"]} hasRows={rows.length > 0} emptyMessage="No AI use in this period." minWidth="min-w-[420px]">
              {rows.map((row) => (
                <tr key={row.key} className="border-b border-slate-100">
                  <td className="px-4 py-2 font-medium text-slate-800">{label(row.key)}</td>
                  <td className="px-4 py-2 tabular-nums">{n(row.input)}</td>
                  <td className="px-4 py-2 tabular-nums">{n(row.output)}</td>
                  <td className="px-4 py-2 tabular-nums">{n(row.calls)}</td>
                </tr>
              ))}
            </DataTable>
          </section>
        ))}
      </div>
    </section>
  );
}
