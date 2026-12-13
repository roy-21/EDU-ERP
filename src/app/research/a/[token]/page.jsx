import Link from "next/link";

// An author's public page: every research paper of theirs that is public.
const API = process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1";
const nice = (value) => (value ? value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, " ") : "");

const load = async (token) => {
  const res = await fetch(`${API}/public/research/a/${encodeURIComponent(token)}`, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.json()).data;
};

export async function generateMetadata({ params }) {
  const { token } = await params;
  const author = await load(token);
  return author ? { title: `${author.name} — research papers`, description: `Research papers by ${author.name}, ${author.institution}.` } : { title: "Page not available" };
}

export default async function AuthorPage({ params }) {
  const { token } = await params;
  const author = await load(token);
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-8">
        {!author && <p className="rounded-xl border border-slate-200 bg-white p-6 text-slate-700">This page is not public.</p>}
        {author && (
          <>
            <header className="space-y-1">
              <h1 className="text-2xl font-bold text-slate-900">{author.name}</h1>
              <p className="text-sm text-slate-600">{author.institution}</p>
              {author.bio && <p className="whitespace-pre-line text-sm text-slate-700">{author.bio}</p>}
            </header>
            {author.papers.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600">No public papers yet.</p>}
            <ul className="space-y-3">
              {author.papers.map((paper) => (
                <li key={paper.token} className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{nice(paper.paperType)}{paper.publishedYear ? ` · ${paper.publishedYear}` : ""}{paper.field ? ` · ${paper.field}` : ""}</p>
                  <Link href={`/research/p/${paper.token}`} className="mt-1 block font-semibold text-slate-900 hover:text-blue-700">{paper.title}</Link>
                  {paper.coAuthors && <p className="text-sm text-slate-600">with {paper.coAuthors}</p>}
                  {paper.venue && <p className="text-sm italic text-slate-600">{paper.venue}</p>}
                  <p className="mt-1 text-xs text-slate-500">{paper.reads} reads</p>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </main>
  );
}
