"use client";

import { votingApi } from "@/lib/votingApi";
import { MyVotes } from "@/components/erp/VotingParts";
import { useData } from "@/components/erp/ui";

// Shown only when there is something to vote on or a result to see.
export default function VotingSection() {
  const { data } = useData(votingApi.mine);
  if (!data?.length) return null;
  return <section id="voting" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"><h2 className="font-bold text-slate-800">Voting</h2><MyVotes /></section>;
}
