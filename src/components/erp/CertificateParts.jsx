"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { certificateHtml, paperSize, printCertificates } from "@/lib/certificatePaper";
import { ErrorBanner, ViewModal, formatDateTime, secondaryButton, useData } from "@/components/erp/ui";

// Parts the certificate pages and the portal share.

export const certificateCrumbs = [{ href: "/admin/certificate", label: "Certificates" }];
export const CERT_STATUS = {
  WAITING: ["Waiting for signatures", "bg-amber-100 text-amber-900"], ISSUED: ["Issued", "bg-green-100 text-green-900"],
  REVOKED: ["Revoked", "bg-red-100 text-red-900"], CANCELLED: ["Stopped", "bg-slate-100 text-slate-700"],
};
export const CertBadge = ({ status }) => <span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium ${CERT_STATUS[status][1]}`}>{CERT_STATUS[status][0]}</span>;

// The certificate at a size that fits the space there is.
export function CertificatePaper({ certificate }) {
  const box = useRef(null);
  const [scale, setScale] = useState(0.5);
  const { width, height } = paperSize(certificate.layout);
  useEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const fit = () => setScale(Math.min(1, element.clientWidth / width));
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);
  return (
    <div ref={box} className="w-full overflow-hidden rounded border border-slate-200 bg-white" style={{ height: height * scale }}>
      <iframe title={`${certificate.title} for ${certificate.holderName || "preview"}`} sandbox="" srcDoc={certificateHtml(certificate)} style={{ width, height, border: 0, transform: `scale(${scale})`, transformOrigin: "top left" }} />
    </div>
  );
}

// One certificate with its details. `load` gets it, so staff and students use the same window.
export function CertificateView({ id, load, onClose, actions }) {
  const get = useCallback(() => load(id), [id, load]);
  const { data, error } = useData(get);
  const [problem, setProblem] = useState("");
  const print = () => {
    try {
      printCertificates([data]);
    } catch (err) {
      setProblem(err.message);
    }
  };
  return (
    <ViewModal title={data ? `${data.title}, ${data.holderName}` : "Certificate"} onClose={onClose} wide
      actions={<>{actions?.(data)}{data?.status === "ISSUED" && <button onClick={print} className={secondaryButton}>Print or save as PDF</button>}</>}>
      <ErrorBanner message={error || problem} />
      {!data && !error && <p className="text-sm text-slate-500">Loading...</p>}
      {data && (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">No. {data.number} · <CertBadge status={data.status} />{data.status === "ISSUED" ? ` · code ${data.code}` : ""}{data.checks ? ` · checked ${data.checks} time(s)` : ""}</p>
          {data.statusNote && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{data.statusNote}</p>}
          <CertificatePaper certificate={data} />
          <ul className="space-y-1 text-sm text-slate-700">
            {data.signatures.map((item) => <li key={`${item.name}-${item.designation}`}>{item.name}, {item.designation}: {item.signedAt ? `signed ${formatDateTime(item.signedAt)}` : item.onPaper ? "signs the printed paper" : "has not signed yet"}</li>)}
          </ul>
        </div>
      )}
    </ViewModal>
  );
}
