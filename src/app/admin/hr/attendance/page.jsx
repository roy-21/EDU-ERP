"use client";

import { useCallback, useState } from "react";
import { hrApi } from "@/lib/operationsApi";
import { saveCsv } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { todayLocal } from "@/components/erp/ExamParts";
import { MARK, MonthGrid, hrCrumbs } from "@/components/erp/HrParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, TextField, ViewModal, filterClass, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const keyOf = (person) => `${person.personType}:${person.personId}`;

function SettingsForm({ onClose, onSaved }) {
  const { data } = useData(hrApi.attendanceSettings);
  const [change, setChange] = useState({});
  if (!data) return null;
  const form = { ...data, ...change };
  const set = (key) => (value) => setChange((previous) => ({ ...previous, [key]: value }));
  const tick = (key, label, hint) => <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" className="mt-0.5" checked={form[key]} onChange={(e) => set(key)(e.target.checked)} /><span>{label}<span className="block text-xs text-slate-500">{hint}</span></span></label>;
  return (
    <FormModal title="Working hours and rules" onSubmit={async () => { await hrApi.saveAttendanceSettings({ ...form, graceMinutes: Number(form.graceMinutes) }); onSaved(); }} onClose={onClose}>
      <TextField id="wk-start" label="Work starts" type="time" value={form.startsAt} onChange={set("startsAt")} />
      <TextField id="wk-end" label="Work ends" type="time" value={form.endsAt} onChange={set("endsAt")} />
      <TextField id="wk-grace" label="Minutes before it counts as late" type="number" min="0" max="240" value={String(form.graceMinutes)} onChange={set("graceMinutes")} />
      {tick("selfSignIn", "People may sign in and out themselves", "From their own HR page. The office can still correct every day.")}
      {form.selfSignIn && <TextField id="wk-ips" label={`Only from these internet addresses (yours now: ${data.yourAddress}). Empty: from anywhere`} value={form.officeIps} maxLength={500} onChange={set("officeIps")} wide />}
      {tick("deductAbsence", "Cut absent days from the pay", "One day of basic pay for each absent day, half for a half day. Days not taken are not cut.")}
    </FormModal>
  );
}

