"use client";

import { escapeHtml, printPage } from "@/lib/paper";
import { formatDateTime } from "@/components/erp/ui";

export const transportCrumbs = [{ href: "/admin/transport", label: "Transport" }];
export const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const DIRECTION = { TO_CAMPUS: "To campus", FROM_CAMPUS: "From campus" };
const STATES = {
  ACTIVE: ["Running", "bg-green-100 text-green-900"], ASKED: ["Waiting", "bg-amber-100 text-amber-900"], REJECTED: ["Not approved", "bg-red-100 text-red-900"], CANCELLED: ["Stopped", "bg-slate-200 text-slate-800"], ENDED: ["Ended", "bg-slate-100 text-slate-700"],
  WORKSHOP: ["In the workshop", "bg-amber-100 text-amber-900"], RETIRED: ["Retired", "bg-slate-200 text-slate-800"], EXPIRED: ["Expired", "bg-red-100 text-red-900"], SOON: ["Ends soon", "bg-amber-100 text-amber-900"], MISSING: ["Not written", "bg-slate-100 text-slate-700"], OK: ["Valid", "bg-green-100 text-green-900"],
};
export const TransportBadge = ({ state }) => <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${STATES[state][1]}`}>{STATES[state][0]}</span>;
const far = (metres) => (metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`);

// Where a bus is, told along its stops.
export function BusProgress({ trip }) {
  const time = trip.direction === "TO_CAMPUS" ? "toCampusAt" : "fromCampusAt";
  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-700">
        {!trip.position ? "No place received yet." : trip.near ? <>{trip.position.isFresh ? "Now" : "Last seen"} <span className="font-medium text-slate-900">{trip.near.away < 150 ? `at ${trip.near.name}` : `${far(trip.near.away)} from ${trip.near.name}`}</span></> : "The stops of this route have no place on the map, so only the map link can be shown."}
        {trip.position && <span className="block text-xs text-slate-500">{formatDateTime(trip.position.at)}{trip.position.speed !== null ? `, ${trip.position.speed} km/h` : ""}. <a href={`https://www.openstreetmap.org/?mlat=${trip.position.lat}&mlon=${trip.position.lng}#map=15/${trip.position.lat}/${trip.position.lng}`} target="_blank" rel="noreferrer" className="text-blue-700 underline">See on a map</a></span>}
      </p>
      {trip.position && !trip.position.isFresh && <p className="rounded-lg bg-amber-50 p-2 text-amber-900">Nothing heard for more than five minutes. The bus may have moved.</p>}
      <ol className="space-y-0">
        {trip.stops.map((stop, index) => {
          const passed = index <= trip.passed, last = index === trip.stops.length - 1;
          return (
            <li key={stop.id} className="flex gap-3">
              <span aria-hidden="true" className="flex w-4 flex-col items-center"><span className={`mt-1 h-3 w-3 shrink-0 rounded-full border-2 ${passed ? "border-blue-700 bg-blue-700" : "border-slate-400 bg-white"}`} />{!last && <span className={`w-0.5 grow ${index < trip.passed ? "bg-blue-700" : "bg-slate-300"}`} />}</span>
              <span className={`flex grow justify-between gap-2 pb-3 ${index === trip.passed ? "font-semibold text-slate-900" : "text-slate-700"}`}><span>{stop.name}{passed && <span className="ml-2 text-xs font-normal text-slate-500">passed</span>}</span><span className="text-slate-500">{stop[time] || ""}</span></span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// The code is drawn by our own server from the pass code, so it is safe to place in the page.
export const PassCode = ({ pass }) => <div role="img" aria-label={`QR code of pass ${pass.code}`} className="h-40 w-40 rounded-lg border border-slate-200 bg-white p-2 [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: pass.qr }} />;

export const printPass = (pass) =>
  printPage({
    title: `Bus pass ${pass.code}`, head: false,
    style: ".card{width:86mm;border:1px solid #334155;border-radius:4mm;padding:5mm;display:flex;gap:5mm;align-items:center}.card svg{width:28mm;height:28mm}.card h2{margin:0 0 2mm;font-size:13pt}.card p{margin:0 0 1mm;font-size:9.5pt}",
    body: `<div class="card"><div>${pass.qr}</div><div><h2>Bus pass</h2><p>${escapeHtml(pass.institution || "")}</p><p><b>${escapeHtml(pass.holderName)}</b> ${escapeHtml(pass.holderNo)}</p><p>${escapeHtml(pass.routeName)}, ${escapeHtml(pass.stopName)}</p><p>${escapeHtml(pass.validFrom)} to ${escapeHtml(pass.validTo)}</p><p>${escapeHtml(pass.code)}</p></div></div>`,
  });
