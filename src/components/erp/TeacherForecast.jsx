"use client";

import { useCallback, useState } from "react";
import api from "@/lib/api";
import { DataTable, ErrorBanner, filterClass, useData } from "@/components/erp/ui";

// Teacher need, for an authority: students projected from each linked institution's last 12 months
// (admissions minus leavers), and the teachers needed at a chosen students-per-teacher ratio.
const BAR = "#2563eb";
const fmt = (v) => (v === null || v === undefined ? "—" : v.toLocaleString());

export default function TeacherForecast() {
  const [ratio, setRatio] = useState(30);
  const [years, setYears] = useState(3);
  const [asked, setAsked] = useState({ ratio: 30, years: 3 });
  const load = useCallback(() => api.get(`/oversight/forecast/teachers?ratio=${asked.ratio}&years=${asked.years}`), [asked]);
  const { data, error } = useData(load);
  const most = data ? Math.max(1, ...data.groups.map((g) => g.years[0].shortage)) : 1;
  return (
    <div className="space-y-4">
      <ErrorBanner message={error} />
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setAsked({ ratio: Number(ratio), years: Number(years) }); }}>
        <label className="text-sm text-slate-700">Students per teacher (target)
          <input type="number" min="5" max="100" value={ratio} onChange={(e) => setRatio(e.target.value)} className={`${filterClass} block w-32`} />
        </label>
        <label className="text-sm text-slate-700">Years ahead
          <select value={years} onChange={(e) => setYears(e.target.value)} className={`${filterClass} block w-28`}>{[1, 2, 3, 4, 5].map((y) => <option key={y}>{y}</option>)}</select>
        </label>
        <button className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50">Work out</button>
      </form>
      {data && (
        <>
          <p className="text-sm text-slate-600">
            {data.included} institution(s) included{data.left ? `; ${data.left} left out because they do not share both enrolment and staff` : ""}.
            Students are projected from each institution’s last 12 months (admissions minus leavers, at most ±50% a year), and teachers needed = students ÷ {data.ratio}, rounded up.
            A surplus in one place does not cancel a shortage in another.
          </p>
          {data.included > 0 && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                {data.totals.map((t) => (
                  <div key={t.year} className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs text-slate-500">In {t.year} year{t.year > 1 ? "s" : ""}</p>
                    <p className="mt-1 text-2xl font-bold text-slate-900">{fmt(t.shortage)}</p>
                    <p className="text-xs text-slate-500">teachers short · {fmt(t.needed)} needed for {fmt(t.students)} students</p>
                  </div>
                ))}
              </div>
              <figure className="rounded-xl border border-slate-200 bg-white p-4">
                <figcaption className="mb-3 text-sm font-semibold text-slate-800">Teachers short next year, by {data.groupBy.toLowerCase()}</figcaption>
                <div className="space-y-2">
                  {data.groups.map((g) => (
                    <div key={g.name} className="grid grid-cols-[8rem_1fr_4rem] items-center gap-3 text-sm" title={`${g.name}: ${g.students} students, ${g.teachers} teachers now`}>
                      <span className="truncate text-slate-700">{g.name}</span>
                      <div className="h-3 rounded-r bg-slate-100"><div className="h-3 rounded-r" style={{ width: `${(g.years[0].shortage / most) * 100}%`, background: BAR }} /></div>
                      <span className="text-right tabular-nums text-slate-800">{g.years[0].shortage}</span>
                    </div>
                  ))}
                </div>
              </figure>
              <DataTable columns={["Institution", "Students now", "Change last year", "Teachers now", ...data.totals.map((t) => `Need in ${t.year}y`)]} hasRows minWidth="min-w-[860px]">
                {data.institutions.map((i) => (
                  <tr key={i.id} className="border-b border-slate-100">
                    <td className="px-4 py-2"><p className="font-medium text-slate-900">{i.name}</p><p className="text-xs text-slate-500">{[i.upazila, i.district].filter(Boolean).join(", ")}</p></td>
                    <td className="px-4 py-2 tabular-nums">{fmt(i.students)}</td>
                    <td className="px-4 py-2 text-xs text-slate-600">+{i.admitted12m} / −{i.left12m} {i.shortHistory ? <span className="block text-amber-800">? not enough history yet: held flat</span> : `(${i.growth >= 0 ? "+" : ""}${Math.round(i.growth * 1000) / 10}%)`}</td>
                    <td className="px-4 py-2 tabular-nums">{fmt(i.teachersNow)}</td>
                    {i.years.map((y) => (
                      <td key={y.year} className="px-4 py-2 tabular-nums">{y.needed}{y.shortage > 0 ? <span className="block text-xs text-red-700">▲ {y.shortage} short</span> : <span className="block text-xs text-slate-500">enough</span>}</td>
                    ))}
                  </tr>
                ))}
              </DataTable>
            </>
          )}
        </>
      )}
    </div>
  );
}

