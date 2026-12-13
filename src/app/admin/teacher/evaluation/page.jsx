"use client";

import { useState } from "react";
import Link from "next/link";
import { feedbackApi } from "@/lib/peopleApi";
import { useMe } from "@/lib/useMe";
import { dayLabel, todayLocal } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, linkButton, primaryButton, useData } from "@/components/erp/ui";
import NewRound from "./NewRound";
import RoundView from "./RoundView";

export default function TeacherEvaluationPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(feedbackApi.list);
  const [openId, setOpenId] = useState(null);
  const [isNew, setIsNew] = useState(false);
  if (!isReady) return null;
  if (!can("teacher.manage_feedback")) return <NoAccess />;
  return (
    <SystemShell title="Teacher Evaluation" subtitle="What students say about their classes, without their names. The figures start a conversation; they do not judge anybody by themselves."
      actions={!openId && data && <button onClick={() => setIsNew(true)} className={primaryButton}>Ask the Students</button>}>
      {openId ? <RoundView id={openId} onBack={() => { setOpenId(null); reload(); }} /> : <>
        <ErrorBanner message={error} />
        <section className="rounded-xl border border-slate-200 bg-white">
          <DataTable columns={["Round", "Session", "Answered", "State", "Actions"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} hasRows={Boolean(data?.rounds.length)} emptyMessage="No rounds yet. Ask the students to begin." minWidth="min-w-[640px]">
            {data?.rounds.map((row) => (
              <tr key={row.id} className="border-b border-slate-100">
                <td className="px-4 py-3 font-medium text-slate-800">{row.name}</td><td className="px-4 py-3 text-slate-600">{row.session}</td>
                <td className="px-4 py-3">{row.answered} of {row.asked}</td><td className="px-4 py-3 text-slate-600">{row.isOpen ? `Open until ${dayLabel(row.closesOn)}` : row.sharedAt ? "Shared with the teachers" : "Closed, not shared yet"}</td>
                <td className="px-4 py-3"><button onClick={() => setOpenId(row.id)} aria-label={`Open ${row.name}`} className={linkButton}>Open</button></td>
              </tr>
            ))}
          </DataTable>
        </section>
        {can("hr.read") && <p className="text-sm text-slate-600">Reviews by a head or a colleague, with goals and the teacher&apos;s own words, are in <Link href="/admin/hr/performance" className="text-blue-700 underline">HR, Performance Reviews</Link>.</p>}
      </>}
      {isNew && <NewRound setup={data} today={todayLocal()} onClose={() => setIsNew(false)} onSaved={(round) => { setIsNew(false); setOpenId(round.id); }} />}
    </SystemShell>
  );
}
