"use client";

import { DataTable, StatGrid, formatDateTime } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { LoadState, MonitoringShell, Panel, State, count, span, useLiveData } from "../_components/monitoringUi";

function Queues() {
  const result = useLiveData(monitoringApi.queues);
  const { data } = result;
  if (!data) return <LoadState result={result} />;
  const sum = (key) => data.queues.reduce((total, queue) => total + queue[key], 0);
  return (
    <>
      <LoadState result={result} />
      <StatGrid isLoading={false} stats={[
        { label: "Waiting now", value: count(sum("waiting")) },
        { label: "Kept for later", value: count(sum("later")) },
        { label: `Failed in ${data.failedDays} days`, value: count(sum("failed")), color: sum("failed") ? "text-red-700" : undefined },
      ]} />
      <Panel title="Queues" note={`Work a background job does after the person has moved on. A queue is marked when its work has waited for more than ${data.stuckMinutes} minutes.`}>
        <DataTable columns={["Queue", "Waiting", "Later", "Failed", "State"]} hasRows minWidth="min-w-[720px]">
          {data.queues.map((queue) => (
            <tr key={queue.key} className="border-b border-slate-100 align-top tabular-nums">
              <td className="px-4 py-3"><span className="font-medium text-slate-800">{queue.label}</span><span className="block text-xs text-slate-500">{queue.about}</span></td>
              <td className="px-4 py-3">{count(queue.waiting)}</td>
              <td className="px-4 py-3">{count(queue.later)}</td>
              <td className="px-4 py-3">{count(queue.failed)}</td>
              <td className="px-4 py-3">
                {queue.stuck ? <State tone="amber">Waiting too long</State> : queue.waiting ? <State tone="blue">Waiting its turn</State> : <State tone="green">Nothing waiting</State>}
                {queue.waiting > 0 && <span className="mt-1 block text-xs text-slate-500">Oldest has waited {span(Math.max(1, queue.waitedMinutes) * 60)}</span>}
              </td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      <Panel title="What failed" note={`The last ${data.failedDays} days. Names and addresses are left out. To send something again, use the module's own page, so nobody gets a message twice by mistake.`}>
        <DataTable columns={["When", "Queue", "Reason"]} hasRows={data.failures.length > 0} emptyMessage={`Nothing failed in the last ${data.failedDays} days.`} minWidth="min-w-[560px]">
          {data.failures.map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(item.at)}</td>
              <td className="px-4 py-3 text-slate-800">{item.queue}</td>
              <td className="break-words px-4 py-3 text-slate-700">{item.reason}</td>
            </tr>
          ))}
        </DataTable>
      </Panel>
    </>
  );
}

export default function QueuePage() {
  return <MonitoringShell title="Queues" subtitle="Emails, documents and AI work waiting for a background job."><Queues /></MonitoringShell>;
}
