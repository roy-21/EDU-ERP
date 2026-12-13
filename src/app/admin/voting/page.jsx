"use client";

import Link from "next/link";
import { votingApi } from "@/lib/votingApi";
import { useMe } from "@/lib/useMe";
import { KIND_WORDS, MyVotes, VoteBadge } from "@/components/erp/VotingParts";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, formatDateTime, linkButton, secondaryButton, useData } from "@/components/erp/ui";

const PAGES = [["student-election", "Student elections"], ["teacher-election", "Teacher elections"], ["referendum", "Referendums"], ["survey", "Surveys"], ["anonymous-vote", "Secret votes"], ["result-analytics", "Results"]];

export default function VotingPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading } = useData(votingApi.summary);
  if (isReady && !can("voting.read")) return <NoAccess />;
  return (
    <SystemShell title="Voting" subtitle="Elections, referendums and surveys." actions={PAGES.map(([href, label]) => <Link key={href} href={`/admin/voting/${href}`} className={secondaryButton}>{label}</Link>)}>
      <ErrorBanner message={error} />
      <StatGrid isLoading={isLoading} stats={[{ label: "Open now", value: data?.open, color: "text-green-700" }, { label: "Opening later", value: data?.soon }, { label: "Drafts", value: data?.drafts }, { label: "Results to publish", value: data?.toPublish, color: "text-amber-700" }, { label: "Average turnout", value: data?.averageTurnout === null || data?.averageTurnout === undefined ? "-" : `${data.averageTurnout}%` }]} />
      <section className="rounded-xl border border-slate-200 bg-white">
        <h2 className="p-4 pb-2 font-bold text-slate-800">Latest</h2>
        <DataTable columns={["Title", "Kind", "Closes", "Turnout", "State"]} hasRows={(data?.ballots || []).length > 0} emptyMessage="Nothing yet. Start with a student election or a survey." minWidth="min-w-[700px]">
          {(data?.ballots || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-4 py-3">{["OPEN", "CLOSED"].includes(item.state) ? <Link href={`/admin/voting/result-analytics?vote=${item.id}`} className={linkButton}>{item.title}</Link> : <span className="font-medium text-slate-800">{item.title}</span>}</td>
              <td className="px-4 py-3 text-slate-700">{KIND_WORDS[item.kind]}</td><td className="px-4 py-3 text-slate-700">{formatDateTime(item.closesAt)}</td>
              <td className="px-4 py-3 text-slate-700">{item.voters ? `${item.voted} of ${item.voters}` : "-"}</td><td className="px-4 py-3"><VoteBadge state={item.state} /></td>
            </tr>
          ))}
        </DataTable>
      </section>
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"><h2 className="font-bold text-slate-800">Your own votes</h2><MyVotes emptyMessage="You are not on a voter list now." /></section>
    </SystemShell>
  );
}
