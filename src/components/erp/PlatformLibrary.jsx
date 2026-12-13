"use client";

import { useCallback, useEffect, useState } from "react";
import { BOOK_TYPES, placeOf, platformLib, saveBlob, sizeOf } from "@/lib/libraryApi";
import { BookGallery, BookImage } from "./BookImages";
import { label } from "./QuickForm";
import { BookEngagement, Stars } from "./BookEngagement";
import { FileViewer } from "./LibraryViews";
import { friendlyError, useData } from "./ui";
import { showDate } from "@/lib/dates";

// The platform-wide library: public e-books and repository items of every institution, the printed
// catalogues institutions share, and (signed in) the reader's own shelf. Opening a title shows who
// holds it, its live reader counts, ratings and reviews. Used by staff, the student portal and the
// public /library page; `engagement` decides who the reader is.

const input = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500";
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const tabClass = (on) => `-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${on ? "border-blue-600 font-medium text-blue-700" : "border-transparent text-slate-500 hover:text-slate-700"}`;

// A file path for the viewer: a signed-in reader is counted as themselves; anyone else reads the public copy.
const filePath = (engagement, owner, id, download = false) =>
  engagement.signedIn ? engagement.file(id, download) : `/public/library/${encodeURIComponent(owner.code)}/items/${id}/file${download ? "?download=1" : ""}`;

function ItemCard({ item, onOpen }) {
  return (
    <button onClick={onOpen} className="flex flex-col rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300 hover:shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label(item.itemType)}{item.publishedYear ? ` · ${item.publishedYear}` : ""}</p>
      <h3 className="mt-1 font-semibold text-slate-900">{item.title}</h3>
      {item.authors && <p className="text-sm text-slate-600">{item.authors}</p>}
      <p className="mt-1 text-xs text-blue-800">{item.owner.name}</p>
      {item.abstract && <p className="mt-2 line-clamp-2 text-sm text-slate-600">{item.abstract}</p>}
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-xs text-slate-600">
        <span className="flex items-center gap-1"><Stars value={item.rating.average} /> {item.rating.count ? `${item.rating.average} (${item.rating.count})` : "No ratings"}</span>
        <span>{item.stats.reads} reads</span>
        <span>{item.stats.saves} saved</span>
        {item.stats.readingNow > 0 && <span className="flex items-center gap-1 font-medium text-green-700"><span className="h-2 w-2 rounded-full bg-green-500" aria-hidden="true" />{item.stats.readingNow} reading now</span>}
        {item.lending === "LIMITED" && <span className="rounded bg-blue-50 px-1.5 text-blue-800">Licensed lending</span>}
      </div>
    </button>
  );
}

// One title in full: its record, reading, and what readers think.
export function TitleDetails({ engagement, kind, id, onClose }) {
  const [data, setData] = useState(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const item = data?.item;
  const owner = data?.owner;

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !reading) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, reading]);

  const facts = !item ? [] : kind === "DIGITAL"
    ? [["Type", label(item.itemType)], ["Authors", item.authors], ["Supervisor", item.supervisor], ["Publisher", item.publisher], ["Year", item.publishedYear], ["Subject", item.subject],
      ["Department", item.department], ["Language", item.language], ["Keywords", item.keywords], ["ISBN", item.isbn], ["DOI", item.doi], ["Licence", item.licence],
      ["File", item.format ? `${item.format} · ${sizeOf(item.sizeBytes)}` : ""], ["Embargo until", item.embargoUntil]]
    : [["Type of book", label(item.bookType)], ["Category", item.category], ["Author", item.author], ["Publisher", item.publisher], ["Edition", item.edition],
      ["Year", item.publishedYear], ["ISBN", item.isbn], ["Language", item.language], ["Pages", item.pages], ["Copies", item.totalCopies],
      ["Where it is kept", placeOf(item)], ["Call number", item.callNumber], ["Keywords", item.keywords]];

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/50" role="dialog" aria-modal="true" aria-label={item?.title || "Title details"}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="h-full w-full max-w-3xl overflow-y-auto bg-slate-50 p-4 shadow-xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            {item && <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{kind === "BOOK" ? "Printed book" : item.collection === "REPOSITORY" ? "Repository" : "E-book"}</p>}
            <h2 className="text-xl font-bold text-slate-900">{item?.title || "Loading..."}</h2>
            {owner && <p className="text-sm text-slate-600">{data.fromMyInstitution ? "Your institution" : owner.name}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50">Close</button>
        </div>

        {item && (
          <div className="mt-4 space-y-4 rounded-xl border border-slate-200 bg-white p-4">
            {kind === "BOOK" && <BookGallery images={item.images} title={item.title} pathOf={(image) => engagement.bookImage(id, image.id)} />}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              {facts.filter(([, value]) => value !== null && value !== undefined && value !== "").map(([key, value]) => (
                <div key={key}><dt className="text-slate-500">{key}</dt><dd className="break-words text-slate-900">{String(value)}</dd></div>
              ))}
            </dl>
            {(item.abstract || item.summary) && <p className="whitespace-pre-line text-sm leading-6 text-slate-700">{item.abstract || item.summary}</p>}
            {kind === "BOOK" && (
              <p className={`text-sm font-medium ${item.available ? "text-green-700" : "text-slate-700"}`}>
                {item.available ? `${item.available} of ${item.totalCopies} copies on the shelf` : `All ${item.totalCopies} copies are out${item.waiting ? ` · ${item.waiting} waiting` : ""}`}
                {data.fromMyInstitution ? " · reserve it from the catalogue." : ` · borrowed at ${owner.name}.`}
              </p>
            )}
            {kind === "DIGITAL" && (item.access.canOpen ? (
              <div className="flex flex-wrap gap-2">
                <button onClick={() => setReading(true)} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">Read now</button>
                {item.access.canDownload && (
                  <button onClick={() => saveBlob(filePath(engagement, owner, id, true), item.fileName || "file").catch((err) => setError(friendlyError(err)))}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50">Download</button>
                )}
              </div>
            ) : <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{item.access.reason}{data.fromMyInstitution && item.access.needsLoan ? " Borrow it from the E-books tab." : ""}</p>)}
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          </div>
        )}

        <div className="mt-4">
          <BookEngagement api={engagement} kind={kind} id={id} onLoaded={setData} />
        </div>
      </div>
      {reading && item && (
        <FileViewer path={filePath(engagement, owner, id)} title={item.title} mimeType={item.mimeType} canDownload={item.access.canDownload}
          engagement={engagement} itemId={id}
          onDownload={() => saveBlob(filePath(engagement, owner, id, true), item.fileName || "file").catch((err) => setError(friendlyError(err)))}
          onClose={() => setReading(false)} />
      )}
    </div>
  );
}

