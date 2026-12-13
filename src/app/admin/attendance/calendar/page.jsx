"use client";

import { useCallback, useState } from "react";
import { WEEKDAYS, WEEK_ORDER, scheduleApi } from "@/lib/scheduleApi";
import { useMe } from "@/lib/useMe";
import {
  DataTable,
  ErrorBanner,
  NoAccess,
  SystemShell,
  dangerButton,
  filterClass,
  friendlyError,
  inputClass,
  primaryButton,
  secondaryButton,
  useData,
} from "@/components/erp/ui";

const KINDS = { HOLIDAY: "Holiday (no classes)", EXAM: "Exam period", EVENT: "Event" };
const KIND_STYLE = { HOLIDAY: "bg-rose-50 text-rose-700", EXAM: "bg-violet-50 text-violet-700", EVENT: "bg-sky-50 text-sky-700" };
const blank = { startsOn: "", endsOn: "", kind: "HOLIDAY", title: "", note: "" };
const dayCount = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

function WeeklyOff({ current, canEdit, onSaved }) {
  const [chosen, setChosen] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const days = chosen ?? current;
  const toggle = (d) => setChosen(days.includes(d) ? days.filter((x) => x !== d) : [...days, d]);
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await scheduleApi.setWeeklyOff(days);
      setChosen(null);
      onSaved("Weekly off days saved.");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-semibold text-slate-800">Weekly off days</h2>
      <p className="text-xs text-slate-500">No class is expected on these days; attendance calendars show them as off. At most three days.</p>
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      <div className="flex flex-wrap gap-3">
        {WEEK_ORDER.map((d) => (
          <label key={d} className="flex items-center gap-1 text-sm text-slate-700">
            <input type="checkbox" checked={days.includes(d)} disabled={!canEdit} onChange={() => toggle(d)} />
            {WEEKDAYS[d]}
          </label>
        ))}
      </div>
      {canEdit && chosen !== null && (
        <div className="flex gap-2">
          <button onClick={save} disabled={saving || days.length === 0} className={`${primaryButton} disabled:opacity-50`}>{saving ? "Saving..." : "Save off days"}</button>
          <button onClick={() => setChosen(null)} className={secondaryButton}>Cancel</button>
        </div>
      )}
    </section>
  );
}

function DayForm({ initial, onDone, onCancel }) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const body = { startsOn: form.startsOn, endsOn: form.endsOn || form.startsOn, kind: form.kind, title: form.title, note: form.note };
      if (initial.id) await scheduleApi.updateDay(initial.id, body);
      else await scheduleApi.addDay(body);
      onDone(initial.id ? "Entry updated." : "Entry added.");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/40 p-4">
      <h2 className="font-semibold text-slate-800">{initial.id ? "Edit entry" : "Add a holiday, exam or event"}</h2>
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm text-slate-700">Kind
          <select value={form.kind} onChange={set("kind")} className={inputClass}>
            {Object.entries(KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-700">Title<input required maxLength={200} value={form.title} onChange={set("title")} placeholder="e.g. Victory Day" className={inputClass} /></label>
        <label className="text-sm text-slate-700">From<input required type="date" value={form.startsOn} onChange={set("startsOn")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">To (blank = one day)<input type="date" value={form.endsOn} min={form.startsOn || undefined} onChange={set("endsOn")} className={inputClass} /></label>
      </div>
      <label className="block text-sm text-slate-700">Note<input maxLength={1000} value={form.note} onChange={set("note")} className={inputClass} /></label>
      <div className="flex gap-2">
        <button type="submit" disabled={saving} className={`${primaryButton} disabled:opacity-50`}>{saving ? "Saving..." : "Save"}</button>
        <button type="button" onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </form>
  );
}

export default function AcademicCalendarPage() {
  const { can, isReady } = useMe();
  const [year, setYear] = useState(() => new Date().getFullYear());
  const load = useCallback(() => scheduleApi.calendar(`${year}-01-01`, `${year}-12-31`), [year]);
  const { data, error, reload } = useData(load);
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const canEdit = can("attendance.manage_calendar");
  if (isReady && !canEdit && !can("attendance.read") && !can("classroom.read")) return <NoAccess />;

  const done = (message) => {
    setForm(null);
    setNotice(message);
    reload();
  };
  const remove = async (day) => {
    if (!window.confirm(`Remove "${day.title}"?`)) return;
    setActionError("");
    try {
      await scheduleApi.removeDay(day.id);
      done("Entry removed.");
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const days = data?.days || [];
  const holidays = days.filter((d) => d.kind === "HOLIDAY").reduce((sum, d) => sum + dayCount(d.startsOn, d.endsOn), 0);

  return (
    <SystemShell
      title="Academic calendar"
      subtitle="Holidays, exam periods and events of the institution, with the weekly off days. Guardians and students see them in the attendance calendar; holidays are never counted as absence."
      crumbs={[{ href: "/admin/attendance/features", label: "Attendance" }]}
      actions={canEdit && !form && <button onClick={() => setForm({ ...blank })} className={primaryButton}>Add entry</button>}
    >
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {data && <WeeklyOff key={data.weeklyOff.join(",")} current={data.weeklyOff} canEdit={canEdit} onSaved={done} />}
      {form && <DayForm initial={form} onDone={done} onCancel={() => setForm(null)} />}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-800">{year}: {days.length} entr{days.length === 1 ? "y" : "ies"} · {holidays} holiday day(s)</h2>
          <label className="flex items-center gap-2 text-sm text-slate-700">Year
            <select value={year} onChange={(e) => setYear(Number(e.target.value))} className={filterClass}>
              {[-1, 0, 1].map((n) => { const y = new Date().getFullYear() + n; return <option key={y} value={y}>{y}</option>; })}
            </select>
          </label>
        </div>
        <DataTable columns={["Dates", "Kind", "Title", "Note", ...(canEdit ? [""] : [])]} hasRows={days.length > 0} emptyMessage="Nothing on the calendar this year yet.">
          {days.map((day) => (
            <tr key={day.id} className="border-b border-slate-100 align-top">
              <td className="whitespace-nowrap px-3 py-2 text-slate-700">{day.startsOn}{day.endsOn !== day.startsOn && <> to {day.endsOn} <span className="text-xs text-slate-500">({dayCount(day.startsOn, day.endsOn)} days)</span></>}</td>
              <td className="px-3 py-2"><span className={`rounded px-2 py-0.5 text-xs font-medium ${KIND_STYLE[day.kind]}`}>{KINDS[day.kind].split(" (")[0]}</span></td>
              <td className="px-3 py-2 font-medium text-slate-800">{day.title}</td>
              <td className="px-3 py-2 text-slate-600">{day.note || "—"}</td>
              {canEdit && (
                <td className="whitespace-nowrap px-3 py-2">
                  <button onClick={() => setForm({ id: day.id, startsOn: day.startsOn, endsOn: day.endsOn, kind: day.kind, title: day.title, note: day.note || "" })} className={`${secondaryButton} mr-2`}>Edit</button>
                  <button onClick={() => remove(day)} className={dangerButton}>Remove</button>
                </td>
              )}
            </tr>
          ))}
        </DataTable>
      </section>
    </SystemShell>
  );
}
