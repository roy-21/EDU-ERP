"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { workflowApi } from "@/lib/workflowApi";
import { useMe } from "@/lib/useMe";
import { FlowEditor, hoursText } from "@/components/workflow/FlowDesigner";
import { ErrorBanner, ViewModal, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { Notice, Panel, Tag, WorkflowShell, WorkflowStatus } from "./workflowUi";

// One page of the workflow menu: the built-in kinds of request with their flows, and the
// institution's own workflows of that kind. "Own workflows" lists all of the institution's own.

const ROLE_NAMES = { ALL_STAFF: "all staff", STUDENT: "students", GUARDIAN: "guardians" };

function FlowLine({ steps, decision }) {
  return (
    <p className="text-sm text-slate-600">
      {steps.map((step, index) => (
        <span key={index}>
          {step.label}
          {step.when && <span className="text-slate-400"> (only when {step.when})</span>}
          {step.dueHours && <span className="text-slate-400"> (within {hoursText(step.dueHours)})</span>}
          <span aria-hidden="true"> → </span>
        </span>
      ))}
      <strong className="font-medium text-slate-800">{decision}</strong>
    </p>
  );
}

function BuiltIn({ item, onEdit }) {
  return (
    <li className="rounded-lg border border-slate-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-800">{item.label}</span>
          {item.gate && (item.gate.enabled ? <Tag tone="blue">Approval first{item.gate.above ? ` above Tk ${item.gate.above.toLocaleString("en-US")}` : ""}</Tag> : <Tag>Done at once, no approval</Tag>)}
          {item.open > 0 && <Tag tone="amber">{item.open} in progress</Tag>}
        </span>
        {item.canEdit && <button onClick={onEdit} className={secondaryButton} aria-label={`Change the flow of ${item.label}`}>Change flow</button>}
      </div>
      <div className="mt-2">
        {item.gate && !item.gate.enabled ? <p className="text-sm text-slate-500">Turn on “approval first” to send these through steps before they happen.</p>
          : <FlowLine steps={item.steps} decision={item.decisionLabel} />}
      </div>
    </li>
  );
}

function OwnWorkflows({ items, category, can, act }) {
  if (!items.length) return <p className="text-sm text-slate-500">None yet. Make one for any request your institution handles on paper: a room booking, a budget, permission for a study tour.</p>;
  return (
    <ul className="grid gap-3 lg:grid-cols-2">
      {items.map((item) => (
        <li key={item.id} className="space-y-2 rounded-lg border border-slate-200 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span aria-hidden="true">{item.icon}</span><span className="font-semibold text-slate-800">{item.name}</span><WorkflowStatus status={item.status} />
            {!category && item.category !== "GENERAL" && <Tag>{item.category[0] + item.category.slice(1).toLowerCase()}</Tag>}
          </div>
          {item.description && <p className="text-sm text-slate-600">{item.description}</p>}
          <p className="text-xs text-slate-500">
            {item.fields.length} question{item.fields.length === 1 ? "" : "s"} · sent by {item.starters.map((id) => ROLE_NAMES[id] || "chosen roles").filter((name, index, list) => list.indexOf(name) === index).join(", ")} · {item.requests} sent, {item.openRequests} in progress
          </p>
          <div className="flex flex-wrap gap-4 text-sm">
            {can("workflow.update") && <Link href={`/admin/workflow/design/${item.id}`} className={linkButton}>Open and change</Link>}
            {can("workflow.update") && item.status !== "ACTIVE" && <button className={linkButton} onClick={() => act(() => workflowApi.setStatus(item.id, "ACTIVE"), `“${item.name}” is open now.`)}>Open for requests</button>}
            {can("workflow.update") && item.status === "ACTIVE" && <button className={linkButton} onClick={() => act(() => workflowApi.setStatus(item.id, "PAUSED"), `“${item.name}” is paused. What was already sent goes on.`)}>Pause</button>}
            {can("workflow.delete") && item.requests === 0 && (
              <button className="font-medium text-red-600" onClick={() => window.confirm(`Delete “${item.name}”?`) && act(() => workflowApi.removeWorkflow(item.id), `“${item.name}” is deleted.`)}>Delete</button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Group({ group, allOwn, intro }) {
  const { can } = useMe();
  const load = useCallback(() => Promise.all([workflowApi.group(group), allOwn ? workflowApi.workflows() : null]), [group, allOwn]);
  const { data, error, isLoading, reload } = useData(load);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const act = async (work, message) => {
    setProblem("");
    setNotice("");
    try {
      await work();
      setNotice(message);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const [page, own] = data || [null, null];
  const builtIn = page && (
    <Panel title={allOwn ? "Other built-in requests" : "Built-in requests"} note={intro}>
      <ul className="space-y-3">{page.builtIn.map((item) => <BuiltIn key={item.type} item={item} onEdit={() => setEditing(item)} />)}</ul>
    </Panel>
  );
  return (
    <>
      <ErrorBanner message={error || problem} />
      <Notice>{notice}</Notice>
      {isLoading && !data && <p className="text-sm text-slate-500" role="status">Loading...</p>}
      {!allOwn && builtIn}
      {page && (
        <Panel title="Your own workflows" note="People send these from Application Management → Start a request; students and guardians from their portal."
          actions={can("workflow.create") && <Link href={`/admin/workflow/design/new?category=${group}`} className={primaryButton}>New workflow</Link>}>
          <OwnWorkflows items={own || page.custom} category={allOwn ? "" : group} can={can} act={act} />
        </Panel>
      )}
      {allOwn && builtIn}
      {editing && (
        <ViewModal title={`Flow: ${editing.label}`} wide onClose={() => setEditing(null)}>
          <FlowEditor type={editing.type} canGate={can("workflow.update") || can("application.manage_flows")} onSaved={(text) => { setEditing(null); setNotice(text); reload(); }} />
        </ViewModal>
      )}
    </>
  );
}

export default function GroupPage({ title, subtitle, ...rest }) {
  return <WorkflowShell title={title} subtitle={subtitle}><Group {...rest} /></WorkflowShell>;
}
