"use client";

import { useState } from "react";
import { DataTable, money } from "./ui";
import { showDateTime, showMonth } from "@/lib/dates";

// Views of a student's lifelong record, shared by the admin record page and the portal.

const OUTCOME = {
  PROMOTED: "Promoted", CONDITIONAL: "Promoted on condition", DETAINED: "Detained", GRADUATED: "Graduated", MOVED: "Moved",
  LEFT: "Left", TRANSFERRED: "Transferred", IN_PROGRESS: "In progress",
};
const KIND = { CHARGE: "Charge", PAYMENT: "Payment", WAIVER: "Waiver", DISCOUNT: "Discount", FINE: "Fine" };
const SEVERITY = { MILD: "Mild", MODERATE: "Moderate", SEVERE: "Severe" };
const monthName = (value) => showMonth(value, { short: true });

// One series of bars: a single hue, thin bars with a 2px gap and rounded tops on the baseline,
// a recessive grid, the latest value labelled, and every bar's value on hover. A table of the
// same numbers sits under each chart, so nothing depends on seeing the chart.
export function BarChart({ title, points, max, unit = "", format = (v) => v, height = 160 }) {
  const [hover, setHover] = useState(null);
  if (!points.length) return null;
  const top = max ?? Math.max(...points.map((p) => p.value ?? 0), 1);
  const width = Math.max(points.length * 56, 280);
  const plot = height - 28;
  const bar = Math.min(32, width / points.length - 12);
  const ticks = [0, top / 2, top];
  return (
    <figure className="relative">
      <figcaption className="mb-1 text-sm font-medium text-slate-700">{title}</figcaption>
      <div className="overflow-x-auto">
        <svg role="img" aria-label={title} viewBox={`0 0 ${width + 40} ${height}`} width={width + 40} height={height} className="h-auto max-w-full">
          {ticks.map((tick) => {
            const y = 8 + plot - (tick / top) * plot;
            return (
              <g key={tick}>
                <line x1={36} x2={width + 36} y1={y} y2={y} stroke="var(--color-slate-200)" strokeWidth={1} />
                <text x={30} y={y + 4} textAnchor="end" fontSize={10} fill="var(--color-slate-500)">{format(Math.round(tick * 100) / 100)}</text>
              </g>
            );
          })}
          {points.map((point, index) => {
            const slot = width / points.length;
            const x = 40 + index * slot + (slot - bar) / 2;
            const h = point.value === null ? 0 : Math.max((point.value / top) * plot, 2);
            const y = 8 + plot - h;
            const last = index === points.length - 1;
            return (
              <g key={point.key} onMouseEnter={() => setHover(index)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(index)} onBlur={() => setHover(null)} tabIndex={0}>
                <rect x={x - 6} y={8} width={bar + 12} height={plot} fill="transparent" />
                {point.value !== null && <path d={`M${x},${8 + plot} V${y + 4} Q${x},${y} ${x + 4},${y} H${x + bar - 4} Q${x + bar},${y} ${x + bar},${y + 4} V${8 + plot} Z`} fill={point.faded ? "#93c5fd" : "#2563eb"} opacity={hover === null || hover === index ? 1 : 0.55} />}
                {last && point.value !== null && <text x={x + bar / 2} y={y - 4} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--color-slate-900)">{format(point.value)}</text>}
                <text x={x + bar / 2} y={height - 4} textAnchor="middle" fontSize={10} fill="var(--color-slate-600)">{point.short}</text>
              </g>
            );
          })}
        </svg>
      </div>
      {hover !== null && (
        <div role="tooltip" style={{ left: Math.min(40 + (hover + 0.5) * (width / points.length), width - 60) }} className="pointer-events-none absolute top-0 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 shadow">
          <p className="font-semibold text-slate-900">{points[hover].label}</p>
          <p>{points[hover].value === null ? "No value" : `${format(points[hover].value)}${unit}`}</p>
          {points[hover].note && <p className="text-slate-500">{points[hover].note}</p>}
        </div>
      )}
    </figure>
  );
}

