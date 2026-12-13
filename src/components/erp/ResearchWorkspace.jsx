"use client";

import { useCallback, useEffect, useState } from "react";
import { PAPER_ACCEPT, PAPER_TYPES, research } from "@/lib/researchApi";
import { saveBlob, sizeOf } from "@/lib/libraryApi";
import { label } from "./QuickForm";
import { Stars } from "./BookEngagement";
import { FileViewer } from "./LibraryViews";
import { Comment, CommentForm } from "./ResearchComments";
import ResearchCalls from "./ResearchCalls";
import { Field, FormModal, friendlyError, inputClass, useData } from "./ui";
import { showDate } from "@/lib/dates";

// Research papers for one person, in the admin pages and the student portal alike: browse
// everyone's posted papers (with research.read), post and manage one's own (with research.create),
// share a paper with a public link, make all of one's papers public at once, and a public page
// listing them. People who run the module also hide or delete papers from here.

const btn = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const primary = "rounded-lg bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50";
const danger = "text-sm font-medium text-red-600 hover:text-red-800";
const tabClass = (on) => `-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${on ? "border-blue-600 font-medium text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`;
const BLOCK_TEXT = { ALL: "the research module", POST: "posting (papers, collaboration posts, comments)", READ: "reading others' research papers and posts" };
const KIND = { STUDENT: "Student", TEACHER: "Teacher", STAFF: "Staff" };

const copy = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    window.prompt("Copy this link:", text);
    return false;
  }
};

// The form for a new paper or one's own paper. The file is uploaded first, then the paper saved.
function PaperForm({ paper, onClose, onSaved }) {
  const [values, setValues] = useState({
    title: paper?.title || "", coAuthors: paper?.coAuthors || "", abstract: paper?.abstract || "", keywords: paper?.keywords || "", field: paper?.field || "",
    paperType: paper?.paperType || "RESEARCH_PAPER", venue: paper?.venue || "", publishedYear: paper?.publishedYear ?? "", doi: paper?.doi || "", language: paper?.language || "",
    visibility: paper?.visibility || "INTERNAL", allowDownload: paper?.allowDownload ?? true, status: paper?.status || "POSTED",
  });
  const [file, setFile] = useState(null);
  const [state, setState] = useState("");
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const field = (key, title, props = {}) => (
    <Field id={`rp-${key}`} label={title}>
      <input id={`rp-${key}`} value={values[key]} onChange={set(key)} className={inputClass} {...props} />
    </Field>
  );
  return (
    <FormModal title={paper ? "Edit Paper" : "Submit a Research Paper"} submitLabel={values.status === "DRAFT" ? "Save Draft" : paper ? "Save" : "Post Paper"} onClose={onClose}
      onSubmit={async () => {
        let fileId;
        if (file) {
          setState(`Uploading ${file.name}...`);
          fileId = (await research.upload(file)).fileId;
        }
        setState("Saving...");
        const body = { ...values, publishedYear: values.publishedYear === "" ? null : Number(values.publishedYear), ...(fileId ? { fileId } : {}) };
        const saved = paper ? await research.update(paper.id, body) : await research.create(body);
        onSaved(saved);
      }}>
      <Field id="rp-file" label={paper?.fileName ? `File (now: ${paper.fileName}; choose one to replace it)` : "Paper file * (PDF, Word or PowerPoint)"} wide>
        <input id="rp-file" type="file" accept={PAPER_ACCEPT} onChange={(e) => setFile(e.target.files?.[0] || null)} className={inputClass} />
        {state && <p className="mt-1 text-xs text-slate-600" role="status">{state}</p>}
      </Field>
      {field("title", "Title *")}
      {field("coAuthors", "Co-authors (comma-separated)")}
      <Field id="rp-paperType" label="Type">
        <select id="rp-paperType" value={values.paperType} onChange={set("paperType")} className={inputClass}>
          {PAPER_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}
        </select>
      </Field>
      {field("field", "Field / subject (e.g. Agronomy)")}
      {field("venue", "Journal or conference")}
      {field("publishedYear", "Year", { type: "number" })}
      {field("doi", "DOI (e.g. 10.1234/abc)")}
      {field("language", "Language")}
      {field("keywords", "Keywords")}
      <Field id="rp-abstract" label="Abstract" wide>
        <textarea id="rp-abstract" rows={5} value={values.abstract} onChange={set("abstract")} className={inputClass} />
      </Field>
      <Field id="rp-status" label="Post now?">
        <select id="rp-status" value={values.status} onChange={set("status")} className={inputClass}>
          <option value="POSTED">Post it: readers here can read it</option><option value="DRAFT">Keep as a draft: only I see it</option>
        </select>
      </Field>
      <Field id="rp-visibility" label="Public link">
        <select id="rp-visibility" value={values.visibility} onChange={set("visibility")} className={inputClass} disabled={values.status === "DRAFT"}>
          <option value="INTERNAL">No: only people here who may read papers</option><option value="PUBLIC">Yes: anyone with the link, without signing in</option>
        </select>
      </Field>
      <label className="flex items-center gap-2 text-sm font-medium text-slate-700 sm:col-span-2">
        <input type="checkbox" checked={values.allowDownload} onChange={set("allowDownload")} /> Readers may download the file (otherwise they read it online)
      </label>
    </FormModal>
  );
}

