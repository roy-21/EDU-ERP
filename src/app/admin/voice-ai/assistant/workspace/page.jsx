"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, ViewModal, formatDateTime, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { CRUMBS, Notice, SectionTabs, textareaClass } from "../_components/assistantUi";
import { StagePill, TimelineModal, Versions, duration } from "../_components/workflowViews";

// A responsible person's Module 32 home: what is waiting for them, what they have done, and
// how it went. Everything here is their own; the server sends nothing else.

const ACTIVITY = {
  ASSIGNED: "A question was assigned to you",
  REASSIGNED: "A question was reassigned",
  RETURNED_FOR_CORRECTION: "An answer was returned for correction",
  WORK_STARTED: "You started working",
  ANSWER_SUBMITTED: "Answer submitted",
  ANSWER_EDITED: "Answer edited",
  CORRECTION_REQUESTED: "Correction requested on your answer",
  APPROVED: "Your answer was approved",
  REJECTED: "Your answer was rejected",
};

function TaskModal({ taskId, onClose, onChanged }) {
  const load = useCallback(() => assistantApi.assignedDetail(taskId), [taskId]);
  const { data, error, reload } = useData(load);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const task = data;
  const open = task ? ["PENDING", "IN_PROGRESS", "CORRECTION"].includes(task.stage) : false;
  const editable = task ? task.stage === "SUBMITTED" : false;

  const run = async (work, message) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
      reload();
      onChanged(message);
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const latest = task?.versions?.length ? task.versions[task.versions.length - 1].answer : "";
  return (
    <ViewModal title="Forwarded question" onClose={onClose} wide>
      <div className="space-y-4 p-5">
        <ErrorBanner message={error || problem} />
        {task && (
          <>
            <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
              <p className="text-base font-medium text-slate-800">{task.question}</p>
              <p className="text-slate-600">
                Asked by {task.askerName || "a user"} ({task.askerRole || "—"}) · {formatDateTime(task.askedAt)} · {task.categoryName || "No category"}
              </p>
              <p className="text-slate-600">
                Assigned {formatDateTime(task.assignedAt)} · <StagePill stage={task.stage} />
                {task.dueAt && <span className={task.overdue ? "font-medium text-red-700" : ""}> · due {formatDateTime(task.dueAt)}{task.overdue ? " (overdue)" : ""}</span>}
              </p>
              {task.contextNote && <p className="text-slate-700">{task.contextNote}</p>}
            </div>
            {task.stage === "CORRECTION" && task.correctionComment && (
              <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"><span className="font-medium">What to correct:</span> {task.correctionComment}</p>
            )}
            {open && task.stage !== "IN_PROGRESS" && (
              <button type="button" disabled={busy} onClick={() => run(() => assistantApi.startAssigned(task.id), "Started. The clock for your work is running.")} className={secondaryButton}>
                Start working on it
              </button>
            )}
            {(open || editable) && (
              <div className="space-y-2">
                <label htmlFor="w-answer" className="block text-sm font-medium text-slate-700">{editable ? "Change your submitted answer (a new version is saved)" : "Your answer"}</label>
                <textarea id="w-answer" rows={6} maxLength={5000} value={answer} placeholder={editable ? latest : ""} onChange={(e) => setAnswer(e.target.value)} className={textareaClass} />
                <button type="button" disabled={busy || answer.trim().length < 2}
                  onClick={() => run(async () => {
                    if (editable) await assistantApi.editAssigned(task.id, answer);
                    else await assistantApi.answerAssigned(task.id, answer);
                    setAnswer("");
                  }, "Submitted. A reviewer checks it before the assistant uses it.")}
                  className={primaryButton}>
                  {editable ? "Save new version" : "Submit answer"}
                </button>
                <p className="text-xs text-slate-500">Your answer is never used directly: a reviewer accepts it or asks for a correction.</p>
              </div>
            )}
            <section>
              <h3 className="mb-2 font-semibold text-slate-800">Answers and reviewer comments</h3>
              <Versions versions={task.versions} />
            </section>
          </>
        )}
      </div>
    </ViewModal>
  );
}

