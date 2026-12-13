"use client";

import { useCallback, useState } from "react";
import { lib } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import { Stars } from "@/components/erp/BookEngagement";
import { ReadersPanel } from "@/components/erp/LibraryViews";
import { ErrorBanner, NoAccess, SystemShell, filterClass, friendlyError, linkButton, useData } from "@/components/erp/ui";
import { showDateTime } from "@/lib/dates";

// Ratings and reviews readers left on this library's titles, from any institution. The library can
// hide a review with a reason (the reviewer sees it) and show it again.
export default function LibraryReviewsPage() {
  const { can, isReady } = useMe();
  const [status, setStatus] = useState("");
  const load = useCallback(() => lib.reviews({ status }), [status]);
  const { data, error, isLoading, reload } = useData(load);
  const [actionError, setActionError] = useState("");
  const [open, setOpen] = useState(null);

  if (isReady && !can("library.update")) return <NoAccess />;
  const rows = data || [];

  const moderate = async (review, next) => {
    const reason = next === "HIDDEN" ? window.prompt("Why hide this review? The reviewer will see this.") : "";
    if (next === "HIDDEN" && !reason?.trim()) return;
    setActionError("");
    try {
      await lib.moderate(review.id, next, reason?.trim());
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  return (
    <SystemShell title="Reviews" subtitle="What readers say about this library's titles, from this institution and others."
      crumbs={[{ href: "/admin/library", label: "Library" }]}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
        <option value="">All reviews</option><option value="VISIBLE">Shown</option><option value="HIDDEN">Hidden</option>
      </select>
      {isLoading && !data ? <p className="text-sm text-slate-600">Loading...</p> : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {rows.length === 0 && <li className="p-4 text-sm text-slate-500">No reviews yet.</li>}
          {rows.map((review) => (
            <li key={review.id} className={`space-y-1 p-4 ${review.status === "HIDDEN" ? "bg-slate-50" : ""}`}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <button onClick={() => setOpen(review)} className={linkButton}>{review.title}</button>
                <Stars value={review.rating} />
                <span className="text-slate-700">{review.author ? `${review.author} · ` : ""}{review.authorLabel}</span>
                {review.verified && <span className="rounded bg-green-50 px-1.5 py-0.5 text-xs font-medium text-green-800">{review.kind === "BOOK" ? "Borrowed it" : "Read it"}</span>}
                <span className="text-xs text-slate-500">{showDateTime(review.updatedAt)}</span>
                <span className="ml-auto">
                  {review.status === "HIDDEN"
                    ? <button onClick={() => moderate(review, "VISIBLE")} className={linkButton}>Show again</button>
                    : <button onClick={() => moderate(review, "HIDDEN")} className="text-sm font-medium text-red-600 hover:text-red-800">Hide</button>}
                </span>
              </div>
              {review.body && <p className="whitespace-pre-line text-sm text-slate-700">{review.body}</p>}
              {review.status === "HIDDEN" && <p className="text-xs text-slate-500">Hidden by {review.hiddenBy}: {review.hiddenReason}</p>}
            </li>
          ))}
        </ul>
      )}
      {open && <ReadersPanel engagement={lib.engagement} kind={open.kind} id={open.itemId} title={open.title} onClose={() => { setOpen(null); reload(); }} />}
    </SystemShell>
  );
}
