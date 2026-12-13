"use client";

import { useCallback, useEffect, useState } from "react";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, filterClass, formatDateTime, inputClass, linkButton, useData } from "@/components/erp/ui";
import { CRUMBS, Notice, Pill, SectionTabs, textareaClass } from "../_components/assistantUi";
import { TimelineModal, Versions } from "../_components/workflowViews";

// Nothing becomes the assistant's knowledge until a reviewer accepts it here. A wrong or
// incomplete answer goes back for correction, to the same person or another, with a comment.
const REVIEW_STATUS = { PENDING: ["Waiting", "amber"], APPROVED: ["Approved", "green"], REJECTED: ["Rejected", "red"], RETURNED: ["Returned for correction", "blue"] };

function CorrectionForm({ review, onClose, onDone }) {
  const [comment, setComment] = useState("");
  const [contactId, setContactId] = useState("");
  const [contacts, setContacts] = useState([]);
  useEffect(() => {
    assistantApi.contacts().then(setContacts).catch(() => setContacts([]));
  }, []);
  return (
    <FormModal title="Request a correction" submitLabel="Send back for correction" submitDisabled={comment.trim().length < 3} onClose={onClose}
      onSubmit={async () => {
        await assistantApi.requestCorrection(review.id, { comment, contactId: contactId || undefined });
        onDone("Sent back with your comment. The corrected answer returns here for review; every earlier version is kept.");
      }}>
      <p className="text-sm text-slate-700 sm:col-span-2"><span className="font-medium">Question:</span> {review.question}</p>
      <div className="sm:col-span-2">
        <label htmlFor="c-comment" className="mb-1 block text-sm font-medium text-slate-700">What needs to be corrected? *</label>
        <textarea id="c-comment" rows={4} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} className={textareaClass} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="c-person" className="mb-1 block text-sm font-medium text-slate-700">Send to</label>
        <select id="c-person" value={contactId} onChange={(e) => setContactId(e.target.value)} className={inputClass}>
          <option value="">The person who answered ({review.answeredBy || "—"})</option>
          {contacts.filter((contact) => contact.isActive).map((contact) => (
            <option key={contact.id} value={contact.id} disabled={Boolean(contact.problem)}>
              {contact.name} · {contact.openCount ?? 0} open{contact.problem ? ` · ${contact.problem}` : ""}
            </option>
          ))}
        </select>
      </div>
    </FormModal>
  );
}
const VIA = { LINK: "answered through the private link", PANEL: "recorded in the panel" };

function ReviewForm({ review, onClose, onDone }) {
  const [form, setForm] = useState({ question: review.question, finalAnswer: review.finalAnswer || review.receivedAnswer, explanation: review.explanation || "" });
  const [rejecting, setRejecting] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [note, setNote] = useState("");
  const [versions, setVersions] = useState([]);
  useEffect(() => {
    assistantApi.review(review.id).then((full) => setVersions(full?.versions || [])).catch(() => setVersions([]));
  }, [review.id]);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });

  if (correcting) return <CorrectionForm review={review} onClose={() => setCorrecting(false)} onDone={onDone} />;

  if (rejecting) {
    return (
      <FormModal title="Reject this answer" submitLabel="Reject" submitDisabled={!note.trim()} onClose={() => setRejecting(false)}
        onSubmit={async () => {
          await assistantApi.reject(review.id, note);
          onDone("Rejected. The assistant will not use this answer.");
        }}>
        <div className="sm:col-span-2">
          <label htmlFor="reject-note" className="mb-1 block text-sm font-medium text-slate-700">Why? *</label>
          <input id="reject-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inputClass} />
        </div>
      </FormModal>
    );
  }

  return (
    <FormModal title="Review an answer" submitLabel="Accept — the assistant learns this" submitDisabled={!form.finalAnswer.trim()} onClose={onClose}
      onSubmit={async () => {
        await assistantApi.approve(review.id, form);
        onDone("Approved. The assistant answers similar questions with this from now on, and the person who asked has their answer.");
      }}>
      <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm sm:col-span-2">
        <p><span className="font-medium">Asked by:</span> {review.askerName || "a user"} · {formatDateTime(review.askedAt)}</p>
        <p><span className="font-medium">Answered by:</span> {review.answeredBy || "—"}{review.answeredVia ? ` (${VIA[review.answeredVia] || review.answeredVia})` : ""}</p>
        <p className="whitespace-pre-line"><span className="font-medium">Their answer:</span> {review.receivedAnswer}</p>
        {review.categoryName && <p><span className="font-medium">Category:</span> {review.categoryName}</p>}
        {review.contextNote && <p><span className="font-medium">Why it was forwarded:</span> {review.contextNote}</p>}
      </div>
      {versions.length > 1 && (
        <details className="sm:col-span-2">
          <summary className="cursor-pointer text-sm font-medium text-slate-700">Earlier versions and comments ({versions.length - 1})</summary>
          <div className="mt-2"><Versions versions={versions.slice(0, -1)} /></div>
        </details>
      )}
      {review.aiDraft && (
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm sm:col-span-2">
          <p className="mb-1 font-medium text-blue-900">AI suggestion (check every fact)</p>
          <p className="whitespace-pre-line text-blue-900">{review.aiDraft}</p>
          <button type="button" onClick={() => setForm({ ...form, finalAnswer: review.aiDraft })} className={`${linkButton} mt-2 text-sm`}>Use this wording</button>
        </div>
      )}
      <div className="sm:col-span-2">
        <label htmlFor="r-question" className="mb-1 block text-sm font-medium text-slate-700">Question (as it will be stored)</label>
        <input id="r-question" value={form.question} onChange={set("question")} maxLength={1000} className={inputClass} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="r-answer" className="mb-1 block text-sm font-medium text-slate-700">Final answer *</label>
        <textarea id="r-answer" rows={5} value={form.finalAnswer} onChange={set("finalAnswer")} maxLength={5000} className={textareaClass} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="r-more" className="mb-1 block text-sm font-medium text-slate-700">More explanation</label>
        <textarea id="r-more" rows={2} value={form.explanation} onChange={set("explanation")} maxLength={5000} className={textareaClass} />
      </div>
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <button type="button" onClick={async () => { await assistantApi.saveReview(review.id, form); onDone("Saved. Still waiting for approval."); }} className={linkButton}>Save without accepting</button>
        {review.escalationId && <button type="button" onClick={() => setCorrecting(true)} className="text-sm font-medium text-amber-700 hover:text-amber-900">Request correction…</button>}
        <button type="button" onClick={() => setRejecting(true)} className="text-sm font-medium text-red-600 hover:text-red-800">Reject (do not learn)…</button>
      </div>
    </FormModal>
  );
}

