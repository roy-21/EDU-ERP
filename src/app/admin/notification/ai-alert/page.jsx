"use client";

import { useState } from "react";
import { notifyApi } from "@/lib/notifyApi";
import { useMe } from "@/lib/useMe";
import { CHANNEL, notifyCrumbs } from "@/components/erp/NotifyParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const TELL = { TEACHER: "Class teacher", OFFICE: "Office", GUARDIAN: "Guardians" };

function Rule({ rule, canChange, onSaved }) {
  const [form, setForm] = useState({ isOn: rule.isOn, threshold: String(rule.threshold), tell: rule.tell, channels: rule.channels, quietDays: String(rule.quietDays) });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = (key, value) => setForm((previous) => ({ ...previous, [key]: previous[key].includes(value) ? previous[key].filter((item) => item !== value) : [...previous[key], value] }));
  const save = async () => {
    setBusy(true);
    setProblem("");
    try { onSaved(await notifyApi.saveAlert(rule.kind, { ...form, threshold: Number(form.threshold), quietDays: Number(form.quietDays) }), `"${rule.label}" saved.`); } catch (err) { setProblem(friendlyError(err)); }
    setBusy(false);
  };
  return (
    <section aria-label={rule.label} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-700">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-800">{rule.label}</h2><label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={form.isOn} disabled={!canChange || !rule.hasModule} onChange={(e) => setForm({ ...form, isOn: e.target.checked })} />{form.isOn ? "On" : "Off"}</label></div>
      {!rule.hasModule && <p className="text-amber-800">Your institution does not use the module this needs.</p>}
      <fieldset disabled={!canChange} className="space-y-4">
        <label className="flex flex-wrap items-center gap-2">{rule.about}{rule.max > 0 && <><input aria-label={`Limit for ${rule.label}`} type="number" min={rule.min} max={rule.max} value={form.threshold} onChange={(e) => setForm({ ...form, threshold: e.target.value })} className={`${inputClass} !mt-0 !w-24`} />{rule.unit}</>}</label>
        <div className="grid gap-4 sm:grid-cols-2">
          <div role="group" aria-label={`Who is told about ${rule.label}`}><p className="font-medium">Who is told</p><div className="mt-1 space-y-1">{rule.canTell.map((key) => <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={form.tell.includes(key)} onChange={() => toggle("tell", key)} />{TELL[key]}</label>)}</div></div>
          <div role="group" aria-label={`Channels for ${rule.label}`}><p className="font-medium">How</p><div className="mt-1 space-y-1">{Object.entries(CHANNEL).map(([key, meta]) => <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={form.channels.includes(key)} onChange={() => toggle("channels", key)} />{meta.label}</label>)}</div></div>
        </div>
        <label className="flex flex-wrap items-center gap-2">The same student is not reported again for<input aria-label={`Quiet days for ${rule.label}`} type="number" min={1} max={90} value={form.quietDays} onChange={(e) => setForm({ ...form, quietDays: e.target.value })} className={`${inputClass} !mt-0 !w-20`} />days</label>
      </fieldset>
      <ErrorBanner message={problem || rule.problem} />
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-slate-500">{rule.lastRunOn ? `Last looked on ${rule.lastRunOn}${rule.lastFound !== null ? `: ${rule.lastFound} found` : ""}` : "Has not looked yet"}</span>{canChange && <button onClick={save} disabled={busy} aria-label={`Save ${rule.label}`} className={primaryButton}>{busy ? "Saving…" : "Save"}</button>}</div>
    </section>
  );
}

export default function AlertPage() {
  const { can, isReady } = useMe();
  const { data: loaded, error } = useData(notifyApi.alerts);
  const [fresh, setFresh] = useState(null);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  if (isReady && !can("notification.read")) return <NoAccess />;
  const data = fresh || loaded, canChange = can("notification.update");
  const look = async () => {
    setBusy(true);
    setProblem("");
    setMessage("");
    try { const result = await notifyApi.runAlerts(); setFresh(result); setMessage(result.found ? `${result.found} found. The messages are on their way.` : "Nobody new was found."); } catch (err) { setProblem(friendlyError(err)); }
    setBusy(false);
  };
  return (
    <SystemShell title="Automatic Alerts" subtitle="Every morning from 8, the system looks at each student and tells the right people. Teachers and the office get one list; guardians hear only about their own child." crumbs={notifyCrumbs} actions={canChange && data?.rules.some((rule) => rule.isOn) ? <button onClick={look} disabled={busy} className={secondaryButton}>{busy ? "Looking…" : "Look now"}</button> : null}>
      <ErrorBanner message={error || problem} />
      {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-900">{message}</p>}
      <div className="grid gap-4 lg:grid-cols-2">{data?.rules.map((rule) => <Rule key={rule.kind} rule={rule} canChange={canChange} onSaved={(result, text) => { setFresh(result); setMessage(text); }} />)}</div>
      <p className="text-sm text-slate-600">The early-warning score is worked out from stated rules and can be wrong about a child, so it is told to staff only.</p>
      <section className="rounded-xl border border-slate-200 bg-white"><h2 className="p-5 pb-3 font-semibold text-slate-800">What was found</h2>
        <DataTable columns={["Student", "Alert", "Why", "When"]} isLoading={!data && !error} emptyMessage="Nothing yet." hasRows={Boolean(data?.log.length)} minWidth="min-w-[600px]">{data?.log.map((row, index) => <tr key={index} className="border-b border-slate-100"><td className="px-4 py-3">{row.name} <span className="text-slate-500">{row.studentNo}</span></td><td className="px-4 py-3 text-slate-600">{row.label}</td><td className="px-4 py-3 text-slate-600">{row.detail}</td><td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(row.at)}</td></tr>)}</DataTable>
      </section>
    </SystemShell>
  );
}
