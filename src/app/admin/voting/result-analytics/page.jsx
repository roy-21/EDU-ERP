"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useState } from "react";
import { votingApi } from "@/lib/votingApi";
import { escapeHtml, printPage, saveCsv, tableHtml } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { CountView, KIND_WORDS, VoteBadge, votingCrumbs } from "@/components/erp/VotingParts";
import { ErrorBanner, NoAccess, StatGrid, SystemShell, filterClass, formatDateTime, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const rowsOf = (count) => count.questions.flatMap((question) => (question.kind === "CHOICE" ? question.options.map((item) => [question.text, item.label, item.votes, item.percent, question.outcome?.elected?.includes(item.id) ? "Elected" : question.outcome?.tied?.includes(item.id) ? "Tied" : ""])
  : question.kind === "RATING" ? question.ratings.map((item) => [question.text, `${item.value} of 5`, item.votes, question.answered ? Math.round((item.votes / question.answered) * 1000) / 10 : 0, ""])
    : question.texts.map((item) => [question.text, item.text, "", "", item.by])));

function Result({ id, canPublish }) {
  const load = useCallback(() => votingApi.results(id), [id]);
  const { data, error, isLoading, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const publish = async (show) => {
    setProblem("");
    try {
      await votingApi.publishResults(id, show);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const print = () => {
    try {
      const { ballot, count } = data;
      printPage({
        title: ballot.title,
        body: `<h1>${escapeHtml(ballot.title)}</h1><p>${escapeHtml(KIND_WORDS[ballot.kind])}. Closed ${escapeHtml(formatDateTime(ballot.closesAt))}. ${ballot.voted} of ${ballot.voters} voted (${count.turnout}%).</p>${count.questions.filter((item) => item.kind !== "TEXT").map((item) => `<h2>${escapeHtml(item.text)}</h2>${item.outcome?.text ? `<p>${escapeHtml(item.outcome.text)}</p>` : ""}${tableHtml(["Choice", "Votes", "%", ""], rowsOf({ questions: [item] }).map((row) => row.slice(1)))}`).join("")}<div class="sign"><span>Election officer</span><span>Witness</span></div>`,
      });
    } catch (err) {
      setProblem(err.message);
    }
  };
  return (
    <div className="space-y-4">
      <ErrorBanner message={error || problem} />
      {isLoading && <p className="text-sm text-slate-500">Counting...</p>}
      {data && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-slate-700"><VoteBadge state={data.ballot.state} /> {KIND_WORDS[data.ballot.kind]}, {data.open ? "closes" : "closed"} {formatDateTime(data.ballot.closesAt)}{data.ballot.resultsAt ? `, results published ${formatDateTime(data.ballot.resultsAt)}` : ""}</p>
            {!data.open && <div className="flex flex-wrap gap-3">
              <button disabled={data.count.tooFew} onClick={print} className={`${secondaryButton} disabled:opacity-50`}>Print</button>
              <button disabled={data.count.tooFew} onClick={() => saveCsv(`${data.ballot.title}.csv`, ["Question", "Choice or answer", "Votes", "%", "Note"], rowsOf(data.count))} className={`${secondaryButton} disabled:opacity-50`}>Save as CSV</button>
              {canPublish && (data.ballot.resultsAt ? <button onClick={() => publish(false)} className={secondaryButton}>Hide results</button> : <button disabled={data.sealOk === false || data.count.tooFew} onClick={() => publish(true)} className={`${primaryButton} disabled:opacity-50`}>Publish results to voters</button>)}
            </div>}
          </div>
          {data.sealOk === false && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">The papers in the box do not match the first count or the number of people who voted. Something was changed in the database after voting closed, so this result must not be used.</p>}
          <StatGrid stats={[{ label: "On the voter list", value: data.ballot.voters }, { label: "Voted", value: data.ballot.voted }, { label: "Turnout", value: `${data.count.turnout}%`, color: data.count.quorumMet === false ? "text-amber-700" : "" }, ...(data.ballot.quorum ? [{ label: "Turnout needed", value: `${data.ballot.quorum}%` }] : [])]} />
          <section className="rounded-xl border border-slate-200 bg-white p-4">
            {data.open && data.ballot.kind !== "SURVEY" ? <p className="text-sm text-slate-700">The count is shown after voting closes, so nobody can be influenced by it.</p> : <CountView count={data.count} />}
          </section>
        </>
      )}
    </div>
  );
}

function Results() {
  const { can, isReady } = useMe();
  const wanted = useSearchParams().get("vote") || "";
  const [chosen, setChosen] = useState("");
  const { data, error } = useData(votingApi.list);
  if (isReady && !can("voting.read")) return <NoAccess />;
  const counted = (data || []).filter((item) => ["OPEN", "CLOSED"].includes(item.state));
  const id = chosen || wanted || counted.find((item) => item.state === "CLOSED")?.id || counted[0]?.id || "";
  return (
    <SystemShell title="Results" subtitle="Turnout while voting is open, and the count after it closes." crumbs={votingCrumbs}>
      <ErrorBanner message={error} />
      {data && !counted.length && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">No vote has opened yet.</p>}
      {counted.length > 0 && <select aria-label="Vote" value={id} onChange={(e) => setChosen(e.target.value)} className={`${filterClass} max-w-full`}>{counted.map((item) => <option key={item.id} value={item.id}>{item.title} ({KIND_WORDS[item.kind]})</option>)}</select>}
      {id && <Result key={id} id={id} canPublish={can("voting.approve")} />}
    </SystemShell>
  );
}

export default function ResultsPage() {
  return <Suspense fallback={null}><Results /></Suspense>;
}
