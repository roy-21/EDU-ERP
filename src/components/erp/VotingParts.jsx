"use client";

import { useCallback, useState } from "react";
import { votingApi } from "@/lib/votingApi";
import { ErrorBanner, ViewModal, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

export const votingCrumbs = [{ href: "/admin/voting", label: "Voting" }];
export const KIND_WORDS = { STUDENT_ELECTION: "Student election", TEACHER_ELECTION: "Teacher election", REFERENDUM: "Referendum", SURVEY: "Survey" };
const STATES = {
  DRAFT: ["Draft", "bg-slate-100 text-slate-700"], SOON: ["Opens later", "bg-blue-100 text-blue-900"], OPEN: ["Voting open", "bg-green-100 text-green-900"],
  CLOSED: ["Closed", "bg-slate-200 text-slate-800"], CANCELLED: ["Cancelled", "bg-red-100 text-red-900"],
};
export const VoteBadge = ({ state }) => <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${STATES[state][1]}`}>{STATES[state][0]}</span>;

function Bar({ label, votes, percent, note, strong }) {
  return (
    <li className="text-sm">
      <span className="flex justify-between gap-3 text-slate-700"><span className={strong ? "font-semibold text-slate-900" : ""}>{label}{note && <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-900">{note}</span>}</span><span className="whitespace-nowrap font-medium text-slate-800">{votes} ({percent}%)</span></span>
      <span className="mt-1 block h-2.5 rounded bg-slate-100" aria-hidden="true"><span className={`block h-2.5 rounded ${strong ? "bg-blue-700" : "bg-blue-400"}`} style={{ width: `${Math.max(percent, votes ? 1 : 0)}%` }} /></span>
    </li>
  );
}

// The count of a ballot, the same for managers and voters.
export function CountView({ count }) {
  if (count.tooFew) return <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Fewer than three people answered this secret vote, so the answers are not shown: they would point at people.</p>;
  return (
    <div className="space-y-5">
      {count.questions.map((question, index) => {
        const out = question.outcome;
        return (
          <section key={question.id} className="space-y-2">
            <h3 className="font-semibold text-slate-800">{index + 1}. {question.text}</h3>
            <p className="text-xs text-slate-500">{question.answered} answered{question.maxChoices > 1 && question.kind === "CHOICE" ? `, up to ${question.maxChoices} choices each, so the parts can pass 100%` : ""}</p>
            {out && (out.passed !== undefined || out.text) && <p className={`rounded-lg p-3 text-sm ${out.passed ? "bg-green-50 text-green-900" : "bg-amber-50 text-amber-900"}`}>{out.passed === undefined ? "" : out.passed ? "Passed. " : "Not passed. "}{out.text}</p>}
            {question.kind === "CHOICE" && (
              <ul className="space-y-2">
                {[...question.options].sort((a, b) => (out?.elected ? b.votes - a.votes : 0)).map((item) => <Bar key={item.id} {...item} strong={Boolean(out?.elected?.includes(item.id))} note={out?.elected?.includes(item.id) ? "Elected" : out?.tied?.includes(item.id) ? "Tied" : ""} />)}
              </ul>
            )}
            {question.kind === "RATING" && (
              <>
                <p className="text-sm text-slate-700">Average <span className="text-xl font-bold text-slate-900">{question.average ?? "-"}</span> of 5</p>
                <ul className="space-y-2">{[...question.ratings].reverse().map((item) => <Bar key={item.value} label={`${item.value} of 5`} votes={item.votes} percent={question.answered ? Math.round((item.votes / question.answered) * 1000) / 10 : 0} />)}</ul>
              </>
            )}
            {question.kind === "TEXT" && (question.texts.length
              ? <ul className="max-h-80 space-y-2 overflow-y-auto text-sm text-slate-700">{question.texts.map((item, at) => <li key={at} className="rounded-lg bg-slate-50 p-3">{item.text}{item.by && <span className="block text-xs text-slate-500">{item.by}</span>}</li>)}</ul>
              : <p className="text-sm text-slate-500">No written answer.</p>)}
          </section>
        );
      })}
    </div>
  );
}

function Question({ question, index, value, onChange }) {
  const chosen = Array.isArray(value) ? value : [];
  const many = question.maxChoices > 1;
  const pick = (id) => onChange(many ? (chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id]) : chosen[0] === id && !question.isRequired ? [] : [id]);
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium text-slate-800">{index + 1}. {question.text}{question.isRequired ? " *" : ""}</legend>
      {question.kind === "CHOICE" && <p className="text-xs text-slate-500">{many ? `Choose up to ${question.maxChoices}. ${chosen.length} chosen.` : "Choose one."}{question.isRequired ? "" : " You may leave it blank."}</p>}
      {question.kind === "CHOICE" && question.options.map((item) => (
        <label key={item.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${chosen.includes(item.id) ? "border-blue-600 bg-blue-50" : "border-slate-200"}`}>
          <input type={many ? "checkbox" : "radio"} name={`q-${question.id}`} checked={chosen.includes(item.id)} disabled={many && !chosen.includes(item.id) && chosen.length >= question.maxChoices} onChange={() => pick(item.id)} onClick={() => !many && !question.isRequired && chosen[0] === item.id && onChange([])} className="mt-0.5" />
          <span><span className="font-medium text-slate-800">{item.label}</span>{item.detail && <span className="block whitespace-pre-line text-slate-600">{item.detail}</span>}</span>
        </label>
      ))}
      {question.kind === "RATING" && (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={question.text}>
          {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => onChange(value === n && !question.isRequired ? null : n)} className={`h-11 w-11 rounded-lg border text-sm font-medium ${value === n ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 text-slate-700"}`}>{n}</button>)}
          <span className="self-center text-xs text-slate-500">1 is bad, 5 is very good</span>
        </div>
      )}
      {question.kind === "TEXT" && <textarea aria-label={question.text} rows={3} maxLength={2000} value={value || ""} onChange={(e) => onChange(e.target.value)} className={inputClass} />}
    </fieldset>
  );
}

