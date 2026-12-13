"use client";

import { useCallback, useState } from "react";
import { structureApi } from "@/lib/academicsApi";
import { WEEKDAYS, WEEK_ORDER, scheduleApi } from "@/lib/scheduleApi";
import { useMe } from "@/lib/useMe";
import {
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

const loadSections = () => structureApi.list("sections");
const short = (time) => String(time || "").slice(0, 5);
let nextKey = 0;
const toRow = (slot) => ({ key: slot.id || `new-${(nextKey += 1)}`, weekday: slot.weekday, startsAt: short(slot.startsAt), endsAt: short(slot.endsAt), classId: slot.classId || "", label: slot.label || "", room: slot.room || "" });

function Editor({ sectionId, canEdit }) {
  const load = useCallback(() => scheduleApi.routine(sectionId), [sectionId]);
  const { data, error, reload } = useData(load);
  const [rows, setRows] = useState(null);
  const [saveError, setSaveError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading routine...</p>;

  const editing = rows !== null;
  const list = editing ? rows : data.slots.map(toRow);
  const off = data.weeklyOff || [];
  const classOf = (id) => data.classes.find((k) => k.id === id);
  const change = (key, patch) => setRows(list.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const add = (weekday) => {
    const lastOfDay = list.filter((row) => row.weekday === weekday).sort((a, b) => a.startsAt.localeCompare(b.startsAt)).pop();
    const startsAt = lastOfDay?.endsAt || "09:00";
    const [h, m] = startsAt.split(":").map(Number);
    const end = h * 60 + m + 45;
    const endsAt = `${String(Math.floor(end / 60) % 24).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
    setRows([...list, toRow({ weekday, startsAt, endsAt })]);
  };
  const copyDay = (from, to) => setRows([...list.filter((row) => row.weekday !== to), ...list.filter((row) => row.weekday === from).map((row) => toRow({ ...row, id: null, weekday: to }))]);
  const save = async () => {
    setSaving(true);
    setSaveError("");
    setNotice("");
    try {
      await scheduleApi.saveRoutine(sectionId, list.map((row) => ({ weekday: row.weekday, startsAt: row.startsAt, endsAt: row.endsAt, classId: row.classId || null, label: row.label, room: row.room })));
      setRows(null);
      setNotice("Routine saved. Teachers, students and guardians see it now.");
      reload();
    } catch (err) {
      setSaveError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-800">{data.section.name}</h2>
          <p className="text-xs text-slate-500">{data.section.session} · {data.classes.length} class(es) · weekly off: {off.map((d) => WEEKDAYS[d]).join(", ") || "none"}</p>
        </div>
        {canEdit && (
          <div className="flex gap-2">
            {editing && <button onClick={() => { setRows(null); setSaveError(""); }} className={secondaryButton}>Discard changes</button>}
            <button onClick={save} disabled={!editing || saving} className={`${primaryButton} disabled:opacity-50`}>{saving ? "Saving..." : "Save routine"}</button>
          </div>
        )}
      </div>
      <ErrorBanner message={saveError} onDismiss={() => setSaveError("")} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {data.classes.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This section has no classes yet. Add classes (course + teacher) first; you can still add breaks or assembly by label.</p>}

      <div className="space-y-3">
        {WEEK_ORDER.map((weekday) => {
          const dayRows = list.filter((row) => row.weekday === weekday).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
          const isOff = off.includes(weekday);
          if (isOff && dayRows.length === 0 && !canEdit) return null;
          return (
            <section key={weekday} className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-slate-800">{WEEKDAYS[weekday]}{isOff && <span className="ml-2 text-xs font-normal text-slate-500">weekly off</span>}</h3>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select aria-label={`Copy another day to ${WEEKDAYS[weekday]}`} value="" onChange={(e) => e.target.value !== "" && copyDay(Number(e.target.value), weekday)} className={filterClass}>
                      <option value="">Copy from...</option>
                      {WEEK_ORDER.filter((d) => d !== weekday && list.some((row) => row.weekday === d)).map((d) => <option key={d} value={d}>{WEEKDAYS[d]}</option>)}
                    </select>
                    <button onClick={() => add(weekday)} className={secondaryButton}>Add period</button>
                  </div>
                )}
              </div>
              {dayRows.length === 0 ? <p className="text-sm text-slate-400">No periods.</p> : (
                <div className="space-y-2">
                  {dayRows.map((row) => {
                    const klass = classOf(row.classId);
                    if (!canEdit) {
                      return (
                        <div key={row.key} className="flex flex-wrap gap-x-4 text-sm text-slate-700">
                          <span className="font-mono">{row.startsAt}–{row.endsAt}</span>
                          <span className="font-medium">{klass ? `${klass.courseCode} · ${klass.courseTitle}` : row.label}</span>
                          {klass?.teacherName && <span className="text-slate-500">{klass.teacherName}</span>}
                          {row.room && <span className="text-slate-500">Room {row.room}</span>}
                        </div>
                      );
                    }
                    return (
                      <div key={row.key} className="grid grid-cols-2 gap-2 sm:grid-cols-[6rem_6rem_1fr_1fr_7rem_auto] sm:items-center">
                        <input type="time" aria-label="Starts" value={row.startsAt} onChange={(e) => change(row.key, { startsAt: e.target.value })} className={inputClass} />
                        <input type="time" aria-label="Ends" value={row.endsAt} onChange={(e) => change(row.key, { endsAt: e.target.value })} className={inputClass} />
                        <select aria-label="Class" value={row.classId} onChange={(e) => change(row.key, { classId: e.target.value })} className={inputClass}>
                          <option value="">No class (break, assembly...)</option>
                          {data.classes.map((k) => <option key={k.id} value={k.id}>{k.courseCode} · {k.courseTitle}{k.teacherName ? ` — ${k.teacherName}` : ""}</option>)}
                        </select>
                        <input aria-label="Label" value={row.label} maxLength={100} onChange={(e) => change(row.key, { label: e.target.value })} placeholder={row.classId ? "Note (optional)" : "e.g. Tiffin break"} className={`${inputClass} ${!row.classId && !row.label.trim() ? "border-amber-400" : ""}`} />
                        <input aria-label="Room" value={row.room} maxLength={50} onChange={(e) => change(row.key, { room: e.target.value })} placeholder="Room" className={inputClass} />
                        <button onClick={() => setRows(list.filter((r) => r.key !== row.key))} className={dangerButton} aria-label="Remove period">Remove</button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default function RoutinePage() {
  const { can, isReady } = useMe();
  const { data: sections, error } = useData(loadSections);
  const [sectionId, setSectionId] = useState("");
  const canEdit = can("classroom.manage_routine");
  if (isReady && !canEdit && !can("classroom.read") && !can("attendance.read")) return <NoAccess />;

  return (
    <SystemShell
      title="Class routine"
      subtitle="The weekly timetable of each section. A teacher cannot be put in two sections at the same time, and periods of one section cannot overlap. Teachers, students and guardians see the saved routine."
      crumbs={[{ href: "/admin/classroom", label: "Classroom" }]}
    >
      <ErrorBanner message={error} />
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-slate-700">Section</span>
        <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={filterClass}>
          <option value="">Choose a section...</option>
          {(sections || []).map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
      {sectionId ? <Editor key={sectionId} sectionId={sectionId} canEdit={canEdit} /> : <p className="text-sm text-slate-500">Choose a section to see or edit its routine.</p>}
    </SystemShell>
  );
}