export default function WorkspacePage() {
  const { can, isReady } = useMe();
  const canAnswer = can("voice-ai.answer_questions");
  const load = useCallback(() => (canAnswer ? assistantApi.workspace() : Promise.resolve(null)), [canAnswer]);
  const { data, error, isLoading, reload } = useData(load);
  const [taskId, setTaskId] = useState(null);
  const [timelineId, setTimelineId] = useState(null);
  const [notice, setNotice] = useState("");

  if (!isReady) return null;
  if (!canAnswer) return <NoAccess message="Questions are forwarded only to people with the “Receive forwarded questions” permission." />;
  const counts = data?.counts;
  const stats = counts ? [
    { label: "Assigned to you (all time)", value: counts.totalAssigned },
    { label: "Pending", value: counts.pending, color: counts.pending ? "text-amber-700" : undefined },
    { label: "In progress", value: counts.inProgress },
    { label: "Waiting for your correction", value: counts.waitingCorrection, color: counts.waitingCorrection ? "text-red-700" : undefined },
    { label: "Submitted for review", value: counts.submitted },
    { label: "Approved answers", value: counts.approved, color: "text-green-700" },
    { label: "Rejected answers", value: counts.rejected },
    { label: "Overdue", value: counts.overdue, color: counts.overdue ? "text-red-700" : undefined },
    { label: "Completed", value: counts.completed },
    { label: "Returned for correction", value: counts.correctionsReceived },
    { label: "Average response time", value: duration(counts.avgResponseMinutes) },
    { label: "Time spent on tasks", value: duration(counts.totalWorkMinutes) },
  ] : [];

  return (
    <SystemShell title="My Workspace" crumbs={CRUMBS} subtitle="Questions the assistant could not answer that are now yours. Answer them here; a reviewer checks every answer before the assistant learns it.">
      <SectionTabs can={can} />
      <ErrorBanner message={error} />
      <Notice text={notice} />
      <StatGrid stats={stats} isLoading={isLoading} />

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-slate-800">Your questions now</h2>
          <Link href="/admin/voice-ai/assistant/leave" className={linkButton}>Apply for leave →</Link>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-1">
          <DataTable columns={["Question", "Category", "Assigned", "Deadline", "Status", ""]} isLoading={isLoading} hasRows={(data?.current || []).length > 0}
            emptyMessage="Nothing is waiting for you.">
            {(data?.current || []).map((item) => (
              <tr key={item.id} className="border-b border-slate-100 align-top">
                <td className="max-w-sm px-4 py-3">
                  <span className="font-medium text-slate-800">{item.question}</span>
                  {item.stage === "CORRECTION" && item.correctionComment && <span className="mt-1 block text-xs text-red-700">Correction: {item.correctionComment}</span>}
                </td>
                <td className="px-4 py-3 text-slate-600">{item.categoryName || "—"}</td>
                <td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatDateTime(item.assignedAt)}</td>
                <td className={`whitespace-nowrap px-4 py-3 ${item.overdue ? "font-medium text-red-700" : "text-slate-500"}`}>{item.dueAt ? formatDateTime(item.dueAt) : "—"}{item.overdue ? " · overdue" : ""}</td>
                <td className="px-4 py-3"><StagePill stage={item.stage} /></td>
                <td className="px-4 py-3">
                  <div className="flex flex-col gap-1.5">
                    <button onClick={() => setTaskId(item.id)} className={linkButton}>{item.stage === "SUBMITTED" ? "View / edit" : "Open & answer"}</button>
                    <button onClick={() => setTimelineId(item.id)} className={linkButton}>Workflow</button>
                  </div>
                </td>
              </tr>
            ))}
          </DataTable>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-bold text-slate-800">Questions you have worked on</h2>
          {(data?.history || []).length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {data.history.slice(0, 30).map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 py-2">
                  <span className="text-slate-700">{item.question}<span className="block text-xs text-slate-400">{item.categoryName || "No category"} · {formatDateTime(item.lastAssignedAt)}{item.withMe ? "" : " · now with someone else"}</span></span>
                  <span className="flex shrink-0 flex-col items-end gap-1"><StagePill stage={item.stage} /><button onClick={() => setTimelineId(item.id)} className={`${linkButton} text-xs`}>Workflow</button></span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-3 font-bold text-slate-800">Recent activity</h2>
          {(data?.recent || []).length === 0 ? <p className="text-sm text-slate-500">No activity yet.</p> : (
            <ul className="space-y-2 text-sm">
              {data.recent.map((event) => (
                <li key={event.id}>
                  <span className="font-medium text-slate-800">{ACTIVITY[event.action] || event.action}</span>
                  <span className="block text-slate-600">{event.question}</span>
                  {event.comment && <span className="block text-xs text-slate-500">{event.comment}</span>}
                  <span className="block text-xs text-slate-400">{event.actorName} · {formatDateTime(event.at)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {taskId && <TaskModal taskId={taskId} onClose={() => setTaskId(null)} onChanged={(text) => { setNotice(text); reload(); }} />}
      {timelineId && <TimelineModal escalationId={timelineId} onClose={() => setTimelineId(null)} />}
    </SystemShell>
  );
}
