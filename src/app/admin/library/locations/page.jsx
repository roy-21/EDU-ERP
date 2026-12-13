"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { lib, placeOf } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import { label } from "@/components/erp/QuickForm";
import { ErrorBanner, NoAccess, SystemShell, filterClass, linkButton, useData } from "@/components/erp/ui";

// Where the books are: every room, shelf and locker, how many titles and copies each holds, and
// (opened) the titles inside. One locker usually holds many books.
function Contents({ place }) {
  const { room, shelf, locker } = place;
  const load = useCallback(() => lib.booksAt({ room, shelf, locker }), [room, shelf, locker]);
  const { data: rows, error } = useData(load);
  if (error) return <p className="px-4 py-2 text-sm text-red-700">{error}</p>;
  if (!rows) return <p className="px-4 py-2 text-sm text-slate-500">Loading...</p>;
  return (
    <ul className="divide-y divide-slate-100 bg-slate-50 text-sm">
      {rows.map((book) => (
        <li key={book.id} className="flex flex-wrap items-center justify-between gap-2 px-6 py-2">
          <span><Link href={`/admin/library/books/${book.id}`} className={linkButton}>{book.title}</Link>
            <span className="text-xs text-slate-500"> · {[label(book.bookType), book.author, book.callNumber && `call no. ${book.callNumber}`].filter(Boolean).join(" · ")}</span></span>
          <span className="text-xs text-slate-600">{book.available} of {book.totalCopies} on the shelf</span>
        </li>
      ))}
    </ul>
  );
}

export default function LocationsPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading } = useData(lib.locations);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(null);
  if (isReady && !can("library.read")) return <NoAccess />;
  const keyOf = (p) => `${p.room}|${p.shelf}|${p.locker}`;
  const words = search.trim().toLowerCase();
  const places = (data || []).filter((p) => !words || [p.room, p.shelf, p.locker].join(" ").toLowerCase().includes(words));
  const unplaced = places.find((p) => !p.room && !p.shelf && !p.locker);

  return (
    <SystemShell title="Shelves & Lockers" subtitle="Every place books are kept and what is in it. Give all the books in one locker the same locker number."
      crumbs={[{ href: "/admin/library", label: "Library" }]}>
      <ErrorBanner message={error} />
      <input aria-label="Find a room, shelf or locker" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Room, shelf or locker no." className={`${filterClass} min-w-[16rem]`} />
      {isLoading && !data ? <p className="text-sm text-slate-600">Loading...</p> : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Room</th><th className="px-4 py-3">Shelf</th><th className="px-4 py-3">Locker</th>
                <th className="px-4 py-3 text-right">Titles</th><th className="px-4 py-3 text-right">Copies</th><th className="px-4 py-3 text-right">On the shelf</th><th className="px-4 py-3" /></tr>
            </thead>
            {places.length === 0 && <tbody><tr><td colSpan={7} className="px-4 py-6 text-center text-slate-500">No places recorded yet.</td></tr></tbody>}
            {places.map((place) => {
              const key = keyOf(place);
              const blank = place === unplaced;
              return (
                <tbody key={key} className="border-b border-slate-100">
                  <tr className={blank ? "bg-amber-50" : ""}>
                    {blank ? <td colSpan={3} className="px-4 py-3 text-amber-900">Place not recorded</td> : (
                      <><td className="px-4 py-3">{place.room || "—"}</td><td className="px-4 py-3 font-mono">{place.shelf || "—"}</td><td className="px-4 py-3 font-mono font-medium">{place.locker || "—"}</td></>
                    )}
                    <td className="px-4 py-3 text-right tabular-nums">{place.titles}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{place.copies}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{place.available}</td>
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key} className={linkButton}
                        aria-label={`${open === key ? "Hide" : "Show"} books in ${blank ? "no recorded place" : placeOf(place)}`}>{open === key ? "Hide" : "Show books"}</button>
                    </td>
                  </tr>
                  {open === key && <tr><td colSpan={7} className="p-0"><Contents place={place} /></td></tr>}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </SystemShell>
  );
}
