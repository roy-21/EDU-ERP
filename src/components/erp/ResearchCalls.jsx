"use client";

import { useCallback, useEffect, useState } from "react";
import { mailLink, research, showPhone, whatsappLink } from "@/lib/researchApi";
import { Comment, CommentForm, callCommentOps, when } from "./ResearchComments";
import { Field, FormModal, friendlyError, inputClass, useData } from "./ui";

// Calls for collaborators: "I am researching this; who wants to work with me?" A poster describes the
// topic and who they need and may show an email and a WhatsApp number. Readers comment, say they want
// to join (with a note), or write to the poster directly. The poster sees who asked and takes people
// into the team. The same view serves the admin pages and the student portal.

const btn = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const primary = "rounded-lg bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50";
const danger = "text-sm font-medium text-red-600 hover:text-red-800";
const day = (value) => (value ? new Date(`${value}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const STATUS = {
  OPEN: ["Open", "bg-green-100 text-green-800"],
  CLOSED: ["Closed", "bg-slate-200 text-slate-700"],
  EXPIRED: ["Last date passed", "bg-slate-200 text-slate-700"],
};
const JOIN = {
  PENDING: ["Asked to join", "bg-blue-50 text-blue-800"],
  ACCEPTED: ["In the team", "bg-green-100 text-green-800"],
  DECLINED: ["Not taken", "bg-slate-200 text-slate-700"],
};
const Badge = ({ pair }) => <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${pair[1]}`}>{pair[0]}</span>;

function CallForm({ call, me, onClose, onSaved }) {
  const [values, setValues] = useState({
    topic: call?.topic || "", details: call?.details || "", field: call?.field || "", keywords: call?.keywords || "", lookingFor: call?.lookingFor || "",
    spots: call?.spots ?? "", closesOn: call?.closesOn || "", visibility: call?.visibility || "INTERNAL",
    contactEmail: call ? call.contact.email || "" : me.email || "", contactWhatsapp: call?.contact.whatsapp ? `+${call.contact.whatsapp}` : "",
  });
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }));
  const input = (key, title, props = {}) => (
    <Field id={`rc-${key}`} label={title}>
      <input id={`rc-${key}`} value={values[key]} onChange={set(key)} className={inputClass} {...props} />
    </Field>
  );
  return (
    <FormModal title={call ? "Edit Your Post" : "Find Collaborators"} submitLabel={call ? "Save" : "Post"} onClose={onClose}
      onSubmit={async () => {
        const body = { ...values, spots: values.spots === "" ? null : Number(values.spots) };
        onSaved(call ? await research.updateCall(call.id, body) : await research.createCall(body));
      }}>
      <Field id="rc-topic" label="Research topic *" wide>
        <input id="rc-topic" value={values.topic} onChange={set("topic")} maxLength={300} className={inputClass} placeholder="e.g. Salt-tolerant rice in the coastal belt" />
      </Field>
      <Field id="rc-details" label="Details * (what you are doing, how far you are, what the work involves)" wide>
        <textarea id="rc-details" rows={5} value={values.details} onChange={set("details")} className={inputClass} />
      </Field>
      <Field id="rc-lookingFor" label="Who you need (skills, roles, kind of help)" wide>
        <textarea id="rc-lookingFor" rows={2} value={values.lookingFor} onChange={set("lookingFor")} maxLength={1000} className={inputClass} placeholder="e.g. Someone who knows R for the statistics" />
      </Field>
      {input("field", "Field / subject")}
      {input("keywords", "Keywords")}
      {input("spots", "How many people (optional)", { type: "number", min: 1, max: 50 })}
      {input("closesOn", "Last date to ask (optional)", { type: "date" })}
      <Field id="rc-visibility" label="Who can see it">
        <select id="rc-visibility" value={values.visibility} onChange={set("visibility")} className={inputClass}>
          <option value="INTERNAL">Our institution only</option><option value="PUBLIC">Every institution on the platform</option>
        </select>
      </Field>
      <div className="hidden sm:block" />
      {input("contactEmail", "Email to show (optional)", { type: "email" })}
      {input("contactWhatsapp", "WhatsApp number to show (optional)", { inputMode: "tel", placeholder: "01712345678" })}
      <p className="text-xs text-slate-500 sm:col-span-2">
        The email and WhatsApp number are shown to signed-in readers who can see this post{values.visibility === "PUBLIC" ? ", in every institution" : ""}. Leave them empty to be reached through comments only.
      </p>
    </FormModal>
  );
}

