"use client";

import { useCallback, useState } from "react";
import { hrApi } from "@/lib/operationsApi";
import { useMe } from "@/lib/useMe";
import { ReviewView, hrCrumbs } from "@/components/erp/HrParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, StatGrid, SystemShell, TextField, dangerButton, filterClass, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const STATE = { SELF: "Waits for the person", REVIEW: "Waits for the reviewer", DONE: "Finished" };

function StartForm({ defaults, onClose, onSaved }) {
  const [form, setForm] = useState({ name: "", fromOn: "", toOn: "", dueOn: "", who: "ALL", criteria: defaults });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const setRow = (index, values) => set("criteria")(form.criteria.map((item, n) => (n === index ? { ...item, ...values } : item)));
  const total = form.criteria.reduce((sum, item) => sum + Number(item.weight || 0), 0);
  return (
    <FormModal title="Start a review round" submitLabel="Start" onSubmit={async () => { const cycle = await hrApi.startReviewCycle({ ...form, criteria: form.criteria.map((item) => ({ name: item.name, weight: Number(item.weight) })) }); onSaved(cycle); }} onClose={onClose}>
      <TextField id="rc-name" label="Name *" value={form.name} maxLength={120} onChange={set("name")} />
      <SelectField id="rc-who" label="For" value={form.who} onChange={set("who")} options={[{ value: "ALL", label: "Teachers and staff" }, { value: "TEACHER", label: "Teachers" }, { value: "STAFF", label: "Staff" }]} />
      <TextField id="rc-from" label="Work from *" type="date" value={form.fromOn} onChange={set("fromOn")} /><TextField id="rc-to" label="Work until *" type="date" value={form.toOn} onChange={set("toOn")} />
      <TextField id="rc-due" label="Finish by *" type="date" value={form.dueOn} onChange={set("dueOn")} />
      <fieldset className="space-y-2 sm:col-span-2">
        <legend className="text-sm font-medium text-slate-700">What is judged, with its share of the result</legend>
        {form.criteria.map((item, index) => <div key={index} className="grid grid-cols-[1fr_5rem_auto] gap-2"><input aria-label={`Criterion ${index + 1}`} required value={item.name} maxLength={120} onChange={(e) => setRow(index, { name: e.target.value })} className={inputClass} /><input aria-label={`Share of criterion ${index + 1}`} type="number" min={1} max={100} required value={item.weight} onChange={(e) => setRow(index, { weight: e.target.value })} className={inputClass} /><button type="button" disabled={form.criteria.length < 2} onClick={() => set("criteria")(form.criteria.filter((_, n) => n !== index))} className={`${dangerButton} text-sm disabled:opacity-40`}>Remove</button></div>)}
        <p className={`text-sm ${total === 100 ? "text-slate-600" : "text-red-700"}`}>Together {total}%{total === 100 ? "" : ", it must be 100%"}. <button type="button" onClick={() => set("criteria")([...form.criteria, { name: "", weight: "" }])} className={linkButton}>Add one</button></p>
      </fieldset>
    </FormModal>
  );
}

