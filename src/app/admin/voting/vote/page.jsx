"use client";

import { MyVotes } from "@/components/erp/VotingParts";
import { SystemShell } from "@/components/erp/ui";

// Open to every member of staff: what they may vote in comes from the voter lists.
export default function VotePage() {
  return (
    <SystemShell title="My votes" subtitle="Elections, referendums and surveys you are on the voter list of.">
      <section className="rounded-xl border border-slate-200 bg-white p-4"><MyVotes emptyMessage="There is nothing to vote on now." /></section>
    </SystemShell>
  );
}
