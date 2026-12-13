"use client";

import { useCallback, useState } from "react";
import api from "@/lib/api";
import { DataTable, ErrorBanner, filterClass, formatDateTime, inputClass, secondaryButton, useData } from "@/components/erp/ui";

// An authority's dashboard: totals across linked institutions, only from what each one shares.
// Headline figures are tiles (each says how many institutions it rests on); groups are compared
// with one-colour bars, each labelled with its value and with a hover tooltip; tables carry
// everything, and download as CSV for research.

const AREA = { URBAN: "Urban", SEMI_URBAN: "Semi-urban", RURAL: "Rural", REMOTE: "Remote" };
const SHARE = { PROFILE: "Profile", ENROLMENT: "Enrolment", ATTENDANCE: "Attendance", RESULTS: "Results", STAFF: "Staff", DROPOUT: "Dropout" };
const BAR = "#2563eb"; // one hue: these bars show magnitude, not identity
const fmt = (v, suffix = "") => (v === null || v === undefined ? "—" : `${typeof v === "number" ? v.toLocaleString() : v}${suffix}`);

function Tile({ label, value, from, of, note, warn }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
      {warn && <p className="mt-1 text-xs font-medium text-amber-800">⚠ {warn}</p>}
      <p className="mt-1 text-xs text-slate-400">{of ? `from ${from} of ${of} institution${of === 1 ? "" : "s"}` : note}</p>
    </div>
  );
}

// Horizontal bars, one hue, value at the end; hover shows the group's other figures.
function Bars({ title, rows, value, max, suffix = "", describe, threshold }) {
  const [hover, setHover] = useState(null);
  const shown = rows.filter((r) => value(r) !== null);
  if (!shown.length) return null;
  const top = max ?? Math.max(...shown.map(value), 1);
  return (
    <figure className="rounded-xl border border-slate-200 bg-white p-4">
      <figcaption className="mb-3 text-sm font-semibold text-slate-800">{title}</figcaption>
      <div className="space-y-2">
        {shown.map((r) => {
          const v = value(r);
          return (
            <div key={r.name} className="relative grid grid-cols-[8rem_1fr] items-center gap-3 text-sm" onMouseEnter={() => setHover(r.name)} onMouseLeave={() => setHover(null)}>
              <span className="truncate text-slate-700" title={r.name}>{r.name}</span>
              <div className="flex items-center gap-2">
                <div className="h-3 flex-1 rounded-r bg-slate-100">
                  <div className="h-3 rounded-r" style={{ width: `${Math.max(2, (v / top) * 100)}%`, background: BAR }} />
                </div>
                <span className="w-20 text-right tabular-nums text-slate-800">{fmt(v, suffix)}{threshold && v < threshold ? " ⚠" : ""}</span>
              </div>
              {hover === r.name && describe && (
                <div role="tooltip" className="pointer-events-none absolute left-32 top-5 z-10 rounded-lg border border-slate-200 bg-white p-2 text-xs text-slate-700 shadow-lg">{describe(r)}</div>
              )}
            </div>
          );
        })}
      </div>
      {threshold && <p className="mt-2 text-xs text-slate-500">⚠ below {threshold}{suffix}</p>}
    </figure>
  );
}

const describeGroup = (g) => (
  <>
    <p className="font-semibold text-slate-900">{g.name}</p>
    <p>{g.institutions} institution(s) · {fmt(g.students)} students</p>
    <p>Attendance {fmt(g.attendanceRate, "%")} · pass {fmt(g.passRate, "%")}</p>
    <p>Students per teacher {fmt(g.studentsPerTeacher)} · at risk {fmt(g.atRisk)}</p>
  </>
);

