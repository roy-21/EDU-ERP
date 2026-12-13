// How an area of the settings stands, in a word and a colour. Used on the front page and on the pages of areas kept elsewhere.
const STATES = {
  READY: ["bg-green-100 text-green-800", "Set up"],
  PARTLY: ["bg-amber-100 text-amber-800", "Partly set up"],
  EMPTY: ["bg-slate-100 text-slate-700", "Not set up"],
  ATTENTION: ["bg-red-100 text-red-800", "Needs a look"],
};

export function AreaBadge({ state }) {
  const [style, word] = STATES[state];
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${style}`}>{word}</span>;
}
