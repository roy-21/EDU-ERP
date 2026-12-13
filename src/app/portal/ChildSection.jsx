"use client";

import { useCallback, useState } from "react";
import { portalApi } from "@/lib/identityServices";
import { ErrorBanner, useData } from "@/components/erp/ui";
import GuardianChat from "./GuardianChat";
import { useRealtime } from "@/lib/realtime";

// The child at a glance, for a guardian (or the student about themself): what to work on and what
// is going well, every subject with its teacher and results against the class, attendance day by
// day, and the weekly class routine.

const TABS = [["improve", "Where to improve"], ["subjects", "Subjects & results"], ["attendance", "Attendance calendar"], ["routine", "Class routine"]];
const LEVEL = {
  HIGH: ["Needs attention", "border-red-200 bg-red-50 text-red-800"],
  MEDIUM: ["Watch", "border-amber-200 bg-amber-50 text-amber-900"],
  LOW: ["Note", "border-slate-200 bg-slate-50 text-slate-700"],
};
const DAY_STYLE = {
  PRESENT: ["Present", "bg-green-100 text-green-900 border-green-200"],
  LATE: ["Late", "bg-lime-100 text-lime-900 border-lime-200"],
  PARTIAL: ["Missed some classes", "bg-amber-100 text-amber-900 border-amber-200"],
  ABSENT: ["Absent", "bg-red-100 text-red-900 border-red-200"],
  LEAVE: ["Leave", "bg-sky-100 text-sky-900 border-sky-200"],
  HOLIDAY: ["Holiday", "bg-violet-100 text-violet-900 border-violet-200"],
  OFF: ["Weekly off", "bg-slate-100 text-slate-500 border-slate-200"],
  NO_CLASS: ["No class taken", "bg-white text-slate-500 border-slate-200"],
  UPCOMING: ["Upcoming", "bg-white text-slate-400 border-dashed border-slate-200"],
};
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// Bangladesh weeks start on Saturday.
const ORDER = [6, 0, 1, 2, 3, 4, 5];
const pc = (value) => (value === null || value === undefined ? "—" : `${value}%`);
const thisMonth = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 7);
const shiftMonth = (ym, n) => {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const monthName = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

function Tile({ label, value, tone = "text-slate-900", hint }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`text-xl font-bold ${tone}`}>{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function Improve({ data }) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="space-y-2">
        <h3 className="font-semibold text-slate-800">To work on ({data.improve.length})</h3>
        {data.improve.length === 0 && <p className="rounded-lg bg-green-50 p-3 text-sm text-green-800">Nothing needs attention right now.</p>}
        <ul className="space-y-2">
          {data.improve.map((point, index) => (
            <li key={index} className={`rounded-lg border p-3 text-sm ${LEVEL[point.level][1]}`}>
              <span className="mr-2 text-xs font-semibold uppercase tracking-wide">{LEVEL[point.level][0]}</span>{point.text}
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold text-slate-800">Going well ({data.strengths.length})</h3>
        {data.strengths.length === 0 && <p className="text-sm text-slate-500">Strengths show here as results come in.</p>}
        <ul className="space-y-2">
          {data.strengths.map((point, index) => <li key={index} className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900">{point.text}</li>)}
        </ul>
        <h3 className="pt-2 font-semibold text-slate-800">Skills and achievements</h3>
        {data.skills.length === 0 ? <p className="text-sm text-slate-500">None recorded yet. They can be added under the portfolio.</p> : (
          <div className="flex flex-wrap gap-2">
            {data.skills.map((skill, index) => (
              <span key={index} className={`rounded-full border px-2.5 py-1 text-xs ${skill.verified ? "border-green-300 bg-green-50 text-green-900" : "border-slate-200 bg-white text-slate-700"}`}>
                {skill.title}{skill.level ? ` · ${skill.level.toLowerCase()}` : ""}{skill.verified ? " ✓" : ""}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Subject({ subject, pass }) {
  const a = subject.attendance;
  return (
    <article className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-slate-900">{subject.courseTitle} <span className="text-xs font-normal text-slate-500">{subject.courseCode}</span></h3>
          <p className="text-sm text-slate-600">{subject.teacher ? `${subject.teacher.name}${subject.teacher.designation ? `, ${subject.teacher.designation}` : ""}` : "Teacher not assigned"}</p>
        </div>
        {subject.result && <span className={`rounded-full px-2.5 py-1 text-sm font-semibold ${subject.result.passed ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>Result {subject.result.letter}</span>}
      </div>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <p><span className="block text-xs text-slate-500">Attendance</span><strong className={a.percent !== null && a.percent < 75 ? "text-red-700" : "text-slate-900"}>{pc(a.percent)}</strong> <span className="text-xs text-slate-500">{a.absent} absent{a.late ? `, ${a.late} late` : ""}{a.excused ? `, ${a.excused} on leave` : ""}</span></p>
        <p><span className="block text-xs text-slate-500">Exams (class)</span><strong>{pc(subject.examAverage)}</strong> <span className="text-xs text-slate-500">({pc(subject.classAverage)})</span></p>
        <p><span className="block text-xs text-slate-500">Quizzes</span><strong>{pc(subject.quizAverage)}</strong> <span className="text-xs text-slate-500">{subject.quizzes.length} given</span></p>
        <p><span className="block text-xs text-slate-500">Assignments</span><strong>{pc(subject.assignmentAverage)}</strong> {subject.missingAssignments > 0 && <span className="text-xs font-medium text-red-700">{subject.missingAssignments} missing</span>}</p>
      </div>
      {subject.exams.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-1.5 pr-3 font-medium">Exam / class test</th><th className="pr-3 font-medium">Marks</th><th className="pr-3 font-medium">%</th><th className="pr-3 font-medium">Class average</th><th className="pr-3 font-medium">Highest</th><th className="font-medium">Position</th></tr></thead>
            <tbody>
              {subject.exams.map((exam) => (
                <tr key={exam.name} className="border-b border-slate-100">
                  <td className="py-1.5 pr-3 text-slate-800">{exam.name}</td>
                  <td className="pr-3">{exam.absent ? <span className="text-red-700">Absent</span> : exam.marks === null ? "—" : `${exam.marks} / ${exam.maxMarks}`}</td>
                  <td className={`pr-3 font-semibold ${exam.percent !== null && exam.percent < pass ? "text-red-700" : "text-slate-900"}`}>{pc(exam.percent)}</td>
                  <td className="pr-3 text-slate-600">{pc(exam.classAverage)}</td>
                  <td className="pr-3 text-slate-600">{pc(exam.classBest)}</td>
                  <td className="text-slate-600">{exam.position ? `${exam.position} of ${exam.takers}` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-xs text-slate-500">No exam marks yet. Marks show once the teacher finalises them.</p>}
      {(subject.missingAssignments > 0 || subject.quizzes.some((q) => q.missed)) && (
        <p className="text-xs text-red-700">
          {[...subject.assignments.filter((w) => w.missing).map((w) => `Not handed in: ${w.title}`), ...subject.quizzes.filter((q) => q.missed).map((q) => `Missed quiz: ${q.title}`)].join(" · ")}
        </p>
      )}
      {subject.practice && <p className="text-xs text-slate-500">Practice questions: {subject.practice.attempts} tries, average {pc(subject.practice.average)}.</p>}
    </article>
  );
}

function Calendar({ student }) {
  const [month, setMonth] = useState(thisMonth);
  const [picked, setPicked] = useState(null);
  const load = useCallback(() => portalApi.attendanceCalendar(month, student || undefined), [month, student]);
  const { data, error } = useData(load);
  const lead = data?.days?.length ? ORDER.indexOf(data.days[0].weekday) : 0;
  const open = data?.days?.find((d) => d.date === picked) || null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button onClick={() => { setPicked(null); setMonth((m) => shiftMonth(m, -1)); }} className="rounded border border-slate-300 px-2 py-1 text-sm" aria-label="Previous month">‹</button>
          <h3 className="min-w-[10rem] text-center font-semibold text-slate-800">{monthName(month)}</h3>
          <button onClick={() => { setPicked(null); setMonth((m) => shiftMonth(m, 1)); }} className="rounded border border-slate-300 px-2 py-1 text-sm" aria-label="Next month">›</button>
        </div>
        {data?.totals && (
          <p className="text-sm text-slate-600">
            Class days {data.totals.classDays} · present {data.totals.presentDays} · absent <span className="font-semibold text-red-700">{data.totals.absentDays}</span>
            {data.totals.partialDays ? ` · partly ${data.totals.partialDays}` : ""} · leave {data.totals.leaveDays} · holidays {data.totals.holidays} · {pc(data.percent)} of classes
          </p>
        )}
      </div>
      <ErrorBanner message={error} />
      {data?.days && (
        <>
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-slate-500">{ORDER.map((d) => <div key={d}>{WEEK[d]}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: lead }, (_, i) => <div key={`pad-${i}`} />)}
            {data.days.map((day) => (
              <button key={day.date} onClick={() => setPicked(day.date === picked ? null : day.date)} aria-pressed={day.date === picked}
                title={`${day.day} ${day.date}: ${DAY_STYLE[day.status][0]}${day.holiday ? ` (${day.holiday})` : ""}`}
                className={`min-h-[3.25rem] rounded-md border p-1 text-left text-xs ${DAY_STYLE[day.status][1]} ${day.date === picked ? "ring-2 ring-blue-500" : ""}`}>
                <span className="block font-semibold">{Number(day.date.slice(8))}</span>
                <span className="block truncate">{day.holiday || (day.status === "NO_CLASS" || day.status === "UPCOMING" ? "" : DAY_STYLE[day.status][0])}</span>
                {day.events.length > 0 && <span className="block truncate text-[10px] text-blue-800">{day.events[0].title}</span>}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {Object.entries(DAY_STYLE).map(([key, [name, style]]) => <span key={key} className={`rounded border px-2 py-0.5 ${style}`}>{name}</span>)}
          </div>
          {open && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-semibold text-slate-800">{open.day}, {open.date}: {DAY_STYLE[open.status][0]}{open.holiday ? ` (${open.holiday})` : ""}</p>
              {open.leave && <p className="text-slate-600">Leave: {open.leave.type.toLowerCase()} ({open.leave.status.toLowerCase()})</p>}
              {open.events.map((e) => <p key={e.title} className="text-slate-600">{e.kind === "EXAM" ? "Exam" : "Event"}: {e.title}</p>)}
              {open.sessions.length === 0 ? <p className="text-slate-500">No class attendance recorded.</p> : (
                <ul className="mt-1 space-y-0.5">
                  {open.sessions.map((s, i) => (
                    <li key={i}>{s.courseTitle} (period {s.slot}): <strong className={s.status === "ABSENT" ? "text-red-700" : s.status === "EXCUSED" ? "text-sky-800" : "text-green-800"}>{s.status === "EXCUSED" ? "on leave" : s.status.toLowerCase()}</strong>{s.note ? ` · ${s.note}` : ""}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Routine({ student }) {
  const load = useCallback(() => portalApi.routine(student || undefined), [student]);
  const { data, error } = useData(load);
  // Today in Dhaka (UTC+6), read once.
  const [today] = useState(() => new Date(Date.now() + 6 * 3600_000).getUTCDay());
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading...</p>;
  if (data.slots.length === 0) return <p className="text-sm text-slate-500">The school has not published a class routine yet.</p>;
  const days = ORDER.filter((d) => !data.weeklyOff.includes(d) || data.slots.some((s) => s.weekday === d));
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
      {days.map((d) => {
        const slots = data.slots.filter((s) => s.weekday === d);
        return (
          <div key={d} className={`rounded-lg border p-3 ${d === today ? "border-blue-300 bg-blue-50" : "border-slate-200 bg-white"}`}>
            <p className="mb-2 font-semibold text-slate-800">{DAYS[d]}{d === today ? " · today" : ""}{data.weeklyOff.includes(d) ? " · off day" : ""}</p>
            {slots.length === 0 ? <p className="text-xs text-slate-500">No classes.</p> : (
              <ul className="space-y-1.5 text-sm">
                {slots.map((s) => (
                  <li key={s.id} className="flex gap-2">
                    <span className="w-24 shrink-0 tabular-nums text-slate-500">{s.startsAt}–{s.endsAt}</span>
                    <span className={s.classId ? "text-slate-900" : "italic text-slate-500"}>
                      {s.courseTitle || s.label}{s.teacherName ? <span className="text-xs text-slate-500"> · {s.teacherName}</span> : null}{s.room ? <span className="text-xs text-slate-500"> · room {s.room}</span> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function ChildSection({ student, me, initialTab, initialTeacher }) {
  const load = useCallback(() => portalApi.overview(student || undefined), [student]);
  const { data, error, reload } = useData(load);
  // An absence alert for this child: refresh the numbers at once.
  useRealtime((event) => {
    const n = event.type === "notification" ? event.notification : null;
    if (n && ["ABSENT", "ABSENT_CORRECTED"].includes(n.kind) && data?.student && n.studentNo?.toLowerCase() === data.student.studentNo.toLowerCase()) reload();
  });
  const tabs = me?.isGuardian ? [...TABS, ["messages", "Message teachers"]] : TABS;
  const [tab, setTab] = useState(() => (tabs.some(([id]) => id === initialTab) ? initialTab : "improve"));
  if (data && !data.enrolled) return null;
  const s = data?.summary;
  const name = data?.student?.name;
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4" aria-label="Child overview">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-bold text-slate-800">{me?.isGuardian ? `How ${name || "your child"} is doing` : "How I am doing"}</h2>
          {data?.student && (
            <p className="text-sm text-slate-600">
              {data.student.program}{data.student.section ? ` · ${data.student.section}` : ""}{data.student.session ? ` · ${data.student.session}` : ""}
              {data.student.classTeacher ? ` · Class teacher ${data.student.classTeacher.name}` : ""}
            </p>
          )}
        </div>
      </div>
      <ErrorBanner message={error} />
      {s && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Tile label="Attendance" value={pc(s.attendancePercent)} tone={s.attendancePercent !== null && s.attendancePercent < 75 ? "text-red-700" : "text-slate-900"} hint={`${s.absent} classes missed${s.excused ? `, ${s.excused} on leave` : ""}`} />
          <Tile label="Exam average" value={pc(s.examAverage)} hint={`Pass mark ${data.passMarks}%`} />
          <Tile label="GPA this term" value={s.gpa === null || s.gpa === undefined ? "—" : Number(s.gpa).toFixed(2)} hint={s.cgpa !== null ? `CGPA ${Number(s.cgpa).toFixed(2)}` : "Not published yet"} />
          <Tile label="Assignments missing" value={s.missingAssignments} tone={s.missingAssignments ? "text-red-700" : "text-slate-900"} />
        </div>
      )}
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
        {tabs.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${tab === id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>
            {label}{id === "improve" && data?.improve?.length ? ` (${data.improve.length})` : ""}
          </button>
        ))}
      </div>
      {!data && !error && <p className="text-sm text-slate-500">Loading...</p>}
      {data && tab === "improve" && <Improve data={data} />}
      {data && tab === "subjects" && (
        data.subjects.length === 0 ? <p className="text-sm text-slate-500">No subjects yet.</p> : (
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">{data.subjects.map((subject) => <Subject key={subject.classId} subject={subject} pass={data.passMarks} />)}</div>
        )
      )}
      {tab === "attendance" && <Calendar student={student} />}
      {tab === "routine" && <Routine student={student} />}
      {tab === "messages" && me?.isGuardian && <GuardianChat student={student} initialTeacher={initialTeacher} />}
    </section>
  );
}
