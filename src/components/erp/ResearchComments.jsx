"use client";

import { useState } from "react";
import { research } from "@/lib/researchApi";
import { inputClass } from "./ui";

// Comments with one level of replies, for research papers and calls for collaborators alike. `ops`
// says which API the edits go to; the server says what each person may do with each comment.

const btn = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const primary = "rounded-lg bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50";

export const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

export const paperCommentOps = { edit: research.editComment, remove: research.removeComment, hide: research.hideComment, show: research.showComment };
export const callCommentOps = { edit: research.editCallComment, remove: research.removeCallComment, hide: research.hideCallComment, show: research.showCallComment };

export function CommentForm({ onSubmit, placeholder = "Write a comment", initial = "", submitLabel = "Comment", onCancel }) {
  const [body, setBody] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-2" onSubmit={async (e) => {
      e.preventDefault();
      if (!body.trim()) return;
      setBusy(true);
      try {
        if ((await onSubmit(body.trim())) !== false) setBody("");
      } finally {
        setBusy(false);
      }
    }}>
      <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={2} placeholder={placeholder} aria-label={placeholder} className={inputClass} />
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !body.trim()} className={primary}>{submitLabel}</button>
        {onCancel && <button type="button" onClick={onCancel} className={btn}>Cancel</button>}
      </div>
    </form>
  );
}

export function Comment({ comment, act, onReply, reply = false, ops = paperCommentOps, ownerLabel = "Author" }) {
  const [editing, setEditing] = useState(false);
  return (
    <div className={`space-y-1 ${reply ? "border-l-2 border-slate-200 pl-3" : ""} ${comment.status === "HIDDEN" ? "opacity-70" : ""}`}>
      <p className="text-xs text-slate-500">
        <span className="font-semibold text-slate-800">{comment.author.name}</span> · {comment.author.kind} · {comment.author.institution}
        {comment.author.isPaperAuthor && <span className="ml-1 rounded bg-blue-50 px-1.5 py-0.5 text-blue-800">{ownerLabel}</span>}
        {" · "}{when(comment.createdAt)}{comment.editedAt ? " · edited" : ""}
      </p>
      {comment.status === "HIDDEN" && <p className="text-xs text-red-700">Hidden by the research coordinator{comment.hiddenReason ? `: ${comment.hiddenReason}` : ""}</p>}
      {editing ? (
        <CommentForm initial={comment.body} submitLabel="Save" onCancel={() => setEditing(false)}
          onSubmit={async (body) => { const ok = await act(() => ops.edit(comment.id, body)); if (ok) setEditing(false); return ok; }} />
      ) : <p className="whitespace-pre-line text-sm text-slate-800">{comment.body}</p>}
      <div className="flex flex-wrap gap-3 text-xs font-medium">
        {onReply && comment.status === "VISIBLE" && <button onClick={() => onReply(comment)} className="text-blue-700 hover:text-blue-900">Reply</button>}
        {comment.canEdit && !editing && <button onClick={() => setEditing(true)} className="text-slate-600 hover:text-slate-900">Edit</button>}
        {comment.canHide && (comment.status === "HIDDEN"
          ? <button onClick={() => act(() => ops.show(comment.id))} className="text-slate-600 hover:text-slate-900">Show again</button>
          : <button onClick={() => { const reason = window.prompt("Why hide this comment? Its writer sees this."); if (reason?.trim()) act(() => ops.hide(comment.id, reason.trim())); }} className="text-amber-700 hover:text-amber-900">Hide</button>)}
        {comment.canDelete && <button onClick={() => window.confirm("Delete this comment and its replies?") && act(() => ops.remove(comment.id))} className="text-red-600 hover:text-red-800">Delete</button>}
      </div>
    </div>
  );
}
