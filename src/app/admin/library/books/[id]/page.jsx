"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { BOOK_TYPES, IMAGE_KINDS, MAX_BOOK_IMAGES, lib, openBlob, placeOf } from "@/lib/libraryApi";
import { BookGallery, ImagePicker, uploadPicked } from "@/components/erp/BookImages";
import { useMe } from "@/lib/useMe";
import { BookEngagement } from "@/components/erp/BookEngagement";
import QuickForm, { label } from "@/components/erp/QuickForm";
import { DataTable, ErrorBanner, NoAccess, SystemShell, dangerButton, friendlyError, linkButton, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// One title: its details, every copy (accession number, status, RFID tag, condition, who has it),
// the reservation queue, recent loans, and what its readers also borrowed.
const COPY_STYLE = { AVAILABLE: "bg-green-100 text-green-800", ON_LOAN: "bg-blue-100 text-blue-800", ON_HOLD: "bg-purple-100 text-purple-800",
  MISSING: "bg-amber-100 text-amber-900", DAMAGED: "bg-amber-100 text-amber-900", LOST: "bg-red-100 text-red-800", WITHDRAWN: "bg-slate-200 text-slate-700" };

const EDIT_FIELDS = [
  { name: "title", label: "Title *", wide: true }, { name: "author", label: "Author" }, { name: "isbn", label: "ISBN" }, { name: "publisher", label: "Publisher" },
  { name: "edition", label: "Edition" }, { name: "publishedYear", label: "Year", type: "number", optional: true },
  { name: "bookType", label: "Type of book", type: "select", noBlank: true, options: BOOK_TYPES.map((type) => [type, label(type)]) }, { name: "category", label: "Category / subject" },
  { name: "callNumber", label: "Call number" }, { name: "room", label: "Room / section" }, { name: "shelf", label: "Shelf no." }, { name: "locker", label: "Locker / rack no." },
  { name: "language", label: "Language" },
  { name: "pages", label: "Pages", type: "number", optional: true }, { name: "price", label: "Price per copy (৳)", type: "number", step: "0.01", optional: true },
  { name: "keywords", label: "Keywords", wide: true }, { name: "summary", label: "Summary", type: "textarea" },
];

export default function BookPage() {
  const { id } = useParams();
  const router = useRouter();
  const { can, isReady } = useMe();
  const load = useCallback(() => lib.book(id), [id]);
  const { data: book, error, isLoading, reload } = useData(load);
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [picked, setPicked] = useState([]);
  const [uploading, setUploading] = useState(false);

  if (isReady && !can("library.read")) return <NoAccess />;

  const uploadPictures = async () => {
    setUploading(true);
    setActionError("");
    const failed = await uploadPicked((file, kind) => lib.uploadBookImage(book?.id, file, kind), picked);
    setUploading(false);
    setPicked([]);
    if (failed) setActionError(`${failed} picture${failed === 1 ? "" : "s"} could not be uploaded (a book holds at most ${MAX_BOOK_IMAGES}).`);
    else setNotice("Pictures added.");
    reload();
  };

  const act = async (work, message) => {
    setActionError("");
    try {
      await work();
      if (message) setNotice(message);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  const remove = async () => {
    if (!book || !window.confirm(`Delete "${book?.title}" and all its copies?`)) return;
    try {
      await lib.removeBook(book?.id);
      router.push("/admin/library/books");
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  return (
    <SystemShell title={book?.title || "Book"} subtitle={book ? [book.author, book.publisher, book.publishedYear, book.isbn && `ISBN ${book.isbn}`].filter(Boolean).join(" · ") : ""}
      crumbs={[{ href: "/admin/library", label: "Library" }, { href: "/admin/library/books", label: "Catalogue" }]}
      actions={book && (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => act(() => openBlob(lib.labels({ bookId: book?.id }), "labels.pdf"))} className={secondaryButton}>Print QR Labels</button>
          {can("library.update") && <button onClick={() => setForm({ kind: "edit" })} className={secondaryButton}>Edit</button>}
          {can("library.create") && <button onClick={() => setForm({ kind: "copies" })} className={primaryButton}>Add Copies</button>}
        </div>
      )}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {isLoading && <p className="text-sm text-slate-600">Loading...</p>}
      {book && (
        <>
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4 lg:grid-cols-6">
            {[["Copies held", book.totalCopies], ["On the shelf", book.available], ["On loan", book.onLoan], ["Waiting", book.waiting],
              ["Type", label(book.bookType)], ["Category", book.category || "—"]].map(([k, v]) => (
              <div key={k} className="rounded-xl border border-slate-200 bg-white p-3"><p className="text-slate-500">{k}</p><p className="mt-1 text-lg font-semibold text-slate-800">{v}</p></div>
            ))}
          </div>
          <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">
            <span className="font-semibold text-slate-800">Where it is kept: </span>{placeOf(book) || "not recorded — add the room, shelf and locker with Edit"}
            {book.callNumber && <span className="text-slate-500"> · call no. {book.callNumber}</span>}
          </p>

          <section className="space-y-2">
            <h2 className="font-bold text-slate-800">Pictures ({book.images.length} of {MAX_BOOK_IMAGES})</h2>
            {book.images.length === 0 && <p className="text-sm text-slate-500">No pictures yet. Add the cover and the contents (index) pages so readers know the book.</p>}
            <BookGallery images={book.images} title={book.title} pathOf={(image) => lib.engagement.bookImage(book.id, image.id)}
              actions={can("library.update") ? (image) => (
                <div className="flex flex-wrap gap-2 text-xs">
                  <select aria-label="Picture shows" value={image.kind} onChange={(e) => act(() => lib.updateBookImage(book?.id, image.id, { kind: e.target.value }), "Saved.")}
                    className="rounded border border-slate-300 px-1 py-0.5">
                    {IMAGE_KINDS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                  </select>
                  <button onClick={() => window.confirm("Delete this picture?") && act(() => lib.removeBookImage(book?.id, image.id), "Picture deleted.")}
                    className="font-medium text-red-600 hover:text-red-800">Delete</button>
                </div>
              ) : undefined} />
            {can("library.create", "library.update") && book.images.length < MAX_BOOK_IMAGES && (
              <div className="space-y-2 rounded-xl border border-dashed border-slate-300 bg-white p-3">
                <ImagePicker value={picked} onChange={setPicked} room={MAX_BOOK_IMAGES - book.images.length} firstKind={book.images.some((i) => i.kind === "COVER") ? "CONTENTS" : "COVER"} />
                {picked.length > 0 && <button onClick={uploadPictures} disabled={uploading} className={primaryButton}>{uploading ? "Uploading..." : `Upload ${picked.length} picture${picked.length === 1 ? "" : "s"}`}</button>}
              </div>
            )}
          </section>

          {book.summary && <p className="whitespace-pre-line rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700">{book.summary}</p>}

          <section className="space-y-2">
            <h2 className="font-bold text-slate-800">Copies</h2>
            <div className="rounded-xl border border-slate-200 bg-white">
              <DataTable columns={["Accession no.", "Status", "RFID tag", "Condition", "Price", "Acquired", "With / due", ""]} hasRows={book.copies.length > 0} emptyMessage="No copies.">
                {book.copies.map((copy) => (
                  <tr key={copy.id} className="border-b border-slate-100">
                    <td className="px-4 py-3 font-mono font-medium">{copy.accessionNo}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${COPY_STYLE[copy.status]}`}>{label(copy.status)}</span></td>
                    <td className="px-4 py-3 font-mono text-xs">{copy.rfidTag || "—"}</td>
                    <td className="px-4 py-3">{copy.conditionNote || "—"}</td>
                    <td className="px-4 py-3">{copy.price === null ? "—" : money(copy.price)}</td>
                    <td className="px-4 py-3">{copy.acquiredOn || "—"}<span className="block text-xs text-slate-500">{label(copy.source)}</span></td>
                    <td className="px-4 py-3">{copy.borrowerName ? <>{copy.borrowerName}<span className="block text-xs text-slate-500">due {copy.dueOn}</span></> : "—"}</td>
                    <td className="px-4 py-3">
                      <div className="flex gap-3">
                        <button onClick={() => act(() => openBlob(lib.labels({ copyIds: copy.id }), "label.pdf"))} className={linkButton}>Label</button>
                        {can("library.update") && <button onClick={() => setForm({ kind: "copy", copy })} className={linkButton} aria-label={`Edit copy ${copy.accessionNo}`}>Edit</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </DataTable>
            </div>
          </section>

          {book.holds.length > 0 && (
            <section className="space-y-2">
              <h2 className="font-bold text-slate-800">Reservation queue</h2>
              <ol className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
                {book.holds.map((hold) => (
                  <li key={hold.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                    <span>{hold.status === "READY" ? `Ready: ${hold.accessionNo} kept until ${hold.readyUntil}` : `#${hold.position} waiting`} — {hold.borrowerName} ({hold.borrowerNo})</span>
                    {can("library.create", "library.update") && <button onClick={() => act(() => lib.cancelHold(hold.id), "Reservation cancelled.")} className={dangerButton}>Cancel</button>}
                  </li>
                ))}
              </ol>
            </section>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <section className="space-y-2 lg:col-span-2">
              <h2 className="font-bold text-slate-800">Recent loans</h2>
              <div className="rounded-xl border border-slate-200 bg-white">
                <DataTable columns={["Copy", "Borrower", "Issued", "Due", "Returned", "Fine"]} hasRows={book.recentLoans.length > 0} emptyMessage="Never lent." minWidth="min-w-[640px]">
                  {book.recentLoans.map((loan) => (
                    <tr key={loan.id} className="border-b border-slate-100">
                      <td className="px-4 py-2 font-mono text-xs">{loan.accessionNo || "—"}</td>
                      <td className="px-4 py-2">{loan.borrowerName}<span className="block text-xs text-slate-500">{loan.borrowerNo}</span></td>
                      <td className="px-4 py-2">{loan.issuedOn}</td>
                      <td className="px-4 py-2">{loan.dueOn}</td>
                      <td className="px-4 py-2">{loan.returnedOn ? `${loan.returnedOn}${loan.state === "LOST" ? " (lost)" : ""}` : "—"}</td>
                      <td className="px-4 py-2">{loan.fineAmount > 0 ? `${money(loan.fineAmount)} · ${label(loan.fineStatus)}` : "—"}</td>
                    </tr>
                  ))}
                </DataTable>
              </div>
            </section>
            <section className="space-y-2">
              <h2 className="font-bold text-slate-800">Readers also borrowed</h2>
              <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
                {book.alsoBorrowed.length === 0 && <li className="px-4 py-3 text-slate-500">Not enough loans yet.</li>}
                {book.alsoBorrowed.map((other) => (
                  <li key={other.bookId} className="px-4 py-2"><Link href={`/admin/library/books/${other.bookId}`} className={linkButton}>{other.title}</Link>
                    <span className="block text-xs text-slate-500">{other.readers} shared reader{other.readers === 1 ? "" : "s"} · {other.available} on the shelf</span></li>
                ))}
              </ul>
            </section>
          </div>
          <section className="space-y-2">
            <h2 className="font-bold text-slate-800">Readers, ratings and reviews</h2>
            <BookEngagement api={lib.engagement} kind="BOOK" id={book.id} />
          </section>
          {can("library.delete") && book.recentLoans.length === 0 && <button onClick={remove} className={dangerButton}>Delete this title</button>}
        </>
      )}

      {form?.kind === "edit" && (
        <QuickForm title="Edit Book" fields={EDIT_FIELDS} initial={book} onClose={() => setForm(null)}
          onSubmit={async (body) => { await lib.updateBook(book?.id, body); setForm(null); setNotice("Saved."); reload(); }} />
      )}
      {form?.kind === "copies" && (
        <QuickForm title={`Add copies of ${book?.title}`} initial={{ count: 1, price: book?.price ?? "", source: "PURCHASE" }} onClose={() => setForm(null)}
          fields={[
            { name: "count", label: "How many *", type: "number", min: 1 },
            { name: "price", label: "Price per copy (৳)", type: "number", step: "0.01", optional: true },
            { name: "source", label: "Came by", type: "select", noBlank: true, options: [["PURCHASE", "Purchase"], ["DONATION", "Donation"], ["GRANT", "Grant"], ["OTHER", "Other"]] },
            { name: "acquiredOn", label: "Date acquired", type: "date", optional: true },
          ]}
          onSubmit={async (body) => {
            const result = await lib.addCopies(book?.id, body);
            setForm(null);
            setNotice(`Added ${result.accessionNumbers.length} copies: ${result.accessionNumbers.join(", ")}. Print their labels from the copies list.`);
            reload();
          }} />
      )}
      {form?.kind === "copy" && (
        <QuickForm title={`Copy ${form.copy.accessionNo}`} initial={form.copy} onClose={() => setForm(null)}
          fields={[
            { name: "status", label: "Status", type: "select", noBlank: true, disabled: ["ON_LOAN", "ON_HOLD"].includes(form.copy.status),
              options: ["ON_LOAN", "ON_HOLD", "LOST"].includes(form.copy.status) ? [[form.copy.status, label(form.copy.status)], ["AVAILABLE", "Available"], ["DAMAGED", "Damaged"], ["MISSING", "Missing"], ["WITHDRAWN", "Withdrawn"]]
                : [["AVAILABLE", "Available"], ["DAMAGED", "Damaged"], ["MISSING", "Missing"], ["WITHDRAWN", "Withdrawn"]],
              hint: ["ON_LOAN", "ON_HOLD"].includes(form.copy.status) ? "Take it back or cancel the reservation first." : "" },
            { name: "rfidTag", label: "RFID tag", hint: "Click here and read the tag with the RFID reader." },
            { name: "conditionNote", label: "Condition", wide: true },
            { name: "price", label: "Price (৳)", type: "number", step: "0.01", optional: true },
          ]}
          onSubmit={async (body) => {
            if (["ON_LOAN", "ON_HOLD"].includes(form.copy.status)) delete body.status;
            await lib.updateCopy(form.copy.id, body);
            setForm(null);
            setNotice("Copy saved.");
            reload();
          }} />
      )}
    </SystemShell>
  );
}