function StarPicker({ value, onChange, disabled }) {
  return (
    <div role="radiogroup" aria-label="Your rating" className="flex gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} disabled={disabled} onClick={() => onChange(n)}
          className={`text-2xl leading-none disabled:cursor-not-allowed ${n <= (value || 0) ? "text-amber-500" : "text-slate-300"} hover:text-amber-400`}>★</button>
      ))}
    </div>
  );
}

// Likes, the star rating and the comments of a paper.
function Discussion({ paperId, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [replyTo, setReplyTo] = useState(null);
  useEffect(() => {
    research.comments(paperId).then(setData).catch((err) => setError(friendlyError(err)));
  }, [paperId]);
  const act = async (work) => {
    setError("");
    try {
      const next = await work();
      setData((current) => ({ ...current, ...next }));
      onChanged();
      return true;
    } catch (err) {
      setError(friendlyError(err));
      return false;
    }
  };
  if (!data) return error ? <p className="text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Loading comments...</p>;
  const count = data.comments.reduce((sum, c) => sum + 1 + c.replies.length, 0);
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4" aria-label="Likes, ratings and comments">
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button onClick={() => act(() => research.like(paperId, !data.likedByMe))} disabled={!data.canReact} aria-pressed={data.likedByMe}
          title={data.canReact ? "" : "You cannot like your own paper"}
          className={`${data.likedByMe ? "border-pink-300 bg-pink-50 text-pink-700" : ""} ${btn}`}>{data.likedByMe ? "♥ Liked" : "♡ Like"} · {data.likes}</button>
        <div className="flex items-center gap-2 text-sm text-slate-700">
          <Stars value={data.rating.average} /> <span>{data.rating.average ?? "—"} ({data.rating.count} rating{data.rating.count === 1 ? "" : "s"})</span>
        </div>
      </div>
      {data.canReact && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-slate-600">Your rating:</span>
          <StarPicker value={data.myRating} disabled={!data.canComment} onChange={(n) => act(() => research.rate(paperId, n))} />
          {data.myRating && <button onClick={() => act(() => research.rate(paperId, null))} className="text-xs font-medium text-slate-600 hover:text-slate-900">Remove</button>}
        </div>
      )}
      <h3 className="font-semibold text-slate-800">Comments ({count})</h3>
      {data.canComment ? <CommentForm onSubmit={(body) => act(() => research.addComment(paperId, body))} />
        : <p className="text-xs text-slate-500">You cannot comment here.</p>}
      <ul className="space-y-4">
        {data.comments.length === 0 && <li className="text-sm text-slate-500">No comments yet.</li>}
        {data.comments.map((comment) => (
          <li key={comment.id} className="space-y-2">
            <Comment comment={comment} act={act} onReply={data.canComment ? setReplyTo : null} />
            <div className="ml-4 space-y-3">
              {comment.replies.map((answer) => <Comment key={answer.id} comment={answer} act={act} reply onReply={data.canComment ? () => setReplyTo(comment) : null} />)}
              {replyTo?.id === comment.id && (
                <CommentForm placeholder={`Reply to ${comment.author.name}`} submitLabel="Reply" onCancel={() => setReplyTo(null)}
                  onSubmit={async (body) => { const ok = await act(() => research.addComment(paperId, body, comment.id)); if (ok) setReplyTo(null); return ok; }} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PaperCard({ paper, me, onOpen, onRead }) {
  return (
    <article className={`flex flex-col rounded-xl border bg-white p-4 ${paper.blocked ? "border-red-200" : "border-slate-200"}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label(paper.paperType)}{paper.publishedYear ? ` · ${paper.publishedYear}` : ""}{paper.field ? ` · ${paper.field}` : ""}</p>
        <div className="flex shrink-0 gap-1">
          {paper.status === "DRAFT" && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">Draft</span>}
          {paper.visibility === "PUBLIC" && paper.status === "POSTED" && <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">Public</span>}
          {paper.blocked && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-800">Hidden</span>}
        </div>
      </div>
      <button onClick={onOpen} className="mt-1 text-left font-semibold text-slate-900 hover:text-blue-700">{paper.title}</button>
      <p className="text-sm text-slate-600">{paper.authorName}{paper.coAuthors ? `, ${paper.coAuthors}` : ""} <span className="text-xs text-slate-500">· {KIND[paper.authorKind]}</span></p>
      {!paper.fromMyInstitution && paper.institution && <p className="text-xs font-medium text-blue-800">{paper.institution}</p>}
      {paper.venue && <p className="text-xs italic text-slate-500">{paper.venue}</p>}
      {paper.abstract && <p className="mt-2 line-clamp-3 text-sm text-slate-600">{paper.abstract}</p>}
      {paper.blocked && paper.blockReason && <p className="mt-2 rounded bg-red-50 p-2 text-xs text-red-800">Hidden by the research coordinator: {paper.blockReason}</p>}
      <div className="mt-auto flex flex-wrap items-center gap-3 pt-3 text-sm">
        {paper.fileName && <button onClick={onRead} className="font-medium text-blue-700 hover:text-blue-900">Read</button>}
        <button onClick={onOpen} className="font-medium text-blue-700 hover:text-blue-900">{paper.mine || (me.canManagePapers && paper.fromMyInstitution) ? "Manage" : "Details"}</button>
        <span className="ml-auto flex items-center gap-2 text-xs text-slate-500">
          <span title="Likes">♥ {paper.likes}</span>
          <span title="Rating">★ {paper.rating.average ?? "—"}{paper.rating.count ? ` (${paper.rating.count})` : ""}</span>
          <span title="Comments">💬 {paper.comments}</span>
          <span>{paper.views + paper.publicViews} reads</span>
        </span>
      </div>
    </article>
  );
}

// One paper: its record, and what this person may do with it.
function PaperPanel({ paperId, me, onClose, onChanged, onRead, onEdit }) {
  const [paper, setPaper] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    research.paper(paperId).then(setPaper).catch((err) => setError(friendlyError(err)));
  }, [paperId]);
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const act = async (work, message) => {
    setError("");
    setNotice("");
    try {
      const next = await work();
      if (next?.id) setPaper(next);
      setNotice(message);
      onChanged();
      return next;
    } catch (err) {
      setError(friendlyError(err));
      return null;
    }
  };
  const p = paper;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/50" role="dialog" aria-modal="true" aria-label={p?.title || "Paper"} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="h-full w-full max-w-2xl space-y-4 overflow-y-auto bg-slate-50 p-4 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-bold text-slate-900">{p?.title || "Loading..."}</h2>
          <button onClick={onClose} className={btn}>Close</button>
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
        {p && (
          <>
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
              <p className="text-slate-800">{p.authorName}{p.coAuthors ? `, ${p.coAuthors}` : ""} <span className="text-xs text-slate-500">· {KIND[p.authorKind]}{p.institution && !p.fromMyInstitution ? ` · ${p.institution}` : ""}</span></p>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                {[["Type", label(p.paperType)], ["Field", p.field], ["Journal / conference", p.venue], ["Year", p.publishedYear], ["DOI", p.doi], ["Language", p.language],
                  ["Keywords", p.keywords], ["File", p.fileName ? `${p.format} · ${sizeOf(p.sizeBytes)}${p.allowDownload ? "" : " · read online only"}` : "none yet"],
                  ["Posted", p.postedAt ? showDate(p.postedAt) : "draft"], ["Read", `${p.views} here, ${p.publicViews} through the public link · ${p.downloads} downloads`]]
                  .filter(([, v]) => v !== null && v !== undefined && v !== "").map(([k, v]) => <div key={k}><dt className="text-slate-500">{k}</dt><dd className="break-words text-slate-900">{v}</dd></div>)}
              </dl>
              {p.abstract && <p className="whitespace-pre-line leading-6 text-slate-700">{p.abstract}</p>}
              <div className="flex flex-wrap gap-2">
                {p.fileName && <button onClick={() => onRead(p)} className={primary}>Read</button>}
                {p.fileName && (p.allowDownload || p.mine || me.canManagePapers) && <button onClick={() => saveBlob(research.file(p.id, true), p.fileName).catch((err) => setError(friendlyError(err)))} className={btn}>Download</button>}
              </div>
            </div>

            {p.blocked && (
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">Hidden by the research coordinator{p.blockReason ? `: ${p.blockReason}` : ""}. Only the author and the people who run the module see it{p.blockedBy ? ` (hidden by ${p.blockedBy})` : ""}.</p>
            )}

            {p.mine && (
              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
                <h3 className="font-semibold text-slate-800">Sharing</h3>
                {p.status === "DRAFT" ? <p className="text-slate-600">This is a draft. Post it before sharing it.</p> : p.visibility === "PUBLIC" ? (
                  <>
                    <p className="text-slate-700">Anyone with this link reads the paper without signing in{p.blocked ? " — but not while it is hidden" : ""}.</p>
                    {p.publicUrl && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input readOnly value={p.publicUrl} aria-label="Public link" className={`${inputClass} min-w-0 flex-1 font-mono text-xs`} onFocus={(e) => e.target.select()} />
                        <button onClick={async () => setNotice((await copy(p.publicUrl)) ? "Link copied." : "")} className={btn}>Copy link</button>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => window.confirm("Make a new link? The old link stops working for everyone who has it.") && act(() => research.newLink(p.id), "New link made; the old one no longer works.")} className={btn}>Make a new link</button>
                      <button onClick={() => act(() => research.setVisibility(p.id, "INTERNAL"), "The paper is private again; its link no longer works.")} className={btn}>Make private</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-slate-700">Only people here who may read research papers see it.</p>
                    <button onClick={() => act(() => research.setVisibility(p.id, "PUBLIC"), "The paper is public. Copy its link to share it.")} className={primary}>Make public and get a link</button>
                  </>
                )}
                <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-3">
                  {me.canPost && <button onClick={() => onEdit(p)} className={btn}>Edit</button>}
                  <button onClick={async () => { if (window.confirm(`Delete "${p.title}" and its file? This cannot be undone.`) && (await act(() => research.remove(p.id), "Deleted."))) onClose(); }} className={danger}>Delete</button>
                </div>
              </section>
            )}

            {p.status === "POSTED" && <Discussion paperId={p.id} onChanged={onChanged} />}

            {!p.mine && me.canManagePapers && p.fromMyInstitution && (
              <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
                <h3 className="font-semibold text-amber-900">Research coordinator</h3>
                <div className="flex flex-wrap gap-3">
                  {p.blocked
                    ? <button onClick={() => act(() => research.unblock(p.id), "Shown again.")} className={btn}>Show again</button>
                    : <button onClick={() => { const reason = window.prompt("Why hide this paper? The author sees this."); if (reason?.trim()) act(() => research.block(p.id, reason.trim()), "Hidden."); }} className={btn}>Hide</button>}
                  <button onClick={async () => {
                    const reason = window.prompt(`Why delete "${p.title}"? It is gone for good; the reason is kept in the audit log.`);
                    if (reason?.trim() && (await act(() => research.remove(p.id, reason.trim()), "Deleted."))) onClose();
                  }} className={danger}>Delete</button>
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function ResearchWorkspace({ me, onChanged }) {
  const [tab, setTab] = useState(me.canRead ? "browse" : "mine");
  const [filters, setFilters] = useState({ search: "", type: "", sort: "" });
  const [version, setVersion] = useState(0);
  const load = useCallback(() => (tab === "calls" ? Promise.resolve([]) : tab === "browse" ? research.papers(filters) : tab === "platform" ? research.platform(filters) : research.papers({ mine: 1, v: version })), [tab, filters, version]);
  const institutionsLoad = useCallback(() => (tab === "platform" ? research.platformInstitutions() : Promise.resolve([])), [tab]);
  const { data: institutions } = useData(institutionsLoad);
  const { data, error, isLoading, reload } = useData(load);
  const [form, setForm] = useState(null);
  const [open, setOpen] = useState(null);
  const [reading, setReading] = useState(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const papers = data || [];
  const changed = () => { reload(); setVersion((v) => v + 1); onChanged?.(); };
  const closePanel = useCallback(() => setOpen(null), []);

  const allTo = async (visibility) => {
    const question = visibility === "PUBLIC"
      ? "Make every paper you have posted public? Anyone with a paper's link can then read it without signing in."
      : "Make every paper of yours private? Their public links stop working.";
    if (!window.confirm(question)) return;
    try {
      const result = await research.setAllVisibility(visibility);
      setNotice(`${result.changed} paper${result.changed === 1 ? " is" : "s are"} now ${visibility === "PUBLIC" ? "public" : "private"}.`);
      changed();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const page = async (enabled) => {
    try {
      const result = await research.setPage({ enabled, bio: me.authorPage.bio });
      setNotice(enabled ? `Your public page is on: ${result.url}` : "Your public page is off.");
      onChanged?.();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  const tabs = [...(me.canRead ? [["browse", "Our institution"], ["platform", "All institutions"]] : []), ["mine", `My papers (${me.myPapers})`],
    ...(me.canRead || me.canPost || me.myCalls ? [["calls", "Find collaborators"]] : [])];
  return (
    <div className="space-y-3">
      {me.blocks.filter((b) => b.scope !== "ALL").map((b) => (
        <p key={b.scope} className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">You are blocked from {BLOCK_TEXT[b.scope]}: {b.reason}</p>
      ))}
      {(error || actionError) && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{actionError || error}</p>}
      {notice && <p role="status" className="break-all rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
          {tabs.map(([key, name]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => { setTab(key); setNotice(""); setActionError(""); }} className={tabClass(tab === key)}>{name}</button>)}
        </div>
        {me.canPost && tab !== "calls" && <button onClick={() => setForm({})} className={primary}>Submit a Paper</button>}
      </div>

      {tab === "calls" && <ResearchCalls me={me} onChanged={onChanged} />}

      {tab === "platform" && <p className="text-sm text-slate-600">Public papers from every institution on the platform. Private papers stay with their own institution.</p>}
      {(tab === "browse" || tab === "platform") && (
        <div className="flex flex-wrap gap-2">
          <input aria-label="Search papers" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Title, author, keyword or words in the abstract"
            className={`${inputClass} min-w-[16rem] flex-1`} />
          <select aria-label="Type" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })} className={`${inputClass} w-auto`}>
            <option value="">Every type</option>
            {PAPER_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}
          </select>
          {tab === "platform" && (
            <select aria-label="Institution" value={filters.institution || ""} onChange={(e) => setFilters({ ...filters, institution: e.target.value })} className={`${inputClass} w-auto`}>
              <option value="">All institutions</option>
              {(institutions || []).map((i) => <option key={i.code} value={i.code}>{i.name} ({i.papers})</option>)}
            </select>
          )}
          <select aria-label="Sort" value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value })} className={`${inputClass} w-auto`}>
            <option value="">Newest / best match</option><option value="VIEWED">Most read</option>
            {tab === "platform" ? <><option value="LIKED">Most liked</option><option value="RATED">Top rated</option></> : <option value="TITLE">Title</option>}
          </select>
        </div>
      )}
      {tab === "mine" && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3 text-sm">
          <span className="text-slate-700">{me.myPublic} of {me.myPapers} public.</span>
          <button onClick={() => allTo("PUBLIC")} className={btn}>Make all my papers public</button>
          <button onClick={() => allTo("INTERNAL")} className={btn}>Make all private</button>
          <span className="mx-1 h-5 w-px bg-slate-200" aria-hidden="true" />
          {me.authorPage.enabled ? (
            <>
              <button onClick={async () => setNotice((await copy(me.authorPage.url)) ? "Link to your public page copied." : "")} className={btn}>Copy my public page link</button>
              <button onClick={() => page(false)} className={btn}>Turn my page off</button>
            </>
          ) : <button onClick={() => page(true)} className={btn}>Make a public page of my public papers</button>}
        </div>
      )}

      {tab === "calls" ? null : isLoading && !data ? <p className="text-sm text-slate-500">Loading...</p> : papers.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">{tab === "mine" ? (me.canPost ? "You have not submitted a paper yet." : "You have no papers here.") : "No papers match."}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {papers.map((paper) => <PaperCard key={paper.id} paper={paper} me={me} onOpen={() => setOpen(paper.id)} onRead={() => setReading(paper)} />)}
        </div>
      )}

      {open && <PaperPanel key={open} paperId={open} me={me} onClose={closePanel} onChanged={changed} onRead={setReading} onEdit={(p) => { setOpen(null); setForm({ paper: p }); }} />}
      {form && <PaperForm paper={form.paper} onClose={() => setForm(null)} onSaved={(saved) => { setForm(null); setNotice(saved.status === "DRAFT" ? `"${saved.title}" is saved as a draft.` : `"${saved.title}" is posted${saved.visibility === "PUBLIC" ? " and public" : ""}.`); changed(); }} />}
      {reading && (
        <FileViewer path={research.file(reading.id)} title={reading.title} mimeType={reading.mimeType} canDownload={reading.allowDownload || reading.mine || me.canManagePapers}
          onDownload={() => saveBlob(research.file(reading.id, true), reading.fileName).catch((err) => setActionError(friendlyError(err)))}
          onClose={() => { setReading(null); reload(); }} />
      )}
    </div>
  );
}