export function EmergencyCard({ emergency }) {
  const severe = emergency.allergies.filter((a) => a.severity === "SEVERE");
  return (
    <section className="rounded-xl border border-slate-300 bg-white p-4" aria-label="Emergency card">
      <h3 className="font-semibold text-slate-800">Emergency card</h3>
      <div className="mt-2 grid grid-cols-1 gap-3 text-sm sm:grid-cols-4">
        <div><p className="text-xs text-slate-500">Blood group</p><p className="font-semibold text-slate-900">{emergency.bloodGroup || "Not known"}</p></div>
        <div className="sm:col-span-2">
          <p className="text-xs text-slate-500">Allergies</p>
          <p className="text-slate-900">{emergency.allergies.length ? emergency.allergies.map((a) => `${a.name} (${SEVERITY[a.severity].toLowerCase()})`).join(", ") : "None recorded"}</p>
          {severe.length > 0 && <p className="text-xs font-semibold text-red-700">⚠ Severe: {severe.map((a) => a.name).join(", ")}</p>}
        </div>
        <div><p className="text-xs text-slate-500">Emergency contact</p><p className="text-slate-900">{[emergency.emergencyContact.name, emergency.emergencyContact.phone].filter(Boolean).join(" · ") || "—"}</p></div>
        {emergency.emergencyInstructions && <div className="sm:col-span-4"><p className="text-xs text-slate-500">What to do</p><p className="text-slate-900">{emergency.emergencyInstructions}</p></div>}
      </div>
    </section>
  );
}

// The schools the student went to, in order. With onSelect, each one can be picked to show only that
// school's classes, results, attendance and fees below; "All schools" shows everything together.
export function Institutions({ enrollments, hidden, schools, selected = null, onSelect }) {
  const picking = Boolean(onSelect) && (schools?.length || 0) > 1;
  const chosen = picking && selected ? schools.find((s) => s.key === selected) : null;
  const card = (e) => (
    <>
      <span className="block font-medium text-slate-800">{e.institution}{e.here ? " (here)" : ""}</span>
      <span className="block text-xs text-slate-600">{e.program} · {e.studentNo}</span>
      <span className="block text-xs text-slate-500">{e.admittedOn} → {e.leftOn || (e.status === "ACTIVE" ? "now" : e.status.toLowerCase())}</span>
    </>
  );
  return (
    <section>
      <h3 className="mb-2 font-semibold text-slate-800">{picking ? "Schools · choose one to see only its record" : "Institutions"}</h3>
      <ol className="flex flex-wrap items-stretch gap-2 text-sm">
        {picking && (
          <li>
            <button onClick={() => onSelect(null)} aria-pressed={!selected}
              className={`h-full rounded-lg border px-3 py-2 text-left ${!selected ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white hover:border-blue-400"}`}>
              <span className="block font-medium">All schools</span>
              <span className={`block text-xs ${!selected ? "text-blue-100" : "text-slate-500"}`}>The whole history together</span>
            </button>
          </li>
        )}
        {enrollments.map((e, index) => {
          const active = selected && e.schoolKey === selected;
          const tone = active ? "border-blue-600 ring-2 ring-blue-200 bg-blue-50" : e.status === "ACTIVE" ? "border-blue-300 bg-blue-50" : "border-slate-200 bg-white";
          return (
            <li key={index}>
              {picking && e.schoolKey ? (
                <button onClick={() => onSelect(e.schoolKey)} aria-pressed={Boolean(active)} className={`h-full rounded-lg border px-3 py-2 text-left hover:border-blue-400 ${tone}`}>{card(e)}</button>
              ) : (
                <div className={`h-full rounded-lg border px-3 py-2 ${tone}`}>{card(e)}</div>
              )}
            </li>
          );
        })}
      </ol>
      {chosen && (
        <p className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">
          Showing only <span className="font-semibold">{chosen.name}</span> ({chosen.from} → {chosen.to || (chosen.current ? "now" : "left")}, {chosen.programs.join(", ")}).
          <button onClick={() => onSelect(null)} className="ml-2 font-medium text-blue-700 underline">Show all schools</button>
        </p>
      )}
      {hidden > 0 && <p className="mt-1 text-xs text-slate-500">{hidden} institution(s) not shown: you have no access to their records.</p>}
    </section>
  );
}

