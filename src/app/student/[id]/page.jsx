"use client";

import { Suspense, use, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { GROUPS, ItemCard } from "@/components/erp/PortfolioViews";

// The student's public digital CV. No sign-in: it shows only what the student chose to share.
const API = process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";

function Profile({ id }) {
  const key = useSearchParams().get("k") || "";
  const query = key ? `?k=${encodeURIComponent(key)}` : "";
  const [state, setState] = useState({ loading: true, data: null, error: "" });

  useEffect(() => {
    let current = true;
    fetch(`${API}/public/students/${encodeURIComponent(id)}${query}`, { cache: "no-store" })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!current) return;
        if (!res.ok) setState({ loading: false, data: null, error: json.error || "This profile is not shared." });
        else setState({ loading: false, data: json.data, error: "" });
      })
      .catch(() => current && setState({ loading: false, data: null, error: "Could not reach the server. Please try again." }));
    return () => {
      current = false;
    };
  }, [id, query]);

  if (state.loading) return <p className="p-10 text-center text-sm text-slate-500">Loading...</p>;
  if (state.error) {
    return (
      <main className="mx-auto max-w-xl p-10 text-center">
        <h1 className="text-xl font-semibold text-slate-800">Profile not available</h1>
        <p className="mt-2 text-sm text-slate-600">{state.error} The owner may have turned it off, or the link is old.</p>
      </main>
    );
  }
  const cv = state.data;
  const evidenceHref = (e) => `${API}/public/students/${encodeURIComponent(cv.permanentId)}/evidence/${e.id}${query}`;
  return (
    <main className="mx-auto max-w-4xl space-y-6 bg-white p-6 text-slate-800 print:p-0 md:my-6 md:rounded-2xl md:shadow-sm">
      {cv.shared === "LINK" && <meta name="robots" content="noindex, nofollow" />}
      <title>{`${cv.name}: Digital CV`}</title>
      <header className="flex flex-col gap-4 border-b border-slate-200 pb-6 sm:flex-row sm:items-center">
        {/* The photo is sent as data with the profile, which next/image cannot optimise. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {cv.photo && <img src={cv.photo} alt={cv.name} className="h-28 w-24 rounded-xl object-cover" />}
        <div className="flex-1">
          <h1 className="text-3xl font-bold text-slate-900">{cv.name}</h1>
          {cv.nameBn && <p className="text-lg text-slate-600" lang="bn">{cv.nameBn}</p>}
          {cv.headline && <p className="mt-1 text-slate-700">{cv.headline}</p>}
          <p className="mt-2 text-xs text-slate-500">
            Permanent Student ID <span className="font-mono font-semibold text-slate-700">{cv.permanentId}</span>
            {cv.contactEmail && <> · <a href={`mailto:${cv.contactEmail}`} className="text-blue-700 underline">{cv.contactEmail}</a></>}
          </p>
        </div>
        <button onClick={() => window.print()} className="w-fit rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 print:hidden">Print / save as PDF</button>
      </header>

      {cv.about && <section><h2 className="mb-1 text-lg font-semibold">About</h2><p className="whitespace-pre-line text-slate-700">{cv.about}</p></section>}

      {cv.education.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Education</h2>
          <ul className="space-y-2">
            {cv.education.map((e, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-2 border-l-2 border-blue-200 pl-3">
                <div><p className="font-medium">{e.institution}</p><p className="text-sm text-slate-600">{e.program}</p></div>
                <p className="text-sm text-slate-500">{e.from} – {e.to || "now"}{e.status ? ` · ${e.status}` : ""}</p>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-slate-500">From the institutions&apos; own records.</p>
        </section>
      )}

      {cv.results.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Results</h2>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500"><th className="py-1">Class</th><th>Session</th><th>Institution</th><th className="text-right">GPA</th></tr></thead>
            <tbody>{cv.results.map((r, index) => <tr key={index} className="border-b border-slate-100"><td className="py-1">{r.term}</td><td>{r.session}</td><td>{r.institution}</td><td className="text-right font-medium">{r.gpa.toFixed(2)}</td></tr>)}</tbody>
          </table>
          <p className="mt-1 text-xs text-slate-500">Published results, kept by the institutions; the student cannot change them.</p>
        </section>
      )}

      {GROUPS.map(([key, label, test]) => {
        const list = cv.items.filter(test);
        if (!list.length) return null;
        return (
          <section key={key}>
            <h2 className="mb-2 text-lg font-semibold">{label}</h2>
            <ul className="space-y-2">{list.map((item) => <ItemCard key={item.id} item={item} evidenceHref={evidenceHref} />)}</ul>
          </section>
        );
      })}

      <footer className="border-t border-slate-200 pt-4 text-xs text-slate-500">
        Items marked &quot;Verified&quot; were confirmed by the institution named; &quot;Checked with the issuer&quot; means the institution checked the certificate with whoever issued it.
        Self-declared items are the student&apos;s own word. Private details are never shown on this page.
      </footer>
    </main>
  );
}

export default function PublicStudentProfile({ params }) {
  const { id } = use(params);
  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      <Suspense fallback={null}>
        <Profile id={id} />
      </Suspense>
    </div>
  );
}
