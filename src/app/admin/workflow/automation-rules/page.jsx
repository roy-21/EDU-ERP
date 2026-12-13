"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { workflowApi } from "@/lib/workflowApi";
import { useMe } from "@/lib/useMe";
import { ConditionEditor, smallInput, usePeople } from "@/components/workflow/FlowDesigner";
import { DataTable, ErrorBanner, ViewModal, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { Notice, Panel, Tag, WorkflowShell } from "../_components/workflowUi";

// "When this happens, and only if, do that." Rules tell people or start another workflow; they
// never sign or decide anything. The list below the rules shows every time one ran.

const WORD_HELP = {
  reference: "APP-2026-00012", title: "the request's title", type: "the kind of request", applicant: "who applied", status: "approved, rejected…", comment: "the last comment",
  student: "the student's name", invoice: "invoice number and title", amount: "what is left to pay", dueDate: "the due date", daysLate: "days late",
};
const blankNotice = (invoice) => (invoice
  ? { kind: "NOTIFY", to: "GUARDIANS", target: "", title: "Fee of {student} is overdue", message: "{amount} for {invoice} was due on {dueDate}.", email: false }
  : { kind: "NOTIFY", to: "APPLICANT", target: "", title: "{reference}: {title}", message: FOR_APPLICANT, email: false });
// The ready-made text speaks to the applicant; somebody else gets one that fits them. Text a person wrote is kept.
const FOR_APPLICANT = "Your request is {status}.";
const FOR_OTHERS = "{type} from {applicant}: {status}.";
const addressed = (action, to) => ({
  ...action, to, target: "",
  message: action.message === FOR_APPLICANT && to !== "APPLICANT" ? FOR_OTHERS : action.message === FOR_OTHERS && to === "APPLICANT" ? FOR_APPLICANT : action.message,
});
const EMPTY = { name: "", trigger: "SUBMITTED", applicationType: "", condition: null, daysLate: 3, actions: [blankNotice(false)], isActive: true };
const invoiceRule = (form) => form.trigger === "INVOICE_OVERDUE";

function ActionEditor({ action, index, onChange, onRemove, options, people, invoice }) {
  const recipients = options.recipients.filter((item) => !invoice || item.invoice);
  const words = invoice ? options.words.invoice : options.words.request;
  const name = `Action ${index + 1}`;
  const choices = action.to === "ROLE" ? people.roles : action.to === "USER" ? people.users : null;
  return (
    <li className="space-y-2 rounded-lg border border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <select aria-label={`${name}: what to do`} value={action.kind} onChange={(e) => onChange(e.target.value === "NOTIFY" ? blankNotice(invoice) : { kind: "START_WORKFLOW", workflowId: "" })} className={smallInput}>
          <option value="NOTIFY">Tell someone</option>{!invoice && <option value="START_WORKFLOW">Start a workflow</option>}
        </select>
        {action.kind === "NOTIFY" ? (
          <>
            <select aria-label={`${name}: who is told`} value={action.to} onChange={(e) => onChange(addressed(action, e.target.value))} className={smallInput}>
              {recipients.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
            {choices && (
              <select aria-label={`${name}: which one`} value={action.target} onChange={(e) => onChange({ ...action, target: e.target.value })} className={`${smallInput} max-w-full`}>
                <option value="">Choose…</option>
                {action.target && !choices.some((item) => item.id === action.target) && <option value={action.target}>{action.targetName || "Not active now"}</option>}
                {choices.map((item) => <option key={item.id} value={item.id}>{item.name}{item.roleName ? ` (${item.roleName})` : ""}</option>)}
              </select>
            )}
          </>
        ) : (
          <select aria-label={`${name}: workflow`} value={action.workflowId} onChange={(e) => onChange({ ...action, workflowId: e.target.value })} className={smallInput}>
            <option value="">Choose…</option>{options.workflows.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        )}
        <button type="button" onClick={onRemove} className="ml-auto text-sm font-medium text-red-600" aria-label={`Remove action ${index + 1}`}>Remove</button>
      </div>
      {action.kind === "NOTIFY" ? (
        <div className="space-y-2">
          <input aria-label={`${name}: title`} value={action.title} maxLength={150} onChange={(e) => onChange({ ...action, title: e.target.value })} placeholder="Title" className={inputClass} />
          <textarea aria-label={`${name}: message`} rows={2} value={action.message} maxLength={500} onChange={(e) => onChange({ ...action, message: e.target.value })} placeholder="Message" className={inputClass} />
          <p className="text-xs text-slate-500">You can use: {words.map((word) => <span key={word} className="mr-2 inline-block" title={WORD_HELP[word]}><code>{`{${word}}`}</code></span>)}</p>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={action.email} onChange={(e) => onChange({ ...action, email: e.target.checked })} /> Also by email, to people with an address</label>
        </div>
      ) : (
        <p className="text-xs text-slate-500">{options.workflows.length ? "It starts for the person who applied. Only open workflows without required questions can be started by a rule." : "None can be started yet: a rule needs an open workflow of your own without required questions."}</p>
      )}
    </li>
  );
}

function RuleForm({ rule, options, onClose, onSaved }) {
  const people = usePeople();
  const [form, setForm] = useState(rule);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));
  const invoice = invoiceRule(form);
  const facts = invoice ? options.invoiceFacts : options.types.find((type) => type.id === form.applicationType)?.facts || [];
  const chooseTrigger = (trigger) => {
    const next = trigger === "INVOICE_OVERDUE";
    set({ trigger, ...(next !== invoice ? { applicationType: "", condition: null, actions: [blankNotice(next)] } : {}) });
  };
  const incomplete = !form.name.trim() || !form.actions.length || (form.condition && (form.condition.value === "" || form.condition.value === undefined))
    || form.actions.some((action) => (action.kind === "START_WORKFLOW" ? !action.workflowId : !action.title.trim() || !action.message.trim() || (["ROLE", "USER"].includes(action.to) && !action.target)));
  const save = async () => {
    setSaving(true);
    setProblem("");
    try {
      await workflowApi.saveRule(form.id, form);
      onSaved(`Saved “${form.name}”. It acts on what happens from now on.`);
    } catch (err) {
      setProblem(friendlyError(err));
      setSaving(false);
    }
  };
  return (
    <ViewModal title={form.id ? "Change the rule" : "New rule"} wide onClose={onClose}
      actions={<button disabled={saving || incomplete} onClick={save} className={`${primaryButton} disabled:opacity-50`}>{saving ? "Saving..." : "Save rule"}</button>}>
      <ErrorBanner message={problem} />
      <label className="block text-sm font-medium text-slate-700">Name<input value={form.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} placeholder="For example: Tell the office about long leave" className={`${inputClass} mt-1`} /></label>
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <strong className="text-slate-800">When</strong>
        <select aria-label="When" value={form.trigger} onChange={(e) => chooseTrigger(e.target.value)} className={smallInput}>{options.triggers.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
        {invoice ? (
          <><span>by</span><input aria-label="Days after the due date" type="number" min={1} max={365} value={form.daysLate ?? ""} onChange={(e) => set({ daysLate: e.target.value })} className={`${smallInput} w-20`} /><span>days (tuition and other student fees, not hostel rent)</span></>
        ) : (
          <><span>of</span><select aria-label="Kind of request" value={form.applicationType || ""} onChange={(e) => set({ applicationType: e.target.value, condition: null })} className={`${smallInput} max-w-full`}>
            <option value="">every kind</option>{options.types.map((type) => <option key={type.id} value={type.id}>{type.label}</option>)}
          </select></>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <strong className="text-slate-800">Only if</strong>
        {facts.length ? <ConditionEditor value={form.condition} onChange={(condition) => set({ condition })} facts={facts} label="Rule" always="always, no condition" prefix="" /> : <span>Choose one kind of request to add a condition.</span>}
      </div>
      <div className="space-y-2">
        <strong className="text-sm text-slate-800">Do this</strong>
        <ul className="space-y-3">
          {form.actions.map((action, index) => (
            <ActionEditor key={index} action={action} index={index} options={options} people={people} invoice={invoice}
              onChange={(next) => set({ actions: form.actions.map((item, at) => (at === index ? next : item)) })} onRemove={() => set({ actions: form.actions.filter((_, at) => at !== index) })} />
          ))}
        </ul>
        <button type="button" disabled={form.actions.length >= 5} onClick={() => set({ actions: [...form.actions, blankNotice(invoice)] })} className={`${linkButton} text-sm disabled:opacity-40`}>+ Add an action</button>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={form.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> This rule is on</label>
    </ViewModal>
  );
}

const actionText = (action) => (action.kind === "START_WORKFLOW" ? `Start “${action.workflowName}”` : `Tell ${action.targetName[0].toLowerCase()}${action.targetName.slice(1)}${action.email ? ", also by email" : ""}`);

function Rules() {
  const { can } = useMe();
  const load = useCallback(() => Promise.all([workflowApi.rules(), workflowApi.ruleOptions(), workflowApi.runs()]), []);
  const { data, error, isLoading, reload } = useData(load);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [rules, options, runs] = data || [[], null, []];
  const done = (text) => { setEditing(null); setNotice(text); reload(); };
  const act = async (work, text) => {
    setProblem("");
    try {
      await work();
      done(text);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <>
      <ErrorBanner message={error || problem} />
      <Notice>{notice}</Notice>
      <Panel title="Rules" note="A rule can tell people or start one of your own workflows. It never signs, approves or rejects: people do that."
        actions={options && can("workflow.create") && <button onClick={() => setEditing(EMPTY)} className={primaryButton}>New rule</button>}>
        <DataTable columns={["Rule", "When", "Then", "Runs", ""]} isLoading={isLoading && !data} hasRows={rules.length > 0} emptyMessage="No rules yet.">
          {rules.map((rule) => (
            <tr key={rule.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><span className="font-medium text-slate-800">{rule.name}</span><span className="mt-1 block">{rule.isActive ? <Tag tone="green">On</Tag> : <Tag>Off</Tag>}</span></td>
              <td className="px-4 py-3 text-slate-700">{rule.triggerLabel}{rule.daysLate ? ` by ${rule.daysLate} day${rule.daysLate === 1 ? "" : "s"}` : ""}<span className="block text-xs text-slate-500">{rule.typeLabel}{rule.condition ? `, only if ${rule.condition.label}` : ""}</span></td>
              <td className="px-4 py-3 text-slate-700">{rule.actions.map((action, index) => <span key={index} className="block">{actionText(action)}</span>)}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{rule.runs}{rule.failures > 0 && <span className="ml-2"><Tag tone="red">{rule.failures} failed</Tag></span>}{rule.lastRunAt && <span className="block text-xs text-slate-500">{formatDateTime(rule.lastRunAt)}</span>}</td>
              <td className="px-4 py-3">
                <span className="flex flex-wrap gap-3 text-sm">
                  {can("workflow.update") && <button onClick={() => setEditing({ ...rule, applicationType: rule.applicationType || "" })} className={linkButton} aria-label={`Change ${rule.name}`}>Change</button>}
                  {can("workflow.update") && <button onClick={() => act(() => workflowApi.saveRule(rule.id, { ...rule, isActive: !rule.isActive }), `“${rule.name}” is ${rule.isActive ? "off" : "on"} now.`)} className={linkButton} aria-label={`Turn ${rule.name} ${rule.isActive ? "off" : "on"}`}>Turn {rule.isActive ? "off" : "on"}</button>}
                  {can("workflow.delete") && <button onClick={() => window.confirm(`Delete “${rule.name}” and its run list?`) && act(() => workflowApi.removeRule(rule.id), "Deleted.")} className="font-medium text-red-600" aria-label={`Delete ${rule.name}`}>Delete</button>}
                </span>
              </td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      <Panel title="What the rules did" note="The last 100 times, newest first. Rules are checked every 20 seconds." actions={<button onClick={reload} className={secondaryButton}>Refresh</button>}>
        <DataTable columns={["When", "Rule", "About", "Result"]} hasRows={runs.length > 0} emptyMessage="No rule has run yet." minWidth="min-w-[640px]">
          {runs.map((run) => (
            <tr key={run.id} className="border-b border-slate-100 align-top">
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{formatDateTime(run.ranAt)}</td>
              <td className="px-4 py-3 text-slate-800">{run.ruleName}</td>
              <td className="px-4 py-3 text-slate-700">{run.applicationId ? <Link href={`/admin/application/${run.applicationId}`} className="text-blue-600 hover:text-blue-800">{run.subject.split(":")[0]}</Link> : run.subject}</td>
              <td className="px-4 py-3 text-slate-700">{run.status === "FAILED" && <Tag tone="red">Failed</Tag>} {run.detail}</td>
            </tr>
          ))}
        </DataTable>
      </Panel>
      {editing && options && <RuleForm key={editing.id || "new"} rule={editing} options={options} onClose={() => setEditing(null)} onSaved={done} />}
    </>
  );
}

export default function AutomationRulesPage() {
  return (
    <WorkflowShell title="Automation Rules" subtitle="When something happens to a request, or a fee is overdue, tell the right people or start the next workflow.">
      <Rules />
    </WorkflowShell>
  );
}
