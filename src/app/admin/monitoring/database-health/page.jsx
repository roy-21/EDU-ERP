"use client";

import { DataTable, formatDateTime } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { Facts, LoadState, MonitoringShell, Panel, State, bytes, count, duration, useLiveData } from "../_components/monitoringUi";

const STATES = { active: "working", idle: "free", "idle in transaction": "waiting inside a change", other: "the database's own" };

function factsOf(data) {
  const used = data.connections.reduce((sum, row) => sum + row.count, 0);
  return [
    ["Answers in", duration(data.ms)],
    ["Version", `PostgreSQL ${data.version}`, `Running since ${formatDateTime(data.startedAt)}`],
    ["Size", bytes(data.bytes), "With every uploaded file"],
    ["Connections", `${used} of ${data.maxConnections}`, data.connections.map((row) => `${row.count} ${STATES[row.state] || row.state}`).join(", ")],
    ["This server's connections", `${data.pool.open} of ${data.pool.max}`, data.pool.waiting ? `${data.pool.waiting} requests are waiting for one` : `${data.pool.free} free`],
    ["Longest running query", data.longestQueryMs === null ? "None running" : duration(data.longestQueryMs)],
    ["Waiting for another change", data.waitingForLock, "Queries held up by a lock"],
    ["Deadlocks", count(data.deadlocks), data.countedSince ? `Since ${formatDateTime(data.countedSince)}` : "Since the database was made"],
    ["Changes undone", `${count(data.rollbacks)} of ${count(data.commits + data.rollbacks)}`, "Transactions rolled back"],
  ];
}

function Database() {
  const result = useLiveData(monitoringApi.database);
  const { data } = result;
  return (
    <>
      <LoadState result={result} at={data?.checkedAt} />
      {data && (
        <Panel title="Database" actions={<State tone={data.up ? "green" : "red"}>{data.up ? "Working" : "Not answering"}</State>}>
          {data.whole ? <Facts items={factsOf(data)} /> : <p className="text-sm text-slate-600">{data.up ? `The database answers in ${duration(data.ms)}.` : "The database does not answer."}</p>}
        </Panel>
      )}
      {data?.whole && (
        <Panel title="Largest tables" note="Row counts are the database's own estimates. Rows left over from changes and deletions are cleaned by the database from time to time.">
          <DataTable columns={["Table", "Size", "Rows", "Left over", "Last cleaned"]} hasRows={data.tables.length > 0} emptyMessage="No tables." minWidth="min-w-[640px]">
            {data.tables.map((row) => (
              <tr key={row.name} className="border-b border-slate-100 tabular-nums">
                <td className="px-4 py-3 font-medium text-slate-800">{row.name}</td>
                <td className="whitespace-nowrap px-4 py-3">{bytes(row.bytes)}</td>
                <td className="px-4 py-3">{count(row.rows)}</td>
                <td className="px-4 py-3">{count(row.dead)}</td>
                <td className="px-4 py-3 text-slate-600">{row.cleanedAt ? formatDateTime(row.cleanedAt) : "Not yet"}</td>
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
    </>
  );
}

export default function DatabaseHealthPage() {
  return <MonitoringShell title="Database" subtitle="Whether the database answers, how fast, and what fills it."><Database /></MonitoringShell>;
}
