"use client";

import Link from "next/link";
import { useMe } from "@/lib/useMe";
import { ImportHistory } from "@/components/erp/ImportParts";
import { NoAccess, SystemShell } from "@/components/erp/ui";

const CARDS = [
  ["import-export.create", "/admin/import-export/csv-import", "Add from a file", "Many students, teachers, staff or courses from an Excel or CSV file."],
  ["import-export.create", "/admin/import-export/bulk-update", "Change many records", "Download the list, change it, send it back. Or change the status of many students."],
  ["import-export.read", "/admin/import-export/bulk-assignment", "Assign many at once", "Put students into a section, or give a teacher several classes."],
  ["student.read", "/admin/student/promotion", "Promote a section", "Move a section to its next term by the promotion rules."],
  ["import-export.read", "/admin/import-export/bulk-delete", "Delete many records", "Courses, sections, staff and others that nothing uses yet."],
  ["reports.read", "/admin/reports/custom-report-builder", "Take data out", "Any list as Excel, CSV or PDF, with the columns you choose."],
  ["library.read", "/admin/library", "Library books", "The library has its own import, with copies and shelves."],
  ["inventory.read", "/admin/inventory", "Inventory", "The store has its own import, with stock and categories."],
];

export default function ImportExportPage() {
  const { can, isReady } = useMe();
  if (isReady && !can("import-export.read")) return <NoAccess />;
  return (
    <SystemShell title="Import and Export" subtitle="Work with many records at once. The same rules and rights apply as on each page.">
      <nav aria-label="Import and export" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{CARDS.filter(([key]) => can(key)).map(([, href, title, about]) => <Link key={href} href={href} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-400"><span className="font-semibold text-slate-800">{title}</span><span className="mt-1 block text-sm text-slate-600">{about}</span></Link>)}</nav>
      <ImportHistory />
    </SystemShell>
  );
}
