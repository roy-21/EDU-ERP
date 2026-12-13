"use client";

import { useCallback, useState } from "react";
import { ErrorBanner, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "./ui";

// Module 8 views shared by the staff pages and the student portal.

export const KIND_LABEL = { VIDEO: "Video", FILE: "File", LINK: "Link", TEXT: "Reading" };
export const KIND_ICON = { VIDEO: "🎬", FILE: "📄", LINK: "🔗", TEXT: "📝" };

// A YouTube or Google Drive link becomes an embedded player; anything else opens in a new tab.
export const embedOf = (url) => {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    let id = "";
    if (host === "youtu.be") id = u.pathname.slice(1);
    else if (host.endsWith("youtube.com")) id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?]+)/) || [])[1] || "";
    if (/^[\w-]{6,20}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
    const drive = host === "drive.google.com" && u.pathname.match(/\/file\/d\/([\w-]+)/);
    if (drive) return `https://drive.google.com/file/d/${drive[1]}/preview`;
  } catch {
    // not a valid address: shown as a plain link below
  }
  return null;
};

const openBase64 = (file, download) => {
  const bytes = Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
  if (download) {
    const a = document.createElement("a");
    a.href = url;
    a.download = file.fileName || "file";
    a.click();
  } else {
    window.open(url, "_blank", "noopener");
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

// The lesson itself. getFile fetches a file's contents through core-api.
export function LessonBody({ item, getFile, onError }) {
  const embed = item.url ? embedOf(item.url) : null;
  return (
    <div className="space-y-3">
      {item.description && <p className="whitespace-pre-line text-sm text-slate-600">{item.description}</p>}
      {(item.kind === "VIDEO" || item.kind === "LINK") && (embed
        ? <div className="aspect-video w-full overflow-hidden rounded-xl bg-black"><iframe src={embed} title={item.title} className="h-full w-full" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" /></div>
        : <a href={item.url} target="_blank" rel="noopener noreferrer nofollow" className={secondaryButton}>Open {item.kind === "VIDEO" ? "the video" : "the link"} ↗</a>)}
      {item.kind === "TEXT" && <div className="whitespace-pre-line rounded-xl border border-slate-200 bg-white p-4 leading-7 text-slate-800">{item.body}</div>}
      {item.kind === "FILE" && (
        <div className="flex flex-wrap gap-2">
          <button onClick={async () => { try { openBase64(await getFile(item.id), false); } catch (err) { onError?.(friendlyError(err)); } }} className={secondaryButton}>Open {item.fileName}</button>
          {item.allowDownload && <button onClick={async () => { try { openBase64(await getFile(item.id), true); } catch (err) { onError?.(friendlyError(err)); } }} className={secondaryButton}>Download</button>}
        </div>
      )}
      {item.summary?.summary && (
        <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm text-blue-950">
          <p className="font-semibold">Summary</p>
          <p className="mt-1 whitespace-pre-line">{item.summary.summary}</p>
          {item.summary.points?.length > 0 && <ul className="mt-2 list-disc pl-5">{item.summary.points.map((point) => <li key={point}>{point}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

// ---- Discussion ----------------------------------------------------------------------------------

function Thread({ api, id, moderator, onChanged }) {
  const load = useCallback(() => api.thread(id), [api, id]);
  const { data, error, reload } = useData(load);
  const [reply, setReply] = useState("");
  const [problem, setProblem] = useState("");
  const act = async (work) => {
    try {
      await work();
      setProblem("");
      reload();
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading...</p>;
  const canChooseAnswer = moderator || data.mine;
  return (
    <div className="space-y-3">
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <p className="font-semibold text-slate-900">{data.title}</p>
        <p className="text-xs text-slate-500">{data.author}{data.authorRole === "TEACHER" ? " (teacher)" : ""} · {formatDateTime(data.createdAt)}{data.itemTitle ? ` · about "${data.itemTitle}"` : ""}{data.fromAi ? " · passed on by the AI helper" : ""}</p>
        <p className="mt-2 whitespace-pre-line text-sm text-slate-800">{data.body}</p>
        <div className="mt-3 flex flex-wrap gap-3 text-sm">
          {moderator && <button onClick={() => act(() => api.updateThread(id, { pinned: !data.pinned }))} className="font-medium text-blue-700">{data.pinned ? "Unpin" : "Pin"}</button>}
          {(moderator || data.mine) && data.status !== "HIDDEN" && <button onClick={() => act(() => api.updateThread(id, { status: data.status === "RESOLVED" ? "OPEN" : "RESOLVED" }))} className="font-medium text-blue-700">{data.status === "RESOLVED" ? "Reopen" : "Mark resolved"}</button>}
          {moderator && <button onClick={() => act(() => api.updateThread(id, { status: data.status === "HIDDEN" ? "OPEN" : "HIDDEN" }))} className="font-medium text-red-600">{data.status === "HIDDEN" ? "Show again" : "Hide"}</button>}
        </div>
      </div>
      <ul className="space-y-2">
        {data.posts.map((post) => (
          <li key={post.id} className={`rounded-xl border p-3 ${post.isAnswer ? "border-emerald-300 bg-emerald-50" : "border-slate-200 bg-white"} ${post.hidden ? "opacity-50" : ""}`}>
            <p className="text-xs text-slate-500">{post.author}{post.authorRole === "TEACHER" ? " (teacher)" : ""} · {formatDateTime(post.createdAt)}{post.isAnswer ? " · ✓ Answer" : ""}{post.hidden ? " · hidden" : ""}</p>
            <p className="mt-1 whitespace-pre-line text-sm text-slate-800">{post.body}</p>
            <div className="mt-1 flex gap-3 text-xs">
              {canChooseAnswer && !post.isAnswer && <button onClick={() => act(() => api.updateThread(id, { answerPostId: post.id }))} className="font-medium text-emerald-700">Mark as the answer</button>}
              {moderator && <button onClick={() => act(() => api.updateThread(id, { hidePostId: post.id }))} className="font-medium text-red-600">{post.hidden ? "Show" : "Hide"}</button>}
            </div>
          </li>
        ))}
      </ul>
      {data.status !== "HIDDEN" && api.canPost !== false && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <textarea aria-label="Your reply" rows={2} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Write a reply" className={inputClass} />
          <button disabled={!reply.trim()} onClick={() => act(async () => { await api.reply(id, { body: reply }); setReply(""); })} className={`${primaryButton} disabled:opacity-50`}>Reply</button>
        </div>
      )}
    </div>
  );
}

export function Discussion({ api, classId, moderator, items = [] }) {
  const load = useCallback(() => api.threads(classId), [api, classId]);
  const { data, error, reload } = useData(load);
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState(null);
  const [problem, setProblem] = useState("");
  const start = async () => {
    try {
      const thread = await api.startThread(classId, form);
      setForm(null);
      setOpen(thread.id);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  if (open) {
    return (
      <div className="space-y-3">
        <button onClick={() => { setOpen(null); reload(); }} className="text-sm font-medium text-blue-700">← All discussions</button>
        <Thread api={api} id={open} moderator={moderator} onChanged={reload} />
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {api.canPost !== false && !form && <button onClick={() => setForm({ title: "", body: "", itemId: "" })} className={primaryButton}>{moderator ? "Post to the class" : "Ask a question"}</button>}
      {form && (
        <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3">
          <input aria-label="Title" placeholder="Title" maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={inputClass} />
          <textarea aria-label="Question" rows={3} maxLength={4000} placeholder={moderator ? "Message to the class" : "Your question"} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} className={inputClass} />
          {items.length > 0 && (
            <select aria-label="About which lesson" value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value })} className={inputClass}>
              <option value="">Not about one lesson</option>
              {items.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          )}
          <div className="flex gap-2">
            <button disabled={!form.title.trim() || !form.body.trim()} onClick={start} className={`${primaryButton} disabled:opacity-50`}>Post</button>
            <button onClick={() => setForm(null)} className={secondaryButton}>Cancel</button>
          </div>
        </div>
      )}
      {data && data.length === 0 && <p className="text-sm text-slate-500">No discussions yet.</p>}
      <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {(data || []).map((thread) => (
          <li key={thread.id}>
            <button onClick={() => setOpen(thread.id)} className="flex w-full items-start justify-between gap-3 p-3 text-left hover:bg-slate-50">
              <span>
                <span className="font-medium text-slate-900">{thread.pinned ? "📌 " : ""}{thread.title}</span>
                <span className="block text-xs text-slate-500">{thread.author}{thread.authorRole === "TEACHER" ? " (teacher)" : ""} · {formatDateTime(thread.lastActivityAt)}{thread.fromAi ? " · from the AI helper" : ""}{thread.itemTitle ? ` · ${thread.itemTitle}` : ""}</span>
              </span>
              <span className="shrink-0 text-xs">
                {thread.status === "RESOLVED" ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">Resolved</span>
                  : thread.status === "HIDDEN" ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">Hidden</span>
                  : thread.replies === 0 ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">No reply yet</span>
                  : <span className="text-slate-500">{thread.replies} repl{thread.replies === 1 ? "y" : "ies"}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
