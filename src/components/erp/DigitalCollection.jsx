"use client";

import { useCallback, useState } from "react";
import { ITEM_TYPES, lib, oaiUrl } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import QuickForm, { label } from "./QuickForm";
import { DigitalItemForm, DigitalList } from "./LibraryViews";
import { ErrorBanner, NoAccess, SystemShell, filterClass, friendlyError, primaryButton, useData } from "./ui";

// The e-book shelf or the repository, for staff. Staff with the digital-library permission upload
// and publish, and review what others submit; anyone who can view the library reads, borrows
// licensed e-books, and may submit to the repository.
const TEXT = {
  EBOOK: { title: "E-books", subtitle: "Upload e-books and lend them online. A licensed e-book is lent to one reader per licensed copy at a time.", add: "Upload E-book" },
  REPOSITORY: { title: "Digital Repository", subtitle: "Theses, papers, question papers and syllabi. Submissions are reviewed before they are published; open-access items are public and harvestable.", add: "Submit an Item" },
};

export default function DigitalCollection({ collection }) {
  const { can, isReady } = useMe();
  const manager = can("library.manage_digital");
  const [filters, setFilters] = useState({ search: "", type: "", status: "", mine: "" });
  const load = useCallback(() => Promise.all([lib.digital({ collection, ...filters }), lib.publicInfo()]), [collection, filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [form, setForm] = useState(null);
  const [reviewing, setReviewing] = useState(null);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (isReady && !can("library.read")) return <NoAccess />;
  const [items = [], info] = data || [];
  const code = info?.code;
  const text = TEXT[collection];
  const waiting = items.filter((item) => item.status === "SUBMITTED").length;

  const review = async (item, decision) => {
    if (decision === "REJECT") return setReviewing(item);
    if (decision === "WITHDRAW" && !window.confirm(`Withdraw "${item.title}"? Readers will no longer see it.`)) return;
    setActionError("");
    try {
      await lib.reviewDigital(item.id, decision);
      setNotice(decision === "PUBLISH" ? `"${item.title}" is published.` : `"${item.title}" is withdrawn.`);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const remove = async (item) => {
    if (!window.confirm(`Delete "${item.title}" and its file?`)) return;
    try {
      await lib.removeDigital(item.id);
      setNotice("Deleted.");
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };

  return (
    <SystemShell title={text.title} subtitle={text.subtitle} crumbs={[{ href: "/admin/library", label: "Library" }]}
      actions={(collection === "REPOSITORY" || manager) && <button onClick={() => setForm({})} className={primaryButton}>{text.add}</button>}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {manager && waiting > 0 && !filters.status && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{waiting} submission{waiting === 1 ? " is" : "s are"} waiting for review.</p>}
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Words in the title, authors, keywords or abstract" className={`${filterClass} min-w-[18rem]`} />
        <select aria-label="Type" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })} className={filterClass}>
          <option value="">All types</option>
          {ITEM_TYPES[collection].map((type) => <option key={type} value={type}>{label(type)}</option>)}
        </select>
        {manager ? (
          <select aria-label="Status" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={filterClass}>
            <option value="">Every status</option><option value="SUBMITTED">Waiting for review</option><option value="PUBLISHED">Published</option><option value="REJECTED">Sent back</option><option value="WITHDRAWN">Withdrawn</option>
          </select>
        ) : (
          <select aria-label="Whose" value={filters.mine} onChange={(e) => setFilters({ ...filters, mine: e.target.value })} className={filterClass}>
            <option value="">Everything I can read</option><option value="1">My submissions</option>
          </select>
        )}
      </div>
      {collection === "REPOSITORY" && code && (
        <p className="text-xs text-slate-500">Open-access items are on the public page <a className="text-blue-700 underline" href={`/repository/${encodeURIComponent(code)}`} target="_blank" rel="noreferrer">/repository/{code}</a> and
          harvestable over OAI-PMH at <span className="break-all font-mono">{oaiUrl(code)}</span>.</p>
      )}
      {isLoading ? <p className="text-sm text-slate-600">Loading...</p> : (
        <DigitalList items={items} api={lib} onChange={reload} canManage={manager} setError={setActionError} showStatus={manager}
          onReview={manager ? review : undefined}
          onEdit={manager || filters.mine === "1" ? (item) => setForm({ item }) : undefined}
          onDelete={manager || filters.mine === "1" ? remove : undefined} />
      )}
      {form && (
        <DigitalItemForm collection={collection} item={form.item} upload={lib.upload} canManage={manager} onClose={() => setForm(null)}
          onSubmit={async (body) => {
            const saved = form.item ? await lib.updateDigital(form.item.id, body) : await lib.createDigital(body);
            setForm(null);
            setNotice(saved.status === "PUBLISHED" ? `"${saved.title}" is published.` : `"${saved.title}" is submitted. The library will review it.`);
            reload();
          }} />
      )}
      {reviewing && (
        <QuickForm title={`Send back "${reviewing.title}"`} submitLabel="Send Back" onClose={() => setReviewing(null)}
          fields={[{ name: "note", label: "What needs fixing *", type: "textarea", rows: 3 }]}
          onSubmit={async (body) => { await lib.reviewDigital(reviewing.id, "REJECT", body.note); setReviewing(null); setNotice("Sent back to the submitter with your note."); reload(); }} />
      )}
    </SystemShell>
  );
}
