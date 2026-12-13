"use client";

import { useCallback } from "react";
import Link from "next/link";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import AssistantChat from "@/components/assistant/AssistantChat";
import VoiceCall from "@/components/assistant/VoiceCall";
import { SystemShell, useData } from "@/components/erp/ui";
import { CRUMBS, SectionTabs } from "../_components/assistantUi";

// Asking. A responsible person with questions waiting is pointed to their workspace.
function ForwardedToMe() {
  const load = useCallback(() => assistantApi.assigned(), []);
  const { data } = useData(load);
  const waiting = (data || []).filter((item) => item.stage !== "SUBMITTED").length;
  if (!waiting) return null;
  return (
    <p className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <span><span className="font-bold">{waiting}</span> forwarded question{waiting === 1 ? " is" : "s are"} waiting for your answer.</span>
      <Link href="/admin/voice-ai/assistant/workspace" className="font-medium text-blue-700 hover:text-blue-900">Open My Workspace →</Link>
    </p>
  );
}

export default function AskPage() {
  const { can, isReady } = useMe();
  if (!isReady) return null;
  return (
    <SystemShell title="Ask the Assistant" crumbs={CRUMBS} subtitle="Answers come from approved documents and answers, or from your own live records. Nothing you ask here can change a record.">
      <SectionTabs can={can} />
      {can("voice-ai.answer_questions") && <ForwardedToMe />}
      <h2 className="font-bold text-slate-800">Talk</h2>
      <VoiceCall />
      <h2 className="font-bold text-slate-800">Type</h2>
      <AssistantChat />
      <p className="text-xs text-slate-500">If the assistant does not know, it forwards your question to the responsible person and shows you the reviewed answer here.</p>
    </SystemShell>
  );
}