function DayRegister({ day, canEdit }) {
  const load = useCallback(() => hrApi.attendanceDay(day), [day]);
  const { data, error, isLoading, reload } = useData(load);
  const [changes, setChanges] = useState({});
  const [state, setState] = useState({ text: "", bad: false });
  const people = data?.people || [];
  const rowOf = (person) => changes[keyOf(person)] || { status: person.record?.status || "", inAt: person.record?.inAt || "", outAt: person.record?.outAt || "", note: person.record?.note || "" };
  const change = (person, values) => setChanges((previous) => ({ ...previous, [keyOf(person)]: { ...rowOf(person), ...values } }));
  const count = Object.keys(changes).length;
  const save = async () => {
    try {
      await hrApi.saveAttendanceDay(day, people.filter((person) => changes[keyOf(person)]).map((person) => ({ personType: person.personType, personId: person.personId, ...changes[keyOf(person)] })));
      setChanges({});
      setState({ text: `Attendance of ${day} saved.`, bad: false });
      reload();
    } catch (err) {
      setState({ text: friendlyError(err), bad: true });
    }
  };
  return (
    <>
      <ErrorBanner message={error} />
      {state.text && <p role="status" className={`rounded-lg p-3 text-sm ${state.bad ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>{state.text}</p>}
      {data?.closed && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">This day is closed: {data.closed}. Marks are only for people who worked.</p>}
      {canEdit && people.length > 0 && <div className="flex flex-wrap gap-2"><button onClick={() => people.filter((person) => !person.leave && !rowOf(person).status).forEach((person) => change(person, { status: "PRESENT" }))} className={secondaryButton}>Mark the rest present</button><button onClick={save} disabled={!count} className={`${primaryButton} disabled:opacity-50`}>{count ? `Save ${count} change(s)` : "Nothing to save"}</button></div>}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Employee", "Attendance", "In", "Out", "Note"]} isLoading={isLoading} hasRows={people.length > 0} emptyMessage="No employee worked here on this day." minWidth="min-w-[860px]">
          {people.map((person) => {
            const row = rowOf(person), off = !canEdit;
            return (
              <tr key={keyOf(person)} className={`border-b border-slate-100 ${changes[keyOf(person)] ? "bg-blue-50/50" : ""}`}>
                <td className="px-4 py-2"><p className="font-medium text-slate-800">{person.fullName}</p><p className="text-xs text-slate-500">{[person.employeeNo, person.designation, person.department].filter(Boolean).join(", ")}</p>{person.leave && <span className={`rounded-full px-2 py-0.5 text-xs ${MARK.LEAVE[1]}`}>{person.leave}</span>}{person.record?.source === "SELF" && <span className="ml-1 text-xs text-slate-500">signed in alone</span>}</td>
                <td className="px-4 py-2"><select aria-label={`Attendance of ${person.fullName}`} disabled={off} value={row.status} onChange={(e) => change(person, { status: e.target.value })} className={filterClass}><option value="">Not taken</option>{["PRESENT", "LATE", "HALF_DAY", "ABSENT"].map((key) => <option key={key} value={key}>{MARK[key][0]}</option>)}</select></td>
                {["inAt", "outAt"].map((key) => <td key={key} className="px-4 py-2"><input type="time" aria-label={`${key === "inAt" ? "In" : "Out"} of ${person.fullName}`} disabled={off || !row.status || row.status === "ABSENT"} value={row[key] || ""} onChange={(e) => change(person, { [key]: e.target.value })} className={`${filterClass} disabled:opacity-50`} /></td>)}
                <td className="px-4 py-2"><input aria-label={`Note for ${person.fullName}`} disabled={off || !row.status} maxLength={200} value={row.note} onChange={(e) => change(person, { note: e.target.value })} className={`${filterClass} disabled:opacity-50`} /></td>
              </tr>
            );
          })}
        </DataTable>
      </section>
    </>
  );
}

function PersonMonth({ month, person, onClose }) {
  const load = useCallback(() => hrApi.attendanceMonth({ month, personType: person.personType, personId: person.personId }), [month, person]);
  const { data, error } = useData(load);
  return <ViewModal title={`${person.fullName}, ${month}`} onClose={onClose} wide><ErrorBanner message={error} />{data?.people[0] && <MonthGrid month={month} days={data.people[0].days} />}</ViewModal>;
}

const COUNTS = [["present", "Present"], ["late", "Late"], ["halfDay", "Half days"], ["absent", "Absent"], ["leave", "Leave"], ["unmarked", "Not taken"]];
function MonthSheet({ month }) {
  const load = useCallback(() => hrApi.attendanceMonth({ month }), [month]);
  const { data, error, isLoading } = useData(load);
  const [open, setOpen] = useState(null);
  const people = data?.people || [];
  return (
    <>
      <ErrorBanner message={error} />
      {data && <p className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600"><span>{data.workDays} working day(s) up to {data.to}. A day not taken is not counted as absent.</span><button onClick={() => saveCsv(`staff-attendance-${month}.csv`, ["Number", "Name", "Department", ...COUNTS.map(([, label]) => label), "Attendance %"], people.map((person) => [person.employeeNo, person.fullName, person.department, ...COUNTS.map(([key]) => person[key]), person.percent ?? ""]))} className={linkButton}>Save as a spreadsheet</button></p>}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Employee", ...COUNTS.map(([, label]) => label), "Attendance", "Actions"]} isLoading={isLoading} hasRows={people.length > 0} emptyMessage="No employee yet." minWidth="min-w-[860px]">
          {people.map((person) => (
            <tr key={keyOf(person)} className="border-b border-slate-100">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{person.fullName}</p><p className="text-xs text-slate-500">{person.employeeNo}</p></td>
              {COUNTS.map(([key]) => <td key={key} className={`px-4 py-3 ${key === "absent" && person[key] ? "font-medium text-red-700" : "text-slate-700"}`}>{person[key]}</td>)}
              <td className="px-4 py-3 text-slate-800">{person.percent === null ? "-" : `${person.percent}%`}</td>
              <td className="px-4 py-3"><button onClick={() => setOpen(person)} aria-label={`Days of ${person.fullName}`} className={linkButton}>Days</button></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {open && <PersonMonth month={month} person={open} onClose={() => setOpen(null)} />}
    </>
  );
}

export default function StaffAttendancePage() {
  const { can, isReady } = useMe();
  const [tab, setTab] = useState("day");
  const [day, setDay] = useState(todayLocal());
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const [settings, setSettings] = useState(false);
  const [version, setVersion] = useState(0);
  if (isReady && !can("hr.read")) return <NoAccess />;
  return (
    <SystemShell title="Staff attendance" subtitle="Who came, who was late, and who was on leave. Holidays come from the calendar." crumbs={hrCrumbs} actions={can("hr.approve") && <button onClick={() => setSettings(true)} className={secondaryButton}>Working hours and rules</button>}>
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" className="flex gap-2">{[["day", "One day"], ["month", "Whole month"]].map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={tab === key ? primaryButton : secondaryButton}>{label}</button>)}</div>
        {tab === "day" ? <input type="date" aria-label="Day" max={todayLocal()} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className={filterClass} /> : <input type="month" aria-label="Month" max={todayLocal().slice(0, 7)} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className={filterClass} />}
      </div>
      {tab === "day" ? <DayRegister key={`${day}-${version}`} day={day} canEdit={can("hr.update")} /> : <MonthSheet key={month} month={month} />}
      {settings && <SettingsForm onClose={() => setSettings(false)} onSaved={() => { setSettings(false); setVersion((n) => n + 1); }} />}
    </SystemShell>
  );
}
