"use client";

import { useCallback, useEffect, useState } from "react";
import { transportApi } from "@/lib/transportApi";
import { BusProgress, DAYS, DIRECTION, PassCode, TransportBadge } from "@/components/erp/TransportParts";
import { ErrorBanner, friendlyError, inputClass, linkButton, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

function AskForm({ routes, student, onClose, onSent }) {
  const [form, setForm] = useState({ routeId: "", stopId: "", validTo: "", note: "" });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((previous) => ({ ...previous, [key]: e.target.value, ...(key === "routeId" ? { stopId: "" } : {}) }));
  const route = routes.find((item) => item.id === form.routeId);
  const stop = route?.stops.find((item) => item.id === form.stopId);
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setProblem("");
    try {
      await transportApi.ask(form, student);
      onSent();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3 border-t border-slate-200 pt-3 text-sm">
      <ErrorBanner message={problem} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-slate-700">Route *<select id="tp-route" required value={form.routeId} onChange={set("routeId")} className={inputClass}><option value="">Choose</option>{routes.map((item) => <option key={item.id} value={item.id} disabled={item.isFull}>{item.name}{item.isFull ? " (no seat left)" : ""}</option>)}</select></label>
        <label className="text-slate-700">Your stop *<select id="tp-stop" required value={form.stopId} onChange={set("stopId")} className={inputClass}><option value="">Choose</option>{(route?.stops || []).map((item) => <option key={item.id} value={item.id}>{item.name}{item.toCampusAt ? `, ${item.toCampusAt}` : ""}</option>)}</select></label>
        <label className="text-slate-700">Until *<input id="tp-to" type="date" required value={form.validTo} onChange={set("validTo")} className={inputClass} /></label>
        <label className="text-slate-700">Note<input maxLength={300} value={form.note} onChange={set("note")} className={inputClass} /></label>
      </div>
      {route && <p className="text-slate-600">{route.days.map((day) => DAYS[day]).join(", ")}. {money(stop?.fare ?? route.fare)} a month. The transport office decides, then the fee comes as an invoice.{route.note ? ` ${route.note}` : ""}</p>}
      <div className="flex gap-2"><button type="submit" disabled={busy} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Sending…" : "Ask for the pass"}</button><button type="button" onClick={onClose} className={secondaryButton}>Cancel</button></div>
    </form>
  );
}

// The bus pass, where the bus is, and asking for a pass.
export default function TransportSection({ student }) {
  const load = useCallback(() => transportApi.mine(student), [student]);
  const { data, error, reload } = useData(load);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState({ text: "", bad: false });
  const onRoad = Boolean(data?.trips.length);
  useEffect(() => {
    if (!onRoad) return undefined;
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 20000);
    return () => clearInterval(timer);
  }, [onRoad, reload]);
  if (error) return <ErrorBanner message={error} />;
  if (!data || (!data.passes.length && !data.routes.length)) return null;
  const takeBack = async (pass) => {
    try {
      await transportApi.takeBack(pass.id, student);
      setMessage({ text: "Request taken back.", bad: false });
      reload();
    } catch (err) {
      setMessage({ text: friendlyError(err), bad: true });
    }
  };
  const current = data.passes.filter((pass) => ["ACTIVE", "ASKED"].includes(pass.status)), old = data.passes.find((pass) => pass.status === "REJECTED" || pass.status === "CANCELLED");
  return (
    <section id="transport" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-bold text-slate-800">Bus</h2>
      {message.text && <p role="status" className={`rounded-lg p-3 text-sm ${message.bad ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>{message.text}</p>}
      {data.trips.map((trip) => <div key={trip.id} className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3"><p className="font-medium text-slate-800">{trip.routeName} is on the road, {DIRECTION[trip.direction].toLowerCase()}</p><p className="text-sm text-slate-600">{trip.bus}. {trip.driverName}{trip.driverPhone && <>, <a href={`tel:${trip.driverPhone}`} className="text-blue-700 underline">{trip.driverPhone}</a></>}</p><BusProgress trip={trip} /></div>)}
      {current.map((pass) => (
        <div key={pass.id} className="flex flex-wrap gap-4 rounded-lg border border-slate-200 p-3 text-sm text-slate-700">
          {pass.qr && <PassCode pass={pass} />}
          <div className="space-y-1">
            <p className="flex flex-wrap items-center gap-2"><span className="font-medium text-slate-900">{pass.routeName}</span><TransportBadge state={pass.status} /></p>
            <p>From {pass.stopName}{pass.toCampusAt ? `, ${pass.toCampusAt} to campus` : ""}{pass.fromCampusAt ? `, back at ${pass.fromCampusAt}` : ""}</p>
            <p>{pass.validFrom} to {pass.validTo}</p>
            {pass.status === "ACTIVE" ? <p>Show the code at the bus door. <span className="font-mono text-xs">{pass.code}</span></p> : <button onClick={() => takeBack(pass)} className={linkButton}>Take the request back</button>}
            {pass.unpaid > 0 && <p className="text-red-700">{money(pass.unpaid)} not paid, invoice {pass.invoiceNumber}</p>}
          </div>
        </div>
      ))}
      {!current.length && old && <p className="text-sm text-slate-700">Your last {old.status === "REJECTED" ? "request was not approved" : "pass was stopped"}: {old.reason}</p>}
      {!current.length && (asking ? <AskForm routes={data.routes} student={student} onClose={() => setAsking(false)} onSent={() => { setAsking(false); setMessage({ text: "Sent. You will hear when the transport office has decided.", bad: false }); reload(); }} /> : data.routes.length > 0 && <button onClick={() => setAsking(true)} className={secondaryButton}>Ask for a bus pass</button>)}
    </section>
  );
}