export function Performance({ performance, terms }) {
  const points = performance.trend.map((t, index) => ({
    key: index, value: t.gpa, label: `${t.label} · ${t.institution}`, short: t.label.split(",")[0],
    note: t.live ? "So far this term" : t.change === null ? "" : `${t.change >= 0 ? "+" : ""}${t.change} from the class before`, faded: t.live,
  }));
  return (
    <section className="space-y-3">
      <h3 className="font-semibold text-slate-800">Performance{performance.cgpa !== null ? ` · average GPA ${performance.cgpa}` : ""}</h3>
      {points.length === 0 ? <p className="text-sm text-slate-500">No results yet.</p> : (
        <>
          <BarChart title="GPA by class" points={points} max={Math.max(4, ...points.map((p) => p.value || 0))} format={(v) => Number(v).toFixed(2)} />
          {points.some((p) => p.faded) && <p className="text-xs text-slate-500">The lighter bar is the current class, so far.</p>}
        </>
      )}
      {performance.subjects.length > 0 && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-sm font-medium text-slate-700">Strongest subjects</p>
            <ul className="mt-1 text-sm text-slate-700">{performance.strengths.map((s) => <li key={s.subject}>{s.subject}: {s.average}% average{s.times > 1 ? ` over ${s.times} classes` : ""}</li>)}</ul>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-sm font-medium text-slate-700">Needs work</p>
            {performance.weaknesses.length === 0 && <p className="mt-1 text-sm text-slate-500">Nothing stands out: every subject is passed.</p>}
            <ul className="mt-1 text-sm text-slate-700">{performance.weaknesses.map((s) => <li key={s.subject}>{s.subject}: {s.average}% average{s.failed ? `, failed ${s.failed} time(s)` : ""}{s.trend !== null ? ` (${s.trend >= 0 ? "+" : ""}${s.trend} points since first)` : ""}</li>)}</ul>
          </div>
        </div>
      )}
      <ClassTable terms={terms} />
    </section>
  );
}

export function ClassTable({ terms }) {
  const [open, setOpen] = useState(null);
  return (
    <DataTable columns={["Institution", "Session", "Class", "Result", "GPA", "Position", "Attendance", ""]} hasRows={terms.length > 0} emptyMessage="Not placed in a class yet." minWidth="min-w-[860px]">
      {terms.map((t) => (
        <tr key={t.id} className="border-b border-slate-100 align-top">
          <td className="px-4 py-2 text-slate-700">{t.institution}</td>
          <td className="px-4 py-2 text-slate-600">{t.session}</td>
          <td className="px-4 py-2 text-slate-600">{t.term} ({t.section}){t.rollNo ? ` · roll ${t.rollNo}` : ""}</td>
          <td className="px-4 py-2 font-medium text-slate-800">{OUTCOME[t.outcome] || t.outcome}{t.note && <p className="text-xs font-normal text-slate-500">{t.note}</p>}</td>
          <td className="px-4 py-2 text-slate-700">{t.gpa ?? "—"}{t.live && t.gpa !== null ? <span className="text-xs text-slate-500"> so far</span> : ""}</td>
          <td className="px-4 py-2 text-slate-600">{t.position ? `${t.position} of ${t.ranked}` : "—"}</td>
          <td className="px-4 py-2 text-slate-600">{t.attendancePercent === null ? "—" : `${t.attendancePercent}%`}</td>
          <td className="px-4 py-2">
            {t.results.some((c) => c.letter) && <button onClick={() => setOpen(open === t.id ? null : t.id)} className="font-medium text-blue-600 hover:text-blue-800">{open === t.id ? "Hide" : "Results"}</button>}
            {open === t.id && <ul className="mt-1 text-xs text-slate-600">{t.results.map((c) => <li key={c.courseCode} className={c.passed === false ? "text-red-600" : ""}>{c.courseTitle}: {c.letter || "—"}{c.percent !== null && c.percent !== undefined ? ` (${c.percent}%)` : ""}</li>)}</ul>}
          </td>
        </tr>
      ))}
    </DataTable>
  );
}

