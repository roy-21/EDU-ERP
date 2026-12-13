"use client";

import { useCallback, useState } from "react";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, filterClass, linkButton, useData } from "@/components/erp/ui";
import { CRUMBS, SectionTabs } from "../_components/assistantUi";
import { STAGE, STAGE_TIME_LABELS, StagePill, TimelineModal, duration } from "../_components/workflowViews";

// How the people answering forwarded questions are doing, and where questions wait longest.

const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

export default function PerformancePage() {
  const { can, isReady } = useMe();
  const allowed = can("voice-ai.view_analytics");
  const [filters, setFilters] = useState({ from: daysAgo(30), to: daysAgo(0), role: "", userId: "", categoryId: "", stage: "" });
  const load = useCallback(() => (allowed ? Promise.all([assistantApi.performance(filters), assistantApi.categories()]) : Promise.resolve(null)), [allowed, filters]);
  const { data, error, isLoading } = useData(load);
  const [timelineId, setTimelineId] = useState(null);
  const set = (key) => (event) => setFilters({ ...filters, [key]: event.target.value });

  if (!isReady) return null;
  if (!allowed) return <NoAccess />;
  const [report, categories] = data || [null, []];
  const totals = report?.totals;
  const stats = totals ? [
    { label: "Forwarded questions", value: totals.questions },
    { label: "Still open", value: totals.open, color: totals.open ? "text-amber-700" : undefined },
    { label: "Overdue", value: totals.overdue, color: totals.overdue ? "text-red-700" : undefined },
    { label: "Approved", value: totals.approved, color: "text-green-700" },
    { label: "Corrections asked", value: totals.corrections },
  ] : [];
  const roles = [...new Map((report?.people || []).map((person) => [person.role, person.roleName])).entries()];

  return (
    <SystemShell title="Team Performance" crumbs={CRUMBS} subtitle="Who handled forwarded questions, how fast, and where questions are waiting or stuck.">
      <SectionTabs can={can} />
      <ErrorBanner message={error} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm text-slate-600">From<input type="date" value={filters.from} onChange={set("from")} className={`${filterClass} block`} /></label>
        <label className="text-sm text-slate-600">To<input type="date" value={filters.to} min={filters.from} onChange={set("to")} className={`${filterClass} block`} /></label>
        <label className="text-sm text-slate-600">Category
          <select value={filters.categoryId} onChange={set("categoryId")} className={`${filterClass} block`}>
            <option value="">All</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-600">Role
          <select value={filters.role} onChange={set("role")} className={`${filterClass} block`}>
            <option value="">All</option>{roles.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-600">Person
          <select value={filters.userId} onChange={set("userId")} className={`${filterClass} block`}>
            <option value="">All</option>{(report?.people || []).map((person) => <option key={person.userId} value={person.userId}>{person.name}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-600">Status
          <select value={filters.stage} onChange={set("stage")} className={`${filterClass} block`}>
            <option value="">All</option>{Object.entries(STAGE).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      <StatGrid stats={stats} isLoading={isLoading} />

      {report && (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-3 font-bold text-slate-800">Average time in each stage</h2>
            {Object.keys(report.stageAverageMinutes).length === 0 ? <p className="text-sm text-slate-500">No forwarded questions in this period.</p> : (
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {Object.entries(STAGE_TIME_LABELS).filter(([stage]) => report.stageAverageMinutes[stage] !== undefined).map(([stage, label]) => (
                  <div key={stage} className="rounded-lg border border-slate-200 p-3">
                    <dt className="text-xs text-slate-500">{label}</dt>
                    <dd className="mt-1 text-lg font-bold text-slate-800">{duration(report.stageAverageMinutes[stage])}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-1">
            <h2 className="px-3 pt-3 font-bold text-slate-800">Waiting longest</h2>
            <DataTable columns={["Question", "Category", "With", "Stage", "Waiting", ""]} hasRows={report.stuck.length > 0} emptyMessage="Nothing is waiting.">
              {report.stuck.map((item) => (
                <tr key={item.id} className="border-b border-slate-100 align-top">
                  <td className="max-w-sm px-4 py-3 text-slate-800">{item.question}</td>
                  <td className="px-4 py-3 text-slate-600">{item.categoryName || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{item.assignee || "Nobody"}</td>
                  <td className="px-4 py-3"><StagePill stage={item.stage} />{item.overdue && <span className="mt-1 block text-xs font-medium text-red-700">Overdue</span>}</td>
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-800">{duration(item.minutesInStage)}</td>
                  <td className="px-4 py-3"><button onClick={() => setTimelineId(item.id)} className={linkButton}>Workflow</button></td>
                </tr>
              ))}
            </DataTable>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-1">
            <h2 className="px-3 pt-3 font-bold text-slate-800">By person</h2>
            <DataTable columns={["Person", "Role", "Assigned", "Answers", "Approved", "Corrections", "Avg. response", "Open now", "Overdue"]} hasRows={report.people.length > 0} emptyMessage="No one handled questions in this period.">
              {report.people.map((person) => (
                <tr key={person.userId} className="border-b border-slate-100">
                  <td className="px-4 py-2 font-medium text-slate-800">{person.name}</td>
                  <td className="px-4 py-2 text-slate-600">{person.roleName}</td>
                  <td className="px-4 py-2 tabular-nums">{person.assigned}</td>
                  <td className="px-4 py-2 tabular-nums">{person.submitted}</td>
                  <td className="px-4 py-2 tabular-nums">{person.approved}</td>
                  <td className="px-4 py-2 tabular-nums">{person.corrections}</td>
                  <td className="px-4 py-2">{duration(person.avgResponseMinutes)}</td>
                  <td className="px-4 py-2 tabular-nums">{person.pending}</td>
                  <td className={`px-4 py-2 tabular-nums ${person.overdue ? "font-medium text-red-700" : ""}`}>{person.overdue}</td>
                </tr>
              ))}
            </DataTable>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-1">
            <h2 className="px-3 pt-3 font-bold text-slate-800">By role</h2>
            <DataTable columns={["Role", "People", "Assigned", "Answers", "Approved", "Corrections", "Open now", "Overdue"]} hasRows={report.roles.length > 0} emptyMessage="—" minWidth="min-w-[640px]">
              {report.roles.map((role) => (
                <tr key={role.role} className="border-b border-slate-100">
                  <td className="px-4 py-2 font-medium text-slate-800">{role.roleName}</td>
                  {["people", "assigned", "submitted", "approved", "corrections", "pending", "overdue"].map((field) => <td key={field} className="px-4 py-2 tabular-nums">{role[field]}</td>)}
                </tr>
              ))}
            </DataTable>
          </section>
        </>
      )}
      {timelineId && <TimelineModal escalationId={timelineId} onClose={() => setTimelineId(null)} />}
    </SystemShell>
  );
}
