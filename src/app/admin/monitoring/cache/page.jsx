"use client";

import { DataTable, formatDateTime } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { Facts, LoadState, MonitoringShell, Note, Panel, count, useLiveData } from "../_components/monitoringUi";

const share = (value) => (value === null ? "—" : `${value}%`);

function Cache() {
  const result = useLiveData(monitoringApi.cache);
  const { data } = result;
  return (
    <>
      <LoadState result={result} />
      <Note>CERIMS has no separate cache server, such as Redis. What is read often is kept in memory by the database itself.</Note>
      {data?.whole && (
        <>
          <Panel title="The database's memory">
            <Facts items={[
              ["Read from memory", share(data.hitPercent), "Above 95% is good. Well below it, the database may need more memory."],
              ["Indexes read from memory", share(data.indexHitPercent)],
              ["Memory set aside", data.size, data.countedSince ? `Counted since ${formatDateTime(data.countedSince)}` : "Counted since the database was made"],
            ]} />
          </Panel>
          <Panel title="Tables read from disk the most" note="Counted in blocks of 8 KB. Large tables with uploaded files are normal here.">
            <DataTable columns={["Table", "From disk", "From memory", "Share from memory"]} hasRows={data.tables.length > 0} emptyMessage="Everything was read from memory." minWidth="min-w-[560px]">
              {data.tables.map((row) => (
                <tr key={row.name} className="border-b border-slate-100 tabular-nums">
                  <td className="px-4 py-3 font-medium text-slate-800">{row.name}</td>
                  <td className="px-4 py-3">{count(row.fromDisk)}</td>
                  <td className="px-4 py-3">{count(row.fromMemory)}</td>
                  <td className="px-4 py-3">{share(row.hitPercent)}</td>
                </tr>
              ))}
            </DataTable>
          </Panel>
        </>
      )}
      {data && !data.whole && <p className="text-sm text-slate-600">The figures belong to the whole platform, so only its super admin sees them.</p>}
    </>
  );
}

export default function CachePage() {
  return <MonitoringShell title="Cache" subtitle="How much the database answers from memory instead of the disk."><Cache /></MonitoringShell>;
}
