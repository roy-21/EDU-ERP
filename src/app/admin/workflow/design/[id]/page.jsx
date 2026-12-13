"use client";

import { Suspense, useCallback, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { workflowApi } from "@/lib/workflowApi";
import { useMe } from "@/lib/useMe";
import FieldDesigner, { blankField, finishFields } from "@/components/erp/FieldDesigner";
import DynamicFields from "@/components/erp/DynamicForm";
import { LateEditor, StepsEditor, WhoPicker, flowProblem, smallInput, stepsBody, usePeople } from "@/components/workflow/FlowDesigner";
import { ErrorBanner, NoAccess, inputClass, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { CATEGORIES, Panel, WorkflowShell } from "../../_components/workflowUi";

// Designs one workflow of the institution's own, in four parts: what it is and who may send it,
// its questions, its steps, and who decides.

const PARTS = [["about", "1. About"], ["questions", "2. Questions"], ["steps", "3. Steps"], ["decision", "4. Decision"]];
const ICONS = ["📄", "📝", "🏫", "🚌", "🏢", "💰", "🔑", "🎒", "🔬", "🎭", "🛠️", "❓"];
const PORTAL = ["STUDENT", "GUARDIAN"];
const EMPTY = {
  name: "", icon: "📄", description: "", category: "GENERAL", status: "DRAFT", starters: [], fields: [blankField()], document: { enabled: false, label: "", required: false },
  decision: { label: "", targetType: "PERMISSION", target: "" }, steps: [], late: { dueHours: null, onOverdue: "REMIND", overdueTo: null },
};
const fromServer = (item) => ({
  name: item.name, icon: item.icon, description: item.description, category: item.category, status: item.status, starters: item.starters, fields: item.fields,
  document: item.document ? { enabled: true, ...item.document } : { enabled: false, label: "", required: false },
  decision: item.decision, steps: item.flow.steps, late: item.flow.decision,
});

// The same answers the server lets a condition look at.
const factsOf = (fields) => fields.filter((field) => field.id && field.label && !["date", "email", "phone"].includes(field.type)).map((field) => ({
  key: field.id, label: field.label, type: field.type === "number" ? "number" : ["select", "radio", "multiselect", "checkbox"].includes(field.type) ? "choice" : "text",
  options: field.type === "checkbox" ? ["Yes", "No"] : field.options || [],
}));

function Starters({ value, onChange, roles }) {
  const toggle = (id) => onChange(value.includes(id) ? value.filter((item) => item !== id) : [...value, id]);
  const box = (id, label) => (
    <label key={id} className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={value.includes(id)} onChange={() => toggle(id)} />{label}</label>
  );
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-slate-700">Who may send it</legend>
      <div className="grid gap-2 sm:grid-cols-3">{box("ALL_STAFF", "Every staff member and teacher")}{box("STUDENT", "Students")}{box("GUARDIAN", "Guardians, for their child")}</div>
      {!value.includes("ALL_STAFF") && (
        <div className="grid gap-2 border-t border-slate-100 pt-2 sm:grid-cols-3">{roles.map((role) => box(role.id, role.name))}</div>
      )}
    </fieldset>
  );
}

function Preview({ form }) {
  const [values, setValues] = useState({});
  const fields = finishFields(form.fields).filter((field) => field.label);
  if (!fields.length) return <p className="text-sm text-slate-500">Add a question to see the form.</p>;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <DynamicFields fields={fields} values={values} onChange={setValues} idPrefix="preview" />
      {form.document.enabled && <p className="text-sm text-slate-600 sm:col-span-2">📎 {form.document.label || "Attachment"}{form.document.required ? " *" : ""} (PDF or picture, up to 3 MB)</p>}
    </div>
  );
}

