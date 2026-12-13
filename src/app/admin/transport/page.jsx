"use client";

import Link from "next/link";
import { transportApi } from "@/lib/transportApi";
import { useMe } from "@/lib/useMe";
import { DIRECTION } from "@/components/erp/TransportParts";
import { ErrorBanner, NoAccess, StatGrid, SystemShell, formatDateTime, linkButton, secondaryButton, useData } from "@/components/erp/ui";

const PAGES = [["tracking", "Buses on the road"], ["passes", "Passes"], ["routes", "Routes"], ["buses", "Buses"], ["drivers", "Drivers"], ["gps", "GPS devices"]];
const loadAll = () => Promise.all([transportApi.summary(), transportApi.live(), transportApi.buses(), transportApi.drivers(), transportApi.routes()]);

export default function TransportPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading } = useData(loadAll);
  if (isReady && !can("transport.read")) return <NoAccess />;
  const [summary, live, buses, drivers, routes] = data || [null, [], [], [], []];
  const todo = [
    ...buses.filter((bus) => bus.status !== "RETIRED").flatMap((bus) => bus.warnings.map((text) => ({ key: `${bus.id}${text}`, text: `${bus.regNo}: ${text}`, href: "buses" }))),
    ...drivers.filter((driver) => driver.isActive && ["EXPIRED", "SOON"].includes(driver.licenceState)).map((driver) => ({ key: driver.id, text: `${driver.name}: licence ${driver.licenceState === "EXPIRED" ? "ended" : "ends"} ${driver.licenceUntil}`, href: "drivers" })),
    ...routes.filter((route) => route.isActive && (!route.busId || route.busStatus !== "ACTIVE" || !route.driverId)).map((route) => ({ key: route.id, text: `${route.name}: ${!route.busId ? "no bus" : route.busStatus !== "ACTIVE" ? "its bus is not running" : "no driver"}`, href: "routes" })),
  ];
  return (
    <SystemShell title="Transport" subtitle="Buses, routes and passes, and where the buses are now." actions={PAGES.map(([href, label]) => <Link key={href} href={`/admin/transport/${href}`} className={secondaryButton}>{label}</Link>)}>
      <ErrorBanner message={error} />
      <StatGrid isLoading={isLoading} stats={[
        { label: "On the road now", value: summary?.running, color: "text-green-700" }, { label: "Trips today", value: summary?.trips }, { label: "Got on today", value: summary?.boarded },
        { label: "Running passes", value: summary?.passes }, { label: "Requests waiting", value: summary?.asked, color: "text-amber-700" }, { label: "Routes", value: summary?.routes }, { label: "Buses ready", value: summary?.buses }, { label: "In the workshop", value: summary?.workshop },
      ]} />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-slate-800">On the road now</h2>
          {data && !live.length && <p className="text-sm text-slate-500">No bus is on a trip.</p>}
          <ul className="space-y-3 text-sm">{live.map((trip) => <li key={trip.id} className="rounded-lg border border-slate-100 p-3 text-slate-700"><p className="font-medium text-slate-800">{trip.routeName}, {DIRECTION[trip.direction].toLowerCase()}</p><p>{trip.bus}. {trip.boarded} on board. Left {formatDateTime(trip.startedAt)}</p></li>)}</ul>
          {live.length > 0 && <Link href="/admin/transport/tracking" className={`${linkButton} text-sm`}>Where they are</Link>}
        </section>
        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold text-slate-800">Needs attention</h2>
          {data && !todo.length && <p className="text-sm text-slate-500">Nothing. All papers and licences are valid for the next 30 days.</p>}
          <ul className="space-y-2 text-sm">{todo.map((item) => <li key={item.key} className="flex justify-between gap-3 text-slate-700"><span>{item.text}</span><Link href={`/admin/transport/${item.href}`} aria-label={`Open ${item.href} for ${item.text}`} className={linkButton}>Open</Link></li>)}</ul>
        </section>
      </div>
    </SystemShell>
  );
}
