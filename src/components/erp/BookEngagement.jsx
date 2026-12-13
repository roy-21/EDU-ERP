"use client";

import { useEffect, useRef, useState } from "react";
import { friendlyError } from "./ui";

// What readers do around a title, for its details page: who holds it and who may read it, live
// counts (reading now, times read, readers, saves), the star rating, reviews, the reader's own
// save and review, and for the owning library, hiding reviews and seeing who saved it.
// `api` is lib.engagement (staff), portalLib.engagement (students) or publicEngagement (anyone).

const POLL_MS = 30_000;
const btn = "rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const VISIBILITY = {
  PUBLIC: ["Public", "Anyone on the platform can read it", "bg-green-100 text-green-800"],
  MEMBERS: ["Private", "Members of the institution only", "bg-slate-200 text-slate-800"],
  STAFF: ["Staff only", "Staff of the institution only", "bg-amber-100 text-amber-900"],
  SHARED_CATALOGUE: ["Shared catalogue", "Listed on the platform; borrowed at the holding library", "bg-blue-100 text-blue-800"],
};

const sessionId = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `s${Date.now()}${Math.random().toString(36).slice(2, 10)}`);
const when = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

export function Stars({ value, className = "" }) {
  const shown = Math.round(Number(value) || 0);
  return (
    <span className={`whitespace-nowrap text-amber-500 ${className}`} role="img" aria-label={value ? `${value} out of 5 stars` : "Not rated"}>
      {"★★★★★".slice(0, shown)}<span className="text-slate-300">{"★★★★★".slice(shown)}</span>
    </span>
  );
}

function StarPicker({ value, onChange }) {
  return (
    <div role="radiogroup" aria-label="Your rating" className="flex gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => onChange(n)}
          className={`text-2xl leading-none ${n <= value ? "text-amber-500" : "text-slate-300"} hover:text-amber-400`}>★</button>
      ))}
    </div>
  );
}

// While a reader has an e-book open, check in every 30 seconds so the title shows "reading now".
export function useReadingPing(api, id, active) {
  const [readingNow, setReadingNow] = useState(null);
  useEffect(() => {
    if (!active || !id || !api?.ping) return undefined;
    const session = sessionId();
    let stopped = false;
    let sent = false;
    const beat = () => {
      sent = true;
      api.ping(id, session).then((r) => { if (!stopped) setReadingNow(r.readingNow); }).catch(() => {});
    };
    // The first check-in waits a moment, so a viewer opened and closed at once is never counted.
    const first = setTimeout(beat, 800);
    const timer = setInterval(beat, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
      if (sent) api.ping(id, session, true).catch(() => {});
    };
  }, [api, id, active]);
  return readingNow;
}

