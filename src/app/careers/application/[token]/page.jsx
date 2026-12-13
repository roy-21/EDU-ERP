"use client";

import { use, useCallback, useState } from "react";
import api from "@/lib/api";
import { ErrorBanner, dangerButton, formatDateTime, friendlyError, useData } from "@/components/erp/ui";

const WORDS = { NEW: "The institution has your application and is reading it.", INTERVIEW: "You are invited to an interview.", OFFERED: "You are offered the post. The office will contact you.", HIRED: "You have the post.", REJECTED: "Someone else was chosen for this post.", WITHDRAWN: "You withdrew this application." };

// A candidate's own application, reached only with the private link.
export default function ApplicationPage({ params }) {
  const { token } = use(params);
  const load = useCallback(() => api.get(`/public/jobs/application/${encodeURIComponent(token)}`), [token]);
  const { data, error } = useData(load);
  const [gone, setGone] = useState(false);
  const [problem, setProblem] = useState("");
  const remove = async () => {
    if (!window.confirm("Delete your application and CV? This cannot be undone.")) return;
    try {
      await api.delete(`/public/jobs/application/${encodeURIComponent(token)}`);
      setGone(true);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-xl space-y-4 px-4 py-8">
        <ErrorBanner message={error || problem} />
        {gone && <p role="status" className="rounded-xl border border-slate-200 bg-white p-6 text-slate-700">Your application and CV are deleted.</p>}
        {data && !gone && <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-slate-700"><p className="text-sm text-slate-500">{data.institution}</p><h1 className="text-xl font-bold text-slate-900">{data.title}</h1><p>{data.name}, sent {formatDateTime(data.sentAt)}</p><p className="rounded-lg bg-blue-50 p-4 font-medium text-blue-900">{WORDS[data.stage]}{data.interviewAt && <span className="block font-normal">{formatDateTime(data.interviewAt)}, {data.interviewPlace}</span>}</p>{data.stage !== "HIRED" && <button onClick={remove} className={`${dangerButton} text-sm`}>Delete my application</button>}</section>}
      </div>
    </main>
  );
}