export function Attendance({ attendance }) {
  const { totals, monthly } = attendance;
  const points = monthly.map((m, index) => ({ key: index, value: m.percent, label: `${monthName(m.month)} · ${m.institution}`, short: monthName(m.month).split(" ")[0], note: `${m.present} present, ${m.late} late, ${m.absent} absent, ${m.excused} excused` }));
  return (
    <section className="space-y-3">
      <h3 className="font-semibold text-slate-800">Attendance{totals.percent !== null ? ` · ${totals.percent}% overall` : ""}</h3>
      <p className="text-sm text-slate-600">{totals.present} present · {totals.late} late · {totals.absent} absent · {totals.excused} excused</p>
      {points.length > 0 && <BarChart title="Attendance by month (%)" points={points} max={100} format={(v) => `${v}`} unit="%" />}
      <DataTable columns={["Month", "Institution", "Present", "Late", "Absent", "Excused", "%"]} hasRows={monthly.length > 0} emptyMessage="No attendance taken yet." minWidth="min-w-[560px]">
        {monthly.map((m) => (
          <tr key={`${m.month}-${m.institution}`} className="border-b border-slate-100">
            <td className="px-4 py-2 text-slate-700">{monthName(m.month)}</td>
            <td className="px-4 py-2 text-slate-600">{m.institution}</td>
            <td className="px-4 py-2 text-slate-600">{m.present}</td>
            <td className="px-4 py-2 text-slate-600">{m.late}</td>
            <td className="px-4 py-2 text-slate-600">{m.absent}</td>
            <td className="px-4 py-2 text-slate-600">{m.excused}</td>
            <td className="px-4 py-2 font-medium text-slate-800">{m.percent ?? "—"}</td>
          </tr>
        ))}
      </DataTable>
      {attendance.recentMissed.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-blue-600">Recent absences and late days ({attendance.recentMissed.length})</summary>
          <ul className="mt-1 space-y-0.5 text-slate-600">{attendance.recentMissed.map((m, index) => <li key={index}>{m.date} · {m.status.toLowerCase()} · {m.course} · {m.institution}{m.note ? ` · ${m.note}` : ""}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

export function Finance({ finance }) {
  if (!finance) return null;
  return (
    <section className="space-y-3">
      <h3 className="font-semibold text-slate-800">Fees and payments{finance.summary.length ? ` · ${money(finance.totalOutstanding)} outstanding` : ""}</h3>
      {finance.summary.length > 0 && (
        <DataTable columns={["Institution", "Billed", "Waived", "Paid", "Outstanding"]} hasRows minWidth="min-w-[520px]">
          {finance.summary.map((s) => (
            <tr key={s.institution} className="border-b border-slate-100">
              <td className="px-4 py-2 text-slate-700">{s.institution}</td>
              <td className="px-4 py-2 text-slate-600">{money(s.billed)}</td>
              <td className="px-4 py-2 text-slate-600">{money(s.waived)}</td>
              <td className="px-4 py-2 text-slate-600">{money(s.paid)}</td>
              <td className={`px-4 py-2 font-medium ${s.outstanding > 0 ? "text-red-700" : "text-slate-800"}`}>{money(s.outstanding)}</td>
            </tr>
          ))}
        </DataTable>
      )}
      {finance.elsewhereOwed.length > 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Still owed at other institutions: {finance.elsewhereOwed.map((o) => `${o.institution} ${money(o.owed)}`).join(", ")}.</p>}
      <DataTable columns={["Date", "Kind", "Purpose", "Amount", "Method", "Transaction / receipt", "Institution", "Session", "Status"]} hasRows={finance.transactions.length > 0} emptyMessage="No fees or payments here." minWidth="min-w-[1000px]">
        {finance.transactions.map((t, index) => (
          <tr key={index} className="border-b border-slate-100">
            <td className="px-4 py-2 text-slate-600">{t.date}</td>
            <td className="px-4 py-2 text-slate-700">{KIND[t.kind] || t.kind}</td>
            <td className="px-4 py-2 text-slate-700">{t.purpose}</td>
            <td className="px-4 py-2 font-medium text-slate-800">{money(Math.abs(t.amount))}</td>
            <td className="px-4 py-2 text-slate-600">{t.method || "—"}</td>
            <td className="px-4 py-2 text-xs text-slate-600">{[t.reference, t.receipt].filter(Boolean).join(" · ") || "—"}</td>
            <td className="px-4 py-2 text-slate-600">{t.institution}</td>
            <td className="px-4 py-2 text-slate-600">{t.session || "—"}</td>
            <td className="px-4 py-2 text-slate-600">{t.status}</td>
          </tr>
        ))}
      </DataTable>
    </section>
  );
}

export function HealthView({ health, children }) {
  const p = health.profile;
  return (
    <section className="space-y-3">
      <h3 className="font-semibold text-slate-800">Health record</h3>
      <div className="grid grid-cols-1 gap-3 text-sm md:grid-cols-2">
        <div><p className="text-xs text-slate-500">Allergies</p>{p.allergies.length ? <ul>{p.allergies.map((a, i) => <li key={i}>{a.name} · {SEVERITY[a.severity]}{a.reaction ? ` · ${a.reaction}` : ""}</li>)}</ul> : <p>None recorded</p>}</div>
        <div><p className="text-xs text-slate-500">Conditions</p>{p.conditions.length ? <ul>{p.conditions.map((c, i) => <li key={i}>{c.name}{c.since ? ` (since ${c.since})` : ""}{c.notes ? ` · ${c.notes}` : ""}</li>)}</ul> : <p>None recorded</p>}</div>
        <div><p className="text-xs text-slate-500">Medicines</p><p>{p.medications || "—"}</p></div>
        <div><p className="text-xs text-slate-500">Disabilities</p><p>{p.disabilities || "—"}</p></div>
        <div><p className="text-xs text-slate-500">Doctor</p><p>{p.doctor || "—"}</p></div>
        <div><p className="text-xs text-slate-500">Notes from admission</p><p>{[health.medicalNotes, health.specialNeeds].filter(Boolean).join(" · ") || "—"}</p></div>
      </div>
      {p.updatedAt && <p className="text-xs text-slate-500">Updated {showDateTime(p.updatedAt)} by {p.updatedBy}{p.institution ? ` at ${p.institution}` : ""}.</p>}
      {children}
    </section>
  );
}

export function HealthTables({ health, onRemove }) {
  return (
    <>
      <div>
        <p className="mb-1 text-sm font-medium text-slate-700">Vaccinations</p>
        <DataTable columns={["Vaccine", "Dose", "Given on", "Given by", "Recorded at", ""]} hasRows={health.vaccinations.length > 0} emptyMessage="No vaccinations recorded." minWidth="min-w-[640px]">
          {health.vaccinations.map((v) => (
            <tr key={v.id} className="border-b border-slate-100">
              <td className="px-4 py-2 text-slate-800">{v.vaccine}</td>
              <td className="px-4 py-2 text-slate-600">{v.dose || "—"}</td>
              <td className="px-4 py-2 text-slate-600">{v.givenOn}</td>
              <td className="px-4 py-2 text-slate-600">{v.givenBy || "—"}</td>
              <td className="px-4 py-2 text-xs text-slate-500">{v.institution}</td>
              <td className="px-4 py-2 text-right">{onRemove && <button onClick={() => onRemove("vaccinations", v)} className="font-medium text-red-600 hover:text-red-800">Remove</button>}</td>
            </tr>
          ))}
        </DataTable>
      </div>
      <div>
        <p className="mb-1 text-sm font-medium text-slate-700">Health checkups</p>
        <DataTable columns={["Date", "Height", "Weight", "BMI", "Vision", "BP", "Findings", "Checked by", ""]} hasRows={health.checkups.length > 0} emptyMessage="No checkups recorded." minWidth="min-w-[860px]">
          {health.checkups.map((c) => (
            <tr key={c.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-2 text-slate-700">{c.checkedOn}</td>
              <td className="px-4 py-2 text-slate-600">{c.heightCm ? `${c.heightCm} cm` : "—"}</td>
              <td className="px-4 py-2 text-slate-600">{c.weightKg ? `${c.weightKg} kg` : "—"}</td>
              <td className="px-4 py-2 text-slate-600">{c.bmi ?? "—"}</td>
              <td className="px-4 py-2 text-slate-600">{c.vision || "—"}</td>
              <td className="px-4 py-2 text-slate-600">{c.bloodPressure || "—"}</td>
              <td className="px-4 py-2 text-slate-600">{[c.findings, c.dental && `Dental: ${c.dental}`, c.advice && `Advice: ${c.advice}`].filter(Boolean).join(" · ") || "—"}</td>
              <td className="px-4 py-2 text-xs text-slate-500">{c.checkedBy || "—"}<br />{c.institution}</td>
              <td className="px-4 py-2 text-right">{onRemove && <button onClick={() => onRemove("checkups", c)} className="font-medium text-red-600 hover:text-red-800">Remove</button>}</td>
            </tr>
          ))}
        </DataTable>
      </div>
    </>
  );
}