function CallCard({ call, onOpen }) {
  return (
    <article className={`flex flex-col rounded-xl border bg-white p-4 ${call.blocked ? "border-red-200" : "border-slate-200"}`}>
      <div className="flex flex-wrap items-center gap-1">
        <Badge pair={STATUS[call.status]} />
        {call.visibility === "PUBLIC" && <Badge pair={["All institutions", "bg-indigo-50 text-indigo-800"]} />}
        {call.myInterest && <Badge pair={JOIN[call.myInterest.status]} />}
        {call.blocked && <Badge pair={["Hidden", "bg-red-100 text-red-800"]} />}
      </div>
      <button onClick={onOpen} className="mt-2 text-left font-semibold text-slate-900 hover:text-blue-700">{call.topic}</button>
      <p className="text-sm text-slate-600">{call.poster.name} <span className="text-xs text-slate-500">· {call.poster.kindName}{call.fromMyInstitution ? "" : ` · ${call.poster.institution}`}</span></p>
      {call.field && <p className="text-xs uppercase tracking-wide text-slate-500">{call.field}</p>}
      {call.lookingFor && <p className="mt-2 line-clamp-2 text-sm text-slate-700"><span className="font-medium">Needs:</span> {call.lookingFor}</p>}
      <div className="mt-auto flex flex-wrap items-center gap-3 pt-3 text-xs text-slate-500">
        <span>{call.interested} want to join</span>
        {call.spots ? <span>{call.accepted} of {call.spots} taken</span> : null}
        <span>💬 {call.comments}</span>
        {call.closesOn && <span>Until {day(call.closesOn)}</span>}
        <button onClick={onOpen} className="ml-auto text-sm font-medium text-blue-700 hover:text-blue-900">{call.mine ? "Manage" : "Open"}</button>
      </div>
    </article>
  );
}

