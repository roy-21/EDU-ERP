"use client";

import { useCallback, useEffect, useState } from "react";
import { transportApi } from "@/lib/transportApi";
import { useMe } from "@/lib/useMe";
import { BusProgress, DIRECTION, transportCrumbs } from "@/components/erp/TransportParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, ViewModal, dangerButton, filterClass, formatDateTime, friendlyError, linkButton, useData } from "@/components/erp/ui";

function TripView({ id, onClose }) {
  const load = useCallback(() => transportApi.trip(id), [id]);
  const { data: trip, error } = useData(load);
  return (
    <ViewModal title={trip ? `${trip.routeName}, ${DIRECTION[trip.direction].toLowerCase()}, ${trip.tripOn}` : "Trip"} onClose={onClose} wide>
      <ErrorBanner message={error} />
      {trip && <>
        <p className="text-sm text-slate-700">{trip.bus}. {trip.driverName || "No driver"}. {formatDateTime(trip.startedAt)} to {trip.endedAt ? `${formatDateTime(trip.endedAt)} (${trip.minutes} min)` : "now"}.{trip.note ? ` ${trip.note}` : ""}</p>
        <h3 className="font-semibold text-slate-800">Got on: {trip.people.length}</h3>
        <ul className="max-h-72 overflow-y-auto text-sm text-slate-700">{trip.people.map((person) => <li key={person.no} className="flex justify-between gap-3 border-b border-slate-100 py-1"><span>{person.name} <span className="text-slate-500">{person.no}, {person.stop}</span></span><span>{formatDateTime(person.at)}</span></li>)}</ul>
      </>}
    </ViewModal>
  );
}

export default function TrackingPage() {
  const { can, isReady } = useMe();
  const { data: live, error, reload } = useData(transportApi.live);
  const [range, setRange] = useState({ from: "", to: "" });
  const loadTrips = useCallback(() => transportApi.trips(range), [range]);
  const { data: trips, error: tripError, isLoading, reload: reloadTrips } = useData(loadTrips);
  const [open, setOpen] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 15000);
    return () => clearInterval(timer);
  }, [reload]);
  if (isReady && !can("transport.read")) return <NoAccess />;
  const end = async (trip) => {
    if (!window.confirm(`End the trip of ${trip.routeName}? Do this only if the driver forgot.`)) return;
    try {
      await transportApi.end(trip.id, "Ended by the office");
      reload();
      reloadTrips();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <SystemShell title="Buses on the road" subtitle="Where each bus is now, and the trips of the past days. Looks again every 15 seconds." crumbs={transportCrumbs}>
      <ErrorBanner message={error || tripError || problem} />
      {live && !live.length && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">No bus is on a trip. A trip starts when the driver presses Start on the Drive page.</p>}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(live || []).map((trip) => (
          <section key={trip.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-start justify-between gap-2"><div><h2 className="font-bold text-slate-800">{trip.routeName}</h2><p className="text-sm text-slate-600">{DIRECTION[trip.direction]}, left {formatDateTime(trip.startedAt)}</p><p className="text-sm text-slate-600">{trip.bus}. {trip.driverName}{trip.driverPhone ? `, ${trip.driverPhone}` : ""}</p></div><p className="text-right text-sm text-slate-600"><span className="block text-xl font-bold text-slate-900">{trip.boarded}</span>on board</p></div>
            <BusProgress trip={trip} />
            <p className="flex gap-4 text-sm"><button onClick={() => setOpen(trip.id)} aria-label={`People on ${trip.routeName}`} className={linkButton}>Who is on board</button>{can("transport.update") && <button onClick={() => end(trip)} aria-label={`End the trip of ${trip.routeName}`} className={dangerButton}>End trip</button>}</p>
          </section>
        ))}
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center gap-2 p-4"><h2 className="mr-auto font-bold text-slate-800">Trips</h2><label className="text-sm text-slate-600">From <input type="date" value={range.from} onChange={(e) => setRange((previous) => ({ ...previous, from: e.target.value }))} className={filterClass} /></label><label className="text-sm text-slate-600">To <input type="date" value={range.to} onChange={(e) => setRange((previous) => ({ ...previous, to: e.target.value }))} className={filterClass} /></label></div>
        <DataTable columns={["Date", "Route", "Bus", "Left", "Took", "Got on", "Actions"]} isLoading={isLoading} hasRows={(trips || []).length > 0} emptyMessage="No trip in the last 7 days." minWidth="min-w-[760px]">
          {(trips || []).map((trip) => (
            <tr key={trip.id} className="border-b border-slate-100"><td className="px-4 py-3 text-slate-700">{trip.tripOn}</td><td className="px-4 py-3 text-slate-800">{trip.routeName}<span className="block text-xs text-slate-500">{DIRECTION[trip.direction]}</span></td><td className="px-4 py-3 text-slate-700">{trip.bus}<span className="block text-xs text-slate-500">{trip.driverName}</span></td><td className="px-4 py-3 text-slate-700">{formatDateTime(trip.startedAt)}</td><td className="px-4 py-3 text-slate-700">{trip.endedAt ? `${trip.minutes} min` : "On the road"}</td><td className="px-4 py-3 text-slate-700">{trip.boarded}</td><td className="px-4 py-3"><button onClick={() => setOpen(trip.id)} aria-label={`Open the trip of ${trip.routeName} on ${trip.tripOn}`} className={linkButton}>Open</button></td></tr>
          ))}
        </DataTable>
      </section>
      {open && <TripView id={open} onClose={() => setOpen("")} />}
    </SystemShell>
  );
}
