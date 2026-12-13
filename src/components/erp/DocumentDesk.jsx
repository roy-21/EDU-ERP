"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { documentApi } from "@/lib/certificateApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, ViewModal, dangerButton, filterClass, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// Module 22. One desk for every kind of document; each page shows its own part of it.

const KINDS = { STUDENT: "Student", TEACHER: "Teacher", DEPARTMENT: "Department", OFFICE: "Office" };
const PAGES = [
  ["/admin/document", "All"], ["/admin/document/student-documents", "Students"], ["/admin/document/teacher-documents", "Teachers"], ["/admin/document/department-files", "Departments and office"],
  ["/admin/document/digital-archive", "Archive"],
];
const CATEGORIES = { STUDENT: ["Marksheet", "Certificate", "Birth certificate", "Photo", "Medical", "Agreement"], TEACHER: ["Appointment letter", "Academic certificate", "Training", "Contract", "Evaluation"], DEPARTMENT: ["Policy", "Meeting minutes", "Syllabus", "Report", "Form"], OFFICE: ["Notice", "Licence", "Agreement", "Report", "Policy"] };
const size = (bytes) => (bytes > 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.docx,.xlsx,.pptx";
const soon = (value) => value && Date.parse(value) < Date.now() + 30 * 86400000;

function OwnerPicker({ kind, owner, onPick }) {
  const [search, setSearch] = useState("");
  const [found, setFound] = useState(null);
  const find = async () => setFound(await documentApi.owners(kind, search.trim()).catch(() => []));
  if (kind === "OFFICE") return null;
  return (
    <div className="space-y-2 sm:col-span-2">
      <p className="text-sm font-medium text-slate-700">{owner ? `Belongs to ${owner.name} (${owner.no})` : `Whose document is it? *`}</p>
      <div className="flex gap-2">
        <input aria-label={`Find a ${KINDS[kind].toLowerCase()}`} placeholder="Name or number" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); find(); } }} className={inputClass} />
        <button type="button" onClick={find} className={secondaryButton}>Find</button>
      </div>
      {found && <ul className="max-h-40 overflow-y-auto rounded-lg border border-slate-200">{found.length === 0 && <li className="p-2 text-sm text-slate-500">Nobody found.</li>}{found.map((item) => <li key={item.id}><button type="button" onClick={() => { onPick(item); setFound(null); }} className="w-full px-3 py-2 text-left text-sm hover:bg-blue-50">{item.name} <span className="text-slate-500">{item.no}</span></button></li>)}</ul>}
    </div>
  );
}

function Details({ kind, form, set }) {
  return (
    <>
      <label className="text-sm font-medium text-slate-700">Title *<input id="doc-title" value={form.title} maxLength={200} onChange={(e) => set("title", e.target.value)} className={`${inputClass} mt-1`} /></label>
      <label className="text-sm font-medium text-slate-700">Kind<input id="doc-category" list="doc-kinds" value={form.category} maxLength={60} onChange={(e) => set("category", e.target.value)} className={`${inputClass} mt-1`} /><datalist id="doc-kinds">{CATEGORIES[kind].map((item) => <option key={item} value={item} />)}</datalist></label>
      <label className="text-sm font-medium text-slate-700">Valid until (if it expires)<input type="date" value={form.expiresOn || ""} onChange={(e) => set("expiresOn", e.target.value)} className={`${inputClass} mt-1`} /></label>
      <label className="text-sm font-medium text-slate-700">Note<input value={form.note} maxLength={1000} onChange={(e) => set("note", e.target.value)} className={`${inputClass} mt-1`} /></label>
      {["STUDENT", "TEACHER"].includes(kind) && <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input id="doc-shared" type="checkbox" checked={form.isShared} onChange={(e) => set("isShared", e.target.checked)} /> The {KINDS[kind].toLowerCase()} may see it{kind === "STUDENT" ? " in the portal, and so may their guardian" : ""}</label>}
    </>
  );
}

