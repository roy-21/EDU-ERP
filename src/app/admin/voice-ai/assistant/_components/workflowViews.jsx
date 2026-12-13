"use client";

import { useCallback } from "react";
import { assistantApi } from "@/lib/assistantApi";
import { ErrorBanner, ViewModal, formatDateTime, useData } from "@/components/erp/ui";
import { Pill } from "./assistantUi";

// Where a forwarded question stands, and the private timeline of one question.

export const STAGE = {
  UNASSIGNED: ["Waiting for assignment", "red"],
  PENDING: ["Assigned", "amber"],
  IN_PROGRESS: ["In progress", "blue"],
  CORRECTION: ["Correction requested", "red"],
  SUBMITTED: ["Waiting for review", "blue"],
  APPROVED: ["Approved", "green"],
  REJECTED: ["Rejected", "slate"],
  CLOSED: ["Closed", "slate"],
};

export const StagePill = ({ stage }) => {
  const [label, tone] = STAGE[stage] || [stage, "slate"];
  return <Pill tone={tone}>{label}</Pill>;
};

export const VERSION_DECISION = {
  PENDING: ["Waiting for review", "blue"],
  APPROVED: ["Approved", "green"],
  CORRECTION: ["Returned for correction", "red"],
  REJECTED: ["Rejected", "slate"],
  SUPERSEDED: ["Replaced by a newer version", "slate"],
};

const ACTIONS = {
  QUESTION_RECEIVED: "Question received",
  MARKED_INCORRECT: "AI answer marked incorrect",
  WAITING_FOR_ASSIGNMENT: "Waiting for a responsible person",
  ASSIGNED: "Assigned",
  REASSIGNED: "Reassigned",
  RETURNED_FOR_CORRECTION: "Returned for correction",
  WORK_STARTED: "Started working",
  ANSWER_SUBMITTED: "Answer submitted",
  ANSWER_EDITED: "Answer edited",
  CORRECTION_REQUESTED: "Correction requested",
  APPROVED: "Answer approved",
  REJECTED: "Answer rejected",
  KNOWLEDGE_UPDATED: "Knowledge base updated",
  ASSIGNEE_ON_LEAVE: "Assignee on leave",
  CLOSED: "Closed without an answer",
};

export const duration = (minutes) => {
  if (minutes === null || minutes === undefined) return "—";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  return `${Math.floor(minutes / 1440)} d ${Math.floor((minutes % 1440) / 60)} h`;
};

export const STAGE_TIME_LABELS = {
  UNASSIGNED: "Waiting for assignment",
  PENDING: "Waiting for the responsible person",
  IN_PROGRESS: "In progress",
  SUBMITTED: "Waiting for review",
  CORRECTION: "Waiting for correction",
};

export function Versions({ versions }) {
  if (!versions?.length) return <p className="text-sm text-slate-500">No answer has been submitted yet.</p>;
  return (
    <ol className="space-y-2">
      {versions.map((item) => {
        const [label, tone] = VERSION_DECISION[item.decision] || [item.decision, "slate"];
        return (
          <li key={item.id} className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-800">Version {item.version} · {item.submittedBy || "—"} · {formatDateTime(item.submittedAt)}</span>
              <Pill tone={tone}>{label}</Pill>
            </div>
            <p className="mt-2 whitespace-pre-line text-slate-700">{item.answer}</p>
            {item.comment && (
              <p className="mt-2 rounded bg-amber-50 p-2 text-amber-900">
                <span className="font-medium">{item.decidedBy || "Reviewer"}:</span> {item.comment}
                {item.decidedAt && <span className="block text-xs text-amber-700">{formatDateTime(item.decidedAt)}</span>}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// The whole history of one question. The server shows it only to people connected to it.
export function TimelineModal({ escalationId, onClose }) {
  const load = useCallback(() => assistantApi.timeline(escalationId), [escalationId]);
  const { data, error, isLoading } = useData(load);
  const escalation = data?.escalation;
  return (
    <ViewModal title="Question workflow" onClose={onClose} wide>
      <div className="space-y-5 p-5">
        <ErrorBanner message={error} />
        {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
        {escalation && (
          <>
            <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
              <p className="font-medium text-slate-800">{escalation.question}</p>
              <p className="text-slate-600">
                {escalation.categoryName || "No category"} · now with {escalation.contactName || "nobody"} · <StagePill stage={escalation.stage} />
                {escalation.dueAt && <span className={escalation.overdue ? "text-red-700" : ""}> · due {formatDateTime(escalation.dueAt)}</span>}
              </p>
              {escalation.contextNote && <p className="text-slate-600">{escalation.contextNote}</p>}
            </div>
            {Object.keys(data.stageMinutes || {}).length > 0 && (
              <section>
                <h3 className="mb-2 font-semibold text-slate-800">Time in each stage</h3>
                <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
                  {Object.entries(data.stageMinutes).map(([stage, minutes]) => (
                    <div key={stage} className="rounded-lg border border-slate-200 p-2">
                      <dt className="text-xs text-slate-500">{STAGE_TIME_LABELS[stage] || stage}</dt>
                      <dd className="font-medium text-slate-800">{duration(minutes)}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}
            <section>
              <h3 className="mb-2 font-semibold text-slate-800">Timeline</h3>
              <ol className="relative space-y-3 border-l-2 border-slate-200 pl-4">
                {data.events.map((event) => (
                  <li key={event.id} className="relative text-sm">
                    <span className="absolute -left-[23px] top-1.5 h-3 w-3 rounded-full bg-blue-500" aria-hidden="true" />
                    <p className="font-medium text-slate-800">
                      {ACTIONS[event.action] || event.action}
                      {event.version ? ` (version ${event.version})` : ""}
                    </p>
                    <p className="text-slate-600">
                      {event.actorName || "System"}
                      {event.fromName && ` · from ${event.fromName}`}
                      {event.toName && ` · to ${event.toName}`}
                    </p>
                    {event.comment && <p className="whitespace-pre-line text-slate-600">{event.comment}</p>}
                    <p className="text-xs text-slate-400">{formatDateTime(event.at)}{event.sincePreviousMinutes !== null ? ` · ${duration(event.sincePreviousMinutes)} after the previous step` : ""}</p>
                  </li>
                ))}
              </ol>
            </section>
            <section>
              <h3 className="mb-2 font-semibold text-slate-800">Answer versions</h3>
              <Versions versions={data.versions} />
            </section>
          </>
        )}
      </div>
    </ViewModal>
  );
}
