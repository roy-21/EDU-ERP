"use client";

import { useCallback, useState } from "react";
import api from "@/lib/api";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, filterClass, formatDateTime, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// The Smart Resource Allocator, for an authority. It scores each linked institution's need from what
// that institution shares (MCDA, worked out by ai-api), splits the total in whole units, explains every
// score, tests how stable the ranking is, and compares the split with equal and per-student ones.

const AREA = { URBAN: "Urban", SEMI_URBAN: "Semi-urban", RURAL: "Rural", REMOTE: "Remote" };
const BAR = "#2563eb";
const fmt = (v) => (v === null || v === undefined ? "—" : v.toLocaleString());
const loadSetup = () => api.get("/oversight/allocator/setup");
const loadRuns = () => api.get("/oversight/allocator/runs");

const asPercent = (weights) => {
  const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
  return Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Math.round((v / total) * 100)]));
};

function Weights({ criteria, weights, coverage, institutions, onChange }) {
  const shares = asPercent(weights);
  return (
    <fieldset className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
      <legend className="px-1 text-sm font-semibold text-slate-800">How much each kind of need counts</legend>
      {Object.entries(criteria).map(([id, c]) => (
        <div key={id} className="grid grid-cols-1 items-center gap-1 sm:grid-cols-[14rem_1fr_7rem]">
          <label htmlFor={`w-${id}`} className="text-sm text-slate-800" title={c.how}>{c.label}</label>
          <input id={`w-${id}`} type="range" min="0" max="50" step="1" value={weights[id] ?? 0} onChange={(e) => onChange({ ...weights, [id]: Number(e.target.value) })} />
          <span className="text-right text-xs text-slate-600">
            {shares[id] || 0}%{coverage ? ` · data ${coverage[id]}/${institutions}` : ""}
          </span>
          <p className="text-xs text-slate-500 sm:col-span-3">{c.how}</p>
        </div>
      ))}
    </fieldset>
  );
}