function Pager({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-center gap-3 text-sm">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 disabled:opacity-40">Previous</button>
      <span className="text-slate-600">Page {page} of {pages}</span>
      <button disabled={page >= pages} onClick={() => onPage(page + 1)} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 disabled:opacity-40">Next</button>
    </div>
  );
}

function DigitalBrowse({ institutions, onOpen }) {
  const [filters, setFilters] = useState({ search: "", collection: "", institution: "", sort: "", page: 1 });
  const load = useCallback(() => platformLib.items(filters), [filters]);
  const { data, error, isLoading } = useData(load);
  const set = (key) => (e) => setFilters({ ...filters, [key]: e.target.value, page: 1 });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search all institutions" value={filters.search} onChange={set("search")} placeholder="Title, author, keyword or words in the abstract" className={`${input} min-w-[16rem] flex-1`} />
        <select aria-label="Collection" value={filters.collection} onChange={set("collection")} className={input}>
          <option value="">E-books and repository</option><option value="EBOOK">E-books</option><option value="REPOSITORY">Theses and papers</option>
        </select>
        <select aria-label="Institution" value={filters.institution} onChange={set("institution")} className={input}>
          <option value="">All institutions</option>
          {institutions.filter((i) => i.items > 0).map((i) => <option key={i.code} value={i.code}>{i.name} ({i.items})</option>)}
        </select>
        <select aria-label="Sort" value={filters.sort} onChange={set("sort")} className={input}>
          <option value="">Newest / best match</option><option value="READ">Most read</option><option value="RATED">Top rated</option><option value="SAVED">Most saved</option>
        </select>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {isLoading && !data ? <p className="text-sm text-slate-500">Loading...</p> : (
        <>
          <p className="text-xs text-slate-500">{plural(data?.total || 0, "title")}</p>
          {data?.items.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">Nothing matches.</p>}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(data?.items || []).map((item) => <ItemCard key={item.id} item={item} onOpen={() => onOpen("DIGITAL", item.id)} />)}
          </div>
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(page) => setFilters({ ...filters, page })} />}
        </>
      )}
    </div>
  );
}