// The people who asked to join, for the poster.
function Interested({ call, onChanged }) {
  const [people, setPeople] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    research.callInterests(call.id).then(setPeople).catch((err) => setError(friendlyError(err)));
  }, [call.id]);
  const decide = async (userId, status) => {
    setError("");
    try {
      setPeople(await research.decideInterest(call.id, userId, status));
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm" aria-label="People who want to join">
      <h3 className="font-semibold text-slate-800">Who wants to join{people ? ` (${people.length})` : ""}{call.spots ? ` · ${call.accepted} of ${call.spots} places taken` : ""}</h3>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-red-700">{error}</p>}
      {!people ? <p className="text-slate-500">Loading...</p> : people.length === 0 ? <p className="text-slate-500">Nobody yet.</p> : (
        <ul className="divide-y divide-slate-100">
          {people.map((p) => (
            <li key={p.userId} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-900">{p.name}</span>
                <span className="text-xs text-slate-500">{p.kindName} · {p.institution} · {when(p.createdAt)}</span>
                <Badge pair={JOIN[p.status]} />
              </div>
              {p.note && <p className="whitespace-pre-line text-slate-700">{p.note}</p>}
              {call.mine && (
                <div className="flex gap-3 text-xs font-medium">
                  {p.status !== "ACCEPTED" && <button onClick={() => decide(p.userId, "ACCEPTED")} className="text-green-700 hover:text-green-900">Take into the team</button>}
                  {p.status !== "DECLINED" && <button onClick={() => decide(p.userId, "DECLINED")} className="text-slate-600 hover:text-slate-900">Decline</button>}
                  {p.status !== "PENDING" && <button onClick={() => decide(p.userId, "PENDING")} className="text-slate-600 hover:text-slate-900">Undo</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {call.mine && call.open && call.spots && call.accepted >= call.spots && <p className="rounded-lg bg-amber-50 p-2 text-amber-900">Every place is taken. Close the post so nobody else asks?</p>}
    </section>
  );
}

function CallDiscussion({ callId, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [replyTo, setReplyTo] = useState(null);
  useEffect(() => {
    research.callComments(callId).then(setData).catch((err) => setError(friendlyError(err)));
  }, [callId]);
  const act = async (work) => {
    setError("");
    try {
      setData(await work());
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
    <section id="call-comments" className="space-y-4 rounded-xl border border-slate-200 bg-white p-4" aria-label="Comments">
      {error && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <h3 className="font-semibold text-slate-800">Comments ({count})</h3>
      {data.canComment ? <CommentForm placeholder="Ask a question or say how you can help" onSubmit={(body) => act(() => research.addCallComment(callId, body))} />
        : <p className="text-xs text-slate-500">You cannot comment here.</p>}
      <ul className="space-y-4">
        {data.comments.length === 0 && <li className="text-sm text-slate-500">No comments yet.</li>}
        {data.comments.map((comment) => (
          <li key={comment.id} className="space-y-2">
            <Comment comment={comment} act={act} ops={callCommentOps} ownerLabel="Poster" onReply={data.canComment ? setReplyTo : null} />
            <div className="ml-4 space-y-3">
              {comment.replies.map((answer) => <Comment key={answer.id} comment={answer} act={act} ops={callCommentOps} ownerLabel="Poster" reply onReply={data.canComment ? () => setReplyTo(comment) : null} />)}
              {replyTo?.id === comment.id && (
                <CommentForm placeholder={`Reply to ${comment.author.name}`} submitLabel="Reply" onCancel={() => setReplyTo(null)}
                  onSubmit={async (body) => { const ok = await act(() => research.addCallComment(callId, body, comment.id)); if (ok) setReplyTo(null); return ok; }} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function JoinBox({ call, me, act }) {
  const [note, setNote] = useState(call.myInterest?.note || "");
  const [editing, setEditing] = useState(false);
  const blocked = me.blocks.some((b) => b.scope === "POST");
  const mine = call.myInterest;
  if (blocked) return null;
  if (mine && !editing) {
    return (
      <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold text-slate-800">Your request</h3><Badge pair={JOIN[mine.status]} /></div>
        {mine.note && <p className="whitespace-pre-line text-slate-700">{mine.note}</p>}
        <div className="flex gap-3">
          <button onClick={() => setEditing(true)} className={btn}>Change the note</button>
          <button onClick={() => window.confirm("Take back your request to join?") && act(() => research.leaveCall(call.id), "Your request is taken back.")} className={danger}>Take it back</button>
        </div>
      </section>
    );
  }
  if (!mine && !call.open) return null;
  return (
    <form className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm" onSubmit={async (e) => {
      e.preventDefault();
      if (await act(() => research.joinCall(call.id, note.trim()), mine ? "Note saved." : `${call.poster.name} can see that you want to join.`)) setEditing(false);
    }}>
      <h3 className="font-semibold text-blue-900">Want to work on this?</h3>
      <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} aria-label="A note to the poster"
        placeholder="A few words about you: what you study, what you can do for this work" className={inputClass} />
      <div className="flex gap-2">
        <button type="submit" className={primary}>{mine ? "Save" : "I want to join"}</button>
        {editing && <button type="button" onClick={() => setEditing(false)} className={btn}>Cancel</button>}
      </div>
    </form>
  );
}

function CallPanel({ callId, me, onClose, onChanged, onEdit }) {
  const [call, setCall] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    research.call(callId, true).then(setCall).catch((err) => setError(friendlyError(err)));
  }, [callId]);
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
      if (next?.id) setCall(next);
      setNotice(message);
      onChanged();
      return true;
    } catch (err) {
      setError(friendlyError(err));
      return false;
    }
  };
  const c = call;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/50" role="dialog" aria-modal="true" aria-label={c?.topic || "Post"} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="h-full w-full max-w-2xl space-y-4 overflow-y-auto bg-slate-50 p-4 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-bold text-slate-900">{c?.topic || "Loading..."}</h2>
          <button onClick={onClose} className={btn}>Close</button>
        </div>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
        {c && (
          <>
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-slate-800">{c.poster.name}</span>
                <span className="text-xs text-slate-500">{c.poster.kindName} · {c.poster.institution} · {when(c.createdAt)}</span>
                <Badge pair={STATUS[c.status]} />
              </div>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                {[["Field", c.field], ["Keywords", c.keywords], ["People wanted", c.spots ? `${c.spots} (${c.accepted} taken)` : ""], ["Last date", day(c.closesOn)],
                  ["Seen by", c.visibility === "PUBLIC" ? "Every institution" : "Our institution only"], ["Interest", `${c.interested} want to join · ${c.views} views`]]
                  .filter(([, v]) => v).map(([k, v]) => <div key={k}><dt className="text-slate-500">{k}</dt><dd className="break-words text-slate-900">{v}</dd></div>)}
              </dl>
              <p className="whitespace-pre-line leading-6 text-slate-700">{c.details}</p>
              {c.lookingFor && <div className="rounded-lg bg-slate-50 p-3"><p className="font-medium text-slate-800">Who is needed</p><p className="whitespace-pre-line text-slate-700">{c.lookingFor}</p></div>}
            </div>

            {c.blocked && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">Hidden by the research coordinator{c.blockReason ? `: ${c.blockReason}` : ""}. Only the poster and the people who run the module see it{c.blockedBy ? ` (hidden by ${c.blockedBy})` : ""}.</p>}

            {!c.mine && !c.blocked && (
              <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm">
                <h3 className="font-semibold text-slate-800">Reach {c.poster.name}</h3>
                <div className="flex flex-wrap gap-2">
                  <a href="#call-comments" className={btn}>Comment below</a>
                  {c.contact.email && <a href={mailLink(c.contact.email, c.topic)} className={btn}>Email {c.contact.email}</a>}
                  {c.contact.whatsapp && (
                    <a href={whatsappLink(c.contact.whatsapp, c.poster.name, c.topic)} target="_blank" rel="noopener noreferrer" className="rounded-lg border border-green-600 bg-green-50 px-3 py-1.5 text-sm font-medium text-green-800 hover:bg-green-100">
                      WhatsApp {showPhone(c.contact.whatsapp)}
                    </a>
                  )}
                </div>
              </section>
            )}

            {!c.mine && !c.blocked && <JoinBox key={c.myInterest?.status || "none"} call={c} me={me} act={act} />}

            {c.mine && (
              <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm">
                <h3 className="font-semibold text-slate-800">Your post</h3>
                <p className="text-slate-600">
                  Shown contacts: {[c.contact.email, c.contact.whatsapp && `WhatsApp ${showPhone(c.contact.whatsapp)}`].filter(Boolean).join(", ") || "none (comments only)"}.
                </p>
                <div className="flex flex-wrap gap-3">
                  {me.canPost && <button onClick={() => onEdit(c)} className={btn}>Edit</button>}
                  {c.status === "OPEN"
                    ? <button onClick={() => act(() => research.setCallStatus(c.id, "CLOSED"), "Closed. Nobody new can ask to join.")} className={btn}>Close (team found)</button>
                    : c.status === "CLOSED" && <button onClick={() => act(() => research.setCallStatus(c.id, "OPEN"), "Open again.")} className={btn}>Open again</button>}
                  {c.status === "EXPIRED" && <span className="self-center text-slate-600">The last date has passed; edit the post to change it.</span>}
                  <button onClick={async () => { if (window.confirm(`Delete "${c.topic}" with its comments? This cannot be undone.`) && (await act(() => research.removeCall(c.id), "Deleted."))) onClose(); }} className={danger}>Delete</button>
                </div>
              </section>
            )}

            {(c.mine || c.canManage) && <Interested key={`${c.accepted}-${c.interested}`} call={c} onChanged={() => research.call(c.id).then(setCall).catch(() => {})} />}

            <CallDiscussion callId={c.id} onChanged={onChanged} />

            {c.canManage && (
              <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
                <h3 className="font-semibold text-amber-900">Research coordinator</h3>
                <div className="flex flex-wrap gap-3">
                  {c.blocked
                    ? <button onClick={() => act(() => research.unblockCall(c.id), "Shown again.")} className={btn}>Show again</button>
                    : <button onClick={() => { const reason = window.prompt("Why hide this post? The poster sees this."); if (reason?.trim()) act(() => research.blockCall(c.id, reason.trim()), "Hidden."); }} className={btn}>Hide</button>}
                  <button onClick={async () => {
                    const reason = window.prompt(`Why delete "${c.topic}"? It is gone for good; the reason is kept in the audit log.`);
                    if (reason?.trim() && (await act(() => research.removeCall(c.id, reason.trim()), "Deleted."))) onClose();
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

export default function ResearchCalls({ me, onChanged }) {
  const [filters, setFilters] = useState({ scope: me.canRead ? "" : "MINE", status: "OPEN", search: "", sort: "" });
  const [version, setVersion] = useState(0);
  const load = useCallback(() => research.calls({ ...filters, v: version }), [filters, version]);
  const { data, error, isLoading } = useData(load);
  const [form, setForm] = useState(null);
  const [open, setOpen] = useState(null);
  const [notice, setNotice] = useState("");
  const calls = data || [];
  const changed = () => { setVersion((v) => v + 1); onChanged?.(); };
  const closePanel = useCallback(() => setOpen(null), []);
  const set = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 text-sm">
        <p className="max-w-2xl text-slate-600">Working on a research topic and need people? Post it here. Others comment, ask to join, or write to you by email or WhatsApp.</p>
        {me.canPost && <button onClick={() => setForm({})} className={primary}>Find Collaborators</button>}
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap gap-2">
        {me.canRead && <input aria-label="Search posts" value={filters.search} onChange={set("search")} placeholder="Topic, name, skill or keyword" className={`${inputClass} min-w-[14rem] flex-1`} />}
        <select aria-label="Whose posts" value={filters.scope} onChange={set("scope")} className={`${inputClass} w-auto`}>
          {me.canRead && <><option value="">Everything I can see</option><option value="HERE">Our institution</option><option value="OTHERS">Other institutions</option></>}
          <option value="MINE">My posts</option>
          {me.canRead && <option value="JOINED">Posts I asked to join</option>}
        </select>
        <select aria-label="Status" value={filters.status} onChange={set("status")} className={`${inputClass} w-auto`}>
          <option value="OPEN">Open</option><option value="CLOSED">Closed</option><option value="">Open and closed</option>
          {me.canManagePapers && <option value="HIDDEN">Hidden</option>}
        </select>
        <select aria-label="Sort" value={filters.sort} onChange={set("sort")} className={`${inputClass} w-auto`}>
          <option value="">Newest / best match</option><option value="CLOSING">Last date soonest</option><option value="POPULAR">Most interest</option>
        </select>
      </div>

      {isLoading && !data ? <p className="text-sm text-slate-500">Loading...</p> : calls.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">{filters.scope === "MINE" ? "You have not posted yet." : "No posts match."}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {calls.map((call) => <CallCard key={call.id} call={call} onOpen={() => setOpen(call.id)} />)}
        </div>
      )}

      {open && <CallPanel key={open} callId={open} me={me} onClose={closePanel} onChanged={changed} onEdit={(c) => { setOpen(null); setForm({ call: c }); }} />}
      {form && <CallForm call={form.call} me={me} onClose={() => setForm(null)} onSaved={(saved) => { setForm(null); setNotice(`"${saved.topic}" is ${form?.call ? "saved" : "posted"}.`); changed(); }} />}
    </div>
  );
}
