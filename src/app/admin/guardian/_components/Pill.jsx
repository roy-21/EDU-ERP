// A small coloured label from a { VALUE: [label, classes] } map.
export default function Pill({ map, value }) {
  const [label, tone] = map[value] || [value, "bg-slate-100 text-slate-700"];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}>{label}</span>;
}
