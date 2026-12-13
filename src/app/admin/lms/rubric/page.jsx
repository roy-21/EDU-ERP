"use client";

import { RubricLibrary } from "@/components/erp/LmsViews";
import { SystemShell } from "@/components/erp/ui";

export default function RubricsPage() {
  return (
    <SystemShell title="Rubrics" subtitle="Criteria and levels for fair, consistent marking. Choose one when setting an assignment." crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <RubricLibrary />
    </SystemShell>
  );
}
