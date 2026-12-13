"use client";

import { useEffect, useRef, useState } from "react";

// Small time charts of one measure each, so none needs a second axis or a legend. The pointer (or the
// arrow keys) picks the nearest reading; the table under each chart holds every value.
const INK = { text: "#666666", strong: "#191919", grid: "#e7e7e7", base: "#c2c2c2" };
const HEIGHT = 170;
const PAD = { top: 14, right: 12, bottom: 22, left: 44 };
export const BLUE = "#257de0";
export const RED = "#dc3c3d";

const when = (at, options) => new Date(at).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", ...options });
const tickLabel = (at, hours) => (hours <= 24 ? when(at, { hour: "2-digit", minute: "2-digit" }) : when(at, { day: "numeric", month: "short" }));
const fullLabel = (at, byDay) => when(at, byDay ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// The smallest 1, 2 or 5 times a power of ten that holds the highest value.
const niceTop = (highest) => {
  if (highest <= 4) return 4;
  const power = 10 ** Math.floor(Math.log10(highest));
  return [1, 2, 4, 5, 10].map((step) => step * power).find((top) => top >= highest);
};
const short = (value) => (value >= 10_000 ? `${Math.round(value / 100) / 10}K` : value.toLocaleString("en-GB"));

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    watcher.observe(ref.current);
    return () => watcher.disconnect();
  }, []);
  return [ref, width];
}

