"use client";

import { useCallback, useState } from "react";
import { hrApi } from "@/lib/operationsApi";
import { todayLocal } from "@/components/erp/ExamParts";
import { CHANGE, MonthGrid, ReviewView } from "@/components/erp/HrParts";
import { ErrorBanner, filterClass, friendlyError, linkButton, primaryButton, useData } from "@/components/erp/ui";

// My own attendance, with signing in and out where the institution allows it.
export function MyAttendance() {
  const [month, setMonth] = useState(todayLocal().slice(0, 7));
  const load = useCallback(() => hrApi.myAttendance(month), [month]);
  const { data, error, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const sign = async () => {
    setProblem("");
    try {
      await hrApi.signAttendance();
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const today = data?.today, record = data?.record;
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-800">My attendance</h2><input type="month" aria-label="Month" max={todayLocal().slice(0, 7)} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className={filterClass} /></div>
      <ErrorBanner message={error || problem} />
      {data && <p className="flex flex-wrap items-center gap-3 text-sm text-slate-700"><span>Today: {today ? `${today.inAt ? `in at ${today.inAt}` : today.status.toLowerCase().replace("_", " ")}${today.outAt ? `, out at ${today.outAt}` : ""}` : "not taken yet"}. Work is {data.startsAt} to {data.endsAt}.</span>{data.selfSignIn && (data.atOffice ? <button onClick={sign} className={primaryButton}>{today?.inAt ? "Sign out now" : "Sign in now"}</button> : <span className="text-amber-800">Signing in works only from the office network.</span>)}</p>}
      {record && <><p className="text-sm text-slate-600">{record.present} present, {record.late} late, {record.halfDay} half day, {record.absent} absent, {record.leave} on leave{record.percent !== null ? `. ${record.percent}%` : ""}</p><MonthGrid month={data.month} days={record.days} /></>}
    </section>
  );
}

// Reviews about me and the ones I must write, and my promotions.
export function MyReviews() {
  const { data, error, reload } = useData(hrApi.myReviews);
  const { data: career } = useData(hrApi.myCareer);
  const [open, setOpen] = useState(null);
  if (error) return <ErrorBanner message={error} />;
  if (!data || (!data.own.length && !data.toWrite.length && !career?.length)) return null;
  const stateOf = (item) => (item.result ? (item.seenAt ? `Result ${item.result.score.toFixed(2)} of 5` : "Your result is ready") : item.self ? "Your reviewer writes now" : item.isOpen ? `Write about your work by ${item.dueOn}` : "Closed");
  return (
    <section id="reviews" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
      <h2 className="text-base font-semibold text-slate-800">Reviews and promotions</h2>
      <ul className="space-y-2">
        {data.own.map((item) => <li key={item.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2"><span><span className="font-medium text-slate-800">{item.cycle}</span>: {stateOf(item)}</span><button onClick={() => setOpen({ id: item.id })} aria-label={`My review ${item.cycle}`} className={linkButton}>{!item.self && !item.result && item.isOpen ? "Write" : "Open"}</button></li>)}
        {data.toWrite.map((item) => <li key={item.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2"><span>You review <span className="font-medium text-slate-800">{item.fullName}</span>: {item.result ? "finished" : item.self ? "ready to write" : "waits for their own words"}</span><button onClick={() => setOpen({ id: item.id, write: true })} aria-label={`Review ${item.fullName}`} className={linkButton}>{item.result ? "Read" : "Write"}</button></li>)}
        {(career || []).map((item) => <li key={item.id}>{item.effectiveOn}: {CHANGE[item.kind]}, {item.toDesignation}{item.toDepartment ? `, ${item.toDepartment}` : ""}</li>)}
      </ul>
      {open && <ReviewView id={open.id} canWrite={Boolean(open.write)} onClose={() => setOpen(null)} onChanged={reload} />}
    </section>
  );
}
