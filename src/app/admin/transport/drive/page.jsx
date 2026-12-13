"use client";

import { useEffect, useState } from "react";
import { transportApi } from "@/lib/transportApi";
import { ScanBox } from "@/components/erp/LibraryViews";
import { BusProgress, DIRECTION } from "@/components/erp/TransportParts";
import { ErrorBanner, SystemShell, dangerButton, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Sends the phone's place while this page is open. The browser asks the driver first.
function useSendPlace(tripId) {
  const [state, setState] = useState({ text: "Waiting for this phone's place.", ok: false });
  useEffect(() => {
    if (!tripId) return undefined;
    if (!navigator.geolocation) {
      const timer = setTimeout(() => setState({ text: "This phone cannot tell its place.", ok: false }), 0);
      return () => clearTimeout(timer);
    }
    let last = 0, lock = null, gone = false;
    // Keeps the screen on: a phone that sleeps stops sending.
    const stayAwake = () => { if (!document.hidden) navigator.wakeLock?.request("screen").then((value) => { if (gone) value.release(); else lock = value; }, () => {}); };
    stayAwake();
    document.addEventListener("visibilitychange", stayAwake);
    const watch = navigator.geolocation.watchPosition(async (at) => {
      if (Date.now() - last < 10000) return;
      last = Date.now();
      try {
        await transportApi.position(tripId, { lat: at.coords.latitude, lng: at.coords.longitude, speed: at.coords.speed === null ? null : at.coords.speed * 3.6 });
        setState({ text: `Place sent ${new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.`, ok: true });
      } catch (err) {
        setState({ text: `Not sent: ${friendlyError(err)}`, ok: false });
      }
    }, (problem) => setState({ text: problem.code === 1 ? "This page may not read the phone's place. Allow location for this site in the browser, then open the page again." : "The phone does not know its place right now.", ok: false }), { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    return () => { gone = true; navigator.geolocation.clearWatch(watch); document.removeEventListener("visibilitychange", stayAwake); lock?.release(); };
  }, [tripId]);
  return state;
}

function OpenTrip({ trip, onChanged }) {
  const place = useSendPlace(trip.id);
  const [scan, setScan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ending, setEnding] = useState(false);
  const [problem, setProblem] = useState("");
  const board = async (code) => {
    setBusy(true);
    setProblem("");
    try {
      const answer = await transportApi.board(trip.id, code);
      setScan(answer);
      if (answer.ok) onChanged();
    } catch (err) {
      setScan(null);
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const end = async () => {
    try {
      await transportApi.end(trip.id, "");
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
        <div><h2 className="text-lg font-bold text-slate-800">{trip.routeName}, {DIRECTION[trip.direction].toLowerCase()}</h2><p className="text-sm text-slate-600">{trip.bus}. {trip.boarded}{trip.capacity ? ` of ${trip.capacity}` : ""} on board.</p></div>
        <p role="status" className={`rounded-lg p-3 text-sm ${place.ok ? "bg-green-50 text-green-900" : "bg-amber-50 text-amber-900"}`}>{place.text} Keep this page open while you drive, with the phone fixed in its holder.</p>
        <ErrorBanner message={problem} />
        <ScanBox label="Scan passes at the door" placeholder="Scan or type a pass code" onScan={board} busy={busy} />
        {scan && <p role="alert" className={`rounded-lg p-4 text-base font-semibold ${scan.ok ? "bg-green-100 text-green-900" : "bg-red-100 text-red-900"}`}>{scan.name ? `${scan.name}, ${scan.stop}. ` : ""}{scan.message}</p>}
        {ending ? <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700"><span>End this trip?</span><button onClick={end} className={primaryButton}>Yes, end it</button><button onClick={() => setEnding(false)} className={secondaryButton}>Keep driving</button></div> : <button onClick={() => setEnding(true)} className={dangerButton}>End the trip</button>}
      </section>
      <section className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="mb-3 font-bold text-slate-800">Stops</h2><BusProgress trip={trip} /></section>
    </div>
  );
}

export default function DrivePage() {
  const { data, error, isLoading, reload } = useData(transportApi.driving);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const start = async (route, direction) => {
    setBusy(true);
    setProblem("");
    try {
      await transportApi.start(route.id, direction);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SystemShell title="Drive" subtitle="Start a trip, scan passes at the door, and let people see where the bus is.">
      <ErrorBanner message={error || problem} />
      {isLoading && !data && <p className="text-sm text-slate-500">Loading…</p>}
      {!isLoading && !error && !data && <p className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">This page is for drivers and helpers. If you drive a bus, ask the transport office to put your account on your driver record.</p>}
      {data?.licenceEnded && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">Your licence has ended. Tell the transport office before you drive.</p>}
      {data?.trip && <OpenTrip key={data.trip.id} trip={data.trip} onChanged={reload} />}
      {data && !data.trip && (data.routes.length ? <div className="grid gap-4 md:grid-cols-2">{data.routes.map((route) => (
        <section key={route.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"><h2 className="text-lg font-bold text-slate-800">{route.name}</h2><p className="text-sm text-slate-600">{route.bus || "No bus yet"}. First stop {route.stops[0].name}{route.stops[0].toCampusAt ? ` at ${route.stops[0].toCampusAt}` : ""}.</p><p className="flex flex-wrap gap-2">{Object.entries(DIRECTION).map(([key, label]) => <button key={key} disabled={busy} onClick={() => start(route, key)} aria-label={`Start ${route.name}, ${label.toLowerCase()}`} className={`${primaryButton} disabled:opacity-50`}>Start: {label.toLowerCase()}</button>)}</p></section>
      ))}</div> : <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">You have no route yet.</p>)}
    </SystemShell>
  );
}
