"use client";

import { useCallback, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { structureApi } from "@/lib/academicsApi";
import { notifyApi } from "@/lib/notifyApi";
import { useMe } from "@/lib/useMe";
import { CHANNEL, notifyCrumbs } from "@/components/erp/NotifyParts";
import { todayLocal } from "@/components/erp/ExamParts";
import { ErrorBanner, NoAccess, SystemShell, friendlyError, inputClass, primaryButton, useData } from "@/components/erp/ui";

const WHO = [["STUDENTS", "Students"], ["GUARDIANS", "Guardians"], ["TEACHERS", "Teachers"], ["STAFF", "Office staff"]];
const none = () => [];
const loadPlaces = () => Promise.all(["departments", "programs", "sections"].map((kind) => structureApi.list(kind).catch(none)));
const inAnHour = () => { const at = new Date(Date.now() + 3_600_000 - new Date().getTimezoneOffset() * 60_000); return at.toISOString().slice(0, 16); };

export default function Compose() {
  const params = useSearchParams(), router = useRouter();
  const { can, isReady } = useMe();
  const { data: places } = useData(loadPlaces);
  const [form, setForm] = useState(() => ({ title: "", body: "", link: "", groups: [], place: "", channels: CHANNEL[params.get("channel")] ? [params.get("channel")] : ["APP"], when: params.get("when") === "later" ? "later" : "now", sendAt: inAnHour(), repeat: "NONE", repeatUntil: "" }));
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [kind, id] = form.place.split(":");
  const audienceText = JSON.stringify({ groups: form.groups, place: id ? { kind, id } : null });
  const load = useCallback(() => { const audience = JSON.parse(audienceText); return audience.groups.length ? notifyApi.preview(audience) : Promise.resolve(null); }, [audienceText]);
  const { data: reach, error: reachError } = useData(load);
  if (isReady && !can("notification.create")) return <NoAccess />;
  const set = (key) => (e) => { const value = e.target.value; setForm((previous) => ({ ...previous, [key]: value })); };
  const toggle = (key, value) => setForm((previous) => ({ ...previous, [key]: previous[key].includes(value) ? previous[key].filter((item) => item !== value) : [...previous[key], value], ...(value === "STAFF" ? { place: "" } : {}) }));
  const known = form.groups.length ? reach : null;
  const can_send = form.title.trim() && form.body.trim() && form.groups.length && form.channels.length && known?.people;
  const send = async () => {
    const ways = form.channels.map((key) => CHANNEL[key].label).join(", "), later = form.when === "later";
    if (!window.confirm(`${later ? "Plan" : "Send"} "${form.title}" for ${known?.people} people (${known?.label}) by ${ways}?`)) return;
    setBusy(true);
    setProblem("");
    try {
      await notifyApi.send({ title: form.title, body: form.body, link: form.link, channels: form.channels, audience: JSON.parse(audienceText), ...(later ? { sendAt: new Date(form.sendAt).toISOString(), repeat: form.repeat, repeatUntil: form.repeat === "NONE" ? undefined : form.repeatUntil } : {}) });
      router.push(later ? "/admin/notification/scheduled" : "/admin/notification");
    } catch (err) { setProblem(friendlyError(err)); setBusy(false); }
  };
  const label = "block text-sm font-medium text-slate-700";
  return (
    <SystemShell title="Write a Message" subtitle="You see how many people it reaches before it goes." crumbs={notifyCrumbs}>
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section className="min-w-0 space-y-5 rounded-xl border border-slate-200 bg-white p-5">
          <fieldset><legend className="text-sm font-medium text-slate-700">Who gets it *</legend><div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">{WHO.map(([key, text]) => <label key={key} className="flex items-center gap-2"><input type="checkbox" checked={form.groups.includes(key)} onChange={() => toggle("groups", key)} />{text}</label>)}</div></fieldset>
          <label className={label}>Where<select id="nt-place" value={form.place} disabled={form.groups.includes("STAFF")} onChange={set("place")} className={inputClass}><option value="">The whole institution</option>
            <optgroup label="Department">{places?.[0].map((item) => <option key={item.id} value={`DEPARTMENT:${item.id}`}>{item.name}</option>)}</optgroup><optgroup label="Program">{places?.[1].map((item) => <option key={item.id} value={`PROGRAM:${item.id}`}>{item.name}</option>)}</optgroup><optgroup label="Section">{places?.[2].map((item) => <option key={item.id} value={`SECTION:${item.id}`}>{item.label}</option>)}</optgroup></select></label>
          <label className={label}>Title *<input id="nt-title" value={form.title} maxLength={150} onChange={set("title")} className={inputClass} /></label>
          <label className={label}>Message *<textarea id="nt-body" rows={6} value={form.body} maxLength={4000} onChange={set("body")} className={inputClass} /></label>
          {form.channels.includes("SMS") && form.title.length + form.body.length > 296 && <p className="text-sm text-amber-800">An SMS holds only the first 300 letters of the title and message together.</p>}
          <label className={label}>Page to open, if any<input id="nt-link" value={form.link} maxLength={300} placeholder="/portal" onChange={set("link")} className={inputClass} /></label>
          <fieldset><legend className="text-sm font-medium text-slate-700">When</legend><div className="mt-2 flex gap-5 text-sm text-slate-700">{[["now", "Now"], ["later", "Later"]].map(([key, text]) => <label key={key} className="flex items-center gap-2"><input type="radio" name="when" checked={form.when === key} onChange={() => setForm({ ...form, when: key })} />{text}</label>)}</div></fieldset>
          {form.when === "later" && <div className="grid gap-4 sm:grid-cols-3">
            <label className={label}>First time<input id="nt-at" type="datetime-local" value={form.sendAt} onChange={set("sendAt")} className={inputClass} /></label>
            <label className={label}>Again<select id="nt-repeat" value={form.repeat} onChange={set("repeat")} className={inputClass}><option value="NONE">Only once</option><option value="DAILY">Every day</option><option value="WEEKLY">Every week</option><option value="MONTHLY">Every month</option></select></label>
            {form.repeat !== "NONE" && <label className={label}>Last day<input id="nt-until" type="date" min={todayLocal()} value={form.repeatUntil} onChange={set("repeatUntil")} className={inputClass} /></label>}
          </div>}
        </section>
        <aside className="h-fit space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <fieldset><legend className="text-sm font-semibold text-slate-800">How it goes</legend>
            <ul className="mt-3 space-y-3 text-sm">{Object.entries(CHANNEL).map(([key, meta]) => { const item = known?.channels.find((entry) => entry.channel === key); const off = item && !item.isReady; return <li key={key}><label className={`flex items-start gap-2 ${off ? "text-slate-500" : "text-slate-800"}`}><input type="checkbox" className="mt-1" checked={form.channels.includes(key) && !off} disabled={off} onChange={() => toggle("channels", key)} /><span>{meta.label}<span className="block text-xs text-slate-500">{off ? "Not set up" : item ? `Reaches ${item.reached} of ${known.people}` : ""}</span></span></label></li>; })}</ul>
          </fieldset>
          <p role="status" className="text-sm text-slate-700">{!form.groups.length ? "Choose who gets it." : known ? `${known.people} ${known.people === 1 ? "person" : "people"}: ${known.label}` : "Counting…"}</p>
          <ErrorBanner message={problem || (form.groups.length ? reachError : "")} />
          <button onClick={send} disabled={!can_send || busy} className={`${primaryButton} w-full disabled:opacity-50`}>{busy ? "Working…" : form.when === "later" ? "Plan it" : "Send"}</button>
        </aside>
      </div>
    </SystemShell>
  );
}