export default function ReviewPage() {
  const { can, isReady } = useMe();
  const [status, setStatus] = useState("PENDING");
  const load = useCallback(() => assistantApi.reviews(status), [status]);
  const { data, error, isLoading, reload } = useData(load);
  const [open, setOpen] = useState(null);
  const [timelineId, setTimelineId] = useState(null);
  const [notice, setNotice] = useState("");
  const reviews = data || [];

  if (!isReady) return null;
  if (!can("voice-ai.review_knowledge")) return <NoAccess />;

  return (
    <SystemShell title="Knowledge Review" crumbs={CRUMBS} subtitle="Answers from responsible persons wait here. Accept them, or send them back for correction with a comment. Only accepted answers are ever used by the assistant.">
      <SectionTabs can={can} />
      <ErrorBanner message={error} />
      <Notice text={notice} />
      <select aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
        <option value="PENDING">Waiting for review</option><option value="RETURNED">Returned for correction</option><option value="APPROVED">Approved</option>
        <option value="REJECTED">Rejected</option><option value="ALL">All</option>
      </select>
      <div className="rounded-xl border border-slate-200 bg-white p-1">
        <DataTable columns={["Question", "Received answer", "From", "Status", "When", ""]} isLoading={isLoading} hasRows={reviews.length > 0}
          emptyMessage={status === "PENDING" ? "Nothing to review. Answers appear here when a responsible person replies." : "None."}>
          {reviews.map((review) => (
            <tr key={review.id} className="border-b border-slate-100 align-top">
              <td className="max-w-xs px-4 py-3 font-medium text-slate-800">{review.question}</td>
              <td className="max-w-sm px-4 py-3 text-slate-700">
                <span className="line-clamp-3 whitespace-pre-line">{review.status === "APPROVED" ? review.finalAnswer : review.receivedAnswer}</span>
                {review.reviewNote && <span className="mt-1 block text-xs text-slate-500">Note: {review.reviewNote}</span>}
              </td>
              <td className="px-4 py-3 text-slate-600">{review.answeredBy || "—"}<span className="block text-xs text-slate-500">{review.contactName}</span></td>
              <td className="px-4 py-3"><Pill tone={REVIEW_STATUS[review.status]?.[1]}>{REVIEW_STATUS[review.status]?.[0] || review.status}</Pill>{review.aiDraft && review.status === "PENDING" && <span className="mt-1 block text-xs text-blue-700">AI draft ready</span>}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatDateTime(review.reviewedAt || review.createdAt)}<span className="block text-xs">{review.reviewedBy}</span></td>
              <td className="px-4 py-3">
                <div className="flex flex-col gap-1.5">
                  {review.status === "PENDING" && <button onClick={() => setOpen(review)} className={linkButton}>Review</button>}
                  {review.escalationId && <button onClick={() => setTimelineId(review.escalationId)} className={linkButton}>Workflow</button>}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
      {open && <ReviewForm review={open} onClose={() => setOpen(null)} onDone={(text) => { setOpen(null); setNotice(text); reload(); }} />}
      {timelineId && <TimelineModal escalationId={timelineId} onClose={() => setTimelineId(null)} />}
    </SystemShell>
  );
}
