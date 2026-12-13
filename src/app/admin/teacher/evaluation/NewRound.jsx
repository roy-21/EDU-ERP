"use client";

import { useState } from "react";
import { feedbackApi } from "@/lib/peopleApi";
import { FormModal, SelectField, TextField, inputClass, linkButton } from "@/components/erp/ui";

const KINDS = [["RATING", "1 to 5"], ["TEXT", "In words"]];

export default function NewRound({ setup, today, onClose, onSaved }) {
  const [form, setForm] = useState({ name: "", sessionId: setup.sessions.find((item) => item.isCurrent)?.id || setup.sessions[0]?.id || "", closesOn: "", questions: setup.questions.map((item, index) => ({ ...item, key: index })) });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const change = (key, values) => set("questions")(form.questions.map((item) => (item.key === key ? { ...item, ...values } : item)));
  const add = () => set("questions")([...form.questions, { key: Math.max(-1, ...form.questions.map((item) => item.key)) + 1, text: "", kind: "RATING" }]);
  const submit = async () => onSaved(await feedbackApi.start({ name: form.name, sessionId: form.sessionId, closesOn: form.closesOn, questions: form.questions.map(({ text, kind }) => ({ text, kind })) }));
  return (
    <FormModal title="Ask the students" submitLabel="Open the Round" onSubmit={submit} onClose={onClose}>
      <TextField id="round-name" label="Name *" required maxLength={150} placeholder="Mid-term feedback" value={form.name} onChange={set("name")} />
      <TextField id="round-closes" label="Last day to answer *" type="date" min={today} required value={form.closesOn} onChange={set("closesOn")} />
      <SelectField id="round-session" label="Classes of session" wide value={form.sessionId} onChange={set("sessionId")} options={setup.sessions.map((item) => ({ value: item.id, label: item.name }))} />
      <fieldset className="space-y-2 sm:col-span-2">
        <legend className="text-sm font-medium text-slate-700">Questions, the same for every class</legend>
        {form.questions.map((item, index) => (
          <div key={item.key} className="flex flex-wrap items-center gap-2">
            <input aria-label={`Question ${index + 1}`} required maxLength={300} value={item.text} onChange={(e) => change(item.key, { text: e.target.value })} className={`${inputClass} min-w-[12rem] flex-1`} />
            <select aria-label={`Answer to question ${index + 1}`} value={item.kind} onChange={(e) => change(item.key, { kind: e.target.value })} className={`${inputClass} w-28`}>{KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <button type="button" aria-label={`Remove question ${index + 1}`} disabled={form.questions.length === 1} onClick={() => set("questions")(form.questions.filter((other) => other.key !== item.key))} className="px-2 text-lg text-slate-500 hover:text-red-700 disabled:opacity-40">×</button>
          </div>
        ))}
        {form.questions.length < 15 && <button type="button" onClick={add} className={linkButton}>Add a question</button>}
      </fieldset>
      <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700 sm:col-span-2">Students answer in their portal about each of their classes. Who has answered is kept, but never with the answers. You see the answers after the round is closed, and only for a class with at least {setup.least} of them.</p>
    </FormModal>
  );
}
