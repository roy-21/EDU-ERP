"use client";

import { dayLabel } from "@/components/erp/ExamParts";
import { DataTable, StatGrid } from "@/components/erp/ui";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const LOAD = { OVER: ["▲ Over the limit", "bg-red-50 text-red-800"], FINE: ["✓ Within the limit", "bg-emerald-50 text-emerald-800"], FREE: ["No classes now", "bg-slate-100 text-slate-700"] };
export const LoadState = ({ state }) => <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${LOAD[state][1]}`}>{LOAD[state][0]}</span>;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// One teacher's work this session: numbers, the week, classes, papers to mark, exam duty and leave.
export function TeacherLoad({ data }) {
  const { teacher, limits } = data;
  const days = DAYS.map((label, index) => ({ label, index, slots: data.slots.filter((slot) => slot.weekday === index) })).filter((day) => day.slots.length || !data.weeklyOff.includes(day.index));
  return (
    <div className="space-y-5">
      <StatGrid stats={[
        { label: `Hours a week (limit ${limits.maxHours})`, value: teacher.hasRoutine ? teacher.hours : "—", color: teacher.hours > limits.maxHours ? "text-red-700" : "" },
        { label: `Credits (limit ${limits.maxCredits})`, value: teacher.credits, color: teacher.credits > limits.maxCredits ? "text-red-700" : "" },
        { label: "Classes", value: teacher.classes }, { label: "Students", value: teacher.students }, { label: "Papers to mark", value: teacher.papersWaiting, color: teacher.papersWaiting ? "text-amber-800" : "" },
      ]} />
      <section>
        <h3 className="font-semibold text-slate-800">The week</h3>
        {data.slots.length ? (
          <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {days.map((day) => (
              <li key={day.label} className="rounded-lg border border-slate-200 p-3 text-sm">
                <p className="font-medium text-slate-800">{day.label}</p>
                {day.slots.length ? day.slots.map((slot) => <p key={slot.startsAt} className="mt-1 text-slate-700">{slot.startsAt}–{slot.endsAt} <b className="font-medium">{slot.course}</b><span className="block text-xs text-slate-500">{slot.section}{slot.room ? `, room ${slot.room}` : ""}</span></p>) : <p className="mt-1 text-slate-500">Free</p>}
              </li>
            ))}
          </ul>
        ) : <p className="mt-1 text-sm text-slate-500">No class routine is set, so the hours cannot be counted.</p>}
      </section>
      <section>
        <h3 className="font-semibold text-slate-800">Classes this session</h3>
        <DataTable columns={["Course", "Section", "Credits", "Students", "Classes held"]} hasRows={data.classes.length > 0} emptyMessage="No classes this session." minWidth="min-w-[560px]">
          {data.classes.map((row) => <tr key={row.id} className="border-b border-slate-100"><td className="px-4 py-2 font-medium text-slate-800">{row.course}</td><td className="px-4 py-2 text-slate-600">{row.section}</td><td className="px-4 py-2">{row.credits}</td><td className="px-4 py-2">{row.students}</td><td className="px-4 py-2">{row.held}{row.isPublished ? ", results published" : ""}</td></tr>)}
        </DataTable>
      </section>
      <div className="grid gap-5 sm:grid-cols-3 sm:gap-4">
        <section className="text-sm">
          <h3 className="font-semibold text-slate-800">Papers to mark</h3>
          <ul className="mt-2 space-y-2 text-slate-700">{data.papers.length ? data.papers.map((row) => <li key={row.id}>{row.exam}, {row.course}<span className="block text-xs text-slate-500">{row.section}. Held {plural(row.days, "day")} ago; {row.missing ? `${plural(row.missing, "mark")} to enter` : "marks in, not locked yet"}.</span></li>) : <li className="text-slate-500">Nothing waits.</li>}</ul>
        </section>
        <section className="text-sm">
          <h3 className="font-semibold text-slate-800">Exam duty to come</h3>
          <ul className="mt-2 space-y-2 text-slate-700">{data.duties.length ? data.duties.map((row) => <li key={`${row.on}-${row.startsAt}`}>{dayLabel(row.on)}, {row.startsAt}<span className="block text-xs text-slate-500">{row.exam}, room {row.room}</span></li>) : <li className="text-slate-500">None.</li>}</ul>
        </section>
        <section className="text-sm">
          <h3 className="font-semibold text-slate-800">Approved leave</h3>
          <ul className="mt-2 space-y-2 text-slate-700">{data.leave.length ? data.leave.map((row) => <li key={row.from}>{dayLabel(row.from)}{row.to === row.from ? "" : ` to ${dayLabel(row.to)}`}</li>) : <li className="text-slate-500">None.</li>}</ul>
        </section>
      </div>
    </div>
  );
}

// Each question's average, and how many chose 1 to 5. `beside` is the average of all classes.
export function Ratings({ ratings, beside }) {
  return (
    <ul className="space-y-4">
      {ratings.map((row) => {
        const all = row.counts.reduce((a, b) => a + b, 0) || 1, other = beside?.find((item) => item.id === row.id)?.average;
        return (
          <li key={row.id} className="text-sm">
            <p className="flex flex-wrap justify-between gap-2"><span className="text-slate-800">{row.text}</span><span className="whitespace-nowrap font-medium text-slate-900">{row.average} of 5{other ? <span className="font-normal text-slate-500"> (all classes {other})</span> : null}</span></p>
            <div className="mt-1 flex gap-1">
              {row.counts.map((count, index) => (
                <span key={index} title={`${index + 1}: ${count} of ${all}`} className="min-w-0 flex-1 text-center text-xs text-slate-600">
                  <span className="relative block h-2 rounded-full bg-slate-100"><span className="absolute inset-y-0 left-0 rounded-full bg-blue-600" style={{ width: `${(count / all) * 100}%` }} /></span>
                  {index + 1}: {count}
                </span>
              ))}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
