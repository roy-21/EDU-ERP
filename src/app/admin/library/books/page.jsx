"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { BOOK_TYPES, lib, placeOf } from "@/lib/libraryApi";
import { label } from "@/components/erp/QuickForm";
import { ImagePicker, uploadPicked } from "@/components/erp/BookImages";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, Field, FormModal, NoAccess, SystemShell, filterClass, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// The catalogue: one row per title. Each title's copies, labels and history are on its own page.
const CRUMBS = [{ href: "/admin/library", label: "Library" }];
const BLANK = { title: "", author: "", isbn: "", publisher: "", edition: "", publishedYear: "", category: "", bookType: "TEXTBOOK", callNumber: "", room: "", shelf: "", locker: "",
  language: "", pages: "", price: "", keywords: "", summary: "", totalCopies: 1, source: "PURCHASE" };

function BookForm({ categories, places, onClose, onSaved }) {
  const [values, setValues] = useState(BLANK);
  const [pictures, setPictures] = useState([]);
  const [lookup, setLookup] = useState("");
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.value }));

  const findIsbn = async () => {
    setLookup("Looking up...");
    try {
      const found = await lib.isbn(values.isbn);
      setValues((v) => ({ ...v, ...Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null && value !== "")) }));
      setLookup("Filled from Open Library. Check before saving.");
    } catch (err) {
      setLookup(friendlyError(err));
    }
  };

  const field = (key, title, { wide, ...props } = {}) => (
    <Field id={`bk-${key}`} label={title} wide={wide}>
      <input id={`bk-${key}`} value={values[key]} onChange={set(key)} className={inputClass} {...props} />
    </Field>
  );
  const num = (value) => (value === "" ? null : Number(value));

  return (
    <FormModal title="Add a Book" onClose={onClose}
      onSubmit={async () => {
        const book = await lib.createBook({ ...values, publishedYear: num(values.publishedYear), pages: num(values.pages), price: num(values.price), totalCopies: Number(values.totalCopies) });
        const failed = await uploadPicked((file, kind) => lib.uploadBookImage(book.id, file, kind), pictures);
        onSaved(book, pictures.length - failed, failed);
      }}>
      <Field id="bk-isbn" label="ISBN (10 or 13 digits)">
        <div className="flex gap-2">
          <input id="bk-isbn" value={values.isbn} onChange={set("isbn")} className={inputClass} />
          <button type="button" onClick={findIsbn} disabled={!values.isbn.trim()} className={secondaryButton}>Look up</button>
        </div>
        {lookup && <p className="mt-1 text-xs text-slate-600" role="status">{lookup}</p>}
      </Field>
      {field("title", "Title *")}
      {field("author", "Author")}
      {field("publisher", "Publisher")}
      {field("edition", "Edition")}
      {field("publishedYear", "Year", { type: "number" })}
      <Field id="bk-bookType" label="Type of book *">
        <select id="bk-bookType" value={values.bookType} onChange={set("bookType")} className={inputClass}>
          {BOOK_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}
        </select>
      </Field>
      {field("category", "Category / subject (e.g. Physics)", { list: "bk-categories" })}
      <datalist id="bk-categories">{categories.map((c) => <option key={c.category} value={c.category} />)}</datalist>
      {field("totalCopies", "How many copies *", { type: "number", min: 0 })}
      {field("callNumber", "Call number (e.g. DDC 005.1)")}
      {field("room", "Room / section (e.g. Reading Room 2)", { list: "bk-rooms" })}
      {field("shelf", "Shelf no. (e.g. B-3)", { list: "bk-shelves" })}
      {field("locker", "Locker / rack no. (e.g. L-12)", { list: "bk-lockers" })}
      {[["bk-rooms", "room"], ["bk-shelves", "shelf"], ["bk-lockers", "locker"]].map(([listId, key]) => (
        <datalist key={listId} id={listId}>{[...new Set(places.map((p) => p[key]).filter(Boolean))].map((v) => <option key={v} value={v} />)}</datalist>
      ))}
      <p className="text-xs text-slate-500 sm:col-span-2">One locker holds many books: give every book in it the same locker number. Pick an existing place from the suggestions.</p>
      {field("language", "Language")}
      {field("pages", "Pages", { type: "number" })}
      {field("price", "Price per copy (৳)", { type: "number", step: "0.01" })}
      <Field id="bk-source" label="Copies came by">
        <select id="bk-source" value={values.source} onChange={set("source")} className={inputClass}>
          <option value="PURCHASE">Purchase</option><option value="DONATION">Donation</option><option value="GRANT">Grant</option><option value="OTHER">Other</option>
        </select>
      </Field>
      {field("keywords", "Keywords", { wide: true })}
      <Field id="bk-pictures" label="Pictures (cover, contents / index pages)" wide>
        <ImagePicker value={pictures} onChange={setPictures} />
      </Field>
    </FormModal>
  );
}

