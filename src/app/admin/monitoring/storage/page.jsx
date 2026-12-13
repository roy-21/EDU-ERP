"use client";

import { DataTable } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { ShareBar } from "../_components/Charts";
import { LoadState, Meter, MonitoringShell, Note, Panel, bytes, count, useLiveData } from "../_components/monitoringUi";

function Rows({ rows, total, first }) {
  return (
    <DataTable columns={[first, "Files", "Size", "Share"]} hasRows={rows.length > 0} emptyMessage="No files yet." minWidth="min-w-[520px]">
      {rows.map((row) => (
        <tr key={row.key ?? row.id} className="border-b border-slate-100 tabular-nums">
          <td className="px-4 py-3 font-medium text-slate-800">{row.label ?? row.name}</td>
          <td className="px-4 py-3">{count(row.files)}</td>
          <td className="whitespace-nowrap px-4 py-3">{bytes(row.bytes)}</td>
          <td className="w-1/3 px-4 py-3"><ShareBar value={row.bytes} of={total} /></td>
        </tr>
      ))}
    </DataTable>
  );
}

function Storage() {
  const result = useLiveData(monitoringApi.storage);
  const { data } = result;
  const disk = data?.diskTotal ? Math.round((data.diskUsed / data.diskTotal) * 1000) / 10 : null;
  return (
    <>
      <LoadState result={result} />
      {data?.whole && (
        <>
          <Panel title="The server's disk">
            <Meter label="Disk" percent={disk}
              note={`${bytes(data.diskUsed)} of ${bytes(data.diskTotal)} used, by everything on the machine. The CERIMS database is ${bytes(data.databaseBytes)}; the uploaded files in it are ${bytes(data.total.bytes)}.`} />
          </Panel>
          <Note>Uploaded files are kept inside the database, so a copy of the database holds the files too.{data.archiving ? "" : " CERIMS does not make that copy itself."}</Note>
        </>
      )}
      {data && (
        <Panel title="What the files are" note={`${count(data.total.files)} files, ${bytes(data.total.bytes)}${data.whole ? ", on the whole platform" : ", of your institution"}.`}>
          <Rows rows={data.areas.filter((area) => area.files > 0)} total={data.total.bytes} first="Kind of file" />
        </Panel>
      )}
      {data?.whole && (
        <Panel title="By institution" note="The 20 that keep the most.">
          <Rows rows={data.institutions} total={data.total.bytes} first="Institution" />
        </Panel>
      )}
    </>
  );
}

export default function StoragePage() {
  return <MonitoringShell title="Storage" subtitle="How much space uploaded files take, and where."><Storage /></MonitoringShell>;
}