// points: [{ at, value }], value null where nothing was recorded.
export function TimeChart({ title, note, points, from, to, hours, max, unit = "", kind = "line", color = BLUE, slotMs, byDay = false, empty = "Nothing has been recorded for this period yet." }) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState(null);
  const start = Date.parse(from);
  const end = Date.parse(to);
  const known = points.filter((p) => p.value !== null && p.value !== undefined);
  const top = max || niceTop(Math.max(0, ...known.map((p) => p.value)));
  const inner = Math.max(0, width - PAD.left - PAD.right);
  const plot = HEIGHT - PAD.top - PAD.bottom;
  const x = (at) => PAD.left + ((Date.parse(at) - start) / Math.max(1, end - start)) * inner;
  const y = (value) => PAD.top + plot - (Math.min(value, top) / top) * plot;
  const bar = kind === "bar";
  const slot = bar ? (slotMs / Math.max(1, end - start)) * inner : 0;
  const barWidth = Math.max(1, Math.min(24, slot - 2));
  const centre = (point) => x(point.at) + slot / 2;
  const index = active === null ? -1 : Math.min(active, known.length - 1);
  const chosen = index >= 0 ? known[index] : null;
  const last = known[known.length - 1];
  const show = (value) => `${value.toLocaleString("en-GB")}${unit}`;

  // A break longer than two and a half readings means the server was not recording: leave a gap.
  const lines = [];
  if (!bar) {
    known.forEach((point, i) => {
      if (i === 0 || Date.parse(point.at) - Date.parse(known[i - 1].at) > slotMs * 2.5) lines.push([]);
      lines[lines.length - 1].push(point);
    });
  }

  const choose = (event) => {
    if (!known.length) return;
    const px = event.clientX - event.currentTarget.getBoundingClientRect().left;
    let best = 0;
    known.forEach((point, i) => {
      if (Math.abs(centre(point) - px) < Math.abs(centre(known[best]) - px)) best = i;
    });
    setActive(best);
  };
  const keys = (event) => {
    if (!known.length || !["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Escape") return setActive(null);
    const now = index < 0 ? known.length - 1 : index;
    setActive({ ArrowLeft: Math.max(0, now - 1), ArrowRight: Math.min(known.length - 1, now + 1), Home: 0, End: known.length - 1 }[event.key]);
  };
  const tickCount = inner > 520 ? 6 : 3;
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => new Date(start + ((end - start) * i) / tickCount).toISOString());

  return (
    <figure className="min-w-0">
      <figcaption className="text-sm">
        <span className="font-medium text-slate-800">{title}</span>
        {note && <span className="block text-xs text-slate-500">{note}</span>}
      </figcaption>
      <div ref={ref} className="relative mt-2">
        {width > 0 && (
          <svg width={width} height={HEIGHT} role="img" tabIndex={0} aria-label={`${title}. ${last ? `Latest: ${show(last.value)}.` : empty} Use the arrow keys to read each value.`}
            className="block touch-pan-y rounded outline-offset-2 focus-visible:outline-2 focus-visible:outline-blue-500"
            onPointerMove={choose} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={keys}>
            {[0, 0.5, 1].map((part) => (
              <g key={part}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(top * part)} y2={y(top * part)} stroke={part === 0 ? INK.base : INK.grid} strokeWidth="1" />
                <text x={PAD.left - 6} y={y(top * part) + 4} textAnchor="end" fontSize="11" fill={INK.text}>{short(top * part)}{unit}</text>
              </g>
            ))}
            {ticks.map((at, i) => (
              <text key={at} x={x(at)} y={HEIGHT - 6} fontSize="11" fill={INK.text} textAnchor={i === 0 ? "start" : i === tickCount ? "end" : "middle"}>{tickLabel(at, hours)}</text>
            ))}
            {bar && known.filter((p) => p.value > 0).map((point) => {
              const h = Math.max(1, PAD.top + plot - y(point.value));
              const r = Math.min(4, barWidth / 2, h);
              const left = centre(point) - barWidth / 2;
              const bottom = PAD.top + plot;
              return (
                <path key={point.at} fill={color} opacity={chosen && chosen.at !== point.at ? 0.55 : 1}
                  d={`M${left},${bottom}V${bottom - h + r}Q${left},${bottom - h} ${left + r},${bottom - h}H${left + barWidth - r}Q${left + barWidth},${bottom - h} ${left + barWidth},${bottom - h + r}V${bottom}Z`} />
              );
            })}
            {chosen && !bar && <line x1={centre(chosen)} x2={centre(chosen)} y1={PAD.top} y2={PAD.top + plot} stroke={INK.base} strokeWidth="1" />}
            {lines.map((line) =>
              line.length === 1
                ? <circle key={line[0].at} cx={x(line[0].at)} cy={y(line[0].value)} r="2" fill={color} />
                : <polyline key={line[0].at} points={line.map((p) => `${x(p.at)},${y(p.value)}`).join(" ")} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
            )}
            {!bar && (chosen || last) && <circle cx={x((chosen || last).at)} cy={y((chosen || last).value)} r="4" fill={color} stroke="#ffffff" strokeWidth="2" />}
          </svg>
        )}
        {!known.length && <p className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-slate-500">{empty}</p>}
        {chosen && (
          <div className="pointer-events-none absolute top-0 z-10 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-sm" aria-live="polite"
            style={centre(chosen) > width / 2 ? { right: width - centre(chosen) + 10 } : { left: centre(chosen) + 10 }}>
            <span className="block text-sm font-semibold text-slate-900">{show(chosen.value)}</span>
            <span className="text-slate-600">{fullLabel(chosen.at, byDay)}</span>
          </div>
        )}
      </div>
      {known.length > 0 && (
        <details className="mt-1 text-xs text-slate-600">
          <summary className="cursor-pointer text-blue-700">Show as a table</summary>
          <div className="mt-2 max-h-48 overflow-y-auto">
            <table className="w-full text-left tabular-nums">
              <thead><tr className="text-slate-500"><th className="py-1 pr-4 font-medium">Time</th><th className="py-1 font-medium">{title}</th></tr></thead>
              <tbody>
                {[...known].reverse().map((p) => <tr key={p.at} className="border-t border-slate-100"><td className="py-1 pr-4">{fullLabel(p.at, byDay)}</td><td className="py-1">{show(p.value)}</td></tr>)}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </figure>
  );
}

// A part of a whole inside a table row.
export function ShareBar({ value, of }) {
  const percent = of ? Math.max(value > 0 ? 1 : 0, (value / of) * 100) : 0;
  return (
    <span className="block h-2 w-full min-w-24 overflow-hidden rounded-r" aria-hidden="true">
      <span className="block h-full rounded-r" style={{ width: `${percent}%`, background: BLUE }} />
    </span>
  );
}