const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const downloadRun = (run, criteria) => {
  const ids = Object.keys(criteria);
  const byId = Object.fromEntries(run.result.results.map((r) => [r.id, r]));
  const head = ["Rank", "Institution", "Type", "District", "Upazila", "Area", "Students", "Need score", "Allocated", "Equal split", "Per-student split", "Rank range", "Data coverage", ...ids.map((id) => criteria[id].label)];
  const lines = [head.map(csvCell).join(",")];
  for (const i of [...run.input].sort((a, b) => byId[a.id].rank - byId[b.id].rank)) {
    const r = byId[i.id];
    lines.push([r.rank, i.name, i.type, i.district, i.upazila, AREA[i.area] || "", i.students, r.score, r.allocation, r.equalSplit, r.perStudentSplit,
      `${r.rankRange[0]}-${r.rankRange[1]}`, r.coverage, ...ids.map((id) => i.criteria[id])].map(csvCell).join(","));
  }
  lines.push("");
  lines.push(`Method,${run.settings.method},Distribution,${run.settings.distribute},Total,${run.settings.total},Weights,"${Object.entries(run.result.weights).map(([k, v]) => `${k}=${v}`).join(" ")}"`);
  const url = URL.createObjectURL(new Blob([`${lines.join("\n")}\n`], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `allocation-${(run.title || "run").replace(/[^\w-]+/g, "-").toLowerCase()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

function Result({ run, setup, unit }) {
  const byId = Object.fromEntries(run.result.results.map((r) => [r.id, r]));
  const rows = [...run.input].sort((a, b) => byId[a.id].rank - byId[b.id].rank);
  const most = Math.max(...run.result.results.map((r) => r.allocation), 1);
  const c = run.result.comparison || {};
  const label = (id) => setup.criteria[id]?.label || id;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {[["This allocation (need-based)", c.mcda], ["Equal split", c.equal], ["By students only", c.perStudent]].map(([name, m]) => (
          <div key={name} className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-sm font-semibold text-slate-800">{name}</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">{m?.neediestQuarterShare ?? "—"}%</p>
            <p className="text-xs text-slate-500">goes to the neediest quarter of institutions</p>
            <p className="mt-1 text-xs text-slate-600">Follows need: {m?.needAlignment === null || m?.needAlignment === undefined ? "not at all (same per student)" : `ρ = ${m.needAlignment}`}</p>
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500">
        {fmt(run.result.given)} of {fmt(run.result.total)} {unit} allocated, {run.settings.method === "TOPSIS" ? "TOPSIS" : "weighted sum (SAW)"}, {run.settings.distribute === "NEED_X_SIZE" ? "in proportion to need × students" : "in proportion to need"}.
        Ranking stability: with every weight moved by up to ±{Math.round(run.result.stability.spread * 100)}% ({run.result.stability.runs} trials), an institution’s rank changed {run.result.stability.averageRankChange} times per trial on average.
      </p>
      <DataTable columns={["Rank", "Institution", "Need score", `Gets (${unit})`, "Equal / per student", "Why", "Rank range"]} hasRows minWidth="min-w-[1000px]">
        {rows.map((i) => {
          const r = byId[i.id];
          return (
            <tr key={i.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-2 font-semibold text-slate-900">{r.rank}</td>
              <td className="px-4 py-2"><p className="font-medium text-slate-900">{i.name}</p><p className="text-xs text-slate-500">{[i.upazila, i.district].filter(Boolean).join(", ")}{i.area ? ` · ${AREA[i.area]}` : ""} · {fmt(i.students)} students</p></td>
              <td className="px-4 py-2 tabular-nums">{r.score.toFixed(3)}{r.coverage < 1 && <span className="block text-xs text-amber-800">⚠ data for {Math.round(r.coverage * 100)}% of the weight</span>}</td>
              <td className="px-4 py-2">
                <div className="flex items-center gap-2">
                  <div className="h-3 w-28 rounded-r bg-slate-100"><div className="h-3 rounded-r" style={{ width: `${(r.allocation / most) * 100}%`, background: BAR }} /></div>
                  <span className="tabular-nums font-semibold text-slate-900">{fmt(r.allocation)}</span>
                </div>
                {r.excluded && <span className="text-xs text-slate-500">below the lowest score</span>}
              </td>
              <td className="px-4 py-2 text-xs text-slate-600 tabular-nums">{fmt(r.equalSplit)} / {fmt(r.perStudentSplit)}</td>
              <td className="px-4 py-2 text-xs text-slate-700">{r.reasons.length ? r.reasons.map((x) => <span key={x.criterion} className="block">{label(x.criterion)}: {fmt(i.criteria[x.criterion])}</span>) : "—"}</td>
              <td className="px-4 py-2 text-xs text-slate-600">{r.rankRange[0] === r.rankRange[1] ? "steady" : `${r.rankRange[0]} to ${r.rankRange[1]}`}</td>
            </tr>
          );
        })}
      </DataTable>
    </div>
  );
}

export default function AllocatorPanel() {
  const { can } = useMe();
  const { data: setup, error } = useData(loadSetup);
  const { data: runs, reload: reloadRuns } = useData(loadRuns);
  const [form, setForm] = useState({ resource: "COMPUTERS", total: 100, title: "", method: "SAW", distribute: "NEED_X_SIZE", capPerInstitution: "", minScore: 0, district: "", area: "" });
  const [weights, setWeights] = useState(null);
  const [preview, setPreview] = useState(null);
  const [opened, setOpened] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const loadOpened = useCallback(() => (opened ? api.get(`/oversight/allocator/runs/${opened}`) : Promise.resolve(null)), [opened]);
  const { data: openRun, reload: reloadOpen } = useData(loadOpened);
  if (!setup) return <ErrorBanner message={error} />;
  const canRun = can("oversight.allocate");
  const w = weights || setup.resources[form.resource].weights;
  const unit = setup.resources[form.resource].unit;
  const set = (key) => (e) => { setForm({ ...form, [key]: e.target.value }); setPreview(null); };
  const body = () => ({
    resource: form.resource, total: Number(form.total), title: form.title, method: form.method, distribute: form.distribute,
    capPerInstitution: form.capPerInstitution === "" ? null : Number(form.capPerInstitution), minScore: Number(form.minScore) || 0,
    weights: w, filters: { district: form.district, area: form.area },
  });
  const act = async (fn) => {
    setBusy(true);
    setProblem("");
    setNotice("");
    try {
      await fn();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  if (opened && openRun) {
    return (
      <div className="space-y-4">
        <button onClick={() => setOpened(null)} className={secondaryButton}>← All allocations</button>
        <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">{openRun.title}</h3>
            <p className="text-sm text-slate-600">{setup.resources[openRun.resource].label} · made {formatDateTime(openRun.createdAt)} by {openRun.createdBy} · {openRun.status === "APPROVED" ? `approved ${formatDateTime(openRun.approvedAt)} by ${openRun.approvedBy}` : "draft"}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => downloadRun(openRun, setup.criteria)} className={secondaryButton}>Download CSV</button>
            {canRun && openRun.status === "DRAFT" && <button disabled={busy} onClick={() => window.confirm("Approve this allocation? It becomes the decision on record and cannot be changed.") && act(async () => { await api.post(`/oversight/allocator/runs/${openRun.id}/approve`, {}); reloadOpen(); reloadRuns(); })} className={primaryButton}>Approve</button>}
          </div>
        </div>
        <Result run={openRun} setup={setup} unit={setup.resources[openRun.resource].unit} />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <p className="text-sm text-slate-600">
        Share out a resource by need. Each linked institution gets a need score from what it shares (a criterion it does not share neither helps nor hurts it),
        the total is split in whole units, and every score is explained. Nothing is final until you approve it.
      </p>
      {canRun && (
        <>
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="text-sm text-slate-700">What to share out
              <select value={form.resource} onChange={(e) => { setForm({ ...form, resource: e.target.value }); setWeights(null); setPreview(null); }} className={inputClass}>
                {Object.entries(setup.resources).map(([id, r]) => <option key={id} value={id}>{r.label}</option>)}
              </select>
            </label>
            <label className="text-sm text-slate-700">Total ({unit})<input type="number" min="1" value={form.total} onChange={set("total")} className={inputClass} /></label>
            <label className="text-sm text-slate-700">Method
              <select value={form.method} onChange={set("method")} className={inputClass}>
                <option value="SAW">Weighted sum (SAW): simple, robust to gaps</option>
                <option value="TOPSIS">TOPSIS: closeness to the neediest case</option>
              </select>
            </label>
            <label className="text-sm text-slate-700">Split
              <select value={form.distribute} onChange={set("distribute")} className={inputClass}>
                <option value="NEED_X_SIZE">By need × students</option>
                <option value="NEED_ONLY">By need only</option>
              </select>
            </label>
            <label className="text-sm text-slate-700">Most one institution may get (optional)<input type="number" min="1" value={form.capPerInstitution} onChange={set("capPerInstitution")} className={inputClass} /></label>
            <label className="text-sm text-slate-700">Lowest need score to get any (0 to 1)<input type="number" min="0" max="1" step="0.05" value={form.minScore} onChange={set("minScore")} className={inputClass} /></label>
            <label className="text-sm text-slate-700">District (optional)<input value={form.district} onChange={set("district")} className={inputClass} /></label>
            <label className="text-sm text-slate-700">Area (optional)
              <select value={form.area} onChange={set("area")} className={inputClass}><option value="">All</option>{Object.entries(AREA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            </label>
          </div>
          <Weights criteria={setup.criteria} weights={w} coverage={preview?.result.coverage} institutions={preview?.institutions} onChange={(next) => { setWeights(next); setPreview(null); }} />
          <div className="flex flex-wrap items-center gap-2">
            <button disabled={busy} onClick={() => act(async () => setPreview(await api.post("/oversight/allocator/preview", body())))} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Working it out..." : "Preview"}</button>
            {weights && <button onClick={() => { setWeights(null); setPreview(null); }} className={secondaryButton}>Back to the usual weights</button>}
            {preview && (
              <>
                <input aria-label="Title" placeholder={`Title, e.g. ${setup.resources[form.resource].label} 2027`} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={`${filterClass} w-64`} />
                <button disabled={busy} onClick={() => act(async () => { const run = await api.post("/oversight/allocator/runs", body()); setNotice("Saved as a draft."); reloadRuns(); setOpened(run.id); })} className={secondaryButton}>Save as draft</button>
              </>
            )}
          </div>
          {preview && <Result run={preview} setup={setup} unit={unit} />}
        </>
      )}
      <section className="space-y-2">
        <h3 className="font-semibold text-slate-800">Saved allocations</h3>
        <DataTable columns={["Title", "Resource", "Total", "Institutions", "Status", "Made"]} hasRows={(runs || []).length > 0} emptyMessage="No allocation saved yet." minWidth="min-w-[720px]">
          {(runs || []).map((r) => (
            <tr key={r.id} className="border-b border-slate-100">
              <td className="px-4 py-2"><button onClick={() => setOpened(r.id)} className="text-left font-medium text-blue-700 hover:underline">{r.title}</button></td>
              <td className="px-4 py-2 text-slate-700">{setup.resources[r.resource]?.label}</td>
              <td className="px-4 py-2 text-slate-700">{fmt(r.total)}</td>
              <td className="px-4 py-2 text-slate-700">{r.institutions}</td>
              <td className="px-4 py-2">{r.status === "APPROVED" ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">Approved</span> : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">Draft</span>}</td>
              <td className="px-4 py-2 text-xs text-slate-600">{formatDateTime(r.createdAt)} · {r.createdBy}</td>
            </tr>
          ))}
        </DataTable>
      </section>
    </div>
  );
}