function ReceiptCheck({ id }) {
  const [code, setCode] = useState("");
  const [answer, setAnswer] = useState("");
  const check = async (event) => {
    event.preventDefault();
    try {
      setAnswer((await votingApi.receipt(id, code)).inTheBox ? "Your paper is in the box." : "No paper in this box has that receipt. Check the letters and digits.");
    } catch (err) {
      setAnswer(friendlyError(err));
    }
  };
  return (
    <form onSubmit={check} className="flex flex-wrap items-end gap-2 text-sm">
      <label className="text-slate-700">Check your receipt<input id="vote-receipt" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" className={inputClass} /></label>
      <button type="submit" disabled={code.length < 16} className={`${secondaryButton} disabled:opacity-50`}>Check</button>
      {answer && <p role="status" className="w-full text-slate-700">{answer}</p>}
    </form>
  );
}

function VotingPaper({ id, onClose, onVoted }) {
  const load = useCallback(() => votingApi.paper(id), [id]);
  const { data, error } = useData(load);
  const [answers, setAnswers] = useState({});
  const [sure, setSure] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const given = (question) => { const value = answers[question.id]; return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== ""; };
  const missing = (data?.questions || []).filter((question) => question.isRequired && !given(question)).length;
  const blank = (data?.questions || []).filter((question) => !question.isRequired && !given(question)).length;
  const send = async () => {
    setBusy(true);
    setProblem("");
    try {
      setReceipt((await votingApi.vote(id, answers)).receipt);
      onVoted();
    } catch (err) {
      setProblem(friendlyError(err));
      setSure(false);
    } finally {
      setBusy(false);
    }
  };
  const open = data?.state === "OPEN" && !data?.hasVoted && !receipt;
  return (
    <ViewModal title={data?.title || "Vote"} onClose={onClose} wide actions={open && (sure
      ? <><button disabled={busy} onClick={send} className={primaryButton}>{busy ? "Sending…" : "Yes, cast my vote"}</button><button onClick={() => setSure(false)} className={secondaryButton}>Go back</button></>
      : <button disabled={missing > 0} onClick={() => setSure(true)} className={`${primaryButton} disabled:opacity-50`}>{data.kind === "SURVEY" ? "Send answers" : "Cast vote"}</button>)}>
      <ErrorBanner message={error || problem} />
      {!data && !error && <p className="text-sm text-slate-500">Loading...</p>}
      {data && receipt && (
        <div role="status" className="space-y-2 rounded-lg border border-green-300 bg-green-50 p-4 text-sm text-green-900">
          <p className="font-bold">Thank you, your {data.kind === "SURVEY" ? "answers are" : "vote is"} in.</p>
          <p>Your receipt: <span id="receipt" className="select-all font-mono text-base font-bold">{receipt}</span></p>
          <p>Keep it if you want to check later that your paper is in the box. It is shown only now, and it does not say what you chose.</p>
        </div>
      )}
      {data && !receipt && (
        <div className="space-y-5">
          <div className="space-y-2 text-sm text-slate-700">
            <p><VoteBadge state={data.state} /> {data.state === "SOON" ? `Opens ${formatDateTime(data.opensAt)}. ` : ""}{data.state === "OPEN" ? "Closes" : "Closed"} {formatDateTime(data.closesAt)}</p>
            {data.statusNote && <p className="rounded-lg bg-amber-50 p-3 text-amber-900">{data.statusNote}</p>}
            {data.description && <p className="whitespace-pre-line">{data.description}</p>}
            <p className="text-xs text-slate-500">{data.isSecret ? "Secret: your paper has no name, account or time on it. The list only shows that you voted." : "With names: the people who run this survey see who gave which answer."}</p>
          </div>
          {data.results ? <CountView count={data.results} />
            : open ? <>{data.questions.map((question, index) => <Question key={question.id} question={question} index={index} value={answers[question.id]} onChange={(value) => { setAnswers((previous) => ({ ...previous, [question.id]: value })); setSure(false); }} />)}
              {sure && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{blank ? `${blank} question(s) are blank. ` : ""}A vote cannot be changed after it is sent.</p>}</>
              : <p className="text-sm text-slate-700">{data.hasVoted ? "You have voted." : data.state === "CLOSED" ? "You did not vote." : ""}{data.state === "CLOSED" ? " The results are not published yet." : ""}</p>}
          {data.hasVoted && <ReceiptCheck id={id} />}
        </div>
      )}
    </ViewModal>
  );
}

