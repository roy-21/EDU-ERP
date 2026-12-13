import Link from "next/link";
import PublicPlatformLibrary from "./PublicPlatformLibrary";

export const metadata = {
  title: "Open Library — every institution",
  description: "Public e-books, theses and research papers from every institution on the platform, and the printed catalogues they share.",
};

// The platform-wide library for anyone, signed in or not.
export default function OpenLibraryPage() {
  return (
    <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Open Library</h1>
            <p className="text-sm text-slate-600">Public e-books, theses and papers from every institution on the platform.</p>
          </div>
          <Link href="/login" className="text-sm font-medium text-blue-700 hover:text-blue-900">Sign in to save and rate titles</Link>
        </div>
        <PublicPlatformLibrary />
      </div>
    </main>
  );
}
