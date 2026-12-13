"use client";

import { QuestionBank } from "@/components/erp/LmsViews";
import { SystemShell } from "@/components/erp/ui";

// AI-written questions: the AI reads a Digital Classroom lesson and writes multiple-choice questions
// into the course's bank, where a teacher reviews and approves each one.
export default function AiQuestionWriter() {
  return (
    <SystemShell title="AI question writer" subtitle="The AI writes questions from your lessons. Nothing reaches students until a teacher approves it." crumbs={[{ href: "/admin/lms", label: "Assignment & LMS" }]}>
      <QuestionBank aiFirst />
    </SystemShell>
  );
}