function Upload({ kinds, onClose, onSaved }) {
  const [kind, setKind] = useState(kinds[0]);
  const [owner, setOwner] = useState(null);
  const [file, setFile] = useState(null);
  const [form, setForm] = useState({ title: "", category: "", note: "", expiresOn: "", isShared: false });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setProblem("");
    try {
      await documentApi.create({ ownerKind: kind, ownerId: owner?.id, ...form }, file);
      onSaved("Saved.");
    } catch (err) {
      setProblem(friendlyError(err));
      setBusy(false);
    }
  };
  return (
    <ViewModal title="Add a document" onClose={onClose} actions={<button disabled={busy || !file || !form.title.trim() || (kind !== "OFFICE" && !owner)} onClick={save} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Uploading…" : "Save"}</button>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><ErrorBanner message={problem} onDismiss={() => setProblem("")} /></div>
        {kinds.length > 1 && <label className="text-sm font-medium text-slate-700 sm:col-span-2">It belongs to a<select aria-label="Kind of owner" value={kind} onChange={(e) => { setKind(e.target.value); setOwner(null); }} className={`${inputClass} mt-1`}>{kinds.map((item) => <option key={item} value={item}>{KINDS[item]}</option>)}</select></label>}
        <OwnerPicker key={kind} kind={kind} owner={owner} onPick={setOwner} />
        <label className="text-sm font-medium text-slate-700 sm:col-span-2">File * (PDF, picture, Word, Excel or PowerPoint, up to 20 MB)<input id="doc-file" type="file" accept={ACCEPT} onChange={(e) => { const next = e.target.files?.[0] || null; setFile(next); if (next && !form.title) setForm({ ...form, title: next.name.replace(/\.[^.]+$/, "") }); }} className="mt-1 block text-sm font-normal" /></label>
        <Details kind={kind} form={form} set={(key, value) => setForm((previous) => ({ ...previous, [key]: value }))} />
      </div>
    </ViewModal>
  );
}

function Document({ id, onClose, onChanged }) {
  const load = useCallback(() => documentApi.get(id), [id]);
  const { data, error, reload } = useData(load);
  return (
    <ViewModal title={data ? data.title : "Document"} onClose={onClose} wide>
      <ErrorBanner message={error} />
      {data && <DocumentBody key={data.version} data={data} onGone={() => { onChanged(); onClose(); }} onChanged={() => { reload(); onChanged(); }} />}
    </ViewModal>
  );
}

