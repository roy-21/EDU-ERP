import Link from "next/link";

// A research paper its author made public: anyone with the link reads it, without signing in. The
// citation_* tags are the ones Google Scholar reads.
const API = process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";
const nice = (value) => (value ? value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ") : "");
const split = (value) => (value || "").split(/[;,]/).map((part) => part.trim()).filter(Boolean);

const load = async (token) => {
  const res = await fetch(`${API}/public/research/p/${encodeURIComponent(token)}`, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()).data;
};

export async function generateMetadata({ params }) {
  const { token } = await params;
  const paper = await load(token);
  if (!paper) return { title: "Paper not available" };
  const file = `${API}/public/research/p/${encodeURIComponent(token)}/file`;
  const thesis = ["THESIS", "DISSERTATION"].includes(paper.paperType);
  return {
    title: `${paper.title} — ${paper.authorName}`,
    description: (paper.abstract || "").slice(0, 300),
    other: {
      citation_title: paper.title,
      citation_author: [paper.authorName, ...split(paper.coAuthors)],
      citation_publication_date: paper.publishedYear ? String(paper.publishedYear) : (paper.postedAt || "").slice(0, 10),
      ...(paper.keywords ? { citation_keywords: split(paper.keywords).join("; ") } : {}),
      ...(thesis ? { citation_dissertation_institution: paper.institution } : paper.paperType === "CONFERENCE_PAPER" && paper.venue ? { citation_conference_title: paper.venue }
        : paper.venue ? { citation_journal_title: paper.venue } : { citation_publisher: paper.institution }),
      ...(paper.doi ? { citation_doi: paper.doi } : {}),
      ...(paper.language ? { citation_language: paper.language } : {}),
      ...(paper.hasFile && paper.mimeType === "application/pdf" ? { citation_pdf_url: file } : {}),
    },
  };
}

export default async function PublicPaperPage({ params }) {
  const { token } = await params;
  const paper = await load(token);
  const file = `${API}/public/research/p/${encodeURIComponent(token)}/file`;
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-8">
        {!paper && <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-700">This link is not valid, or the author no longer shares this paper.</p>}
        {paper && (
          <article className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{nice(paper.paperType)}{paper.publishedYear ? ` · ${paper.publishedYear}` : ""} · {paper.institution}</p>
            <h1 className="text-2xl font-bold text-slate-900">{paper.title}</h1>
            <p className="text-slate-800">
              {paper.authorPage ? <Link href={`/research/a/${paper.authorPage}`} className="font-medium text-blue-700 hover:text-blue-900">{paper.authorName}</Link> : paper.authorName}
              {paper.coAuthors ? `, ${paper.coAuthors}` : ""}
            </p>
            {paper.venue && <p className="text-sm italic text-slate-600">{paper.venue}</p>}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {[["Field", paper.field], ["Keywords", paper.keywords], ["DOI", paper.doi], ["Language", paper.language]].filter(([, v]) => v).map(([k, v]) => (
                <div key={k}><dt className="text-slate-500">{k}</dt><dd className="text-slate-900">{k === "DOI" ? <a className="text-blue-700 underline" href={`https://doi.org/${v}`}>{v}</a> : v}</dd></div>
              ))}
            </dl>
            {paper.abstract && <section><h2 className="font-semibold text-slate-800">Abstract</h2><p className="mt-1 whitespace-pre-line text-sm leading-6 text-slate-700">{paper.abstract}</p></section>}
            {paper.hasFile && (
              <div className="flex flex-wrap gap-2">
                <a href={file} target="_blank" rel="noreferrer" className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">Read the paper</a>
                {paper.allowDownload && <a href={`${file}?download=1`} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">Download</a>}
              </div>
            )}
            <p className="text-xs text-slate-500">{paper.reads} reads · {paper.downloads} downloads · ♥ {paper.likes} · ★ {paper.rating.average ?? "—"}{paper.rating.count ? ` (${paper.rating.count} ratings)` : ""} · {paper.comments} comments</p>
            <p className="text-xs text-slate-500">Sign in through your institution to like, rate and comment.</p>
          </article>
        )}
      </div>
    </main>
  );
}
