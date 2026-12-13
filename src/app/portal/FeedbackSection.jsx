"use client";

import { useState } from "react";
import { feedbackApi } from "@/lib/peopleApi";
import { dayLabel } from "@/components/erp/ExamParts";
import { friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

function AnswerForm({ item, onDone, onClose }) {
  const [ratings, setRatings] = useState({});
  const [texts, setTexts] = useState({});
  const [state, setState] = useState({ busy: false, problem: "" });
  const missing = item.questions.filter((question) => question.kind === "RATING" && !ratings[question.id]).length;
  const send = async (event) => {
    event.preventDefault();
    setState({ busy: true, problem: "" });
    try {
      await feedbackApi.answer({ roundId: item.roundId, classId: item.classId, ratings, texts });
      onDone();
    } catch (err) {
      setState({ busy: false, problem: friendlyError(err) });
    }
  };
  return (
    <form onSubmit={send} className="mt-3 space-y-4 border-t border-slate-200 pt-4">
      {item.questions.map((question) => question.kind === "RATING" ? (
        <fieldset key={question.id}>
          <legend className="text-sm font-medium text-slate-800">{question.text}</legend>
          <div className="mt-2 flex w-fit flex-wrap justify-between gap-x-2 gap-y-1 text-sm text-slate-600">
            {[1, 2, 3, 4, 5].map((value) => (
              <label key={value} className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg border font-medium focus-within:ring-2 focus-within:ring-blue-400 ${ratings[question.id] === value ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white text-slate-700"}`}>
                <input type="radio" name={`${item.classId}-${question.id}`} value={value} checked={ratings[question.id] === value} onChange={() => setRatings({ ...ratings, [question.id]: value })} className="sr-only" />{value}
              </label>
            ))}
            <span className="flex w-full justify-between text-xs"><span>Not at all</span><span>Very much</span></span>
          </div>
        </fieldset>
      ) : (
        <label key={question.id} className="block text-sm font-medium text-slate-800">{question.text} <span className="font-normal text-slate-500">(optional)</span>
          <textarea rows={2} maxLength={1000} value={texts[question.id] || ""} onChange={(e) => setTexts({ ...texts, [question.id]: e.target.value })} className={`${inputClass} mt-1`} />
        </label>
      ))}
      {state.problem && <p role="alert" className="text-sm text-red-700">{state.problem}</p>}
      <p className="text-sm text-slate-600">Your name is not kept with your answers. The words you write are shown as you write them, so leave out what would tell who you are. You cannot change it later.</p>
      <div className="flex flex-wrap gap-2"><button type="submit" disabled={missing > 0 || state.busy} className={`${primaryButton} disabled:opacity-50`}>{state.busy ? "Sending…" : missing ? `${missing} more to choose` : "Send"}</button><button type="button" onClick={onClose} className={secondaryButton}>Later</button></div>
    </form>
  );
}

// Shown only while the institution asks the students about their classes.
export default function FeedbackSection() {
  const { data, reload } = useData(feedbackApi.waiting);
  const [openId, setOpenId] = useState(null);
  if (!data?.length) return null;
  const left = data.filter((item) => !item.hasAnswered).length;
  return (
    <section id="feedback" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div><h2 className="font-bold text-slate-800">About Your Classes</h2><p className="text-sm text-slate-600">{left ? `Tell your institution how ${left === 1 ? "one class" : `${left} classes`} went. Open until ${dayLabel(data[0].closesOn)}.` : "Thank you. You have answered about every class."}</p></div>
      {data.map((item) => {
        const key = `${item.roundId}-${item.classId}`;
        return (
          <article key={key} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm"><b className="font-medium text-slate-800">{item.course}</b><span className="block text-slate-600">{item.teacher}</span></p>
              {item.hasAnswered ? <span className="text-sm text-emerald-800">✓ Answered</span> : openId !== key && <button onClick={() => setOpenId(key)} aria-label={`Answer about ${item.course}`} className={secondaryButton}>Answer</button>}
            </div>
            {openId === key && !item.hasAnswered && <AnswerForm item={item} onClose={() => setOpenId(null)} onDone={() => { setOpenId(null); reload(); }} />}
          </article>
        );
      })}
    </section>
  );
}
