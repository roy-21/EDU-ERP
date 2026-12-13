"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { classroomApi } from "@/lib/classroomApi";
import { structureApi, teachersApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import { ErrorBanner, NoAccess, SystemShell, filterClass, useData } from "@/components/erp/ui";

const loadAll = () => Promise.all([classroomApi.classes(), classroomApi.aiStatus()]);

// What each classroom offers, shown while there are no classes yet.
const FEATURES = [
  ["📚", "Lessons", "Units (chapters) of videos, PDFs and pictures, links and readings. Keep them as drafts, publish them, or open them at a set time."],
  ["👥", "Who sees it", "The class's own section sees it automatically; share it with other sections too. Students never see drafts."],
  ["📈", "Progress", "Who opened and finished each lesson, with attendance; students falling behind are flagged as at risk."],
  ["💬", "Discussion", "Students ask, the teacher answers; pin, mark the answer, or hide."],
  ["🤖", "AI helper", "Students ask in Bangla or English and get answers only from this class's lessons; anything else goes to the teacher."],
  ["📝", "Practice and summaries", "The AI writes practice questions and summaries from a lesson; the teacher checks them before students see them."],
  ["📊", "Analytics", "Completion, active students, lessons by use, AI answers and how helpful students found them."],
  ["🎓", "Student portal", "Students see their classes under \"My classes\" in the portal; guardians can follow along."],
];

const SETUP = [
  ["departments", "A department", "/admin/institution/academic?tab=departments"],
  ["programs", "A program (for example Class 6, or BSc in CSE)", "/admin/institution/academic?tab=programs"],
  ["sessions", "A session (the academic year)", "/admin/institution/academic?tab=sessions"],
  ["sections", "A section of the program in that session", "/admin/institution/academic?tab=sections"],
  ["courses", "A course (subject), such as Biology", "/admin/institution/academic?tab=courses"],
  ["teachers", "A teacher, with a sign-in account", "/admin/teacher/profile"],
  ["classes", "A class: the course given to the section, with its teacher", "/admin/institution/academic?tab=classes"],
];

const countOf = (load) => load().then((rows) => (Array.isArray(rows) ? rows.length : 0)).catch(() => null);
const loadSetup = () => Promise.all(SETUP.map(([kind]) => countOf(kind === "teachers" ? () => teachersApi.list({}) : () => structureApi.list(kind))));

function GettingStarted() {
  const { data: counts } = useData(loadSetup);
  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-900">Set up your first class</h2>
        <p className="mt-1 text-sm text-slate-600">A classroom opens for every class: a course given to a section by a teacher. These come from Academic Structure; do them in this order.</p>
        <ol className="mt-4 space-y-2">
          {SETUP.map(([kind, label, href], index) => {
            const count = counts ? counts[index] : undefined;
            const done = typeof count === "number" && count > 0;
            return (
              <li key={kind} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2">
                <span className="flex items-center gap-3 text-sm">
                  <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${done ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{done ? "✓" : index + 1}</span>
                  <span className={done ? "text-slate-500" : "text-slate-800"}>{label}</span>
                  {done && <span className="text-xs text-slate-400">{count} added</span>}
                </span>
                <Link href={href} className={`text-sm font-medium ${done ? "text-slate-500 hover:text-blue-700" : "text-blue-700 hover:text-blue-800"}`}>{done ? "View" : "Add"} →</Link>
              </li>
            );
          })}
        </ol>
        <p className="mt-3 text-xs text-slate-500">Students appear in a class once they are admitted to its section (Student → Admission).</p>
      </section>
      <section>
        <h2 className="mb-3 font-semibold text-slate-900">What each classroom has</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {FEATURES.map(([icon, title, text]) => (
            <div key={title} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-2xl" aria-hidden>{icon}</p>
              <p className="mt-2 font-semibold text-slate-900">{title}</p>
              <p className="mt-1 text-sm leading-6 text-slate-600">{text}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// Module 8: every class taught at the institution is a digital classroom. A teacher sees their
// own classes; someone who manages classroom content sees all of them.
export default function ClassroomHome() {
  const { can, isReady } = useMe();
  const load = useCallback(() => loadAll(), []);
  const { data, error } = useData(load);
  const [search, setSearch] = useState("");
  const [onlyCurrent, setOnlyCurrent] = useState(true);
  if (isReady && !["classroom.read", "classroom.manage_content", "classroom.moderate", "classroom.view_analytics"].some((key) => can(key))) return <NoAccess />;
  const [classes, ai] = data || [[], null];
  const shown = classes.filter((c) => (!onlyCurrent || c.currentSession) && `${c.label} ${c.section} ${c.teacher}`.toLowerCase().includes(search.toLowerCase()));
  const totals = classes.reduce((sum, c) => ({ published: sum.published + c.published, active: sum.active + c.activeThisWeek, unanswered: sum.unanswered + c.unanswered, ai: sum.ai + c.aiQuestionsThisWeek }), { published: 0, active: 0, unanswered: 0, ai: 0 });

  return (
    <SystemShell
      title="Digital Classroom"
      subtitle="Each class is a classroom: lessons (videos, notes, links, readings), who can see them, progress, discussion, and an AI helper that answers from the class's own materials."
    >
      <ErrorBanner message={error} />
      {ai && (ai.reachable && ai.chatReady
        ? <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">AI helper is on ({ai.chatModel}{ai.embedReady ? ` with ${ai.embedModel}` : ", meaning search off"}). Answers take about a minute each on this server.</p>
        : <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The AI helper is off{ai.error ? `: ${ai.error}` : ai.running === false ? ": the model server is not running" : ": the model is not installed"}. Lessons and discussion still work; students&apos; AI questions wait, and after 10 minutes go to the teacher.</p>)}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[["Classes", classes.length], ["Published lessons", totals.published], ["Students active this week", totals.active], ["Questions waiting for a reply", totals.unanswered]].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-slate-900">{value}</p></div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input aria-label="Search classes" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search course, section or teacher" className={`${filterClass} min-w-[16rem] flex-1`} />
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={onlyCurrent} onChange={(e) => setOnlyCurrent(e.target.checked)} />Current session only</label>
      </div>
      {data && classes.length === 0 && <GettingStarted />}
      {data && classes.length > 0 && shown.length === 0 && <p className="text-sm text-slate-500">No class matches. {onlyCurrent ? "Untick \"Current session only\" to see older classes." : ""}</p>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((c) => (
          <Link key={c.id} href={`/admin/classroom/class?id=${c.id}`} className="block rounded-xl border border-slate-200 bg-white p-5 transition hover:border-blue-300 hover:shadow-sm">
            <p className="font-semibold text-slate-900">{c.label}</p>
            <p className="text-sm text-slate-600">{c.section}</p>
            <p className="text-xs text-slate-500">{c.teacher}</p>
            <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-lg bg-slate-50 p-2"><p className="text-lg font-bold text-slate-900">{c.published}</p><p className="text-slate-500">lessons</p></div>
              <div className="rounded-lg bg-slate-50 p-2"><p className="text-lg font-bold text-slate-900">{c.activeThisWeek}/{c.students}</p><p className="text-slate-500">active</p></div>
              <div className={`rounded-lg p-2 ${c.unanswered ? "bg-amber-50" : "bg-slate-50"}`}><p className="text-lg font-bold text-slate-900">{c.unanswered}</p><p className="text-slate-500">to reply</p></div>
            </div>
            {c.items > c.published && <p className="mt-2 text-xs text-slate-500">{c.items - c.published} lesson(s) not visible to students yet</p>}
          </Link>
        ))}
      </div>
    </SystemShell>
  );
}
