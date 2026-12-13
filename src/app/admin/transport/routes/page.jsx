"use client";

import { useState } from "react";
import { transportApi } from "@/lib/transportApi";
import { useMe } from "@/lib/useMe";
import { DAYS, transportCrumbs } from "@/components/erp/TransportParts";
import { ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, dangerButton, inputClass, linkButton, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const loadChoices = () => Promise.all([transportApi.buses(), transportApi.drivers()]);
const emptyStop = { name: "", toCampusAt: "", fromCampusAt: "", fare: "", lat: "", lng: "" };

function StopRow({ stop, index, count, onChange, onMove, onRemove }) {
  const set = (key) => (e) => onChange({ ...stop, [key]: e.target.value });
  const field = (key, label, props) => <label className="text-xs text-slate-600">{label}<input aria-label={`${label}, stop ${index + 1}`} value={stop[key] ?? ""} onChange={set(key)} className={inputClass} {...props} /></label>;
  const here = () => navigator.geolocation?.getCurrentPosition((at) => onChange({ ...stop, lat: at.coords.latitude.toFixed(6), lng: at.coords.longitude.toFixed(6) }), () => window.alert("This device did not give its place."));
  return (
    <fieldset className="rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-sm font-medium text-slate-700">Stop {index + 1}</legend>
      <div className="grid gap-2 sm:grid-cols-6">
        <div className="sm:col-span-3">{field("name", "Name *", { required: true, maxLength: 100 })}</div>
        {field("toCampusAt", "To campus", { type: "time" })}{field("fromCampusAt", "From campus", { type: "time" })}{field("fare", "Own fare", { type: "number", min: 0, step: "0.01" })}
        <div className="sm:col-span-2">{field("lat", "Latitude", { inputMode: "decimal" })}</div><div className="sm:col-span-2">{field("lng", "Longitude", { inputMode: "decimal" })}</div>
        <button type="button" onClick={here} className={`${linkButton} text-left text-sm sm:col-span-2 sm:self-end sm:pb-2`}>Use where I am</button>
      </div>
      <p className="mt-2 flex flex-wrap gap-4 text-sm">
        <button type="button" disabled={index === 0} onClick={() => onMove(-1)} className={`${linkButton} disabled:opacity-40`}>Move up</button><button type="button" disabled={index === count - 1} onClick={() => onMove(1)} className={`${linkButton} disabled:opacity-40`}>Move down</button>
        <button type="button" disabled={count <= 2} onClick={onRemove} className={`${dangerButton} disabled:opacity-40`}>Remove</button>
      </p>
    </fieldset>
  );
}

function RouteForm({ item, onClose, onSaved }) {
  const { data } = useData(loadChoices);
  const [buses, drivers] = data || [[], []];
  const [form, setForm] = useState({ name: item?.name || "", fare: String(item?.fare ?? ""), note: item?.note || "", days: item?.days || [0, 1, 2, 3, 4], busId: item?.busId || "", driverId: item?.driverId || "", helperId: item?.helperId || "", isActive: item?.isActive !== false, stops: item?.stops || [emptyStop, { ...emptyStop, name: "Campus" }] });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const move = (index, by) => { const stops = [...form.stops]; [stops[index], stops[index + by]] = [stops[index + by], stops[index]]; set("stops")(stops); };
  const people = (job) => [{ value: "", label: "None" }, ...(drivers || []).filter((person) => person.isActive && (job === "HELPER" || person.job === "DRIVER")).map((person) => ({ value: person.id, label: person.name }))];
  return (
    <FormModal title={item ? `Change ${item.name}` : "Add a route"} onSubmit={async () => { await transportApi.saveRoute(item?.id, form); onSaved(`${form.name} saved.`); }} onClose={onClose}>
      <TextField id="rt-name" label="Name *" value={form.name} maxLength={100} onChange={set("name")} />
      <TextField id="rt-fare" label="Fare a month (Tk)" type="number" min="0" step="0.01" value={form.fare} onChange={set("fare")} />
      <SelectField id="rt-bus" label="Bus" value={form.busId} onChange={set("busId")} options={[{ value: "", label: "None" }, ...(buses || []).filter((bus) => bus.status !== "RETIRED").map((bus) => ({ value: bus.id, label: `${bus.regNo}${bus.name ? `, ${bus.name}` : ""} (${bus.capacity} seats)` }))]} />
      <SelectField id="rt-driver" label="Driver" value={form.driverId} onChange={set("driverId")} options={people("DRIVER")} />
      <SelectField id="rt-helper" label="Helper" value={form.helperId} onChange={set("helperId")} options={people("HELPER")} />
      <TextField id="rt-note" label="Note for passengers" value={form.note} maxLength={500} onChange={set("note")} />
      <fieldset className="sm:col-span-2"><legend className="text-sm font-medium text-slate-700">Days</legend><div className="mt-1 flex flex-wrap gap-4 text-sm text-slate-700">{DAYS.map((day, index) => <label key={day} className="flex items-center gap-1.5"><input type="checkbox" checked={form.days.includes(index)} onChange={(e) => set("days")(e.target.checked ? [...form.days, index].sort() : form.days.filter((n) => n !== index))} />{day}</label>)}</div></fieldset>
      <div className="space-y-3 sm:col-span-2">
        <p className="text-sm text-slate-600">Stops in the order of the way to campus. A stop without its own fare costs the fare of the route. The place of a stop lets the system say how near the bus is.</p>
        {form.stops.map((stop, index) => <StopRow key={stop.id || index} stop={stop} index={index} count={form.stops.length} onChange={(next) => set("stops")(form.stops.map((old, n) => (n === index ? next : old)))} onMove={(by) => move(index, by)} onRemove={() => set("stops")(form.stops.filter((_, n) => n !== index))} />)}
        <button type="button" onClick={() => set("stops")([...form.stops.slice(0, -1), emptyStop, form.stops[form.stops.length - 1]])} className={secondaryButton}>Add a stop before the last</button>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.isActive} onChange={(e) => set("isActive")(e.target.checked)} /> This route runs</label>
    </FormModal>
  );
}

