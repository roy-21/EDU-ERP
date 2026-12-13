"use client";

import { QuestionBank } from "@/components/erp/LmsViews";
import { SystemShell } from "@/components/erp/ui";

// The question bank: kept per course by its teachers, used by every class of the course for quizzes.
export default function QuestionBankPage() {
  return (
    <SystemShell title="Question bank" subtitle="Questions per course: multiple choice, true/false and short answer. Quizzes are built from approved questions." crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <QuestionBank />
    </SystemShell>
  );
}
