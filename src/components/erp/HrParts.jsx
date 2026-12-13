"use client";

import { useCallback, useState } from "react";
import { hrApi } from "@/lib/operationsApi";
import { ErrorBanner, ViewModal, formatDateTime, friendlyError, inputClass, primaryButton, useData } from "@/components/erp/ui";

export const hrCrumbs = [{ href: "/admin/hr", label: "HR" }];
export const MARK = { PRESENT: ["Present", "bg-green-100 text-green-900"], LATE: ["Late", "bg-amber-100 text-amber-900"], HALF_DAY: ["Half day", "bg-orange-100 text-orange-900"], ABSENT: ["Absent", "bg-red-100 text-red-900"], LEAVE: ["On leave", "bg-blue-100 text-blue-900"], CLOSED: ["Closed", "bg-slate-200 text-slate-700"], UNMARKED: ["Not taken", "bg-white text-slate-600 border border-slate-300"] };
export const CHANGE = { PROMOTION: "Promotion", INCREMENT: "Pay rise", TRANSFER: "Transfer", OTHER: "Other change" };
const WORDS = { 1: "Far below", 2: "Below", 3: "As expected", 4: "Good", 5: "Very good" };

// A month as a grid of days, each with its word, never colour alone.
export function MonthGrid({ month, days }) {
  const blanks = new Date(`${month}-01T00:00:00Z`).getUTCDay();
  const first = days[0] ? Number(days[0].day.slice(8)) - 1 : 0;
  return (
    <div className="overflow-x-auto">
      <ol className="grid min-w-[560px] grid-cols-7 gap-1 text-xs">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <li key={day} aria-hidden="true" className="p-1 font-medium text-slate-500">{day}</li>)}
        {Array.from({ length: blanks + first }, (_, index) => <li key={`b${index}`} aria-hidden="true" />)}
        {days.map((item) => <li key={item.day} title={item.note || item.closed} className={`min-h-14 rounded p-1 ${MARK[item.state][1]}`}><span className="font-semibold">{Number(item.day.slice(8))}</span><span className="block">{item.state === "CLOSED" ? item.closed : MARK[item.state][0]}</span>{item.inAt && <span className="block">{item.inAt}{item.outAt ? ` to ${item.outAt}` : ""}</span>}</li>)}
      </ol>
    </div>
  );
}

function ScorePicker({ criteria, scores, onChange }) {
  return (
    <div className="space-y-3">
      {criteria.map((item) => (
        <fieldset key={item.id}>
          <legend className="text-sm font-medium text-slate-700">{item.name} <span className="font-normal text-slate-500">({item.weight}%)</span></legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">{[1, 2, 3, 4, 5].map((value) => <label key={value} className="flex items-center gap-1.5"><input type="radio" name={`sc-${item.id}`} aria-label={`${item.name}: ${value}, ${WORDS[value]}`} checked={scores[item.id] === value} onChange={() => onChange({ ...scores, [item.id]: value })} />{value} {WORDS[value]}</label>)}</div>
        </fieldset>
      ))}
    </div>
  );
}

const ScoreTable = ({ criteria, self, result }) => (
  <div className="overflow-x-auto"><table className="w-full min-w-[360px] text-sm text-slate-700"><thead><tr className="border-b border-slate-200 text-left text-xs text-slate-500"><th className="py-1 font-medium">Criterion</th><th className="font-medium">Weight</th><th className="font-medium">Own view</th><th className="font-medium">Reviewer</th></tr></thead><tbody>{criteria.map((item) => <tr key={item.id} className="border-b border-slate-50"><td className="py-1">{item.name}</td><td>{item.weight}%</td><td>{self?.scores?.[item.id] ?? "-"}</td><td className="font-medium text-slate-900">{result?.scores?.[item.id] ?? "-"}</td></tr>)}</tbody></table></div>
);

