"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { ErrorBanner, NoAccess, SystemShell, formatDateTime, secondaryButton, useData } from "@/components/erp/ui";
import { useMe } from "@/lib/useMe";

export const SECTIONS = [
  { href: "/admin/monitoring", label: "Overview" },
  { href: "/admin/monitoring/server-health", label: "Server" },
  { href: "/admin/monitoring/database-health", label: "Database" },
  { href: "/admin/monitoring/backups", label: "Backups" },
  { href: "/admin/monitoring/queue", label: "Queues" },
  { href: "/admin/monitoring/cron-jobs", label: "Background Jobs" },
  { href: "/admin/monitoring/storage", label: "Storage" },
  { href: "/admin/monitoring/cache", label: "Cache" },
  { href: "/admin/monitoring/api-monitoring", label: "API Requests" },
  { href: "/admin/monitoring/error-logs", label: "Errors" },
];

const REFRESH_MS = 30_000;

// Loads, and loads again every half minute while the tab is being looked at.
export function useLiveData(load) {
  const result = useData(load);
  const { reload } = result;
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && reload(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);
  return result;
}

// The frame of every monitoring page: permission, title, tabs and the refresh button.
export function MonitoringShell({ title, subtitle, children, ...rest }) {
  const { isReady, can } = useMe();
  if (!isReady) return <p className="p-6 text-sm text-slate-500" role="status">Loading...</p>;
  if (!can("monitoring.read")) return <NoAccess />;
  const overview = title === "System Monitoring";
  return (
    <SystemShell title={title} subtitle={subtitle} crumbs={overview ? [] : [{ href: "/admin/monitoring", label: "System Monitoring" }]} {...rest}>
      <Tabs />
      {children}
    </SystemShell>
  );
}

function Tabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Monitoring sections" className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
      {SECTIONS.map((section) => {
        const active = pathname === section.href;
        return (
          <Link key={section.href} href={section.href} aria-current={active ? "page" : undefined}
            className={`rounded-lg px-3 py-2 text-sm font-medium ${active ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
            {section.label}
          </Link>
        );
      })}
    </nav>
  );
}

// Loading, failed (the last figures stay on screen) and refresh, in one line.
export function LoadState({ result, at }) {
  const { data, error, isLoading, reload } = result;
  return (
    <>
      <ErrorBanner message={error && data ? `Could not refresh: ${error} The figures below are the last ones that arrived.` : error} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-500">
        <span role="status">{isLoading && !data ? "Loading..." : at ? `Last reading ${formatDateTime(at)}. Refreshes every 30 seconds.` : data ? "Refreshes every 30 seconds." : ""}</span>
        <button onClick={reload} className={secondaryButton}>Refresh now</button>
      </div>
    </>
  );
}

export function Panel({ title, note, children, actions }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-semibold text-slate-800">{title}</h2>
            {note && <p className="mt-1 text-sm text-slate-500">{note}</p>}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

const TONES = {
  green: ["bg-green-100 text-green-800", "✓"],
  amber: ["bg-amber-100 text-amber-800", "!"],
  red: ["bg-red-100 text-red-800", "✕"],
  blue: ["bg-blue-100 text-blue-800", "•"],
  slate: ["bg-slate-100 text-slate-700", "–"],
};
export function State({ tone, children }) {
  const [style, icon] = TONES[tone] || TONES.slate;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${style}`}>
      <span aria-hidden="true">{icon}</span>{children}
    </span>
  );
}

// How full something is. The word beside the number says it too, so colour is not alone.
export function Meter({ label, percent, high = 90, warn = 75, note }) {
  const known = percent !== null && percent !== undefined;
  const [word, fill, track] = !known ? ["Not known", "#c2c2c2", "#f1f1f1"] : percent >= high ? ["Very high", "#dc3c3d", "#fbdede"] : percent >= warn ? ["High", "#fbb315", "#fdefcf"] : ["Normal", "#257de0", "#dcebfd"];
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-slate-700">{label}</span>
        <span className="text-slate-600"><strong className="text-slate-900">{known ? `${percent}%` : "—"}</strong> {word}</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full" style={{ background: track }} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? percent : undefined}>
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, known ? percent : 0)}%`, background: fill }} />
      </div>
      {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
    </div>
  );
}

export function Facts({ items }) {
  return (
    <dl className="grid grid-cols-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {items.filter(Boolean).map(([label, value, note]) => (
        <div key={label}>
          <dt className="text-slate-500">{label}</dt>
          <dd className="font-medium text-slate-900">{value}</dd>
          {note && <dd className="text-xs text-slate-500">{note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Note({ tone = "blue", children }) {
  const style = tone === "amber" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-blue-200 bg-blue-50 text-blue-900";
  return <p className={`rounded-lg border p-3 text-sm ${style}`}>{children}</p>;
}

export function Periods({ options, value, onChange }) {
  return (
    <div role="group" aria-label="Period" className="flex flex-wrap gap-1">
      {options.map(([key, label]) => (
        <button key={key} onClick={() => onChange(key)} aria-pressed={value === key}
          className={`rounded-lg border px-3 py-1.5 text-sm ${value === key ? "border-blue-500 bg-blue-50 font-medium text-blue-800" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

export const count = (value) => Number(value || 0).toLocaleString("en-GB");

export const bytes = (value) => {
  if (value === null || value === undefined) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = Number(value);
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${unit === 0 || size >= 100 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
};

export const duration = (ms) => {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return span(ms / 1000);
};

const plural = (value, word) => `${value} ${word}${value === 1 ? "" : "s"}`;
export const span = (seconds) => {
  const s = Math.round(seconds);
  if (s < 60) return plural(s, "second");
  if (s < 7200) return plural(Math.round(s / 60), "minute");
  if (s < 172_800) return plural(Math.round(s / 3600), "hour");
  return plural(Math.round(s / 86_400), "day");
};
export const between = (from, to) => span(Math.max(1, (Date.parse(to) - Date.parse(from)) / 1000));