function Round({ id, can, onChanged }) {
  const load = useCallback(() => hrApi.reviewCycle(id), [id]);
  const { data: cycle, error, isLoading, reload } = useData(load);
  const loadPeople = useCallback(() => (can("hr.update") ? hrApi.reviewers() : Promise.resolve([])), [can]);
  const { data: reviewers } = useData(loadPeople);
  const [chosen, setChosen] = useState([]);
  const [reviewer, setReviewer] = useState("");
  const [open, setOpen] = useState("");
  const [state, setState] = useState({ text: "", bad: false });
  const refresh = () => { reload(); onChanged(); };
  const act = async (work, text) => {
    try {
      const result = await work();
      setState({ text: typeof text === "function" ? text(result) : text, bad: false });
      setChosen([]);
      refresh();
    } catch (err) {
      setState({ text: friendlyError(err), bad: true });
    }
  };
  const reviews = cycle?.reviews || [], waiting = reviews.filter((item) => !item.result);
  const isOpen = cycle?.status === "OPEN";
  return (
    <section className="space-y-4">
      <ErrorBanner message={error} />
      {state.text && <p role="status" className={`rounded-lg p-3 text-sm ${state.bad ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>{state.text}</p>}
      <StatGrid isLoading={isLoading} stats={[{ label: "People", value: cycle?.total }, { label: "Wrote about themselves", value: cycle?.selfDone }, { label: "Finished", value: cycle?.done, color: "text-green-700" }, { label: "Without a reviewer", value: cycle?.noReviewer, color: "text-amber-700" }, { label: "Average result", value: cycle?.average ? `${cycle.average.toFixed(2)} of 5` : "-" }]} />
      {isOpen && can("hr.update") && <div className="flex flex-wrap items-center gap-2"><select aria-label="Reviewer" value={reviewer} onChange={(e) => setReviewer(e.target.value)} className={filterClass}><option value="">Choose a reviewer</option>{(reviewers || []).map((user) => <option key={user.id} value={user.id}>{user.name} ({user.username})</option>)}</select><button disabled={!reviewer || !chosen.length} onClick={() => act(() => hrApi.assignReviewer(id, reviewer, chosen), (result) => `${result.changed} review(s) given to the reviewer.`)} className={`${primaryButton} disabled:opacity-50`}>Give {chosen.length || ""} ticked review(s)</button>{can("hr.approve") && <button onClick={() => window.confirm("Close this round? Nobody can write in it after that.") && act(() => hrApi.closeReviewCycle(id, false), "Round closed.")} className={secondaryButton}>Close the round</button>}</div>}
      {!isLoading && !isOpen && can("hr.approve") && <p className="text-sm text-slate-600">This round is closed. <button onClick={() => act(() => hrApi.closeReviewCycle(id, true), "Round opened again.")} className={linkButton}>Open it again</button></p>}
      <div className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Tick", "Employee", "Reviewer", "State", "Result", "Actions"]} isLoading={isLoading} hasRows={reviews.length > 0} emptyMessage="Nobody here." minWidth="min-w-[760px]">
          {waiting.length > 1 && isOpen && <tr className="border-b border-slate-100 bg-slate-50"><td className="px-4 py-2"><input type="checkbox" aria-label="Tick all that wait" checked={chosen.length === waiting.length} onChange={(e) => setChosen(e.target.checked ? waiting.map((item) => item.id) : [])} /></td><td colSpan={5} className="px-4 py-2 text-sm text-slate-600">All that wait</td></tr>}
          {reviews.map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-4 py-3">{!item.result && isOpen && <input type="checkbox" aria-label={`Tick ${item.fullName}`} checked={chosen.includes(item.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, item.id] : chosen.filter((n) => n !== item.id))} />}</td>
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.fullName}</p><p className="text-xs text-slate-500">{[item.designation, item.department].filter(Boolean).join(", ")}</p></td>
              <td className="px-4 py-3 text-slate-700">{item.reviewerName || "None"}</td><td className="px-4 py-3 text-slate-700">{STATE[item.status]}{item.result && (item.seenAt ? ", read" : ", not read")}</td><td className="px-4 py-3 font-medium text-slate-800">{item.result ? item.result.score.toFixed(2) : "-"}</td>
              <td className="px-4 py-3"><button onClick={() => setOpen(item.id)} aria-label={`Review of ${item.fullName}`} className={linkButton}>{item.result || !can("hr.approve") ? "Read" : "Open"}</button></td>
            </tr>
          ))}
        </DataTable>
      </div>
      {open && <ReviewView id={open} canWrite={can("hr.approve")} onClose={() => setOpen("")} onChanged={refresh} />}
    </section>
  );
}

export default function PerformancePage() {
  const { can, isReady } = useMe();
  const { data, error, reload } = useData(hrApi.reviewCycles);
  const [picked, setPicked] = useState("");
  const [starting, setStarting] = useState(false);
  if (isReady && !can("hr.read")) return <NoAccess />;
  const cycles = data?.cycles || [], current = picked || cycles[0]?.id || "";
  return (
    <SystemShell title="Performance reviews" subtitle="Each person writes first, then a reviewer scores 1 to 5. The person reads the result and may answer." crumbs={hrCrumbs} actions={can("hr.create") && data && <button onClick={() => setStarting(true)} className={primaryButton}>Start a review round</button>}>
      <ErrorBanner message={error} />
      {data && !cycles.length && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">No review round yet. A round covers a stretch of work, like a year.</p>}
      {cycles.length > 0 && <select aria-label="Round" value={current} onChange={(e) => setPicked(e.target.value)} className={filterClass}>{cycles.map((cycle) => <option key={cycle.id} value={cycle.id}>{cycle.name} ({cycle.done} of {cycle.total} finished{cycle.status === "CLOSED" ? ", closed" : ""})</option>)}</select>}
      {current && <Round key={current} id={current} can={can} onChanged={reload} />}
      {starting && <StartForm defaults={data?.defaults || []} onClose={() => setStarting(false)} onSaved={(cycle) => { setStarting(false); setPicked(cycle.id); reload(); }} />}
    </SystemShell>
  );
}