// One review: writing about oneself, writing it as the reviewer, or reading it.
export function ReviewView({ id, canWrite, onClose, onChanged }) {
  const load = useCallback(() => hrApi.review(id), [id]);
  const { data: review, error, reload } = useData(load);
  const [scores, setScores] = useState({});
  const [form, setForm] = useState({ text: "", strengths: "", improve: "", answer: "" });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((previous) => ({ ...previous, [key]: e.target.value }));
  const run = async (work) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
      setScores({});
      reload();
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const box = (key, label, required, rows = 3) => <label className="block text-sm font-medium text-slate-700">{label}<textarea id={`rv-${key}`} rows={rows} value={form[key]} required={required} onChange={set(key)} className={inputClass} /></label>;
  const selfTurn = review?.isOwn && review.isOpen && !review.result && !review.self;
  const reviewerTurn = review && !review.isOwn && canWrite && review.isOpen && !review.result;
  const evidence = review?.evidence;
  return (
    <ViewModal title={review ? `${review.isOwn ? "My review" : review.fullName}: ${review.cycle}` : "Review"} onClose={onClose} wide>
      <ErrorBanner message={error || problem} />
      {review && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">{[review.designation, review.department].filter(Boolean).join(", ")}. Covers {review.fromOn} to {review.toOn}. Finish by {review.dueOn}. Reviewer: {review.reviewerName || "not chosen yet"}.</p>
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">From the records: {evidence.daysMarked ? `${evidence.absent} day(s) absent and ${evidence.late} late of ${evidence.daysMarked} days marked` : "no attendance was taken"}, {evidence.leaveDays} day(s) of leave{evidence.classes !== null ? `, ${evidence.classes} class(es) taught` : ""}.</p>
          {review.self && <section className="space-y-1"><h3 className="font-semibold text-slate-800">{review.isOwn ? "What you wrote" : "In their own words"}</h3><p className="whitespace-pre-line text-sm text-slate-700">{review.self.text}</p></section>}
          {(review.self || review.result) && <ScoreTable criteria={review.criteria} self={review.self} result={review.result} />}
          {review.result && <section className="space-y-2 text-sm text-slate-700"><p>Result <span className="text-2xl font-bold text-slate-900">{review.result.score.toFixed(2)}</span> of 5, {formatDateTime(review.result.at)}</p><p className="whitespace-pre-line"><span className="font-medium text-slate-800">Went well: </span>{review.result.strengths}</p>{review.result.improve && <p className="whitespace-pre-line"><span className="font-medium text-slate-800">To work on: </span>{review.result.improve}</p>}{review.answer && <p className="whitespace-pre-line"><span className="font-medium text-slate-800">{review.isOwn ? "Your answer: " : "Their answer: "}</span>{review.answer}</p>}{!review.isOwn && !review.seenAt && <p className="text-slate-500">Not read yet.</p>}</section>}
          {selfTurn && <form className="space-y-4 border-t border-slate-200 pt-4" onSubmit={(e) => { e.preventDefault(); run(() => hrApi.selfReview(id, { scores, text: form.text })); }}>{box("text", "What did you do well, and what was hard? *", true, 5)}<ScorePicker criteria={review.criteria} scores={scores} onChange={setScores} /><button type="submit" disabled={busy || Object.keys(scores).length < review.criteria.length} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Sending…" : "Send to my reviewer"}</button></form>}
          {reviewerTurn && <form className="space-y-4 border-t border-slate-200 pt-4" onSubmit={(e) => { e.preventDefault(); run(() => hrApi.finishReview(id, { scores, strengths: form.strengths, improve: form.improve })); }}>{!review.self && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{review.fullName} has not written about the work yet. You can wait until {review.dueOn}.</p>}<ScorePicker criteria={review.criteria} scores={scores} onChange={setScores} />{box("strengths", "What went well *", true)}{box("improve", "What to work on", false)}<button type="submit" disabled={busy || Object.keys(scores).length < review.criteria.length} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Saving…" : "Finish the review"}</button></form>}
          {review.isOwn && review.result && !review.seenAt && <form className="space-y-3 border-t border-slate-200 pt-4" onSubmit={(e) => { e.preventDefault(); run(() => hrApi.seenReview(id, form.answer)); }}>{box("answer", "Answer, if you want to", false, 2)}<button type="submit" disabled={busy} className={primaryButton}>I have read it</button></form>}
        </div>
      )}
    </ViewModal>
  );
}