function BookBrowse({ engagement, institutions, onOpen }) {
  const [filters, setFilters] = useState({ search: "", institution: "", bookType: "", page: 1 });
  const load = useCallback(() => (engagement.books ? engagement.books(filters) : Promise.resolve(null)), [engagement, filters]);
  const { data, error, isLoading } = useData(load);
  const sharing = institutions.filter((i) => i.sharesCatalogue);
  if (!engagement.books) {
    return <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">Printed books, their pictures and where they are kept are shown to signed-in readers only. Sign in through your institution.</p>;
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search shared catalogues" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value, page: 1 })} placeholder="Title, author, ISBN or keyword" className={`${input} min-w-[16rem] flex-1`} />
        <select aria-label="Institution" value={filters.institution} onChange={(e) => setFilters({ ...filters, institution: e.target.value, page: 1 })} className={input}>
          <option value="">All sharing institutions</option>
          {sharing.map((i) => <option key={i.code} value={i.code}>{i.name} ({i.books})</option>)}
        </select>
        <select aria-label="Type of book" value={filters.bookType} onChange={(e) => setFilters({ ...filters, bookType: e.target.value, page: 1 })} className={input}>
          <option value="">Every type</option>
          {BOOK_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}
        </select>
      </div>
      <p className="text-xs text-slate-500">Printed books of the {sharing.length} institution{sharing.length === 1 ? "" : "s"} that share their catalogue. Borrow them at the holding library.</p>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {isLoading && !data ? <p className="text-sm text-slate-500">Loading...</p> : (
        <>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {data?.books.length === 0 && <li className="p-4 text-sm text-slate-500">No books match.</li>}
            {(data?.books || []).map((book) => (
              <li key={book.id}>
                <button onClick={() => onOpen("BOOK", book.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-slate-50">
                  <span className="flex min-w-0 items-center gap-3">
                    {book.coverImageId
                      ? <BookImage path={engagement.bookImage(book.id, book.coverImageId)} alt={`Cover of ${book.title}`} className="h-16 w-12 shrink-0 rounded border border-slate-200" />
                      : <span className="flex h-16 w-12 shrink-0 items-center justify-center rounded border border-dashed border-slate-300 text-[10px] text-slate-400">No cover</span>}
                    <span className="min-w-0">
                      <span className="block font-medium text-slate-900">{book.title}</span>
                      <span className="block text-xs text-slate-500">{[label(book.bookType), book.author, book.publishedYear, book.isbn && `ISBN ${book.isbn}`].filter(Boolean).join(" · ")}</span>
                      <span className="block text-xs text-blue-800">{book.owner.name}{placeOf(book) ? ` · ${placeOf(book)}` : ""}</span>
                    </span>
                  </span>
                  <span className="flex items-center gap-3 text-xs">
                    {book.rating.count > 0 && <span className="flex items-center gap-1"><Stars value={book.rating.average} /> {book.rating.average}</span>}
                    <span className={book.available ? "font-medium text-green-700" : "text-slate-600"}>{book.available ? `${book.available} of ${book.copies} on the shelf` : "All out"}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(page) => setFilters({ ...filters, page })} />}
        </>
      )}
    </div>
  );
}

function Shelf({ engagement, onOpen, version }) {
  // version changes when a details panel closes, so a save or unsave there shows here.
  const load = useCallback(() => engagement.shelf(version), [engagement, version]);
  const { data, error, isLoading } = useData(load);
  if (isLoading && !data) return <p className="text-sm text-slate-500">Loading...</p>;
  if (error) return <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!data?.length) return <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">Your shelf is empty. Open any title and choose “Save to my shelf”.</p>;
  return (
    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
      {data.map((entry) => (
        <li key={`${entry.kind}-${entry.id}`}>
          <button onClick={() => onOpen(entry.kind, entry.id)} className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-slate-50">
            <span className="min-w-0">
              <span className="block font-medium text-slate-900">{entry.title}</span>
              <span className="block text-xs text-slate-500">
                {[entry.kind === "BOOK" ? "Printed book" : entry.collection === "REPOSITORY" ? "Repository" : "E-book", entry.author, entry.fromMyInstitution ? "your institution" : entry.owner.name].filter(Boolean).join(" · ")}
              </span>
            </span>
            <span className="flex items-center gap-3 text-xs text-slate-600">
              {entry.rating !== null && <span className="flex items-center gap-1"><Stars value={entry.rating} /> {entry.rating}</span>}
              {entry.kind === "BOOK" && <span className={entry.available ? "text-green-700" : ""}>{entry.available ? `${entry.available} on the shelf` : "All out"}</span>}
              <span>saved {showDate(entry.savedAt)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function PlatformLibrary({ engagement, initialTab = "digital" }) {
  const [tab, setTab] = useState(initialTab);
  const [open, setOpen] = useState(null);
  const [version, setVersion] = useState(0);
  const { data: institutions } = useData(platformLib.institutions);
  const list = institutions || [];
  const close = useCallback(() => { setOpen(null); setVersion((v) => v + 1); }, []);
  const tabs = [["digital", "E-books & research"], ["books", "Printed books"], ...(engagement.signedIn ? [["shelf", "My shelf"]] : [])];
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        {plural(list.reduce((sum, i) => sum + i.items, 0), "public title")} from {plural(list.filter((i) => i.items > 0).length, "institution")}. Private titles stay with their own institution.
      </p>
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
        {tabs.map(([key, name]) => <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={tabClass(tab === key)}>{name}</button>)}
      </div>
      {tab === "digital" && <DigitalBrowse institutions={list} onOpen={(kind, id) => setOpen({ kind, id })} />}
      {tab === "books" && <BookBrowse engagement={engagement} institutions={list} onOpen={(kind, id) => setOpen({ kind, id })} />}
      {tab === "shelf" && <Shelf engagement={engagement} version={version} onOpen={(kind, id) => setOpen({ kind, id })} />}
      {open && <TitleDetails key={`${open.kind}-${open.id}`} engagement={engagement} kind={open.kind} id={open.id} onClose={close} />}
    </div>
  );
}
