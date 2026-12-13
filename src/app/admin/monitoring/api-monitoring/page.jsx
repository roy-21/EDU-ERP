"use client";

import { useCallback, useState } from "react";
import { DataTable, StatGrid, filterClass } from "@/components/erp/ui";
import { monitoringApi } from "@/lib/monitoringApi";
import { RED, TimeChart } from "../_components/Charts";
import { LoadState, MonitoringShell, Panel, Periods, count, duration, useLiveData } from "../_components/monitoringUi";

const PERIODS = [["24", "24 hours"], ["168", "7 days"], ["720", "30 days"]];
const SORTS = {
  requests: ["Most requests", (a, b) => b.requests - a.requests],
  serverErrors: ["Most server errors", (a, b) => b.serverErrors - a.serverErrors],
  averageMs: ["Slowest on average", (a, b) => b.averageMs - a.averageMs],
};
const HOUR = 3_600_000;
const DHAKA = 6 * HOUR;
const SHOWN = 50;
const COLUMNS = ["Requests", "Refused", "Server errors", "Average", "95% within", "Longest"];

// Every hour or day of the period, with zero where no request came.
const slotsOf = (data) => {
  const byDay = data.slot === "day";
  const step = byDay ? 24 * HOUR : HOUR;
  const shift = byDay ? DHAKA : 0;
  const total = (data.hours * HOUR) / step;
  const last = Math.floor((Date.parse(data.at) + shift) / step) * step - shift;
  const found = new Map(data.series.map((row) => [Date.parse(row.at), row]));
  return Array.from({ length: total }, (_, i) => {
    const at = last - (total - 1 - i) * step;
    return { at: new Date(at).toISOString(), requests: found.get(at)?.requests || 0, serverErrors: found.get(at)?.serverErrors || 0 };
  });
};

function Figures({ row }) {
  return (
    <>
      <td className="px-4 py-3">{count(row.requests)}</td>
      <td className="px-4 py-3">{count(row.clientErrors)}</td>
      <td className={`px-4 py-3 ${row.serverErrors ? "font-semibold text-red-700" : ""}`}>{count(row.serverErrors)}</td>
      <td className="whitespace-nowrap px-4 py-3">{duration(row.averageMs)}</td>
      <td className="whitespace-nowrap px-4 py-3">{duration(row.within95Ms)}</td>
      <td className="whitespace-nowrap px-4 py-3">{duration(row.maxMs)}</td>
    </>
  );
}

function Trend({ data }) {
  const slots = slotsOf(data);
  const byDay = data.slot === "day";
  const slotMs = byDay ? 24 * HOUR : HOUR;
  const chart = { kind: "bar", hours: data.hours, byDay, slotMs, from: slots[0].at, to: new Date(Date.parse(slots[slots.length - 1].at) + slotMs).toISOString() };
  const per = byDay ? "a day" : "an hour";
  return (
    <Panel>
      <div className="grid gap-8 lg:grid-cols-2">
        <TimeChart {...chart} title={`Requests ${per}`} points={slots.map((s) => ({ at: s.at, value: s.requests }))} />
        <TimeChart {...chart} title={`Server errors ${per}`} color={RED} points={slots.map((s) => ({ at: s.at, value: s.serverErrors }))} />
      </div>
    </Panel>
  );
}

function Addresses({ rows }) {
  const [sort, setSort] = useState("requests");
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const routes = rows.filter((row) => `${row.method} ${row.route}`.toLowerCase().includes(wanted)).sort(SORTS[sort][1]);
  return (
    <Panel title="By address" note="Refused means the server answered as it should, but the request was not allowed, not found or not filled in correctly. Ids and search words are never recorded."
      actions={(
        <div className="flex flex-wrap gap-2">
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find an address" aria-label="Find an address" className={filterClass} />
          <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Order" className={filterClass}>
            {Object.entries(SORTS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
      )}>
      <DataTable columns={["Address", ...COLUMNS]} hasRows={routes.length > 0} emptyMessage={wanted ? "No address matches." : "No request has been recorded in this period."}>
        {routes.slice(0, SHOWN).map((row) => (
          <tr key={`${row.method} ${row.route}`} className="border-b border-slate-100 tabular-nums">
            <td className="break-all px-4 py-3"><span className="mr-2 text-xs font-semibold text-slate-500">{row.method}</span><span className="text-slate-800">{row.route}</span></td>
            <Figures row={row} />
          </tr>
        ))}
      </DataTable>
      {routes.length > SHOWN && <p className="mt-2 text-xs text-slate-500">The first {SHOWN} of {routes.length} are shown. Search to find the others.</p>}
    </Panel>
  );
}

function Requests() {
  const [hours, setHours] = useState("24");
  const load = useCallback(() => monitoringApi.requests(hours), [hours]);
  const result = useLiveData(load);
  const { data } = result;
  return (
    <>
      <Periods options={PERIODS} value={hours} onChange={setHours} />
      <LoadState result={result} at={data?.at} />
      {data && (
        <>
          <StatGrid isLoading={false} stats={[
            { label: "Requests", value: count(data.total.requests) },
            { label: "Refused", value: count(data.total.clientErrors) },
            { label: "Server errors", value: count(data.total.serverErrors), color: data.total.serverErrors ? "text-red-700" : undefined },
            { label: "Average time", value: duration(data.total.averageMs) },
            { label: "95% finished within", value: duration(data.total.within95Ms) },
          ]} />
          <Trend data={data} />
          <Addresses rows={data.routes} />
        </>
      )}
      {data?.institutions && (
        <Panel title="By institution" note="The 20 with the most requests.">
          <DataTable columns={["Institution", ...COLUMNS]} hasRows={data.institutions.length > 0} emptyMessage="No request has been recorded in this period.">
            {data.institutions.map((row) => (
              <tr key={row.id || "none"} className="border-b border-slate-100 tabular-nums">
                <td className="px-4 py-3 font-medium text-slate-800">{row.name}</td>
                <Figures row={row} />
              </tr>
            ))}
          </DataTable>
        </Panel>
      )}
    </>
  );
}

export default function ApiMonitoringPage() {
  return <MonitoringShell title="API Requests" subtitle="How many requests came, how long they took, and which failed. Kept for 30 days."><Requests /></MonitoringShell>;
}
