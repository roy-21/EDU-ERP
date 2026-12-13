import Link from "next/link";

// An institution's open-access repository: no sign-in. Rendered on the server so search engines
// and harvesters can read it; the search form works without JavaScript.
const API = process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";
const TYPES = ["THESIS", "DISSERTATION", "RESEARCH_PAPER", "JOURNAL_ARTICLE", "CONFERENCE_PAPER", "PROJECT_REPORT", "QUESTION_PAPER", "SYLLABUS", "LECTURE_NOTE", "REPORT", "POLICY",
  "BOOK", "TEXTBOOK", "OTHER"];
const nice = (value) => (value ? value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ") : "");

const load = async (code, search, type) => {
  const query = new URLSearchParams(Object.entries({ search, type }).filter(([, v]) => v));
  const res = await fetch(`${API}/public/library/${encodeURIComponent(code)}/items${query.size ? `?${query}` : ""}`, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()).data;
};

export async function generateMetadata({ params }) {
  const { code } = await params;
  const data = await load(code);
  return { title: data ? `${data.institution.name} — Repository` : "Repository", description: data ? `Open-access theses, papers and documents of ${data.institution.name}.` : undefined };
}

export default async function RepositoryPage({ params, searchParams }) {
  const { code } = await params;
  const { search = "", type = "" } = await searchParams;
  const data = await load(code, search, type);

  return (
    <main className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-5">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Open-access repository</p>
          <h1 className="text-2xl font-bold text-slate-900">{data ? data.institution.name : "Repository not found"}</h1>
        </div>
      </header>
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        {!data && <p className="rounded-lg bg-white p-6 text-slate-700">This institution has no public repository.</p>}
        {data && (
          <>
            <form method="get" className="flex flex-wrap gap-2">
              <input name="search" defaultValue={search} placeholder="Search titles, authors, keywords and abstracts" aria-label="Search"
                className="min-w-[16rem] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
              <select name="type" defaultValue={type} aria-label="Type" className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="">All types</option>
                {TYPES.map((t) => <option key={t} value={t}>{nice(t)}</option>)}
              </select>
              <button className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white">Search</button>
            </form>
            <p className="text-sm text-slate-600">{data.items.length} item{data.items.length === 1 ? "" : "s"}{search ? ` matching "${search}"` : ""}.</p>
            <ul className="space-y-3">
              {data.items.map((item) => (
                <li key={item.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{nice(item.itemType)}{item.publishedYear ? ` · ${item.publishedYear}` : ""}{item.licence ? ` · ${item.licence}` : ""}</p>
                  <h2 className="mt-1 text-lg font-semibold text-slate-900"><Link href={`/repository/${encodeURIComponent(code)}/${item.id}`} className="hover:text-blue-700">{item.title}</Link></h2>
                  {item.authors && <p className="text-sm text-slate-700">{item.authors}</p>}
                  {item.abstract && <p className="mt-2 line-clamp-3 text-sm text-slate-600">{item.abstract}</p>}
                </li>
              ))}
            </ul>
            <p className="text-xs text-slate-500">Harvest this repository over OAI-PMH: <span className="break-all font-mono">{`${API}/public/library/${code}/oai?verb=Identify`}</span></p>
          </>
        )}
      </div>
    </main>
  );
}
