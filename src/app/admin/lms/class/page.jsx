"use client";

import { Suspense, useCallback } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { lmsApi } from "@/lib/lmsApi";
import { LMS_TABS, LmsTab } from "@/components/erp/LmsViews";
import { ErrorBanner, NoAccess, SystemShell, linkButton, useData } from "@/components/erp/ui";

// One class in Module 7: its assignments, quizzes and gradebook.
function ClassPage() {
  const router = useRouter();
  const params = useSearchParams();
  const id = params.get("id") || "";
  const tab = params.get("tab") || "assignments";
  const load = useCallback(() => lmsApi.klass(id), [id]);
  const { data, error } = useData(load);
  if (error && /permission|not one of your/i.test(error)) return <NoAccess message={error} />;
  return (
    <SystemShell title={data ? data.label : "Class"} subtitle={data ? `${data.section}${data.teacher ? ` · ${data.teacher}` : ""}${data.canManage ? "" : " · view only"}` : ""} crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <ErrorBanner message={error} />
      <div className="flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
        {LMS_TABS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => router.replace(`/admin/lms/class?id=${id}&tab=${key}`, { scroll: false })} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{label}</button>
        ))}
      </div>
      {data && <LmsTab key={`${tab}-${params.get("assignment") || ""}`} tab={tab} classId={id} assignmentId={params.get("assignment")} />}
      <p className="text-xs text-slate-500"><Link href="/admin/lms" className={linkButton}>← All classes</Link></p>
    </SystemShell>
  );
}

export default function LmsClassPage() {
  return (
    <Suspense fallback={null}>
      <ClassPage />
    </Suspense>
  );
}
