"use client";

import { useCallback, useState } from "react";
import { applicationsApi } from "@/lib/applicationsApi";
import { ErrorBanner, friendlyError, inputClass, linkButton, primaryButton, useData } from "@/components/erp/ui";

// Draws a flow: who signs or approves, in which order, only when, how long each has, and what
// happens when nobody answers in time. Used for the built-in kinds and for the institution's own.

const OPERATORS = {
  number: { gt: "is more than", gte: "is at least", lt: "is less than", lte: "is at most", equals: "is" },
  choice: { equals: "is", notEquals: "is not" },
  text: { contains: "contains", equals: "is", notEquals: "is not" },
};
const LATE = {
  REMIND: "Remind them again (up to 3 times, a day apart)",
  TELL: "Remind them, and tell someone else",
  ESCALATE: "Give it to someone else",
  SKIP: "Go on without this step",
};
const small = "rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-blue-500";
const loadPeople = () => applicationsApi.people();
export const usePeople = () => useData(loadPeople).data || { users: [], roles: [] };
export const hoursText = (hours) => (!hours ? "" : hours % 24 === 0 ? `${hours / 24} day${hours === 24 ? "" : "s"}` : `${hours} hour${hours === 1 ? "" : "s"}`);

// A person, or everyone with a role.
export function WhoPicker({ value, onChange, people, label, extra = null }) {
  const type = value?.targetType || "ROLE";
  const list = type === "USER" ? people.users : people.roles;
  const gone = value?.target && !list.some((item) => item.id === value.target);
  return (
    <>
      <select aria-label={`${label}: person or role`} value={type} onChange={(e) => onChange({ targetType: e.target.value, target: "" })} className={small}>
        <option value="ROLE">Anyone with a role</option><option value="USER">One person</option>{extra}
      </select>
      {["ROLE", "USER"].includes(type) && (
        <select aria-label={`${label}: which one`} value={value?.target || ""} onChange={(e) => onChange({ targetType: type, target: e.target.value })} className={`${small} max-w-full`}>
          <option value="">Choose…</option>
          {gone && <option value={value.target}>{value.targetName || "Not active now"}</option>}
          {list.map((item) => <option key={item.id} value={item.id}>{item.name}{item.roleName ? ` (${item.roleName})` : ""}</option>)}
        </select>
      )}
    </>
  );
}

export function ConditionEditor({ value, onChange, facts, label, always = "always", prefix = "only when " }) {
  const fact = facts.find((item) => item.key === value?.field);
  const choose = (key) => {
    const next = facts.find((item) => item.key === key);
    onChange(next ? { field: key, operator: Object.keys(OPERATORS[next.type])[0], value: "" } : null);
  };
  return (
    <>
      <select aria-label={`${label}: condition`} value={value?.field || ""} onChange={(e) => choose(e.target.value)} className={`${small} max-w-full`}>
        <option value="">{always}</option>
        {facts.map((item) => <option key={item.key} value={item.key}>{prefix}“{item.label}”</option>)}
      </select>
      {fact && (
        <>
          <select aria-label={`${label}: comparison`} value={value.operator} onChange={(e) => onChange({ ...value, operator: e.target.value })} className={small}>
            {Object.entries(OPERATORS[fact.type]).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
          </select>
          {fact.options?.length ? (
            <select aria-label={`${label}: value`} value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} className={small}>
              <option value="">Choose…</option>{fact.options.map((option) => <option key={option}>{option}</option>)}
            </select>
          ) : (
            <input aria-label={`${label}: value`} type={fact.type === "number" ? "number" : "text"} value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} className={`${small} w-32`} />
          )}
        </>
      )}
    </>
  );
}

function TimeLimit({ value, onChange, label }) {
  const [unit, setUnit] = useState(value && value % 24 !== 0 ? 1 : 24);
  return (
    <>
      <input aria-label={`${label}: time limit`} type="number" min={1} placeholder="no limit" value={value ? Math.round((value / unit) * 100) / 100 : ""}
        onChange={(e) => onChange(e.target.value === "" ? null : Math.max(1, Math.round(Number(e.target.value) * unit)))} className={`${small} w-24`} />
      <select aria-label={`${label}: days or hours`} value={unit} onChange={(e) => { const next = Number(e.target.value); if (value) onChange(Math.max(1, Math.round((value / unit) * next))); setUnit(next); }} className={small}>
        <option value={24}>days</option><option value={1}>hours</option>
      </select>
    </>
  );
}