// A spreadsheet saved as CSV with a header row. Known columns are read; others are ignored.
const COLUMNS = { title: "title", author: "author", isbn: "isbn", publisher: "publisher", edition: "edition", year: "publishedYear", publishedyear: "publishedYear",
  category: "category", type: "bookType", booktype: "bookType", callnumber: "callNumber", room: "room", shelf: "shelf", locker: "locker", rack: "locker", language: "language", pages: "pages", price: "price", keywords: "keywords", copies: "totalCopies", totalcopies: "totalCopies" };

const parseCsv = (textValue) => {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < textValue.length; i += 1) {
    const c = textValue[i];
    if (quoted) {
      if (c === '"' && textValue[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\n" || c === "\r") {
      if (c === "\r" && textValue[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head = [], ...body] = rows.filter((r) => r.some((value) => value.trim()));
  const keys = head.map((h) => COLUMNS[h.toLowerCase().replace(/[^a-z]/g, "")]);
  return body.map((r) => {
    const item = {};
    keys.forEach((key, index) => { if (key && r[index]?.trim()) item[key] = r[index].trim(); });
    for (const key of ["publishedYear", "pages", "price", "totalCopies"]) if (item[key] !== undefined) item[key] = Number(item[key]);
    if (item.totalCopies === undefined) item.totalCopies = 1;
    return item;
  });
};

function ImportForm({ onClose, onDone }) {
  const [rows, setRows] = useState([]);
  return (
    <FormModal title="Import Books from a Spreadsheet" submitLabel={`Import ${rows.length} rows`} submitDisabled={!rows.length} onClose={onClose}
      onSubmit={async () => onDone(await lib.importBooks(rows))}>
      <Field id="imp-file" label="CSV file" wide>
        <input id="imp-file" type="file" accept=".csv,text/csv" className={inputClass}
          onChange={async (e) => { const file = e.target.files?.[0]; setRows(file ? parseCsv(await file.text()) : []); }} />
        <p className="mt-1 text-xs text-slate-500">Save the sheet as CSV with a header row: Title, Author, ISBN, Publisher, Edition, Year, Category, Type, Call Number, Room, Shelf, Locker, Language, Pages, Price, Keywords, Copies.
          A row whose ISBN is already in the catalogue adds copies to that title.</p>
      </Field>
      {rows.length > 0 && (
        <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 text-xs sm:col-span-2">
          {rows.slice(0, 50).map((row, index) => <p key={index} className="border-b border-slate-100 px-3 py-1">{index + 1}. {row.title || "(no title)"} {row.isbn ? `· ${row.isbn}` : ""} · {row.totalCopies} copies</p>)}
          {rows.length > 50 && <p className="px-3 py-1 text-slate-500">…and {rows.length - 50} more</p>}
        </div>
      )}
    </FormModal>
  );
}

export default function BooksPage() {
  const { can, isReady } = useMe();
  const [filters, setFilters] = useState({ search: "", category: "", availability: "", bookType: "" });
  const load = useCallback(() => Promise.all([lib.books(filters), lib.categories(), lib.locations()]), [filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState("");

  if (isReady && !can("library.read")) return <NoAccess />;
  const [rows = [], categories = [], places = []] = data || [];

  return (
    <SystemShell title="Catalogue" subtitle="Every title the library holds. Open a title to see each copy, print its QR labels and add copies." crumbs={CRUMBS}
      actions={can("library.create") && (
        <div className="flex gap-2">
          <button onClick={() => setImporting(true)} className={secondaryButton}>Import</button>
          <button onClick={() => setAdding(true)} className={primaryButton}>Add Book</button>
        </div>
      )}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search books" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Title, author, ISBN, keyword or accession no." className={`${filterClass} min-w-[18rem]`} />
        <select aria-label="Category" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })} className={filterClass}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c.category} value={c.category}>{c.category} ({c.titles})</option>)}
        </select>
        <select aria-label="Type of book" value={filters.bookType} onChange={(e) => setFilters({ ...filters, bookType: e.target.value })} className={filterClass}>
          <option value="">Every type</option>
          {BOOK_TYPES.map((type) => <option key={type} value={type}>{label(type)}</option>)}
        </select>
        <select aria-label="Availability" value={filters.availability} onChange={(e) => setFilters({ ...filters, availability: e.target.value })} className={filterClass}>
          <option value="">Any availability</option><option value="AVAILABLE">On the shelf now</option><option value="OUT">None on the shelf</option>
        </select>
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Title", "Author", "Type", "ISBN", "Where it is kept", "Copies", "On shelf", "On loan", "Waiting", ""]} isLoading={isLoading} hasRows={rows.length > 0}
          emptyMessage={filters.search ? "No books match." : "No books yet."}>
          {rows.map((book) => (
            <tr key={book.id} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium text-slate-800">
                <Link href={`/admin/library/books/${book.id}`} className="hover:text-blue-700">{book.title}</Link>
                {(book.edition || book.category) && <span className="block text-xs text-slate-500">{[book.edition, book.category].filter(Boolean).join(" · ")}</span>}
              </td>
              <td className="px-4 py-3">{book.author || "—"}</td>
              <td className="px-4 py-3">{label(book.bookType)}</td>
              <td className="px-4 py-3 font-mono text-xs">{book.isbn || "—"}</td>
              <td className="px-4 py-3">{placeOf(book) || "—"}{book.callNumber && <span className="block text-xs text-slate-500">Call no. {book.callNumber}</span>}</td>
              <td className="px-4 py-3">{book.totalCopies}</td>
              <td className={`px-4 py-3 font-medium ${book.available > 0 ? "text-green-700" : "text-red-600"}`}>{book.available}</td>
              <td className="px-4 py-3">{book.onLoan}</td>
              <td className="px-4 py-3">{book.waiting || "—"}</td>
              <td className="px-4 py-3"><Link href={`/admin/library/books/${book.id}`} className={linkButton} aria-label={`Open ${book.title}`}>Open</Link></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {adding && <BookForm categories={categories} places={places} onClose={() => setAdding(false)} onSaved={(book, pictures, failed) => {
        setAdding(false);
        setNotice(`"${book.title}" added with ${book.totalCopies} copies${pictures ? ` and ${pictures} picture${pictures === 1 ? "" : "s"}` : ""}.${failed ? ` ${failed} picture${failed === 1 ? "" : "s"} could not be uploaded; add them from the book's page.` : ""}`);
        reload();
      }} />}
      {importing && (
        <ImportForm onClose={() => setImporting(false)} onDone={(result) => {
          setImporting(false);
          setNotice(`Imported ${result.created} new titles and ${result.copiesAdded} more copies.${result.failed.length ? ` ${result.failed.length} rows were skipped: ${result.failed.slice(0, 5).map((f) => `row ${f.row} (${f.reason})`).join("; ")}.` : ""}`);
          reload();
        }} />
      )}
    </SystemShell>
  );
}
