"use client";

import { teacherWorkApi } from "@/lib/peopleApi";
import { Ratings, TeacherLoad } from "@/components/erp/TeacherWorkParts";
import { ErrorBanner, NoAccess, SystemShell, useData } from "@/components/erp/ui";

// A teacher's own page: their work this session, and what their students said once it was shared.
export default function MyWorkPage() {
  const { data, error } = useData(teacherWorkApi.mine);
  if (/not linked to a teacher|does not use Teacher/.test(error || "")) return <NoAccess message="This page is for teachers: it shows their own work and what their students said." />;
  return (
    <SystemShell title="My Work and Feedback" subtitle="Your classes, hours, marking and exam duty this session, and what your students said about your classes.">
      <ErrorBanner message={error} />
      {!data && !error && <p role="status" className="text-sm text-slate-600">Loading…</p>}
      {data && <>
        <section className="rounded-xl border border-slate-200 bg-white p-5"><TeacherLoad data={data.load} /></section>
        <section className="space-y-4" aria-label="What your students said">
          <h2 className="text-lg font-bold text-slate-800">What your students said</h2>
          {data.feedback.length === 0 && <p className="text-sm text-slate-600">Nothing yet. It appears after the institution has asked the students and shared the answers.</p>}
          {data.feedback.map((round) => (
            <article key={round.id} className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="font-semibold text-slate-800">{round.name}, {round.session}</h3>
              {round.classes.map((klass) => (
                <div key={klass.id} className="space-y-4 border-t border-slate-100 pt-4">
                  <p className="text-sm"><b className="font-medium text-slate-800">{klass.course}</b>, {klass.section}{klass.isShown ? `: ${klass.average} of 5 from ${klass.answered} students` : ""}</p>
                  {klass.isShown ? <>
                    <Ratings ratings={klass.ratings} beside={round.overall?.ratings} />
                    {klass.comments.filter((item) => item.answers.length).map((item) => <div key={item.id} className="text-sm"><h4 className="font-medium text-slate-800">{item.text}</h4><ul className="mt-2 space-y-2">{item.answers.map((answer, index) => <li key={index} className="whitespace-pre-line break-words rounded-lg bg-slate-50 p-3 text-slate-800">{answer.text}</li>)}</ul></div>)}
                  </> : <p className="text-sm text-slate-500">Fewer than {round.least} students answered, so the answers are not shown.</p>}
                </div>
              ))}
            </article>
          ))}
        </section>
      </>}
    </SystemShell>
  );
}
