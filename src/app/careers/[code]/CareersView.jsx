"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import api from "@/lib/api";
import { fileToBase64 } from "@/lib/assistantApi";
import { ErrorBanner, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const JOBS = { FULL_TIME: "Full time", PART_TIME: "Part time", CONTRACT: "Contract" };

function ApplyForm({ code, job, onClose, onSent }) {
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", cover: "", website: "", agree: false });
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => { const value = e.target.type === "checkbox" ? e.target.checked : e.target.value; setForm((previous) => ({ ...previous, [key]: value })); };
  const submit = async (event) => {
    event.preventDefault();
    if (!file) return setProblem("Add your CV.");
    if (file.size > 5 * 1024 * 1024) return setProblem("The CV must be 5 MB or smaller.");
    setBusy(true);
    setProblem("");
    try {
      onSent(await api.post(`/public/jobs/${encodeURIComponent(code)}/${job.id}`, { ...form, cvName: file.name, cvBase64: await fileToBase64(file) }));
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
    return undefined;
  };
  return (
    <form onSubmit={submit} className="space-y-3 border-t border-slate-200 pt-4 text-sm text-slate-700">
      <h3 className="font-semibold text-slate-800">Apply for {job.title}</h3>
      <ErrorBanner message={problem} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Your name *<input id="jb-name" required maxLength={150} autoComplete="name" value={form.fullName} onChange={set("fullName")} className={inputClass} /></label>
        <label>Email *<input id="jb-email" type="email" required autoComplete="email" value={form.email} onChange={set("email")} className={inputClass} /></label>
        <label>Phone *<input id="jb-phone" type="tel" required autoComplete="tel" value={form.phone} onChange={set("phone")} className={inputClass} /></label>
        <label>CV (PDF or Word, up to 5 MB) *<input id="jb-cv" type="file" accept=".pdf,.docx" onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-2 block max-w-full" /></label>
        <label className="sm:col-span-2">Why you<textarea id="jb-cover" rows={4} maxLength={4000} value={form.cover} onChange={set("cover")} className={inputClass} /></label>
      </div>
      <div aria-hidden="true" className="absolute -left-[9999px]"><label>Website<input tabIndex={-1} autoComplete="off" value={form.website} onChange={set("website")} /></label></div>
      <label className="flex items-start gap-2"><input id="jb-agree" type="checkbox" className="mt-0.5" checked={form.agree} onChange={set("agree")} /><span>The institution may keep my details and CV to fill this post. They are deleted one year after the post closes, and I can delete them earlier with my private link.</span></label>
      <div className="flex gap-2"><button type="submit" disabled={busy || !form.agree} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Sending…" : "Send application"}</button><button type="button" onClick={onClose} className={secondaryButton}>Cancel</button></div>
    </form>
  );
}

export default function CareersView({ code }) {
  const load = useCallback(() => api.get(`/public/jobs/${encodeURIComponent(code)}`), [code]);
  const { data, error } = useData(load);
  const [applying, setApplying] = useState("");
  const [sent, setSent] = useState(null);
  const link = sent && typeof window !== "undefined" ? `${window.location.origin}/careers/application/${sent.token}` : "";
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-8">
        {error && <p role="alert" className="rounded-xl border border-slate-200 bg-white p-6 text-slate-700">{error}</p>}
        {data && <header><h1 className="text-2xl font-bold text-slate-900">Work at {data.institution}</h1><p className="text-slate-600">{data.vacancies.length ? `${data.vacancies.length} open post(s)` : "There is no open post now."}</p></header>}
        {sent && <section role="status" className="space-y-2 rounded-xl border border-green-200 bg-green-50 p-5 text-sm text-green-900"><h2 className="text-lg font-bold">Your application for {sent.title} is in</h2><p>Keep this private link. It shows how far your application is, and it is shown only now:</p><p id="job-link" className="break-all rounded bg-white p-3 font-mono text-xs text-slate-900">{link}</p><Link href={`/careers/application/${sent.token}`} className="font-medium text-blue-800 underline">Open it</Link></section>}
        {(data?.vacancies || []).map((job) => (
          <article key={job.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
            <div><h2 className="text-lg font-bold text-slate-900">{job.title}</h2><p className="text-sm text-slate-600">{[job.department, JOBS[job.jobType], job.places > 1 ? `${job.places} places` : "", job.salary].filter(Boolean).join(", ")}</p><p className="text-sm font-medium text-slate-800">Apply until {job.closesOn}</p></div>
            <p className="whitespace-pre-line text-sm leading-6 text-slate-700">{job.description}</p>
            {job.requirements && <div className="text-sm text-slate-700"><h3 className="font-semibold text-slate-800">What you need</h3><p className="whitespace-pre-line leading-6">{job.requirements}</p></div>}
            {applying === job.id ? <ApplyForm code={code} job={job} onClose={() => setApplying("")} onSent={(result) => { setApplying(""); setSent(result); window.scrollTo({ top: 0 }); }} /> : <button onClick={() => setApplying(job.id)} aria-label={`Apply for ${job.title}`} className={primaryButton}>Apply</button>}
          </article>
        ))}
      </div>
    </main>
  );
}