function DocumentBody({ data, onChanged, onGone }) {
  const { can } = useMe();
  const [form, setForm] = useState({ title: data.title, category: data.category, note: data.note, expiresOn: data.expiresOn || "", isShared: data.isShared });
  const [note, setNote] = useState("");
  const [file, setFile] = useState(null);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const mayChange = can("document.update");
  const run = async (work, text, after = onChanged) => {
    setBusy(true);
    setProblem("");
    setDone("");
    try {
      await work();
      setDone(text);
      after();
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const archive = () => {
    const reason = window.prompt(`Why does ${data.title} go to the archive?`);
    if (reason?.trim()) run(() => documentApi.archive(data.id, { reason }), "", onGone);
  };
  return (
    <div className="space-y-5">
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      {done && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{done}</p>}
      <p className="text-sm text-slate-700">{KINDS[data.ownerKind]}: <strong>{data.ownerName}</strong>{data.ownerNo ? ` (${data.ownerNo})` : ""} · {data.fileName}, {size(data.sizeBytes)}</p>
      {data.archivedAt && <p className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">In the archive since {formatDateTime(data.archivedAt)}: {data.archiveReason}</p>}
      <div className="flex flex-wrap gap-2">
        <button onClick={() => run(() => documentApi.open(data.id, undefined, data.fileName), "", () => {})} className={primaryButton}>Open</button>
        <button onClick={() => run(() => documentApi.save(data.id, undefined, data.fileName), "", () => {})} className={secondaryButton}>Download</button>
        {mayChange && !data.archivedAt && <button onClick={archive} className={secondaryButton}>Archive</button>}
        {mayChange && data.archivedAt && <button onClick={() => run(() => documentApi.archive(data.id, { archived: false }), "", onGone)} className={secondaryButton}>Bring back</button>}
        {data.archivedAt && can("document.delete") && <button onClick={() => window.confirm(`Delete ${data.title} and its ${data.versions.length} version(s) for good?`) && run(() => documentApi.remove(data.id), "", onGone)} className={`px-3 text-sm ${dangerButton}`}>Delete for good</button>}
      </div>
      {mayChange && !data.archivedAt && (
        <section className="space-y-3 rounded-lg border border-slate-200 p-3">
          <h3 className="font-semibold text-slate-800">Details</h3>
          <div className="grid gap-3 sm:grid-cols-2"><Details kind={data.ownerKind} form={form} set={(key, value) => setForm((previous) => ({ ...previous, [key]: value }))} /></div>
          <button disabled={busy || !form.title.trim()} onClick={() => run(() => documentApi.update(data.id, form), "Details saved.")} className={`${secondaryButton} disabled:opacity-50`}>Save details</button>
        </section>
      )}
      <section className="space-y-3 rounded-lg border border-slate-200 p-3">
        <h3 className="font-semibold text-slate-800">Versions</h3>
        {mayChange && !data.archivedAt && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm text-slate-700">New file<input id="doc-new-version" type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] || null)} className="mt-1 block text-sm" /></label>
            <label className="min-w-0 flex-1 text-sm text-slate-700">What changed<input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className={`${inputClass} mt-1`} /></label>
            <button disabled={busy || !file} onClick={() => run(() => documentApi.addVersion(data.id, file, note), "New version saved.")} className={`${secondaryButton} disabled:opacity-50`}>Add version</button>
          </div>
        )}
        <ul className="divide-y divide-slate-100">
          {data.versions.map((item) => (
            <li key={item.version} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0"><p className="text-slate-800"><strong>Version {item.version}</strong>{item.version === data.version ? " (now)" : ""}: {item.fileName}, {size(item.sizeBytes)}</p><p className="text-xs text-slate-500">{formatDateTime(item.at)}, {item.uploadedBy}{item.note ? `: ${item.note}` : ""}</p></div>
              <span className="flex gap-3">
                <button onClick={() => run(() => documentApi.open(data.id, item.version, item.fileName), "", () => {})} aria-label={`Open version ${item.version}`} className={linkButton}>Open</button>
                {mayChange && !data.archivedAt && item.version !== data.version && <button disabled={busy} onClick={() => run(() => documentApi.restore(data.id, item.version), `Version ${item.version} is the current one again.`)} aria-label={`Use version ${item.version} again`} className={linkButton}>Use again</button>}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// kinds: what this page shows. archived: the archive.
export default function DocumentDesk({ title, subtitle, kinds, archived = false, showStats = false, path }) {
  const { can, isReady, me } = useMe();
  const [kind, setKind] = useState(kinds.length === 1 ? kinds[0] : "");
  const [filters, setFilters] = useState({ search: "", category: "", expiring: "" });
  const key = JSON.stringify({ ...filters, ownerKind: kind, archived: archived ? "1" : "" });
  const load = useCallback(() => documentApi.list(JSON.parse(key)), [key]);
  const { data, error, isLoading, reload } = useData(load);
  const { data: summary, reload: reloadSummary } = useData(documentApi.summary);
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  const isTeacher = me?.linkedType === "TEACHER" || me?.role === "TEACHER";
  if (isReady && !can("document.read", "document.view_people", "document.create") && !isTeacher) return <NoAccess />;
  const allowed = kinds.filter((item) => (["STUDENT", "TEACHER"].includes(item) ? can("document.view_people") : can("document.read", "document.create")));
  const rows = (data || []).filter((item) => kinds.includes(item.ownerKind));
  const changed = () => { reload(); reloadSummary(); };
  return (
    <SystemShell title={title} subtitle={subtitle} crumbs={path === "/admin/document" ? [] : [{ href: "/admin/document", label: "Documents" }]} actions={!archived && can("document.create") && allowed.length > 0 && <button onClick={() => setModal({ type: "upload" })} className={primaryButton}>Add a document</button>}>
      <nav aria-label="Documents" className="flex flex-wrap gap-2">{PAGES.map(([href, label]) => <Link key={href} href={href} aria-current={href === path ? "page" : undefined} className={`rounded-full border px-3 py-1.5 text-sm ${href === path ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"}`}>{label}</Link>)}</nav>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {showStats && <StatGrid isLoading={!summary} stats={[
        { label: "Students", value: summary?.student }, { label: "Teachers", value: summary?.teacher }, { label: "Departments and office", value: summary ? summary.department + summary.office : 0 },
        { label: "End within 30 days, or over", value: summary?.expiring, color: summary?.expiring ? "text-amber-700" : "text-slate-800" }, { label: "Space used, all versions", value: summary ? size(summary.bytes) : "" },
      ]} />}
      <div className="flex flex-wrap gap-2">
        {kinds.length > 1 && <select aria-label="Belongs to" value={kind} onChange={(e) => setKind(e.target.value)} className={filterClass}><option value="">Everyone&rsquo;s</option>{kinds.map((item) => <option key={item} value={item}>{KINDS[item]}</option>)}</select>}
        <select aria-label="Kind" value={filters.category} onChange={(e) => setFilters({ ...filters, category: e.target.value })} className={filterClass}><option value="">Every kind</option>{(summary?.categories || []).map((item) => <option key={item} value={item}>{item}</option>)}</select>
        <input aria-label="Search" placeholder="Title, file, name or ID" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} className={filterClass} />
        {!archived && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={filters.expiring === "1"} onChange={(e) => setFilters({ ...filters, expiring: e.target.checked ? "1" : "" })} /> Ending soon</label>}
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Document", "Belongs to", "Kind", archived ? "Archived" : "Valid until", "Version", "Changed", "Actions"]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage={archived ? "The archive is empty." : "No documents here yet."} minWidth="min-w-[860px]">
          {rows.map((item) => (
            <tr key={item.id} className="border-b border-slate-100">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.title}</p><p className="text-xs text-slate-500">{item.fileName}, {size(item.sizeBytes)}{item.isShared ? " · shared with them" : ""}</p></td>
              <td className="px-4 py-3 text-slate-700">{item.ownerName}<p className="text-xs text-slate-500">{[KINDS[item.ownerKind], item.ownerNo].filter(Boolean).join(" · ")}</p></td>
              <td className="px-4 py-3 text-slate-600">{item.category || "—"}</td>
              <td className={`px-4 py-3 ${!archived && soon(item.expiresOn) ? "font-medium text-amber-800" : "text-slate-600"}`}>{archived ? <>{formatDateTime(item.archivedAt)}<p className="text-xs text-slate-500">{item.archiveReason}</p></> : item.expiresOn || "—"}</td>
              <td className="px-4 py-3 text-slate-600">{item.version}</td>
              <td className="px-4 py-3 text-slate-600">{formatDateTime(item.updatedAt)}</td>
              <td className="px-4 py-3"><button onClick={() => setModal({ type: "view", id: item.id })} aria-label={`Open ${item.title}`} className={linkButton}>Open</button></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal?.type === "upload" && <Upload kinds={kind && allowed.includes(kind) ? [kind] : allowed} onClose={() => setModal(null)} onSaved={(text) => { setModal(null); setNotice(text); changed(); }} />}
      {modal?.type === "view" && <Document id={modal.id} onClose={() => setModal(null)} onChanged={changed} />}
    </SystemShell>
  );
}
