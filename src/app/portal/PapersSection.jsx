"use client";

import { useCallback, useState } from "react";
import { certificateApi, documentApi } from "@/lib/certificateApi";
import { CertBadge, CertificateView } from "@/components/erp/CertificateParts";
import { ErrorBanner, friendlyError, linkButton, useData } from "@/components/erp/ui";

const size = (bytes) => (bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

// A student's certificates, and the documents the office shares with them.
export default function PapersSection({ student, certificates, documents }) {
  const load = useCallback(() => Promise.all([certificates ? certificateApi.mine(student || undefined) : [], documents ? documentApi.mine(student || undefined) : []]), [student, certificates, documents]);
  const { data, error } = useData(load);
  const [open, setOpen] = useState(null);
  const [problem, setProblem] = useState("");
  const view = useCallback((id) => certificateApi.mineOne(id, student || undefined), [student]);
  if (error) return <ErrorBanner message={error} />;
  if (!data || (!data[0].length && !data[1].length)) return null;
  const [certs, docs] = data;
  return (
    <section id="certificates" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-bold text-slate-800">Certificates and documents</h2>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
        {certs.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span><span className="font-medium text-slate-800">{item.title}</span> <span className="text-slate-500">no. {item.number}, {item.issuedOn}</span></span>
            <span className="flex items-center gap-3"><CertBadge status={item.status} /><button onClick={() => setOpen(item.id)} aria-label={`Open ${item.title}`} className={linkButton}>Open</button></span>
          </li>
        ))}
        {docs.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
            <span><span className="font-medium text-slate-800">{item.title}</span> <span className="text-slate-500">{[item.category, size(item.sizeBytes), item.expiresOn && `valid until ${item.expiresOn}`].filter(Boolean).join(", ")}</span></span>
            <button onClick={() => documentApi.openMine(item.id, item.fileName, student || undefined).catch((err) => setProblem(friendlyError(err)))} aria-label={`Open ${item.title}`} className={linkButton}>Open</button>
          </li>
        ))}
      </ul>
      {open && <CertificateView id={open} load={view} onClose={() => setOpen(null)} />}
    </section>
  );
}