// How long a step (or the decision) may take, and what happens then.
export function LateEditor({ value, onChange, people, label, allowed }) {
  const set = (changes) => onChange({ dueHours: value.dueHours, onOverdue: value.onOverdue || "REMIND", overdueTo: value.overdueTo || null, ...changes });
  const needsSomeone = ["TELL", "ESCALATE"].includes(value.onOverdue);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
      <span>Answer within</span>
      <TimeLimit value={value.dueHours} onChange={(dueHours) => set({ dueHours })} label={label} />
      {value.dueHours ? (
        <>
          <span>If late:</span>
          <select aria-label={`${label}: when it is late`} value={value.onOverdue || "REMIND"} onChange={(e) => set({ onOverdue: e.target.value, overdueTo: null })} className={`${small} max-w-full`}>
            {allowed.map((id) => <option key={id} value={id}>{LATE[id]}</option>)}
          </select>
          {needsSomeone && <WhoPicker value={value.overdueTo} onChange={(overdueTo) => set({ overdueTo })} people={people} label={`${label}, when late`} />}
        </>
      ) : null}
    </div>
  );
}

export const blankStep = () => ({ kind: "APPROVAL", label: "", targetType: "ROLE", target: "", when: null, dueHours: null, onOverdue: "REMIND", overdueTo: null });
const lateMissing = (item) => Boolean(item.dueHours && ["TELL", "ESCALATE"].includes(item.onOverdue) && !item.overdueTo?.target);
const conditionMissing = (when) => Boolean(when?.field && (when.value === "" || when.value === undefined));
// What still has to be filled in, in words, or an empty text.
export const flowProblem = (steps, decision) => {
  const index = steps.findIndex((step) => (step.targetType !== "CLASS_TEACHER" && !step.target) || lateMissing(step) || conditionMissing(step.when));
  if (index >= 0) return `Step ${index + 1} is not complete.`;
  return lateMissing(decision) ? "Say who is told when the decision is late." : "";
};
export const stepsBody = (steps) => steps.map(({ kind, label, targetType, target, when, dueHours, onOverdue, overdueTo }) => ({ kind, label, targetType, target, when, dueHours, onOverdue, overdueTo }));

export function StepsEditor({ steps, onChange, people, facts, aboutStudent }) {
  const update = (index, changes) => onChange(steps.map((step, at) => (at === index ? { ...step, ...changes } : step)));
  const move = (index, by) => {
    const next = [...steps];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    onChange(next);
  };
  return (
    <>
      <ol className="space-y-3">
        {steps.map((step, index) => {
          const name = `Step ${index + 1}`;
          return (
            <li key={index} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-500">{index + 1}.</span>
                <input aria-label={`${name}: name`} placeholder="Name, for example Head of department" value={step.label || ""} onChange={(e) => update(index, { label: e.target.value })} maxLength={150} className={`${small} min-w-0 flex-1 basis-56`} />
                <span className="flex gap-2 text-sm">
                  <button type="button" disabled={index === 0} onClick={() => move(index, -1)} className="px-1 text-slate-600 disabled:opacity-30" aria-label={`Move step ${index + 1} up`}>↑</button>
                  <button type="button" disabled={index === steps.length - 1} onClick={() => move(index, 1)} className="px-1 text-slate-600 disabled:opacity-30" aria-label={`Move step ${index + 1} down`}>↓</button>
                  <button type="button" onClick={() => onChange(steps.filter((_, at) => at !== index))} className="font-medium text-red-600" aria-label={`Remove step ${index + 1}`}>Remove</button>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                <select aria-label={`${name}: sign or approve`} value={step.kind} onChange={(e) => update(index, { kind: e.target.value })} className={small}>
                  <option value="APPROVAL">Approval</option><option value="SIGNATURE">Signature</option>
                </select>
                <span>by</span>
                <WhoPicker value={step} onChange={(who) => update(index, who)} people={people} label={name}
                  extra={aboutStudent ? <option value="CLASS_TEACHER">The student&apos;s class teacher</option> : null} />
              </div>
              {facts.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                  <span>Ask</span>
                  <ConditionEditor value={step.when} onChange={(when) => update(index, { when })} facts={facts} label={name} />
                </div>
              )}
              <LateEditor value={step} onChange={(late) => update(index, late)} people={people} label={name} allowed={["REMIND", "TELL", "ESCALATE", "SKIP"]} />
            </li>
          );
        })}
      </ol>
      <button type="button" disabled={steps.length >= 10} onClick={() => onChange([...steps, blankStep()])} className={`${linkButton} text-sm disabled:opacity-40`}>+ Add a step</button>
    </>
  );
}