function Tile({ label, value, live, hint }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        {live && <span className="relative flex h-2 w-2" aria-hidden="true"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-green-500" /></span>}
        {label}
      </p>
      <p className="mt-1 text-xl font-semibold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function Breakdown({ rating }) {
  const max = Math.max(1, ...Object.values(rating.breakdown));
  return (
    <div className="flex flex-wrap items-center gap-6">
      <div className="text-center">
        <p className="text-4xl font-bold tabular-nums text-slate-900">{rating.average ?? "—"}</p>
        <Stars value={rating.average} className="text-lg" />
        <p className="text-xs text-slate-500">{rating.count} rating{rating.count === 1 ? "" : "s"}</p>
      </div>
      <table className="min-w-[14rem] flex-1 text-xs text-slate-600">
        <caption className="sr-only">Ratings by stars</caption>
        <tbody>
          {[5, 4, 3, 2, 1].map((stars) => (
            <tr key={stars}>
              <th scope="row" className="w-10 py-0.5 pr-2 text-left font-normal">{stars} ★</th>
              <td className="py-0.5">
                <div className="h-2 rounded bg-slate-100"><div className="h-2 rounded bg-amber-400" style={{ width: `${(rating.breakdown[stars] / max) * 100}%` }} /></div>
              </td>
              <td className="w-8 py-0.5 pl-2 text-right tabular-nums">{rating.breakdown[stars]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ReviewForm({ mine, onSave, onRemove, busy }) {
  const [rating, setRating] = useState(mine?.rating || 0);
  const [body, setBody] = useState(mine?.body || "");
  return (
    <form className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3" onSubmit={(e) => { e.preventDefault(); if (rating) onSave({ rating, body }); }}>
      <p className="text-sm font-semibold text-slate-800">{mine ? "Your rating" : "Rate this title"}</p>
      {mine?.status === "HIDDEN" && <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">The library hid your review{mine.hiddenReason ? `: ${mine.hiddenReason}` : ""}. Editing it shows it again.</p>}
      <StarPicker value={rating} onChange={setRating} />
      <label className="block text-sm text-slate-700">
        Review (optional)
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} rows={3} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500"
          placeholder="What was useful? Who would you suggest it to?" />
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={!rating || busy} className="rounded-lg bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50">{mine ? "Update" : "Post"}</button>
        {mine && <button type="button" onClick={onRemove} disabled={busy} className={btn}>Delete my review</button>}
      </div>
    </form>
  );
}

export function BookEngagement({ api, kind, id, readingNow: liveReading = null, onLoaded }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkedAt, setCheckedAt] = useState(null);
  // Held in a ref so a parent passing a new function each render does not restart the polling.
  const loaded = useRef(onLoaded);
  useEffect(() => { loaded.current = onLoaded; }, [onLoaded]);

  useEffect(() => {
    let stopped = false;
    const load = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      api.view(kind, id).then((next) => {
        if (stopped) return;
        setData(next);
        setCheckedAt(new Date());
        loaded.current?.(next);
      }).catch((err) => { if (!stopped) setError(friendlyError(err)); });
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => { stopped = true; clearInterval(timer); };
  }, [api, kind, id]);

  const act = async (work) => {
    setBusy(true);
    setError("");
    try {
      const result = await work();
      const next = result && result.stats && result.reviews ? result : await api.view(kind, id);
      setData(next);
      loaded.current?.(next);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data) return error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : <p className="text-sm text-slate-500">Loading reader activity...</p>;
  const { stats, can, mine, owner } = data;
  const visibility = VISIBILITY[data.visibility] || VISIBILITY.MEMBERS;
  const digital = data.kind === "DIGITAL";
  const reading = liveReading ?? stats.readingNow;

  const hide = (review) => {
    const reason = window.prompt("Why hide this review? The reviewer will see this.");
    if (reason?.trim()) act(() => moderateReview(api, review.id, "HIDDEN", reason.trim()));
  };

  return (
    <section className="space-y-4" aria-label="Readers">
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-600">{data.fromMyInstitution ? "In your institution's library" : "Held by"}</span>
          {!data.fromMyInstitution && <strong className="text-slate-900">{owner.name}</strong>}
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${visibility[2]}`} title={visibility[1]}>{visibility[0]}</span>
          <span className="text-xs text-slate-500">{visibility[1]}</span>
        </div>
        {can.save && (
          <button onClick={() => act(() => (mine.saved ? api.unsave(kind, id) : api.save(kind, id)))} disabled={busy} aria-pressed={mine.saved}
            className={mine.saved ? "rounded-lg bg-blue-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-800" : btn}>
            {mine.saved ? "★ Saved to my shelf" : "☆ Save to my shelf"}
          </button>
        )}
        {!api.signedIn && <p className="text-xs text-slate-500">Sign in through your institution to save and rate titles.</p>}
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <Tile label={digital ? "Reading now" : "Borrowed now"} value={reading} live={digital && reading > 0} />
        <Tile label={digital ? "Times read" : "Times borrowed"} value={stats.reads} hint={digital ? `${stats.opens} opened · ${stats.downloads} downloaded` : undefined} />
        <Tile label="Readers" value={stats.readers} hint={digital ? "signed-in readers" : "different borrowers"} />
        <Tile label="Saved by" value={stats.saves} />
        <Tile label="Rating" value={stats.rating.average ?? "—"} hint={`${stats.rating.count} rating${stats.rating.count === 1 ? "" : "s"}`} />
      </div>
      <p className="text-xs text-slate-500">Updated every 30 seconds{checkedAt ? ` · last ${checkedAt.toLocaleTimeString("en-GB")}` : ""}.</p>

      {data.savers && (data.savers.members.length > 0 || data.savers.others.length > 0) && (
        <details className="rounded-lg border border-slate-200 p-3 text-sm">
          <summary className="cursor-pointer font-semibold text-slate-800">Who saved it ({stats.saves})</summary>
          <ul className="mt-2 space-y-0.5 text-slate-700">
            {data.savers.members.map((s, i) => <li key={i}>{s.name} <span className="text-xs text-slate-500">· {s.role} · {when(s.savedAt)}</span></li>)}
            {data.savers.others.map((s, i) => <li key={`o${i}`}>{s.name} <span className="text-xs text-slate-500">· {s.role} · {s.institution} · {when(s.savedAt)}</span></li>)}
          </ul>
        </details>
      )}

      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h3 className="font-semibold text-slate-800">Ratings and reviews</h3>
        <Breakdown rating={stats.rating} />
        {can.review && <ReviewForm key={mine.review?.updatedAt || "new"} mine={mine.review} busy={busy}
          onSave={(body) => act(() => api.review(kind, id, body))} onRemove={() => window.confirm("Delete your review?") && act(() => api.unreview(kind, id))} />}
        {api.signedIn && !can.review && kind === "BOOK" && <p className="text-xs text-slate-500">Printed books are rated by members of the holding library.</p>}
        <ul className="divide-y divide-slate-100">
          {data.reviews.length === 0 && <li className="py-2 text-sm text-slate-500">No reviews yet.</li>}
          {data.reviews.map((review) => (
            <li key={review.id} className={`py-3 ${review.status === "HIDDEN" ? "opacity-60" : ""}`}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Stars value={review.rating} />
                <span className="font-medium text-slate-800">{review.author || review.authorLabel}</span>
                {review.author && <span className="text-xs text-slate-500">{review.authorLabel}</span>}
                {review.verified && <span className="rounded bg-green-50 px-1.5 py-0.5 text-xs font-medium text-green-800">{digital ? "Read it" : "Borrowed it"}</span>}
                {review.mine && <span className="rounded bg-blue-50 px-1.5 py-0.5 text-xs text-blue-800">You</span>}
                {review.status === "HIDDEN" && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-700">Hidden{review.hiddenReason ? `: ${review.hiddenReason}` : ""}</span>}
                <span className="text-xs text-slate-500">{when(review.updatedAt)}</span>
                {can.moderate && !review.mine && (review.status === "HIDDEN"
                  ? <button onClick={() => act(() => moderateReview(api, review.id, "VISIBLE"))} className="ml-auto text-xs font-medium text-blue-700 hover:text-blue-900">Show again</button>
                  : <button onClick={() => hide(review)} className="ml-auto text-xs font-medium text-red-600 hover:text-red-800">Hide</button>)}
              </div>
              {review.body && <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{review.body}</p>}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// Only the staff client can moderate.
const moderateReview = async (api, reviewId, status, reason) => {
  if (!api.moderate) throw new Error("Only the library can hide reviews.");
  return api.moderate(reviewId, status, reason);
};