function Designer({ id, initial }) {
  const router = useRouter();
  const people = usePeople();
  const [form, setForm] = useState(initial);
  const [part, setPart] = useState("about");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));
  const aboutStudent = form.starters.length > 0 && form.starters.every((item) => PORTAL.includes(item));
  const facts = factsOf(form.fields);
  // A question gets its permanent name when this part is left, so the steps can refer to it.
  const go = (next) => {
    if (part === "questions") set({ fields: finishFields(form.fields) });
    setPart(next);
  };
  const decisionMissing = form.decision.targetType !== "PERMISSION" && !form.decision.target;
  const missing = !form.name.trim() ? "Give it a name." : !form.starters.length ? "Choose who may send it." : form.fields.some((field) => !field.label.trim()) ? "Every question needs a label."
    : decisionMissing ? "Choose who decides." : flowProblem(form.steps, form.late);

  const save = async (status) => {
    setSaving(true);
    setProblem("");
    try {
      const { steps, late, ...rest } = form;
      await workflowApi.saveWorkflow(id, { ...rest, status, fields: finishFields(form.fields), flow: { steps: stepsBody(steps), decision: late } });
      router.push(form.category === "GENERAL" ? "/admin/workflow/approval-workflow" : `/admin/workflow/${form.category.toLowerCase()}-workflow`);
    } catch (err) {
      setProblem(friendlyError(err));
      setSaving(false);
    }
  };

  return (
    <>
      <ErrorBanner message={problem} />
      <div role="tablist" aria-label="Parts of the workflow" className="flex flex-wrap gap-2 border-b border-slate-200">
        {PARTS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={part === key} onClick={() => go(key)} className={`px-4 py-2 text-sm font-medium ${part === key ? "border-b-2 border-blue-600 text-blue-700" : "text-slate-500 hover:text-slate-700"}`}>{label}</button>
        ))}
      </div>

      {part === "about" && (
        <Panel title="What it is and who may send it">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium text-slate-700">Name<input value={form.name} maxLength={100} onChange={(e) => set({ name: e.target.value })} placeholder="For example: Room booking" className={`${inputClass} mt-1`} /></label>
            <label className="text-sm font-medium text-slate-700">Kind
              <select value={form.category} onChange={(e) => set({ category: e.target.value })} className={`${inputClass} mt-1`}>{CATEGORIES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
            </label>
            <label className="text-sm font-medium text-slate-700 sm:col-span-2">What it is for<textarea rows={2} maxLength={500} value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="People read this before they send it." className={`${inputClass} mt-1`} /></label>
            <div role="radiogroup" aria-label="Icon" className="flex flex-wrap gap-1 sm:col-span-2">
              {[...new Set([form.icon, ...ICONS])].map((icon) => (
                <button key={icon} type="button" role="radio" aria-checked={form.icon === icon} aria-label={`Icon ${icon}`} onClick={() => set({ icon })} className={`rounded-lg border px-2.5 py-1 text-lg ${form.icon === icon ? "border-blue-500 bg-blue-50" : "border-slate-200"}`}>{icon}</button>
              ))}
            </div>
            <div className="sm:col-span-2"><Starters value={form.starters} onChange={(starters) => set({ starters })} roles={people.roles} /></div>
          </div>
        </Panel>
      )}

      {part === "questions" && (
        <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
          <Panel title="Questions" note="What the person fills in. A question can be shown only when an earlier one has a certain answer.">
            <FieldDesigner fields={form.fields} onChange={(fields) => set({ fields })} />
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-4 text-sm text-slate-700">
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.document.enabled} onChange={(e) => set({ document: { ...form.document, enabled: e.target.checked } })} /> Ask for an attachment (PDF or picture, up to 3 MB)</label>
              {form.document.enabled && (
                <div className="flex flex-wrap items-center gap-3">
                  <input aria-label="Name of the attachment" value={form.document.label} maxLength={150} placeholder="For example: Budget sheet" onChange={(e) => set({ document: { ...form.document, label: e.target.value } })} className={`${smallInput} w-64`} />
                  <label className="flex items-center gap-2"><input type="checkbox" checked={form.document.required} onChange={(e) => set({ document: { ...form.document, required: e.target.checked } })} /> Required</label>
                </div>
              )}
            </div>
          </Panel>
          <Panel title="How it will look"><Preview form={form} /></Panel>
        </div>
      )}

      {part === "steps" && (
        <Panel title="Steps before the decision" note="In this order. Leave it empty when only the decision is needed. Nobody signs their own request.">
          <div className="space-y-3"><StepsEditor steps={form.steps} onChange={(steps) => set({ steps })} people={people} facts={facts} aboutStudent={aboutStudent} /></div>
          {!aboutStudent && <p className="mt-3 text-xs text-slate-500">A step can go to the student&apos;s class teacher when only students and guardians may send the request.</p>}
        </Panel>
      )}

      {part === "decision" && (
        <Panel title="The final decision" note="Always last, and always made by a person.">
          <div className="space-y-4">
            <label className="block max-w-md text-sm font-medium text-slate-700">What to call it<input value={form.decision.label} maxLength={100} placeholder="For example: Principal's decision" onChange={(e) => set({ decision: { ...form.decision, label: e.target.value } })} className={`${inputClass} mt-1`} /></label>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <span>Decided by</span>
              <WhoPicker value={form.decision} people={people} label="Decision" onChange={(who) => set({ decision: { label: form.decision.label, ...who }, late: who.targetType === "PERMISSION" && form.late.onOverdue === "ESCALATE" ? { ...form.late, onOverdue: "REMIND", overdueTo: null } : form.late })}
                extra={<option value="PERMISSION">Anyone who may approve workflow requests</option>} />
            </div>
            <LateEditor value={form.late} onChange={(late) => set({ late })} people={people} label="Decision" allowed={form.decision.targetType === "PERMISSION" ? ["REMIND", "TELL"] : ["REMIND", "TELL", "ESCALATE"]} />
            <p className="text-xs text-slate-500">Time limits run by the clock, weekends and holidays included.</p>
          </div>
        </Panel>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button disabled={saving || Boolean(missing)} onClick={() => save("ACTIVE")} className={`${primaryButton} disabled:opacity-50`}>{saving ? "Saving..." : initial.status === "ACTIVE" ? "Save" : "Save and open for requests"}</button>
        {initial.status !== "ACTIVE" && <button disabled={saving || Boolean(missing)} onClick={() => save(initial.status)} className={`${secondaryButton} disabled:opacity-50`}>{initial.status === "PAUSED" ? "Save, keep paused" : "Save as a draft"}</button>}
        {missing ? <span className="text-sm text-amber-700">{missing}</span> : id && <span className="text-sm text-slate-500">Requests already sent keep their own questions and steps.</span>}
      </div>
    </>
  );
}

function Load() {
  const { id } = useParams();
  const category = useSearchParams().get("category");
  const { can } = useMe();
  const isNew = id === "new";
  const load = useCallback(() => (isNew ? Promise.resolve(null) : workflowApi.workflow(id)), [id, isNew]);
  const { data, error, isLoading } = useData(load);
  if (!can(isNew ? "workflow.create" : "workflow.update")) return <NoAccess message="You can look at workflows, but not change them." />;
  if (isNew) return <Designer id={null} initial={{ ...EMPTY, category: CATEGORIES.some(([key]) => key === category) ? category : "GENERAL" }} />;
  if (isLoading && !data) return <p className="text-sm text-slate-500" role="status">Loading...</p>;
  return data ? <Designer key={data.updatedAt} id={data.id} initial={fromServer(data)} /> : <ErrorBanner message={error} />;
}

export default function WorkflowDesignPage() {
  return (
    <WorkflowShell title="Design a workflow" subtitle="A request of your institution's own: its questions, its steps, and who decides.">
      <Suspense fallback={<p className="text-sm text-slate-500" role="status">Loading...</p>}><Load /></Suspense>
    </WorkflowShell>
  );
}
