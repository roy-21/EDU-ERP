"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SystemShell } from "@/components/erp/ui";

const SECTIONS = [
  ["/admin/api", "Connections"], ["/admin/api/payment-gateway", "Online Payment"], ["/admin/api/messages", "Email & SMS"], ["/admin/api/rest-api", "REST API"],
];

export default function ApiShell({ title, subtitle, children }) {
  const pathname = usePathname();
  return (
    <SystemShell title={title} subtitle={subtitle} crumbs={pathname === "/admin/api" ? [] : [{ href: "/admin/api", label: "API & Integration" }]}>
      <nav aria-label="API & Integration sections" className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {SECTIONS.map(([href, label]) => (
          <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}
            className={`rounded-lg px-3 py-2 text-sm font-medium ${pathname === href ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}</Link>
        ))}
      </nav>
      {children}
    </SystemShell>
  );
}