const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const download = (view) => {
  const cols = [["name", "Institution"], ["type", "Type"], ["division", "Division"], ["district", "District"], ["upazila", "Upazila"], ["area", "Area"]];
  const figs = [["students", "Students"], ["girls", "Girls"], ["boys", "Boys"], ["attendanceRate", "Attendance %"], ["atRisk", "At risk"], ["dropped12m", "Dropped (12 months)"],
    ["passRate", "Pass %"], ["teachers", "Teachers"], ["otherStaff", "Other staff"], ["studentsPerTeacher", "Students per teacher"], ["classrooms", "Classrooms"],
    ["studentsPerClassroom", "Students per classroom"], ["computers", "Computers"], ["studentsPerComputer", "Students per computer"], ["hasElectricity", "Electricity"], ["hasInternet", "Internet"]];
  const lines = [[...cols.map((c) => c[1]), ...figs.map((f) => f[1]), "Shares"].map(csvCell).join(",")];
  for (const i of view.institutions) {
    lines.push([...cols.map(([k]) => (k === "area" ? AREA[i.area] || "" : i[k])), ...figs.map(([k]) => i.figures[k]), i.shares.join(" ")].map(csvCell).join(","));
  }
  const url = URL.createObjectURL(new Blob([`${lines.join("\n")}\n`], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `institutions-${view.generatedAt.slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export default function OversightDashboard() {
  const [filters, setFilters] = useState({ district: "", area: "", type: "", fresh: 0 });
  const key = JSON.stringify(filters);
  const load = useCallback(() => {
    const f = JSON.parse(key);
    return api.get(`/oversight/dashboard?district=${encodeURIComponent(f.district)}&area=${f.area}&type=${encodeURIComponent(f.type)}${f.fresh ? "&fresh=1" : ""}`);
  }, [key]);
  const { data: view, error, isLoading } = useData(load);
  const set = (k) => (e) => setFilters({ ...filters, [k]: e.target.value, fresh: 0 });
  if (!view) return <div className="space-y-2"><ErrorBanner message={error} /><p className="text-sm text-slate-500">{error ? "" : "Working out the totals..."}</p></div>;
  const t = view.totals;
  const n = t.institutions;
  return (
    <div className="space-y-5">
      <ErrorBanner message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="District" value={filters.district} onChange={set("district")} className={`${filterClass} w-44`}>
          <option value="">All districts</option>{view.filters.districts.map((d) => <option key={d}>{d}</option>)}
        </select>
        <select aria-label="Area" value={filters.area} onChange={set("area")} className={`${filterClass} w-40`}>
          <option value="">Urban and rural</option>{Object.entries(AREA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select aria-label="Type" value={filters.type} onChange={set("type")} className={`${filterClass} w-44`}>
          <option value="">All types</option>{view.filters.types.map((d) => <option key={d}>{d}</option>)}
        </select>
        {isLoading && <span className="text-xs text-slate-500">Updating...</span>}
        <span className="ml-auto text-xs text-slate-500">Figures as of {formatDateTime(view.statsAsOf)}</span>
        <button onClick={() => setFilters({ ...filters, fresh: Date.now() })} className={secondaryButton}>Work out again now</button>
        <button onClick={() => download(view)} disabled={!n} className={`${secondaryButton} disabled:opacity-50`}>Download CSV</button>
      </div>

      {n === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">No linked institution matches. Institutions appear here once they accept your link request.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Tile label="Institutions" value={fmt(n)} note={Object.entries(view.shareCounts).filter(([, c]) => c).map(([s, c]) => `${SHARE[s]} ${c}`).join(" · ")} />
            <Tile label="Students" value={fmt(t.students)} from={t.studentsFrom} of={n} />
            <Tile label="Girls" value={fmt(t.girlsShare, "%")} from={t.girlsFrom} of={n} />
            <Tile label="Attendance (30 days)" value={fmt(t.attendanceRate, "%")} from={t.presentFrom} of={n} warn={t.attendanceRate !== null && t.attendanceRate < view.rules.atRiskBelow ? `below ${view.rules.atRiskBelow}%` : ""} />
            <Tile label="Pass rate (published results)" value={fmt(t.passRate, "%")} from={t.gradedFrom} of={n} />
            <Tile label="Students per teacher" value={fmt(t.studentsPerTeacher)} from={t.teachersFrom} of={n} warn={t.studentsPerTeacher > 40 ? "more than 40" : ""} />
            <Tile label={`At risk (attendance under ${view.rules.atRiskBelow}%)`} value={fmt(t.atRisk)} from={t.atRiskFrom} of={n} />
            <Tile label="Dropped out (12 months)" value={fmt(t.dropped12m)} from={t.dropped12mFrom} of={n} />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Bars title={`Attendance by ${view.groupBy.toLowerCase()}`} rows={view.groups} value={(g) => g.attendanceRate} max={100} suffix="%" threshold={view.rules.atRiskBelow} describe={describeGroup} />
            <Bars title="Attendance: urban, rural and remote" rows={view.areas} value={(g) => g.attendanceRate} max={100} suffix="%" threshold={view.rules.atRiskBelow} describe={describeGroup} />
            <Bars title={`Students per teacher by ${view.groupBy.toLowerCase()}`} rows={view.groups} value={(g) => g.studentsPerTeacher} describe={describeGroup} />
            <Bars title={`Pass rate by ${view.groupBy.toLowerCase()}`} rows={view.groups} value={(g) => g.passRate} max={100} suffix="%" describe={describeGroup} />
          </div>

          <section className="space-y-2">
            <h3 className="font-semibold text-slate-800">By {view.groupBy.toLowerCase()}</h3>
            <DataTable columns={[view.groupBy, "Institutions", "Students", "Girls", "Attendance", "Pass rate", "Per teacher", "Per classroom", "At risk", "Dropped", "Internet"]} hasRows minWidth="min-w-[960px]">
              {[...view.groups, { ...t, name: "All" }].map((g) => (
                <tr key={g.name} className={`border-b border-slate-100 ${g.name === "All" ? "bg-slate-50 font-semibold" : ""}`}>
                  <td className="px-4 py-2">{g.name}</td><td className="px-4 py-2">{g.institutions}</td><td className="px-4 py-2">{fmt(g.students)}</td>
                  <td className="px-4 py-2">{fmt(g.girlsShare, "%")}</td><td className="px-4 py-2">{fmt(g.attendanceRate, "%")}</td><td className="px-4 py-2">{fmt(g.passRate, "%")}</td>
                  <td className="px-4 py-2">{fmt(g.studentsPerTeacher)}</td><td className="px-4 py-2">{fmt(g.studentsPerClassroom)}</td><td className="px-4 py-2">{fmt(g.atRisk)}</td>
                  <td className="px-4 py-2">{fmt(g.dropped12m)}</td><td className="px-4 py-2">{fmt(g.hasInternetShare, "%")}</td>
                </tr>
              ))}
            </DataTable>
          </section>

          <section className="space-y-2">
            <h3 className="font-semibold text-slate-800">Each institution</h3>
            <DataTable columns={["Institution", "Where", "Students", "Attendance", "Pass rate", "Per teacher", "At risk", "Shares"]} hasRows minWidth="min-w-[960px]">
              {view.institutions.map((i) => (
                <tr key={i.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-2"><p className="font-medium text-slate-900">{i.name}</p><p className="text-xs text-slate-500">{i.type}</p></td>
                  <td className="px-4 py-2 text-slate-700">{[i.upazila, i.district].filter(Boolean).join(", ") || "—"}<span className="block text-xs text-slate-500">{AREA[i.area] || ""}</span></td>
                  <td className="px-4 py-2">{fmt(i.figures.students)}</td>
                  <td className="px-4 py-2">{fmt(i.figures.attendanceRate, "%")}{i.figures.attendanceRate !== null && i.figures.attendanceRate < view.rules.atRiskBelow ? <span className="block text-xs text-amber-800">⚠ low</span> : null}</td>
                  <td className="px-4 py-2">{fmt(i.figures.passRate, "%")}</td>
                  <td className="px-4 py-2">{fmt(i.figures.studentsPerTeacher)}</td>
                  <td className="px-4 py-2">{fmt(i.figures.atRisk)}</td>
                  <td className="px-4 py-2 text-xs text-slate-600">{i.shares.map((s) => SHARE[s]).join(", ")}</td>
                </tr>
              ))}
            </DataTable>
          </section>
          <p className="text-xs text-slate-500">
            Each institution’s totals are worked out at most every few hours and kept; “Work out again now” counts them afresh. A dash means the institutions did not share that figure or have no records for it; totals use only the institutions that did.
            Attendance covers the last {view.rules.attendanceDays} days (excused absences left out). “At risk” is a student below {view.rules.atRiskBelow}% attendance with at least {view.rules.minMarksForRisk} classes recorded.
            Pass rate counts course results in published classes of the current session, by each institution’s own grading. No figure names or describes a person.
          </p>
        </>
      )}
    </div>
  );
}
