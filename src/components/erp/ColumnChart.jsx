"use client";

// Upright bars in their own order (weeks, months, steps of a scale), each with its number on top, so
// no number has to be read from the height. One colour: the title says what is counted.
export default function ColumnChart({ title, rows, most, unit = "", empty = "No records yet." }) {
  const top = most || Math.max(...rows.map((row) => row.value ?? 0), 1);
  return (
    <figure className="min-w-0">
      <figcaption className="font-semibold text-slate-800">{title}</figcaption>
      {rows.some((row) => row.value !== null && row.value !== undefined) ? (
        <div className="overflow-x-auto">
          <ul className="mt-4 flex items-end gap-1.5 border-b border-slate-300">
            {rows.map((row) => (
              <li key={row.label} title={`${row.label}: ${row.value ?? "nothing"}${row.value === null ? "" : unit}`} className="flex min-w-[2.6rem] flex-1 flex-col items-center">
                <span className="text-xs tabular-nums text-slate-700">{row.value ?? "—"}{row.value === null ? "" : unit}</span>
                <span aria-hidden className="mt-1 w-full max-w-10 rounded-t bg-blue-600" style={{ height: `${Math.round((Math.max(0, row.value ?? 0) / top) * 110)}px` }} />
              </li>
            ))}
          </ul>
          <div aria-hidden className="mt-1 flex gap-1.5">{rows.map((row) => <span key={row.label} className="min-w-[2.6rem] flex-1 text-center text-[11px] leading-tight text-slate-600">{row.label}</span>)}</div>
        </div>
      ) : <p className="mt-3 text-sm text-slate-500">{empty}</p>}
    </figure>
  );
}
