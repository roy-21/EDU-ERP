"use client";

import { useCallback } from "react";
import Link from "next/link";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { ErrorBanner, NoAccess, SystemShell, useData } from "@/components/erp/ui";
import { Pill } from "../assistant/_components/assistantUi";

const CRUMBS = [{ href: "/admin/voice-ai", label: "AI Voice & Message Assistant" }];
const LANGUAGE = { bn: "Bangla", en: "English" };

function Line({ on, label, children }) {
  return <li className="flex items-start gap-3 text-sm"><Pill tone={on ? "green" : "amber"}>{on ? "On" : "Off"}</Pill><span className="min-w-0"><b className="font-medium text-slate-800">{label}</b><span className="block text-slate-600">{children}</span></span></li>;
}

// What carries a spoken question to the assistant today, and what the phone line still needs.
export default function ChannelsPage() {
  const { can, isReady } = useMe();
  const load = useCallback(() => Promise.all([assistantApi.voiceStatus(), assistantApi.status()]), []);
  const { data, error } = useData(load);
  if (!isReady) return null;
  if (!can("voice-ai.view_analytics", "voice-ai.manage_escalations", "voice-ai.manage_knowledge")) return <NoAccess />;
  const [voice, status] = data || [];
  const voices = Object.keys(voice?.ttsModels || {}).map((key) => LANGUAGE[key] || key);
  return (
    <SystemShell title="Phone and Website Calls" subtitle="How people can talk to the assistant, and what is connected now." crumbs={CRUMBS}>
      <ErrorBanner message={error} />
      {!data && !error && <p role="status" className="text-sm text-slate-600">Loading…</p>}
      {data && <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-800">Calls on the website</h2>
          <ul className="space-y-3">
            <Line on={voice.reachable} label="Voice service">{voice.reachable ? "Answering." : "Not answering. Ask whoever runs the server to start the voice service."}</Line>
            <Line on={voice.stt} label="Understands speech">{voice.stt ? `Runs on your own server${voice.sttModel ? ` (${voice.sttModel})` : ""}.` : "Off, so people can only type."}</Line>
            <Line on={voice.tts} label="Speaks the answer">{voice.tts ? `${voices.length ? `In ${voices.join(" and ")}. ` : ""}Where it has no voice of its own, the person's browser reads the answer.` : "The person's browser reads the answer instead."}</Line>
          </ul>
          <p className="text-sm text-slate-600">People talk from their portal, or from <Link href="/admin/voice-ai/assistant/ask" className="text-blue-700 underline">Ask or Talk</Link>. One turn can last {voice.maxSeconds} seconds. What was said is in <Link href="/admin/voice-ai/assistant/calls" className="text-blue-700 underline">Voice Calls</Link>.</p>
        </section>
        <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold text-slate-800">Calls from a phone</h2>
          <ul className="space-y-3">
            <Line on={status.delivery.call} label="Phone line">{status.delivery.call ? "A phone provider is set up." : "No phone provider is connected, so the assistant cannot be reached by phone or ring anybody. It needs a contract with a phone company or a service such as Twilio."}</Line>
          </ul>
          <p className="text-sm text-slate-600">When a caller asks for a person, it becomes a <Link href="/admin/voice-ai/routing/callbacks" className="text-blue-700 underline">call-back request</Link> for the office. A complaint becomes a case in <Link href="/admin/objection" className="text-blue-700 underline">Objection Management</Link>. Who answers which questions is set in <Link href="/admin/voice-ai/assistant/setup" className="text-blue-700 underline">Responsible Persons</Link>.</p>
        </section>
      </div>}
    </SystemShell>
  );
}
