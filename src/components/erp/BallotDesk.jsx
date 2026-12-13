"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { structureApi } from "@/lib/academicsApi";
import { votingApi } from "@/lib/votingApi";
import { useMe } from "@/lib/useMe";
import { KIND_WORDS, VoteBadge, votingCrumbs } from "@/components/erp/VotingParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, ViewModal, dangerButton, filterClass, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const WHO = [["STUDENT", "Students"], ["TEACHER", "Teachers"], ["STAFF", "Other staff"], ["GUARDIAN", "Guardians"]];
const loadPlaces = () => Promise.all([structureApi.list("departments"), structureApi.list("programs")]);
// datetime-local has no zone: it is the time on this person's clock.
const toLocal = (iso) => { const at = new Date(iso); return new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const inDays = (days) => toLocal(new Date(Date.now() + days * 86400000));
const newQuestion = (kind) => ({ text: "", kind: "CHOICE", maxChoices: 1, isRequired: kind === "SURVEY", options: kind === "REFERENDUM" ? [{ label: "Yes", detail: "" }, { label: "No", detail: "" }] : [{ label: "", detail: "" }, { label: "", detail: "" }] });

function QuestionEditor({ kind, question, index, onChange, onRemove }) {
  const election = kind.endsWith("ELECTION");
  const set = (values) => onChange({ ...question, ...values });
  const setOption = (at, values) => set({ options: question.options.map((item, n) => (n === at ? { ...item, ...values } : item)) });
  return (
    <fieldset className="space-y-3 rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-sm font-medium text-slate-700">{election ? `Post ${index + 1}` : kind === "REFERENDUM" ? "The question" : `Question ${index + 1}`}</legend>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm text-slate-700 sm:col-span-2">{election ? "Post *" : "Question *"}<input id={`vq-text-${index}`} value={question.text} maxLength={500} required onChange={(e) => set({ text: e.target.value })} placeholder={election ? "President" : ""} className={inputClass} /></label>
        {kind === "SURVEY" && <label className="text-sm text-slate-700">Answered by<select id={`vq-kind-${index}`} value={question.kind} onChange={(e) => set({ kind: e.target.value })} className={inputClass}><option value="CHOICE">Choosing</option><option value="RATING">Rating 1 to 5</option><option value="TEXT">Writing</option></select></label>}
        {question.kind === "CHOICE" && kind !== "REFERENDUM" && <label className="text-sm text-slate-700">{election ? "Places to fill" : "Most choices"}<input type="number" min={1} max={Math.max(1, question.options.length)} value={question.maxChoices} onChange={(e) => set({ maxChoices: Number(e.target.value) })} className={inputClass} /></label>}
      </div>
      {question.kind === "CHOICE" && question.options.map((item, at) => (
        <div key={at} className="grid gap-2 sm:grid-cols-[1fr_1.5fr_auto]">
          <input aria-label={`${election ? "Candidate" : "Choice"} ${at + 1} of ${index + 1}`} placeholder={election ? "Candidate" : `Choice ${at + 1}`} required value={item.label} maxLength={200} onChange={(e) => setOption(at, { label: e.target.value })} className={inputClass} />
          <input aria-label={`About ${election ? "candidate" : "choice"} ${at + 1} of ${index + 1}`} placeholder={election ? "Department, year, what they stand for" : "More about it (optional)"} value={item.detail} maxLength={2000} onChange={(e) => setOption(at, { detail: e.target.value })} className={inputClass} />
          <button type="button" disabled={question.options.length <= (election ? 1 : 2)} onClick={() => set({ options: question.options.filter((_, n) => n !== at) })} className={`${dangerButton} text-sm disabled:opacity-40`}>Remove</button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-4 text-sm">
        {question.kind === "CHOICE" && kind !== "REFERENDUM" && <button type="button" onClick={() => set({ options: [...question.options, { label: "", detail: "" }] })} className={linkButton}>{election ? "Add a candidate" : "Add a choice"}</button>}
        {kind === "SURVEY" && <label className="flex items-center gap-1.5 text-slate-700"><input type="checkbox" checked={question.isRequired} onChange={(e) => set({ isRequired: e.target.checked })} /> Must be answered</label>}
        {onRemove && <button type="button" onClick={onRemove} className={dangerButton}>{election ? "Remove this post" : "Remove this question"}</button>}
      </div>
    </fieldset>
  );
}

function BallotForm({ kind, item, onClose, onSaved }) {
  const { data: places } = useData(loadPlaces);
  const [departments, programs] = places || [[], []];
  const [form, setForm] = useState({
    title: item?.title || "", description: item?.description || "", opensAt: item ? toLocal(item.opensAt) : inDays(1), closesAt: item ? toLocal(item.closesAt) : inDays(8), isSecret: item?.isSecret !== false,
    quorum: String(item?.quorum ?? ""), passPercent: String(item?.passPercent ?? 51), audience: item?.audience || { who: ["STUDENT"], departmentIds: [], programIds: [], sectionIds: [] }, questions: item?.questions || [newQuestion(kind)],
  });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const setAudience = (values) => set("audience")({ ...form.audience, ...values });
  const election = kind.endsWith("ELECTION");
  const submit = async () => {
    await votingApi.save(item?.id, { ...form, kind, opensAt: new Date(form.opensAt).toISOString(), closesAt: new Date(form.closesAt).toISOString() });
    onSaved(`${form.title} saved as a draft.`);
  };
  const ticks = (legend, key, options, hint) => (
    <fieldset className="sm:col-span-2">
      <legend className="text-sm font-medium text-slate-700">{legend}</legend>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">{options.map(([id, label]) => <label key={id} className="flex items-center gap-1.5"><input type="checkbox" checked={form.audience[key].includes(id)} onChange={(e) => setAudience({ [key]: e.target.checked ? [...form.audience[key], id] : form.audience[key].filter((n) => n !== id) })} />{label}</label>)}</div>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </fieldset>
  );
  const students = kind === "STUDENT_ELECTION" || (!election && form.audience.who.includes("STUDENT"));
  return (
    <FormModal title={item ? `Change ${item.title}` : `New ${KIND_WORDS[kind].toLowerCase()}`} submitLabel="Save draft" onSubmit={submit} onClose={onClose}>
      <TextField id="vb-title" label="Title *" value={form.title} maxLength={200} onChange={set("title")} wide />
      <label className="block text-sm font-medium text-slate-700 sm:col-span-2">What voters should know<textarea id="vb-desc" rows={2} maxLength={4000} value={form.description} onChange={(e) => set("description")(e.target.value)} className={inputClass} /></label>
      <TextField id="vb-open" label="Voting opens *" type="datetime-local" value={form.opensAt} onChange={set("opensAt")} />
      <TextField id="vb-close" label="Voting closes *" type="datetime-local" value={form.closesAt} onChange={set("closesAt")} />
      {!election && ticks("Who may vote *", "who", WHO)}
      {(departments || []).length > 0 && ticks("Departments", "departmentIds", departments.map((d) => [d.id, d.name]), "None ticked: every department.")}
      {students && (programs || []).length > 0 && ticks("Programs", "programIds", programs.map((p) => [p.id, p.name]), "None ticked: every program.")}
      {kind !== "SURVEY" && <TextField id="vb-quorum" label="Lowest turnout to count, % (empty: none)" type="number" min="1" max="100" value={form.quorum} onChange={set("quorum")} />}
      {kind === "REFERENDUM" && <TextField id="vb-pass" label="Needed for the first choice to pass, %" type="number" min="1" max="100" value={form.passPercent} onChange={set("passPercent")} />}
      <div className="space-y-3 sm:col-span-2">
        {form.questions.map((question, index) => <QuestionEditor key={index} kind={kind} index={index} question={question} onChange={(next) => set("questions")(form.questions.map((old, n) => (n === index ? next : old)))} onRemove={form.questions.length > 1 ? () => set("questions")(form.questions.filter((_, n) => n !== index)) : null} />)}
        {kind !== "REFERENDUM" && <button type="button" onClick={() => set("questions")([...form.questions, newQuestion(kind)])} className={secondaryButton}>{election ? "Add a post" : "Add a question"}</button>}
      </div>
      {kind === "SURVEY"
        ? <label className="flex items-start gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.isSecret} onChange={(e) => set("isSecret")(e.target.checked)} className="mt-0.5" /><span>Secret answers. Without this, the people who run the survey see who answered what, and everyone is told so.</span></label>
        : <p className="text-xs text-slate-500 sm:col-span-2">Papers are always secret. After publishing, the questions and choices cannot change.</p>}
    </FormModal>
  );
}

function RollView({ ballot, canUpdate, onClose, onChanged }) {
  const [search, setSearch] = useState("");
  const load = useCallback(() => votingApi.roll(ballot.id, search), [ballot.id, search]);
  const { data, error, reload } = useData(load);
  const [notice, setNotice] = useState("");
  const run = async (work, text) => {
    try {
      setNotice(text(await work()));
      reload();
      onChanged();
    } catch (err) {
      setNotice(friendlyError(err));
    }
  };
  return (
    <ViewModal title={`Voter list: ${ballot.title}`} onClose={onClose} wide actions={canUpdate && <>
      {["SOON", "OPEN"].includes(ballot.state) && <button onClick={() => run(() => votingApi.updateRoll(ballot.id), (done) => (done.added ? `${done.added} voter(s) added.` : "Nobody new fits."))} className={secondaryButton}>Add people who joined since</button>}
      {ballot.state === "OPEN" && <button onClick={() => run(() => votingApi.remind(ballot.id), (done) => `${done.reminded} people reminded (once a day at most).`)} className={secondaryButton}>Remind those who have not voted</button>}
    </>}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <input aria-label="Find a voter" placeholder="Name or username" value={search} onChange={(e) => setSearch(e.target.value)} className={filterClass} />
      <DataTable columns={["Name", "Username", "Voted"]} hasRows={(data || []).length > 0} emptyMessage="Nobody matches." minWidth="min-w-[400px]">
        {(data || []).map((item) => <tr key={item.username} className="border-b border-slate-100"><td className="px-4 py-2 text-slate-800">{item.name}</td><td className="px-4 py-2 text-slate-600">{item.username}</td><td className="px-4 py-2 text-slate-700">{item.hasVoted ? "Yes" : "Not yet"}</td></tr>)}
      </DataTable>
      <p className="text-xs text-slate-500">The list shows who has voted, never what. The first 500 names are shown.</p>
    </ViewModal>
  );
}

function ChangeForm({ ballot, action, onClose, onSaved }) {
  const [form, setForm] = useState({ reason: "", closesAt: toLocal(new Date(new Date(ballot.closesAt).getTime() + 86400000)) });
  const words = { EXTEND: ["Give more time", "Extend"], CLOSE: ["Close voting now", "Close now"], CANCEL: ["Cancel this vote", "Cancel the vote"] }[action];
  return (
    <FormModal title={`${words[0]}: ${ballot.title}`} submitLabel={words[1]} onSubmit={async () => { await votingApi.change(ballot.id, { action, reason: form.reason, ...(action === "EXTEND" ? { closesAt: new Date(form.closesAt).toISOString() } : {}) }); onSaved("Done. The reason is shown to the voters."); }} onClose={onClose}>
      {action === "EXTEND" && <TextField id="vc-close" label="New closing time" type="datetime-local" value={form.closesAt} onChange={(value) => setForm({ ...form, closesAt: value })} />}
      <TextField id="vc-reason" label="Reason * (voters see it)" value={form.reason} maxLength={500} onChange={(value) => setForm({ ...form, reason: value })} />
      {action === "CANCEL" && <p className="text-sm text-amber-800 sm:col-span-2">Votes already given will not be counted.</p>}
    </FormModal>
  );
}

// The list of one kind of ballot (or of all secret ones), with everything a manager does.
export default function BallotDesk({ kind, secret, title, subtitle, intro }) {
  const { can, isReady } = useMe();
  const load = useCallback(() => votingApi.list(kind, secret), [kind, secret]);
  const { data, error, isLoading, reload } = useData(load);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  if (isReady && !can("voting.read")) return <NoAccess />;
  const run = async (work, text) => {
    setProblem("");
    try {
      const result = await work();
      setNotice(typeof text === "function" ? text(result) : text);
      reload();
      return result;
    } catch (err) {
      setProblem(friendlyError(err));
      return null;
    }
  };
  const change = async (item) => {
    const full = await votingApi.get(item.id).catch((err) => setProblem(friendlyError(err)));
    if (full) setModal({ type: "form", item: full });
  };
  const publish = async (item) => {
    const full = await votingApi.get(item.id).catch((err) => setProblem(friendlyError(err)));
    if (full && window.confirm(`Publish ${item.title}? ${full.eligible} people with an account may vote and will be told. The questions cannot change afterwards.`)) run(() => votingApi.publish(item.id), (done) => `${item.title} is published for ${done.voters} voter(s).`);
  };
  const saved = (text) => { setModal(null); setNotice(text); reload(); };
  return (
    <SystemShell title={title} subtitle={subtitle} crumbs={votingCrumbs} actions={can("voting.create") && <button onClick={() => setModal({ type: "form" })} className={primaryButton}>New {KIND_WORDS[kind || "SURVEY"].toLowerCase()}</button>}>
      <ErrorBanner message={error || problem} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {intro}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Title", "Voting time", "Turnout", "State", "Actions"]} isLoading={isLoading} hasRows={(data || []).length > 0} emptyMessage="Nothing here yet." minWidth="min-w-[860px]">
          {(data || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.title}</p><p className="text-xs text-slate-500">{kind ? "" : `${KIND_WORDS[item.kind]}, `}{item.questionCount} {kind?.endsWith("ELECTION") ? "post(s)" : "question(s)"}, {item.isSecret ? "secret" : "with names"}</p></td>
              <td className="px-4 py-3 text-slate-700">{formatDateTime(item.opensAt)}<span className="block text-xs text-slate-500">to {formatDateTime(item.closesAt)}</span></td>
              <td className="px-4 py-3 text-slate-700">{item.voters ? `${item.voted} of ${item.voters} (${Math.round((item.voted / item.voters) * 100)}%)` : "-"}</td>
              <td className="px-4 py-3"><VoteBadge state={item.state} />{item.statusNote && <span className="mt-1 block text-xs text-slate-500">{item.statusNote}</span>}{item.state === "CLOSED" && <span className="mt-1 block text-xs text-slate-500">{item.resultsAt ? "Results published" : "Results not published"}</span>}</td>
              <td className="px-4 py-3"><span className="flex flex-wrap gap-3">
                {item.state === "DRAFT" && can("voting.update") && <button onClick={() => change(item)} aria-label={`Change ${item.title}`} className={linkButton}>Change</button>}
                {item.state === "DRAFT" && can("voting.approve") && <button onClick={() => publish(item)} aria-label={`Publish ${item.title}`} className={linkButton}>Publish</button>}
                {item.state === "DRAFT" && can("voting.delete") && <button onClick={() => window.confirm(`Delete ${item.title}?`) && run(() => votingApi.remove(item.id), "Deleted.")} aria-label={`Delete ${item.title}`} className={dangerButton}>Delete</button>}
                {["OPEN", "CLOSED"].includes(item.state) && <Link href={`/admin/voting/result-analytics?vote=${item.id}`} aria-label={`Results of ${item.title}`} className={linkButton}>{item.state === "OPEN" ? "Turnout" : "Results"}</Link>}
                {item.state !== "DRAFT" && <button onClick={() => setModal({ type: "roll", item })} aria-label={`Voter list of ${item.title}`} className={linkButton}>Voter list</button>}
                {["SOON", "OPEN"].includes(item.state) && can("voting.approve") && <>
                  <button onClick={() => setModal({ type: "change", action: "EXTEND", item })} aria-label={`Extend ${item.title}`} className={linkButton}>Extend</button>
                  {item.state === "OPEN" && <button onClick={() => setModal({ type: "change", action: "CLOSE", item })} aria-label={`Close ${item.title}`} className={linkButton}>Close now</button>}
                  <button onClick={() => setModal({ type: "change", action: "CANCEL", item })} aria-label={`Cancel ${item.title}`} className={dangerButton}>Cancel</button>
                </>}
              </span></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal?.type === "form" && <BallotForm kind={modal.item?.kind || kind || "SURVEY"} item={modal.item} onClose={() => setModal(null)} onSaved={saved} />}
      {modal?.type === "roll" && <RollView ballot={modal.item} canUpdate={can("voting.update")} onClose={() => setModal(null)} onChanged={reload} />}
      {modal?.type === "change" && <ChangeForm ballot={modal.item} action={modal.action} onClose={() => setModal(null)} onSaved={saved} />}
    </SystemShell>
  );
}
