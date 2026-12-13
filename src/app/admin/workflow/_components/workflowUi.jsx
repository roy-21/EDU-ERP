"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NoAccess, SystemShell } from "@/components/erp/ui";
import { useMe } from "@/lib/useMe";

export const SECTIONS = [
  { href: "/admin/workflow", label: "Overview" },
  { href: "/admin/workflow/approval-workflow", label: "Own workflows" },
  { href: "/admin/workflow/admission-workflow", label: "Admission" },
  { href: "/admin/workflow/leave-workflow", label: "Leave" },
  { href: "/admin/workflow/payment-workflow", label: "Payment" },
  { href: "/admin/workflow/certificate-workflow", label: "Certificate" },
  { href: "/admin/workflow/automation-rules", label: "Automation rules" },
];
export const CATEGORIES = [["GENERAL", "General"], ["ADMISSION", "Admission"], ["LEAVE", "Leave"], ["PAYMENT", "Payment"], ["CERTIFICATE", "Certificate"]];

// The frame of every workflow page: permission, title and tabs.
export function WorkflowShell({ title, subtitle, children, ...rest }) {
  const { isReady, can } = useMe();
  const pathname = usePathname();
  if (!isReady) return <p className="p-6 text-sm text-slate-500" role="status">Loading...</p>;
  if (!can("workflow.read")) return <NoAccess />;
  return (
    <SystemShell title={title} subtitle={subtitle} crumbs={pathname === "/admin/workflow" ? [] : [{ href: "/admin/workflow", label: "Workflow Engine" }]} {...rest}>
      <nav aria-label="Workflow sections" className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {SECTIONS.map((section) => {
          const active = pathname === section.href;
          return (
            <Link key={section.href} href={section.href} aria-current={active ? "page" : undefined}
              className={`rounded-lg px-3 py-2 text-sm font-medium ${active ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{section.label}</Link>
          );
        })}
      </nav>
      {children}
    </SystemShell>
  );
}

export function Panel({ title, note, actions, children }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-800">{title}</h2>
          {note && <p className="mt-1 max-w-3xl text-sm text-slate-500">{note}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

const TONES = {
  green: "bg-green-100 text-green-800", amber: "bg-amber-100 text-amber-800", red: "bg-red-100 text-red-800", blue: "bg-blue-100 text-blue-800", slate: "bg-slate-100 text-slate-700",
};
export const Tag = ({ tone = "slate", children }) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>{children}</span>;
const STATUS = { ACTIVE: ["Open", "green"], DRAFT: ["Draft", "slate"], PAUSED: ["Paused", "amber"] };
export const WorkflowStatus = ({ status }) => <Tag tone={STATUS[status]?.[1]}>{STATUS[status]?.[0] || status}</Tag>;
export const Notice = ({ children }) => (children ? <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{children}</p> : null);

// 0.4 h, 5 h, 3.2 days
export const waitText = (hours) => {
  if (hours === null || hours === undefined) return "—";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
};
export const since = (iso) => waitText((Date.now() - Date.parse(iso)) / 3_600_000);