export default function RoutesPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(transportApi.routes);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  if (isReady && !can("transport.read")) return <NoAccess />;
  return (
    <SystemShell title="Routes" subtitle="Stops, times, fares, and the bus and driver of each route." crumbs={transportCrumbs} actions={can("transport.create") && <button onClick={() => setModal({})} className={primaryButton}>Add a route</button>}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {data && !data.length && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">No route yet. Add buses and drivers first, then a route with its stops.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        {(data || []).map((route) => (
          <section key={route.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
            <div className="flex items-start justify-between gap-3"><div><h2 className="text-base font-bold text-slate-800">{route.name}</h2><p>{route.days.map((day) => DAYS[day]).join(", ")}. {money(route.fare)} a month{route.isActive ? "" : ". Not running"}</p></div>{can("transport.update") && <button onClick={() => setModal({ item: route })} aria-label={`Change ${route.name}`} className={linkButton}>Change</button>}</div>
            <p>{route.bus || "No bus"}. {route.driverName ? `${route.driverName}${route.driverPhone ? `, ${route.driverPhone}` : ""}` : "No driver"}{route.helperName ? `. Helper ${route.helperName}` : ""}</p>
            <p className="font-medium text-slate-800">{route.passes} {route.capacity ? `of ${route.capacity} seats have a pass` : "pass(es)"}</p>
            <div className="overflow-x-auto"><table className="w-full min-w-[320px]"><thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-1 font-medium">Stop</th><th className="font-medium">To campus</th><th className="font-medium">From campus</th><th className="font-medium">Fare</th></tr></thead><tbody>{route.stops.map((stop) => <tr key={stop.id} className="border-b border-slate-50"><td className="py-1">{stop.name}{stop.lat === null && <span className="block text-xs text-slate-500">No place on the map</span>}</td><td>{stop.toCampusAt || "-"}</td><td>{stop.fromCampusAt || "-"}</td><td>{stop.fare === null ? "Same" : money(stop.fare)}</td></tr>)}</tbody></table></div>
          </section>
        ))}
      </div>
      {modal && <RouteForm item={modal.item} onClose={() => setModal(null)} onSaved={(text) => { setModal(null); setNotice(text); reload(); }} />}
    </SystemShell>
  );
}
