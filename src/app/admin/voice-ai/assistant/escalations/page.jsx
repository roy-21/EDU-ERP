"use client";

import { useCallback, useState } from "react";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, filterClass, formatDateTime, inputClass, linkButton, dangerButton, useData } from "@/components/erp/ui";
import { CHANNEL_STATUS, CRUMBS, Notice, SectionTabs, StatusPill, textareaClass } from "../_components/assistantUi";
import { STAGE, StagePill, TimelineModal } from "../_components/workflowViews";

// Every forwarded question: who has it, where it stands, and its private timeline. Who may
// reassign, answer or close is decided by the server; buttons only follow it.

function AnswerForm({ escalation, onClose, onDone }) {
  const [answer, setAnswer] = useState("");
  const [answeredBy, setAnsweredBy] = useState(escalation.contactName || "");
  return (
    <FormModal title="Record an answer" submitLabel="Save for review" submitDisabled={!answer.trim()} onClose={onClose}
      onSubmit={async () => {
        await assistantApi.answerEscalation(escalation.id, { answer, answeredBy });
        onDone("Saved. It is waiting in Knowledge Review — accept it there before the assistant uses it.");
      }}>
      <p className="text-sm text-slate-700 sm:col-span-2"><span className="font-medium">Question:</span> {escalation.question}</p>
      <div className="sm:col-span-2">
        <label htmlFor="e-answer" className="mb-1 block text-sm font-medium text-slate-700">Answer *</label>
        <textarea id="e-answer" rows={5} value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={5000} className={textareaClass} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="e-by" className="mb-1 block text-sm font-medium text-slate-700">Answered by</label>
        <input id="e-by" value={answeredBy} onChange={(e) => setAnsweredBy(e.target.value)} maxLength={150} placeholder="e.g. Mr. Karim, by phone" className={inputClass} />
      </div>
    </FormModal>
  );
}

