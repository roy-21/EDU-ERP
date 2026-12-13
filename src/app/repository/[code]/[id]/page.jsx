import Link from "next/link";
import PublicReaders from "./PublicReaders";

// One open-access item. The citation_* tags are the ones Google Scholar reads to index theses and papers.
const API = process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";
const nice = (value) => (value ? value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ") : "");
const split = (value) => (value || "").split(/[;,]/).map((part) => part.trim()).filter(Boolean);

const load = async (code, id) => {
  const res = await fetch(`${API}/public/library/${encodeURIComponent(code)}/items/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()).data;
};

export async function generateMetadata({ params }) {
  const { code, id } = await params;
  const data = await load(code, id);
  if (!data) return { title: "Not found" };
  const { item, institution } = data;
  const file = `${API}/public/library/${encodeURIComponent(code)}/items/${item.id}/file`;
  const thesis = ["THESIS", "DISSERTATION"].includes(item.itemType);
  const other = {
    citation_title: item.title,
    citation_author: split(item.authors),
    citation_publication_date: item.publishedYear ? String(item.publishedYear) : (item.publishedAt || "").slice(0, 10),
    citation_keywords: split(item.keywords).join("; "),
    ...(thesis ? { citation_dissertation_institution: institution.name } : { citation_publisher: item.publisher || institution.name }),
    ...(item.doi ? { citation_doi: item.doi } : {}),
    ...(item.language ? { citation_language: item.language } : {}),
    ...(item.access.canOpen && item.mimeType === "application/pdf" ? { citation_pdf_url: file } : {}),
  };
  return { title: `${item.title} — ${institution.name}`, description: (item.abstract || "").slice(0, 300), other };
}

export default async function RepositoryItemPage({ params }) {
  const { code, id } = await params;
  const data = await load(code, id);
  const item = data?.item;
  const file = item && `${API}/public/library/${encodeURIComponent(code)}/items/${item.id}/file`;

  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-8">
        <Link href={`/repository/${encodeURIComponent(code)}`} className="text-sm font-medium text-blue-700 hover:text-blue-900">← {data ? data.institution.name : "Repository"}</Link>
        {!item && <p className="rounded-lg bg-white p-6 text-slate-700">This item is not public, or does not exist.</p>}
        {item && (
          <article className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{nice(item.itemType)}{item.publishedYear ? ` · ${item.publishedYear}` : ""}</p>
            <h1 className="text-2xl font-bold text-slate-900">{item.title}</h1>
            {item.authors && <p className="text-slate-800">{item.authors}</p>}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {[["Supervisor", item.supervisor], ["Department", item.department], ["Subject", item.subject], ["Publisher", item.publisher], ["Language", item.language],
                ["Keywords", item.keywords], ["DOI", item.doi], ["ISBN", item.isbn], ["Licence", item.licence], ["Format", `${item.format} · ${Math.max(1, Math.round(item.sizeBytes / 1024))} KB`]]
                .filter(([, value]) => value).map(([key, value]) => (
                  <div key={key}><dt className="text-slate-500">{key}</dt><dd className="text-slate-900">{key === "DOI" ? <a className="text-blue-700 underline" href={`https://doi.org/${value}`}>{value}</a> : value}</dd></div>
                ))}
            </dl>
            {item.abstract && <section><h2 className="font-semibold text-slate-800">Abstract</h2><p className="mt-1 whitespace-pre-line text-sm leading-6 text-slate-700">{item.abstract}</p></section>}
            {item.access.canOpen ? (
              <div className="flex flex-wrap gap-2">
                <a href={file} target="_blank" rel="noreferrer" className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white">Read</a>
                {item.access.canDownload && <a href={`${file}?download=1`} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800">Download</a>}
              </div>
            ) : <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{item.access.reason}</p>}
            <p className="text-xs text-slate-500">{item.views} views · {item.downloads} downloads</p>
          </article>
        )}
        {item && <PublicReaders id={item.id} />}
        <p className="text-center text-xs text-slate-500"><Link href="/library" className="text-blue-700 hover:text-blue-900">Browse the open library of every institution</Link></p>
      </div>
    </main>
  );
}
