"use client";

import { formatDateTime } from "./ui";

// Sign-ins, newest first. Shown to a person about themselves, and to an admin about everyone.
export default function SignInList({ items, withPerson = false, emptyMessage = "No sign-in has been recorded yet." }) {
  if (!items.length) return <p className="text-sm text-slate-500">{emptyMessage}</p>;
  return (
    <ul aria-label="Sign-ins" className="divide-y divide-slate-100">
      {items.map((item) => (
        <li key={item.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 py-3 text-sm">
          <span className="w-40 shrink-0 text-slate-500">{formatDateTime(item.at)}</span>
          <span className="min-w-0 flex-1 basis-64">
            <span className={`mr-2 inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${item.ok ? "bg-green-100 text-green-800" : "bg-red-100 text-red-800"}`}>
              <span aria-hidden="true">{item.ok ? "✓" : "✕"}</span> {item.action}
            </span>
            {withPerson && <span className="font-medium text-slate-900">{item.name || "Unknown"} <span className="font-normal text-slate-500">{item.username}{item.roleName && ` · ${item.roleName}`}</span></span>}
            {item.note && <span className="mt-1 block break-words text-slate-700">{item.note}</span>}
            <span className="mt-1 block break-words text-xs text-slate-500">{item.device || "Unknown device"}{item.ip && ` · ${item.ip}`}{item.network && ` · ${item.network}`}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
