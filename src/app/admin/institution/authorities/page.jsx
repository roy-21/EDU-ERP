"use client";

import { useState } from "react";
import api from "@/lib/api";
import { useMe } from "@/lib/useMe";
import { ErrorBanner, NoAccess, SystemShell, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// The institution's side of links with education authorities: requests to answer, what each live
// link shares (narrow it or end it at any time), and the history. Nothing is shared without consent.
const loadLinks = () => api.get("/institution/authorities");
const STATUS = { DECLINED: "Declined", WITHDRAWN: "Withdrawn by the authority", ENDED: "Ended" };

function Choose({ shares, allowed, value, onChange, disabled }) {
  return (
    <div className="space-y-1">
      {allowed.map((id) => (
        <label key={id} className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-0.5" disabled={disabled} checked={value.includes(id)} onChange={(e) => onChange(e.target.checked ? [...value, id] : value.filter((x) => x !== id))} />
          {shares[id]}
        </label>
      ))}
    </div>
  );
}

function Request({ link, shares, canDecide, onDone }) {
  const [chosen, setChosen] = useState(link.requestedShares);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState("");
  const act = async (path, body) => {
    try {
      await api.post(`/institution/authorities/${link.id}/${path}`, body);
      onDone(path === "accept" ? `Linked with ${link.authority.name}.` : `Declined ${link.authority.name}'s request.`);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
      <div>
        <p className="font-semibold text-slate-900">{link.authority.name}</p>
        <p className="text-sm text-slate-600">{link.authority.type} · area: {link.authority.area || "—"} · asked {formatDateTime(link.requestedAt)} by {link.requestedBy}</p>
        {link.note && <p className="mt-1 text-sm text-slate-800">“{link.note}”</p>}
      </div>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <div>
        <p className="text-sm font-medium text-slate-800">It asks to see these totals. Untick anything you do not want to share:</p>
        <Choose shares={shares} allowed={link.requestedShares} value={chosen} onChange={setChosen} disabled={!canDecide} />
      </div>
      {canDecide && (
        <div className="flex flex-wrap items-center gap-2">
          <button disabled={!chosen.length} onClick={() => act("accept", { shares: chosen })} className={`${primaryButton} disabled:opacity-50`}>Accept and share {chosen.length} item(s)</button>
          <input aria-label="Reason for declining" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} className={`${inputClass} w-64`} />
          <button onClick={() => act("decline", { reason })} className={secondaryButton}>Decline</button>
        </div>
      )}
    </div>
  );
}

function Live({ link, shares, canDecide, onDone }) {
  const [chosen, setChosen] = useState(link.shares);
  const [problem, setProblem] = useState("");
  const changed = chosen.length !== link.shares.length || chosen.some((s) => !link.shares.includes(s));
  const save = async () => {
    try {
      await api.put(`/institution/authorities/${link.id}/shares`, { shares: chosen });
      onDone("What you share was updated.");
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const end = async () => {
    const reason = window.prompt(`End the link with ${link.authority.name}? It will stop seeing your figures. Reason (optional):`);
    if (reason === null) return;
    try {
      await api.post(`/institution/authorities/${link.id}/end`, { reason });
      onDone(`The link with ${link.authority.name} has ended.`);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-emerald-200 bg-white p-4">
      <div>
        <p className="font-semibold text-slate-900">{link.authority.name} <span className="ml-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">Linked</span></p>
        <p className="text-sm text-slate-600">{link.authority.type} · since {formatDateTime(link.decidedAt)} (accepted by {link.decidedBy})</p>
      </div>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <Choose shares={shares} allowed={link.requestedShares} value={chosen} onChange={setChosen} disabled={!canDecide} />
      {canDecide && (
        <div className="flex gap-2">
          {changed && <button disabled={!chosen.length} onClick={save} className={`${primaryButton} disabled:opacity-50`}>Save what is shared</button>}
          <button onClick={end} className={secondaryButton}>End link</button>
        </div>
      )}
    </div>
  );
}

export default function AuthoritiesPage() {
  const { can } = useMe();
  const { data, error, reload } = useData(loadLinks);
  const [notice, setNotice] = useState("");
  if (error && /permission/i.test(error)) return <NoAccess message={error} />;
  const canDecide = can("institution.update");
  const done = (text) => { setNotice(text); reload(); };
  const pending = (data?.links || []).filter((l) => l.status === "PENDING");
  const live = (data?.links || []).filter((l) => l.status === "ACTIVE");
  const past = (data?.links || []).filter((l) => !["PENDING", "ACTIVE"].includes(l.status));
  return (
    <SystemShell title="Reporting authorities" subtitle="Education offices, boards and the ministry that see your institution's totals, only with your consent.">
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <p className="text-sm text-slate-600">An authority sees only totals for your institution (for example how many students, or the attendance rate), never a student’s or teacher’s own record. You choose what to share and can change it or end the link at any time.{!canDecide ? " Answering needs permission to edit the institution." : ""}</p>
      {data && pending.length > 0 && <section className="space-y-3"><h2 className="font-semibold text-slate-800">Waiting for your answer ({pending.length})</h2>{pending.map((l) => <Request key={l.id} link={l} shares={data.shares} canDecide={canDecide} onDone={done} />)}</section>}
      {data && live.length > 0 && <section className="space-y-3"><h2 className="font-semibold text-slate-800">Linked ({live.length})</h2>{live.map((l) => <Live key={`${l.id}-${l.shares.join()}`} link={l} shares={data.shares} canDecide={canDecide} onDone={done} />)}</section>}
      {data && pending.length === 0 && live.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">No authority is linked with your institution, and no request is waiting.</p>}
      {past.length > 0 && (
        <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <summary className="cursor-pointer font-semibold text-slate-800">Past requests ({past.length})</summary>
          <ul className="mt-2 space-y-1 text-slate-600">
            {past.map((l) => <li key={l.id}>{l.authority.name}: {STATUS[l.status]} {formatDateTime(l.endedAt || l.decidedAt)}{(l.endReason || l.decisionNote) ? ` (${l.endReason || l.decisionNote})` : ""}</li>)}
          </ul>
        </details>
      )}
    </SystemShell>
  );
}
