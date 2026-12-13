"use client";

import Link from "next/link";
import { notifyApi } from "@/lib/notifyApi";
import { useMe } from "@/lib/useMe";
import { CHANNEL, MessageList } from "@/components/erp/NotifyParts";
import { ErrorBanner, NoAccess, SystemShell, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

export default function NotificationPage() {
  const { can, isReady } = useMe();
  const { data, error } = useData(notifyApi.channels);
  if (isReady && !can("notification.read")) return <NoAccess />;
  return (
    <SystemShell title="Notification Center" subtitle="Write once, reach people the way that suits them, and see what became of every message." actions={<><Link href="/admin/notification/ai-alert" className={secondaryButton}>Automatic alerts</Link>{can("notification.create") && <Link href="/admin/notification/send" className={primaryButton}>Write a message</Link>}</>}>
      <ErrorBanner message={error} />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {data?.map((item) => {
          const body = <><span className="flex items-center justify-between gap-2"><span className="font-semibold text-slate-800">{CHANNEL[item.channel].label}</span><span className={`rounded-full px-3 py-1 text-xs font-medium ${item.isReady ? "bg-green-100 text-green-900" : "bg-amber-100 text-amber-900"}`}>{item.isReady ? "Set up" : "Not set up"}</span></span><span className="mt-2 block text-sm text-slate-600">{item.sent} sent, {item.failed} failed in 30 days{["PUSH", "TELEGRAM"].includes(item.channel) && item.isReady ? `. ${item.connected} connected` : ""}</span></>;
          return <li key={item.channel}>{CHANNEL[item.channel].path ? <Link href={`/admin/notification/${CHANNEL[item.channel].path}`} className="block h-full rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-400">{body}</Link> : <div className="h-full rounded-xl border border-slate-200 bg-white p-4">{body}</div>}</li>;
        })}
      </ul>
      <section className="rounded-xl border border-slate-200 bg-white"><div className="flex flex-wrap items-center justify-between gap-2 p-5 pb-3"><h2 className="font-semibold text-slate-800">Messages</h2><Link href="/admin/notification/scheduled" className="text-sm font-medium text-blue-600 hover:text-blue-800">Planned messages</Link></div><MessageList /></section>
    </SystemShell>
  );
}