// What the signed-in person may vote in: used in the portal and on the staff page.
export function MyVotes({ emptyMessage }) {
  const { data, error, reload } = useData(votingApi.mine);
  const [open, setOpen] = useState(null);
  if (error) return <ErrorBanner message={error} />;
  if (!data) return null;
  if (!data.length) return emptyMessage ? <p className="text-sm text-slate-500">{emptyMessage}</p> : null;
  const word = (item) => (item.hasResults ? "See results" : item.state === "OPEN" && !item.hasVoted ? "Vote" : "Open");
  return (
    <>
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
        {data.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span className="min-w-0"><span className="font-medium text-slate-800">{item.title}</span> <span className="text-slate-500">{KIND_WORDS[item.kind]}</span>
              <span className="block text-xs text-slate-500">{item.state === "SOON" ? `Opens ${formatDateTime(item.opensAt)}` : item.state === "CANCELLED" ? `Cancelled: ${item.statusNote}` : `${item.state === "OPEN" ? "Closes" : "Closed"} ${formatDateTime(item.closesAt)}`}</span></span>
            <span className="flex items-center gap-3">{item.hasVoted && <span className="text-xs font-medium text-green-800">You voted</span>}<VoteBadge state={item.state} />
              {item.state !== "CANCELLED" && <button onClick={() => setOpen(item.id)} aria-label={`${word(item)}: ${item.title}`} className={item.state === "OPEN" && !item.hasVoted ? primaryButton : secondaryButton}>{word(item)}</button>}</span>
          </li>
        ))}
      </ul>
      {open && <VotingPaper id={open} onClose={() => setOpen(null)} onVoted={reload} />}
    </>
  );
}
