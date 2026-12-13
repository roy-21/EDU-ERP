"use client";

import { useState } from "react";
import Link from "next/link";
import { workflowApi } from "@/lib/workflowApi";
import { DataTable, ErrorBanner, StatGrid, formatDateTime, secondaryButton, useData } from "@/components/erp/ui";
import { TimeChart } from "../monitoring/_components/Charts";
import { Panel, Tag, WorkflowShell, since, waitText } from "./_components/workflowUi";

// The workflow dashboard: how many requests are moving, what is late or stuck, and where they wait
// longest. Only references and kinds are shown; a request opens for the people allowed to see it.

const WEEK = 7 * 86_400_000;

function WeekCharts({ weeks }) {
  const at = (week) => `${week}T00:00:00+06:00`;
  const from = at(weeks[0].week);
  const to = new Date(Date.parse(at(weeks[weeks.length - 1].week)) + WEEK).toISOString();
  const chart = (title, key) => (
    <TimeChart title={title} kind="bar" byDay slotMs={WEEK} hours={24 * 84} from={from} to={to} points={weeks.map((row) => ({ at: at(row.week), value: row[key] }))} />
  );
  return <div className="grid gap-6 lg:grid-cols-2">{chart("Sent each week", "sent")}{chart("Decided each week", "decided")}</div>;
}

function Board({ data }) {
  const [onlyTrouble, setOnlyTrouble] = useState(false);
  const rows = onlyTrouble ? data.waiting.filter((row) => row.late || row.stuck) : data.waiting;
  const stats = [
    { label: "Requests in progress", value: data.open },
    { label: "Past their time limit", value: data.late, color: data.late ? "text-amber-700" : undefined },
    { label: "Nobody can act on", value: data.stuck, color: data.stuck ? "text-red-700" : undefined },
    { label: "Approved / rejected, 30 days", value: `${data.last30.approved} / ${data.last30.rejected}` },
    { label: "Usual time to a decision", value: waitText(data.last30.hoursToDecide) },
  ];
  return (
    <>
      <StatGrid stats={stats} />
      {data.stuck > 0 && (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          {data.stuck} {data.stuck === 1 ? "request waits" : "requests wait"} for someone who can no longer act: the account is off, or nobody but the applicant has the role. Open the request and give the step to someone else.
        </p>
      )}
      <Panel title="Waiting now" note={`Stuck first, then late, then the longest waiting.${data.waitingTotal > data.waiting.length ? ` The first ${data.waiting.length} of ${data.waitingTotal} are shown.` : ""}`}
        actions={<label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={onlyTrouble} onChange={(e) => setOnlyTrouble(e.target.checked)} /> Only late or stuck</label>}>
        <DataTable columns={["Reference", "Kind", "Step", "Waits for", "Waiting", "State"]} hasRows={rows.length > 0} emptyMessage={onlyTrouble ? "Nothing is late or stuck." : "Nothing is waiting."}>
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100 align-top">
              <td className="whitespace-nowrap px-4 py-3"><Link href={`/admin/application/${row.applicationId}`} className="font-medium text-blue-600 hover:text-blue-800">{row.referenceNo}</Link></td>
              <td className="px-4 py-3 text-slate-700">{row.kind}</td>
              <td className="px-4 py-3 text-slate-700">{row.step}</td>
              <td className="px-4 py-3 text-slate-700">{row.waitingFor}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600" title={formatDateTime(row.since)}>{since(row.since)}</td>
              <td className="px-4 py-3">
                {row.stuck ? <Tag tone="red">Nobody can act</Tag> : row.late ? <Tag tone="amber">Late</Tag> : row.dueAt ? <Tag>Until {formatDateTime(row.dueAt)}</Tag> : <Tag>No time limit</Tag>}
                {row.reminders > 0 && <span className="mt-1 block text-xs text-slate-500">{row.reminders} reminder{row.reminders === 1 ? "" : "s"} sent</span>}
              </td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      <Panel title="The last 12 weeks"><WeekCharts weeks={data.weeks} /></Panel>
      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="Where requests wait longest" note={`The average time until someone signed or decided, over ${data.days} days.`}>
          <DataTable columns={["Step", "Average", "Longest", "Times"]} hasRows={data.slowest.length > 0} emptyMessage="Nobody has signed or decided anything in this time." minWidth="min-w-[420px]">
            {data.slowest.map((row) => (
              <tr key={`${row.kind}:${row.step}`} className="border-b border-slate-100">
                <td className="px-4 py-3 text-slate-800">{row.step}<span className="block text-xs text-slate-500">{row.kind}</span></td>
                <td className="whitespace-nowrap px-4 py-3 font-medium">{waitText(row.hours)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{waitText(row.longest)}</td>
                <td className="px-4 py-3 text-slate-600">{row.times}</td>
              </tr>
            ))}
          </DataTable>
        </Panel>
        <Panel title="By kind of request" note={`In progress now, and sent in the last ${data.days} days.`}>
          <DataTable columns={["Kind", "In progress", "Approved", "Rejected", "To a decision"]} hasRows={data.kinds.length > 0} emptyMessage="No requests yet." minWidth="min-w-[480px]">
            {data.kinds.map((row) => (
              <tr key={row.type} className="border-b border-slate-100">
                <td className="px-4 py-3 text-slate-800">{row.label}</td>
                <td className="px-4 py-3">{row.open}</td><td className="px-4 py-3">{row.approved}</td><td className="px-4 py-3">{row.rejected}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{waitText(row.hoursToDecide)}</td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {[["/admin/workflow/approval-workflow", "Own workflows", `${data.workflows.active} open of ${data.workflows.total}`], ["/admin/workflow/automation-rules", "Automation rules", `${data.rules.active} on of ${data.rules.total}`]].map(([href, title, text]) => (
          <Link key={href} href={href} className="rounded-xl border border-slate-200 bg-white p-5 hover:border-blue-300"><span className="font-semibold text-slate-800">{title}</span><span className="block text-sm text-slate-500">{text}</span></Link>
        ))}
      </div>
    </>
  );
}

export default function WorkflowOverviewPage() {
  return (
    <WorkflowShell title="Workflow Engine" subtitle="Every request in the institution moves through steps: who signs, who decides, and how long each may take.">
      <Overview />
    </WorkflowShell>
  );
}

function Overview() {
  const { data, error, isLoading, reload } = useData(workflowApi.overview);
  return (
    <>
      <ErrorBanner message={error} />
      <div className="flex justify-end"><button onClick={reload} className={secondaryButton}>Refresh</button></div>
      {isLoading && !data && <p className="text-sm text-slate-500" role="status">Loading...</p>}
      {data && <Board data={data} />}
    </>
  );
}