// The flow of one built-in kind of application, with "approval first" where the action could be done at once.
export function FlowEditor({ type, canGate = false, onSaved }) {
  const load = useCallback(() => applicationsApi.flow(type), [type]);
  const { data, error, isLoading } = useData(load);
  if (isLoading && !data) return <p className="text-sm text-slate-500">Loading...</p>;
  if (!data) return <ErrorBanner message={error} />;
  return <FlowForm key={`${data.type}:${data.updatedAt}`} flow={data} canGate={canGate} onSaved={onSaved} />;
}

function FlowForm({ flow, canGate, onSaved }) {
  const people = usePeople();
  const [steps, setSteps] = useState(flow.steps);
  const [decision, setDecision] = useState(flow.decision);
  const [gate, setGate] = useState(flow.gate);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const missing = flowProblem(steps, decision);
  const save = async () => {
    setSaving(true);
    setProblem("");
    try {
      await applicationsApi.saveFlow(flow.type, { steps: stepsBody(steps), decision, ...(gate && canGate ? { gate: { enabled: gate.enabled, above: gate.above || 0 } } : {}) });
      onSaved(`Saved the flow of “${flow.label}”. New requests follow it; the ones already sent keep theirs.`);
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-4">
      <ErrorBanner message={problem} />
      {gate && (
        <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-slate-700">
          <label className="flex items-start gap-2 font-medium text-slate-900">
            <input type="checkbox" className="mt-1" checked={gate.enabled} disabled={!canGate} onChange={(e) => setGate({ ...gate, enabled: e.target.checked })} />{gate.label}
          </label>
          <p>{gate.about}</p>
          {gate.enabled && gate.amount && (
            <label className="flex flex-wrap items-center gap-2">Only above Tk
              <input type="number" min={0} value={gate.above || ""} placeholder="0" disabled={!canGate} onChange={(e) => setGate({ ...gate, above: e.target.value })} className={`${small} w-32`} />
              <span className="text-slate-500">(empty: every amount)</span>
            </label>
          )}
          {!canGate && <p className="text-slate-500">Only someone who manages workflows can change this.</p>}
          {gate.enabled && flow.deciders < 2 && (
            <p className="font-medium text-amber-800">{flow.deciders === 0 ? "Nobody" : "Only one person"} can decide these now, and nobody decides their own request. Give the permission to at least one more person in System → Roles.</p>
          )}
        </div>
      )}
      <StepsEditor steps={steps} onChange={setSteps} people={people} facts={flow.facts} aboutStudent={flow.aboutStudent} />
      <div className="space-y-2 rounded-lg border border-dashed border-slate-300 bg-white p-3">
        <p className="text-sm text-slate-700"><strong>{steps.length + 1}. {flow.decisionLabel}</strong>: the final decision, always last and always made by a person.</p>
        <LateEditor value={decision} onChange={setDecision} people={people} label="Decision" allowed={["REMIND", "TELL"]} />
      </div>
      <p className="text-xs text-slate-500">Time limits run by the clock, weekends and holidays included. Nobody signs or decides their own request.</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={saving || Boolean(missing)} onClick={save} className={`${primaryButton} disabled:opacity-50`}>{saving ? "Saving..." : "Save flow"}</button>
        {missing && <span className="text-sm text-amber-700">{missing}</span>}
        {flow.updatedBy && <span className="text-xs text-slate-500">Last changed by {flow.updatedBy}</span>}
      </div>
    </div>
  );
}

export { inputClass, small as smallInput };
