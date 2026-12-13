"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import api from "@/lib/api";
import { useMe } from "@/lib/useMe";
import OversightDashboard from "@/components/erp/OversightDashboard";
import AllocatorPanel from "@/components/erp/AllocatorPanel";
import TeacherForecast from "@/components/erp/TeacherForecast";
import { DataTable, ErrorBanner, filterClass, NoAccess, SystemShell, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// An education authority's page: the institutions linked with it, requests waiting for an answer,
// and finding institutions in its area to ask. Institutions always decide; only totals are shared.
const STATUS = {
  ACTIVE: ["Linked", "bg-emerald-50 text-emerald-800"], PENDING: ["Waiting for answer", "bg-amber-50 text-amber-800"],
  DECLINED: ["Declined", "bg-red-50 text-red-700"], WITHDRAWN: ["Withdrawn", "bg-slate-100 text-slate-600"], ENDED: ["Ended", "bg-slate-100 text-slate-600"],
};
const AREA = { URBAN: "Urban", SEMI_URBAN: "Semi-urban", RURAL: "Rural", REMOTE: "Remote" };
const pill = ([label, style]) => <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>;
const place = (i) => [i.upazila, i.district].filter(Boolean).join(", ") || "Location not given yet";
const loadSummary = () => api.get("/oversight/summary");

function Links({ shares, onChanged }) {
  const [status, setStatus] = useState("");
  const load = useCallback(() => api.get(`/oversight/links${status ? `?status=${status}` : ""}`), [status]);
  const { data, error, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const close = async (link) => {
    const ending = link.status === "ACTIVE";
    if (!window.confirm(ending ? `End the link with ${link.institution.name}? You will no longer see its figures.` : `Withdraw the request to ${link.institution.name}?`)) return;
    try {
      await api.post(`/oversight/links/${link.id}/close`, {});
      reload();
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <div className="space-y-3">
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      <select aria-label="Show" value={status} onChange={(e) => setStatus(e.target.value)} className={`${filterClass} w-56`}>
        <option value="">All</option>
        {Object.entries(STATUS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <DataTable columns={["Institution", "Where", "Status", "Shares with you", ""]} hasRows={(data || []).length > 0} isLoading={!data && !error}
        emptyMessage="No institutions yet. Find institutions in your area and ask them to link." minWidth="min-w-[820px]">
        {(data || []).map((link) => (
          <tr key={link.id} className="border-b border-slate-100 align-top">
            <td className="px-4 py-3"><p className="font-medium text-slate-900">{link.institution.name}</p><p className="text-xs text-slate-500">{link.institution.type}{link.institution.eiin ? ` · EIIN ${link.institution.eiin}` : ""}</p></td>
            <td className="px-4 py-3 text-slate-700">{place(link.institution)}{link.institution.area && <span className="block text-xs text-slate-500">{AREA[link.institution.area]}</span>}</td>
            <td className="px-4 py-3">
              {pill(STATUS[link.status])}
              <p className="mt-1 text-xs text-slate-500">
                {link.status === "PENDING" ? `Asked ${formatDateTime(link.requestedAt)}` : link.status === "ACTIVE" ? `Since ${formatDateTime(link.decidedAt)}`
                  : link.status === "DECLINED" ? `${formatDateTime(link.decidedAt)}${link.decisionNote ? `: ${link.decisionNote}` : ""}` : `${formatDateTime(link.endedAt)}${link.endReason ? `: ${link.endReason}` : ""}`}
              </p>
            </td>
            <td className="px-4 py-3 text-xs text-slate-700">
              {link.status === "ACTIVE" ? link.shares.map((s) => <span key={s} className="block">✓ {shares[s]}</span>)
                : <span className="text-slate-500">Asked for: {link.requestedShares.map((s) => s.toLowerCase()).join(", ")}</span>}
            </td>
            <td className="px-4 py-3">{(link.status === "ACTIVE" || link.status === "PENDING") && <button onClick={() => close(link)} className={linkButton}>{link.status === "ACTIVE" ? "End link" : "Withdraw"}</button>}</td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}

function Find({ shares, canAsk, onSent }) {
  const [q, setQ] = useState("");
  const [district, setDistrict] = useState("");
  const [search, setSearch] = useState({ q: "", district: "" });
  const load = useCallback(() => api.get(`/oversight/directory?q=${encodeURIComponent(search.q)}&district=${encodeURIComponent(search.district)}`), [search]);
  const { data, error } = useData(load);
  const [chosen, setChosen] = useState([]);
  const [asking, setAsking] = useState(Object.keys(shares));
  const [message, setMessage] = useState("");
  const [result, setResult] = useState("");
  const [problem, setProblem] = useState("");
  const free = (data?.institutions || []).filter((i) => i.linkStatus !== "ACTIVE" && i.linkStatus !== "PENDING");
  const send = async () => {
    setProblem("");
    try {
      const done = await api.post("/oversight/requests", { institutionIds: chosen, shares: asking, note: message });
      setResult(`${done.sent} request(s) sent. Each institution decides whether to link and what to share.`);
      setChosen([]);
      setSearch({ ...search });
      onSent();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <div className="space-y-4">
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {result && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{result}</p>}
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setSearch({ q, district }); }}>
        <input aria-label="Search institutions" placeholder="Name, code or EIIN" value={q} onChange={(e) => setQ(e.target.value)} className={`${filterClass} w-64`} />
        <input aria-label="District" placeholder="District (optional)" value={district} onChange={(e) => setDistrict(e.target.value)} className={`${filterClass} w-48`} />
        <button className={secondaryButton}>Search</button>
      </form>
      {data && <p className="text-sm text-slate-600">Institutions on the platform in your area ({data.area}): {data.institutions.length}{data.institutions.length === 100 ? " shown; narrow the search to see others" : ""}.</p>}
      <DataTable columns={["Choose", "Institution", "Where", "Link"]} hasRows={(data?.institutions || []).length > 0} isLoading={!data && !error} emptyMessage="No institutions found in your area." minWidth="min-w-[640px]">
        {(data?.institutions || []).map((i) => {
          const open = i.linkStatus === "ACTIVE" || i.linkStatus === "PENDING";
          return (
            <tr key={i.id} className="border-b border-slate-100">
              <td className="px-4 py-2">{canAsk && !open && <input type="checkbox" aria-label={`Choose ${i.name}`} checked={chosen.includes(i.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, i.id] : chosen.filter((x) => x !== i.id))} />}</td>
              <td className="px-4 py-2"><p className="font-medium text-slate-900">{i.name}</p><p className="text-xs text-slate-500">{i.type}{i.eiin ? ` · EIIN ${i.eiin}` : ""}</p></td>
              <td className="px-4 py-2 text-slate-700">{place(i)}</td>
              <td className="px-4 py-2">{i.linkStatus && pill(STATUS[i.linkStatus])}</td>
            </tr>
          );
        })}
      </DataTable>
      {canAsk && free.length > 0 && (
        <div className="space-y-3 rounded-xl border border-blue-200 bg-blue-50 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => setChosen(free.map((i) => i.id))} className={secondaryButton}>Choose all {free.length}</button>
            <span className="text-sm text-slate-700">{chosen.length} chosen</span>
          </div>
          <fieldset>
            <legend className="text-sm font-medium text-slate-800">Ask them to share (totals only, never a person)</legend>
            {Object.entries(shares).map(([id, label]) => (
              <label key={id} className="mt-1 flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={asking.includes(id)} onChange={(e) => setAsking(e.target.checked ? [...asking, id] : asking.filter((x) => x !== id))} />{label}
              </label>
            ))}
          </fieldset>
          <textarea aria-label="Message" placeholder="Why you are asking (shown to the institution)" rows={2} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} className={inputClass} />
          <button disabled={!chosen.length || !asking.length} onClick={send} className={`${primaryButton} disabled:opacity-50`}>Send {chosen.length || ""} request(s)</button>
        </div>
      )}
    </div>
  );
}

export default function OversightPage() {
  const { can } = useMe();
  const { data, error, reload } = useData(loadSummary);
  const [tab, setTab] = useState("dashboard");
  if (error && /permission|authority/i.test(error)) return <NoAccess message={error} />;
  const a = data?.authority;
  return (
    <SystemShell title="Regional & national oversight" subtitle={a ? `${a.name} · ${a.type} · area: ${a.area || "not set"}` : "Institutions linked with your office"}>
      <ErrorBanner message={error} />
      {a && a.missing.length > 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          Set your {a.missing.join(", ")} in the <Link href="/admin/institution/profile" className="font-semibold underline">profile</Link> first. It decides which institutions are in your area.
        </p>
      )}
      {data && (
        <div className="grid grid-cols-3 gap-3">
          {[["Linked", data.linked, "text-emerald-700"], ["Waiting for an answer", data.waiting, "text-amber-700"], ["Declined", data.declined, "text-slate-700"]].map(([label, value, color]) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white p-4"><p className="text-sm text-slate-500">{label}</p><p className={`text-2xl font-bold ${color}`}>{value}</p></div>
          ))}
        </div>
      )}
      <p className="text-sm text-slate-600">An institution joins only when its own admin accepts, and it chooses what to share. It can stop at any time. You see totals for each institution, never a student’s or teacher’s own record.</p>
      <div className="flex gap-1 border-b border-slate-200" role="tablist">
        {[["dashboard", "Dashboard"], ["allocator", "Resource allocator"], ["forecast", "Teacher forecast"], ["links", "Institutions"], ["find", "Find and ask"]].map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === key ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500"}`}>{label}</button>
        ))}
      </div>
      {data && tab === "dashboard" && <OversightDashboard />}
      {data && tab === "allocator" && <AllocatorPanel />}
      {data && tab === "forecast" && <TeacherForecast />}
      {data && tab === "links" && <Links shares={data.shares} onChanged={reload} />}
      {data && tab === "find" && (a.missing.length ? <p className="text-sm text-slate-500">Set your area first.</p> : <Find shares={data.shares} canAsk={can("oversight.manage_links")} onSent={reload} />)}
    </SystemShell>
  );
}
