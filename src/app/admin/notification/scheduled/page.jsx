"use client";

import Link from "next/link";
import { useMe } from "@/lib/useMe";
import { MessageList, notifyCrumbs } from "@/components/erp/NotifyParts";
import { NoAccess, SystemShell, primaryButton } from "@/components/erp/ui";

export default function ScheduledPage() {
  const { can, isReady } = useMe();
  if (isReady && !can("notification.read")) return <NoAccess />;
  return (
    <SystemShell title="Planned Messages" subtitle="Messages that go later, or again and again. Who gets them is worked out at the moment they go." crumbs={notifyCrumbs} actions={can("notification.create") ? <Link href="/admin/notification/send?when=later" className={primaryButton}>Plan a message</Link> : null}>
      <section className="rounded-xl border border-slate-200 bg-white pt-4"><MessageList filters={{ state: "SCHEDULED" }} empty="No message is planned." /></section>
    </SystemShell>
  );
}