function AssignForm({ escalation, contacts, onClose, onDone }) {
  const [mode, setMode] = useState("auto");
  const [contactId, setContactId] = useState(escalation.contactId || "");
  const [reason, setReason] = useState("");
  const usable = contacts.filter((contact) => contact.isActive);
  return (
    <FormModal title="Assign to a responsible person" submitLabel="Assign" submitDisabled={mode === "manual" && !contactId} onClose={onClose}
      onSubmit={async () => {
        await assistantApi.reassign(escalation.id, mode === "auto" ? { auto: true, reason } : { contactId, reason });
        onDone("Assigned. The person sees it in their workspace (and by SMS or email if they use those).");
      }}>
      <p className="text-sm text-slate-700 sm:col-span-2"><span className="font-medium">Question:</span> {escalation.question}</p>
      <fieldset className="space-y-2 text-sm sm:col-span-2">
        <label className="flex items-start gap-2"><input type="radio" checked={mode === "auto"} onChange={() => setMode("auto")} className="mt-1" />
          <span><span className="font-medium">Least-loaded eligible person</span><span className="block text-slate-500">Someone other than the current person, with the fewest open questions and not on leave.</span></span></label>
        <label className="flex items-start gap-2"><input type="radio" checked={mode === "manual"} onChange={() => setMode("manual")} className="mt-1" />
          <span className="font-medium">Choose a person</span></label>
      </fieldset>
      {mode === "manual" && (
        <div className="sm:col-span-2">
          <select aria-label="Person" value={contactId} onChange={(e) => setContactId(e.target.value)} className={inputClass}>
            <option value="">Pick a person</option>
            {usable.map((contact) => (
              <option key={contact.id} value={contact.id} disabled={Boolean(contact.problem)}>
                {contact.name}{contact.title ? ` — ${contact.title}` : ""} · {contact.openCount ?? 0} open{contact.problem ? ` · ${contact.problem}` : ""}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="sm:col-span-2">
        <label htmlFor="a-reason" className="mb-1 block text-sm font-medium text-slate-700">Reason (kept in the timeline)</label>
        <input id="a-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={inputClass} />
      </div>
    </FormModal>
  );
}

function CloseForm({ escalation, onClose, onDone }) {
  const [note, setNote] = useState("");
  return (
    <FormModal title="Close without an answer" submitLabel="Close" submitDisabled={!note.trim()} onClose={onClose}
      onSubmit={async () => {
        await assistantApi.closeEscalation(escalation.id, note);
        onDone("Closed.");
      }}>
      <div className="sm:col-span-2">
        <label htmlFor="e-note" className="mb-1 block text-sm font-medium text-slate-700">Reason *</label>
        <input id="e-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputClass} />
      </div>
    </FormModal>
  );
}

export default function EscalationsPage() {
  const { can, isReady } = useMe();
  const canSee = can("voice-ai.manage_escalations", "voice-ai.reassign_questions", "voice-ai.view_history");
  const canManage = can("voice-ai.manage_escalations");
  const canReassign = can("voice-ai.reassign_questions", "voice-ai.manage_escalations");
  const [filters, setFilters] = useState({ stage: "", categoryId: "" });
  const load = useCallback(() => (canSee
    ? Promise.all([assistantApi.escalations(filters), canReassign ? assistantApi.contacts() : Promise.resolve([]), assistantApi.categories().catch(() => [])])
    : Promise.resolve([[], [], []])), [canSee, canReassign, filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [form, setForm] = useState(null);
  const [timelineId, setTimelineId] = useState(null);
  const [notice, setNotice] = useState("");
  const [items, contacts, categories] = data || [[], [], []];

  if (!isReady) return null;
  if (!canSee) return <NoAccess />;
  const done = (text) => {
    setForm(null);
    setNotice(text);
    reload();
  };
  const open = (escalation) => !["ANSWERED", "CLOSED"].includes(escalation.status);

  return (
    <SystemShell title="Question Workflow" crumbs={CRUMBS} subtitle="Questions the assistant could not answer (or that were marked incorrect): who has each, where it stands, and its full history.">
      <SectionTabs can={can} />
      <ErrorBanner message={error} />
      <Notice text={notice} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Stage" value={filters.stage} onChange={(e) => setFilters({ ...filters, stage: e.target.value })} className={filterClass}>
          <option value="">Every stage</option>{Object.entries(STAGE).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Category" value={filters.categoryId} onChange={(e) => setFilters({ ...filters, categoryId: e.target.value })} className={filterClass}>
          <option value="">Every category</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-1">
        <DataTable columns={["Question", "Category", "With", "Stage", "Deadline", "Delivery", "Answer", ""]} isLoading={isLoading} hasRows={items.length > 0}
          emptyMessage="No forwarded questions.">
          {items.map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="max-w-xs px-4 py-3">
                <span className="font-medium text-slate-800">{item.question}</span>
                <span className="block text-xs text-slate-500">{item.askerName || "A user"} · {formatDateTime(item.askedAt)}{item.source === "VERIFICATION" ? " · marked incorrect" : ""}</span>
              </td>
              <td className="px-4 py-3 text-slate-600">{item.categoryName || "—"}</td>
              <td className="px-4 py-3 text-slate-700">{item.contactName || <span className="text-slate-400">Nobody</span>}<span className="block text-xs text-slate-500">{item.contactTitle}</span></td>
              <td className="px-4 py-3">
                <StagePill stage={item.stage} />
                {item.correctionRound > 0 && <span className="mt-1 block text-xs text-slate-500">Correction round {item.correctionRound}</span>}
                {item.lastError && open(item) && <span className="mt-1 block max-w-[14rem] text-xs text-red-700">{item.lastError}</span>}
              </td>
              <td className={`whitespace-nowrap px-4 py-3 ${item.overdue ? "font-medium text-red-700" : "text-slate-500"}`}>{item.dueAt ? formatDateTime(item.dueAt) : "—"}{item.overdue ? " · overdue" : ""}</td>
              <td className="px-4 py-3 text-xs">
                <span className="flex items-center gap-1">SMS <StatusPill map={CHANNEL_STATUS} value={item.smsStatus} /></span>
                <span className="mt-1 flex items-center gap-1">Email <StatusPill map={CHANNEL_STATUS} value={item.emailStatus} /></span>
              </td>
              <td className="max-w-xs px-4 py-3 text-slate-700">
                {item.answer ? <><span className="line-clamp-3 whitespace-pre-line">{item.answer}</span><span className="block text-xs text-slate-500">{item.answeredBy} · {formatDateTime(item.answeredAt)}</span></> : item.closedNote || "—"}
              </td>
              <td className="px-4 py-3">
                <div className="flex flex-col gap-1.5">
                  <button onClick={() => setTimelineId(item.id)} className={linkButton}>Workflow</button>
                  {open(item) && canReassign && <button onClick={() => setForm({ kind: "assign", item })} className={linkButton}>{item.contactId ? "Reassign" : "Assign"}</button>}
                  {open(item) && canManage && <button onClick={() => setForm({ kind: "answer", item })} className={linkButton}>Record answer</button>}
                  {open(item) && canManage && <button onClick={() => setForm({ kind: "close", item })} className={dangerButton}>Close</button>}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
      {form?.kind === "answer" && <AnswerForm escalation={form.item} onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === "assign" && <AssignForm escalation={form.item} contacts={contacts} onClose={() => setForm(null)} onDone={done} />}
      {form?.kind === "close" && <CloseForm escalation={form.item} onClose={() => setForm(null)} onDone={done} />}
      {timelineId && <TimelineModal escalationId={timelineId} onClose={() => setTimelineId(null)} />}
    </SystemShell>
  );
}
