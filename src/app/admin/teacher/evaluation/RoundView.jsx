"use client";

import { useCallback, useState } from "react";
import { feedbackApi } from "@/lib/peopleApi";
import { Ratings } from "@/components/erp/TeacherWorkParts";
import { dayLabel } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, ViewModal, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

function ClassAnswers({ round, klass, onClose }) {
  const load = useCallback(() => feedbackApi.classResult(round.id, klass.id), [round.id, klass.id]);
  const { data, error, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const hide = async (answer) => {
    try {
      await feedbackApi.hide(round.id, answer.paperId, !answer.isHidden);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <ViewModal title={`${klass.teacher}: ${klass.course}`} onClose={onClose}>
      <ErrorBanner message={error || problem} />
      {data && <div className="space-y-5">
        <p className="text-sm text-slate-600">{klass.section}. {data.answered} of {klass.asked} students answered. Average {data.average} of 5.</p>
        <Ratings ratings={data.ratings} beside={round.overall?.ratings} />
        {data.comments.map((item) => (
          <section key={item.id} className="text-sm">
            <h3 className="font-semibold text-slate-800">{item.text}</h3>
            <ul className="mt-2 space-y-2">
              {item.answers.length ? item.answers.map((answer) => (
                <li key={answer.paperId} className="flex items-start justify-between gap-3 rounded-lg bg-slate-50 p-3">
                  <span className={`min-w-0 whitespace-pre-line break-words ${answer.isHidden ? "text-slate-400 line-through" : "text-slate-800"}`}>{answer.text}</span>
                  <button onClick={() => hide(answer)} className={`${linkButton} shrink-0`}>{answer.isHidden ? "Show" : "Hide"}</button>
                </li>
              )) : <li className="text-slate-500">Nobody wrote anything.</li>}
            </ul>
          </section>
        ))}
        <p className="text-sm text-slate-600">Hide a comment that insults someone: the teacher then sees none of that student&apos;s comments, and the numbers stay.</p>
      </div>}
    </ViewModal>
  );
}

export default function RoundView({ id, onBack }) {
  const load = useCallback(() => feedbackApi.round(id), [id]);
  const { data, error, reload } = useData(load);
  const [klass, setKlass] = useState(null);
  const [state, setState] = useState({ notice: "", problem: "" });
  const run = async (question, work, notice) => {
    if (!window.confirm(question)) return;
    try {
      await work();
      setState({ notice, problem: "" });
      reload();
    } catch (err) {
      setState({ notice: "", problem: friendlyError(err) });
    }
  };
  return (
    <div className="space-y-5">
      <button onClick={onBack} className={secondaryButton}>← All rounds</button>
      <ErrorBanner message={error || state.problem} />
      {state.notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{state.notice}</p>}
      {data && <>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="text-xl font-bold text-slate-800">{data.name}</h2><p className="text-sm text-slate-600">{data.session}. {data.answered} of {data.asked} papers are in. {data.isOpen ? `Open until ${dayLabel(data.closesOn)}.` : data.sharedAt ? "Closed; each teacher sees their own classes." : "Closed; the teachers do not see it yet."}</p></div>
          <div className="flex gap-2">
            {data.isOpen && <button onClick={() => run("Close this round now? Nobody can answer after that.", () => feedbackApi.close(id), "The round is closed.")} className={secondaryButton}>Close Now</button>}
            {!data.isOpen && !data.sharedAt && <button onClick={() => run("Let each teacher see the answers about their own classes? Look through the comments first.", () => feedbackApi.share(id), "Each teacher can see the answers about their own classes now.")} className={primaryButton}>Share with the Teachers</button>}
          </div>
        </div>
        {data.isOpen && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Until the round is closed, only the number of answers is shown.</p>}
        {data.overall && <section className="rounded-xl border border-slate-200 bg-white p-5"><h3 className="mb-4 font-semibold text-slate-800">All classes together: {data.overall.average} of 5</h3><Ratings ratings={data.overall.ratings} /></section>}
        <section className="rounded-xl border border-slate-200 bg-white">
          <DataTable columns={["Teacher", "Class", "Answered", "Average", "Answers"]} hasRows={data.classes.length > 0} emptyMessage="No classes." minWidth="min-w-[640px]">
            {data.classes.map((row) => (
              <tr key={row.id} className="border-b border-slate-100">
                <td className="px-4 py-3 font-medium text-slate-800">{row.teacher}</td><td className="px-4 py-3 text-slate-600">{row.course}<span className="block text-xs text-slate-500">{row.section}</span></td>
                <td className="px-4 py-3">{row.answered} of {row.asked}</td><td className="px-4 py-3">{row.average === null ? "—" : `${row.average} of 5`}</td>
                <td className="px-4 py-3">{row.isShown ? <button onClick={() => setKlass(row)} aria-label={`Answers about ${row.teacher}, ${row.course}`} className={linkButton}>See</button> : <span className="text-slate-500">{data.isOpen ? "After it closes" : `Fewer than ${data.least}`}</span>}</td>
              </tr>
            ))}
          </DataTable>
        </section>
      </>}
      {klass && <ClassAnswers round={data} klass={klass} onClose={() => setKlass(null)} />}
    </div>
  );
}
