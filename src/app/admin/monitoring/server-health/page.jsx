"use client";

import { useCallback, useState } from "react";
import { monitoringApi } from "@/lib/monitoringApi";
import { TimeChart } from "../_components/Charts";
import { Facts, LoadState, Meter, MonitoringShell, Panel, Periods, bytes, duration, span, useLiveData } from "../_components/monitoringUi";

const PERIODS = [["1", "Last hour"], ["6", "6 hours"], ["24", "24 hours"], ["168", "7 days"]];

function Trend({ data }) {
  const to = data.now.at;
  const chart = { hours: data.hours, slotMs: data.slotMinutes * 60_000, to, from: new Date(Date.parse(to) - data.hours * 3_600_000).toISOString() };
  const series = (key) => data.samples.map((sample) => ({ at: sample.at, value: sample[key] }));
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <TimeChart {...chart} title="Processor" unit="%" max={100} points={series("cpu")} />
      <TimeChart {...chart} title="Memory" unit="%" max={100} points={series("memory")} />
      <TimeChart {...chart} title="Disk" unit="%" max={100} points={series("disk")} />
      <TimeChart {...chart} title="Database answer time" unit=" ms" points={series("databaseMs")} />
    </div>
  );
}

function Server() {
  const [hours, setHours] = useState("24");
  const load = useCallback(() => monitoringApi.server(hours), [hours]);
  const result = useLiveData(load);
  const { data } = result;
  const now = data?.now;
  return (
    <>
      <LoadState result={result} at={now?.at} />
      {data && (
        <>
          <Panel title="Now">
            <div className="grid gap-6 md:grid-cols-3">
              <Meter label="Processor" percent={now.cpuPercent} note={data.whole ? `${now.cpus} cores, ${now.cpuModel}` : undefined} />
              <Meter label="Memory" percent={now.memoryPercent} note={data.whole ? `${bytes(now.memUsed)} of ${bytes(now.memTotal)} used` : undefined} />
              <Meter label="Disk" percent={now.diskPercent} note={data.whole ? `${bytes(now.diskUsed)} of ${bytes(now.diskTotal)} used` : undefined} />
            </div>
          </Panel>
          <Panel title="Over time" note="One reading a minute, averaged. A gap means the server was not running." actions={<Periods options={PERIODS} value={hours} onChange={setHours} />}>
            <Trend data={data} />
          </Panel>
          {data.whole && (
            <Panel title="Details">
              <Facts items={[
                ["CERIMS server running for", span(now.uptimeSeconds)],
                ["Machine switched on for", span(now.machineUptimeSeconds)],
                ["Memory the CERIMS server uses", bytes(now.processMemory)],
                ["Delay inside the server", duration(now.loopLagMs), "99% of its work started within this time. Over 200 ms feels slow."],
                ["Open browser tabs", now.openTabs, "Signed in and receiving live updates"],
                ["System", now.system, `Node.js ${now.node}`],
              ]} />
            </Panel>
          )}
        </>
      )}
    </>
  );
}

export default function ServerHealthPage() {
  return <MonitoringShell title="Server" subtitle="Processor, memory and disk of the machine CERIMS runs on."><Server /></MonitoringShell>;
}
