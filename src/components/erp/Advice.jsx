"use client";

import { useState } from "react";
import Link from "next/link";
import { analyticsApi } from "@/lib/analyticsApi";
import { ErrorBanner, formatDateTime, friendlyError, linkButton, secondaryButton } from "@/components/erp/ui";

// Pieces of advice with their reason. `onChanged` gets the new list after an answer.
export default function AdviceList({ items, onChanged, empty }) {
  const [busy, setBusy] = useState("");
  const [problem, setProblem] = useState("");
  const answer = async (item, state) => {
    const note = state === "DONE" ? window.prompt("What was done? (You may leave this empty.)", "") : "";
    if (note === null) return;
    setBusy(item.key);
    setProblem("");
    try { onChanged(await analyticsApi.mark(item.key, state, note)); } catch (err) { setProblem(friendlyError(err)); }
    setBusy("");
  };
  return (
    <>
      <ErrorBanner message={problem} />
      {!items.length && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">{empty}</p>}
      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.key} className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 text-sm">
            <div className="min-w-0 flex-1 basis-72"><p className="text-xs font-medium text-slate-500">{item.label}</p><p className="font-semibold text-slate-800">{item.about}</p><p className="mt-1 text-slate-700">{item.why}</p><p className="mt-1 text-slate-700">{item.todo}</p>
              {item.mark && <p className="mt-2 text-slate-600">{item.mark.state === "DONE" ? "Done" : "Put off"} by {item.mark.by}, {formatDateTime(item.mark.at)}. Quiet until {item.mark.until}.{item.mark.note ? ` "${item.mark.note}"` : ""}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link href={item.link} className={linkButton}>Open</Link>
              {item.mark ? <button disabled={Boolean(busy)} onClick={() => answer(item, "OPEN")} aria-label={`Show again: ${item.about}`} className={secondaryButton}>Show again</button> : <><button disabled={Boolean(busy)} onClick={() => answer(item, "DONE")} aria-label={`Done: ${item.about}`} className={secondaryButton}>Done</button><button disabled={Boolean(busy)} onClick={() => answer(item, "LATER")} aria-label={`In a week: ${item.about}`} className={secondaryButton}>In a week</button></>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
