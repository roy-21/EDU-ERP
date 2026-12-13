"use client";

import { useCallback, useState } from "react";
import { research } from "@/lib/researchApi";
import { structureApi } from "@/lib/academicsApi";
import { label } from "@/components/erp/QuickForm";
import { DataTable, ErrorBanner, NoAccess, SystemShell, filterClass, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// For people who manage research access (research.manage_access): who may post and read research
// papers, given to one person or a whole section at once (as permission overrides, the same ones
// the users page shows), and blocks: out of the whole module, out of posting, or out of reading.
const SCOPES = [["ALL", "Whole module"], ["POST", "Posting"], ["READ", "Reading"]];

export default function ResearchAccessPage() {
  const { data: me, isLoading: meLoading } = useData(research.me);
  const [filters, setFilters] = useState({ search: "", kind: "" });
  const load = useCallback(() => research.people(filters), [filters]);
  const { data, error, isLoading, reload } = useData(load);
  const sectionsLoad = useCallback(() => structureApi.list("sections").catch(() => []), []);
  const { data: sections } = useData(sectionsLoad);
  const [section, setSection] = useState("");
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (!meLoading && me && !me.canManageAccess) return <NoAccess message="Only people who manage research access can open this page." />;
  const people = data || [];

  const act = async (work, message) => {
    setActionError("");
    try {
      const result = await work();
      setNotice(typeof message === "function" ? message(result) : message);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const block = (person, scope) => {
    const reason = window.prompt(`Why block ${person.name} from ${scope === "ALL" ? "the research module" : scope === "POST" ? "posting papers" : "reading papers"}? They see this.`);
    if (reason?.trim()) act(() => research.blockPerson(person.userId, scope, reason.trim()), `${person.name} is blocked.`);
  };
  const toggle = (person, key, value) => act(() => research.setRights({ userIds: [person.userId], [key]: value }), `${person.name} ${value ? "may" : "may not"} ${key} now.`);

  return (
    <SystemShell title="Research Access" subtitle="Who may post and read research papers, and who is blocked. People who run the module cannot be blocked."
      crumbs={[{ href: "/admin/research", label: "Research Papers" }]}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {(sections || []).length > 0 && (
        <section className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <label className="font-medium text-slate-700">A whole section&apos;s students
            <select aria-label="Section" value={section} onChange={(e) => setSection(e.target.value)} className={`${filterClass} mt-1 block`}>
              <option value="">Choose a section</option>
              {sections.map((s) => <option key={s.id} value={s.id}>{s.label} — {s.students} students</option>)}
            </select>
          </label>
          <button disabled={!section} onClick={() => act(() => research.setRights({ sectionId: section, read: true, post: true }), (r) => `${r.changed} students may now post and read.`)} className={primaryButton}>May post and read</button>
          <button disabled={!section} onClick={() => act(() => research.setRights({ sectionId: section, read: true }), (r) => `${r.changed} students may now read.`)} className={secondaryButton}>May read</button>
          <button disabled={!section} onClick={() => act(() => research.setRights({ sectionId: section, read: false, post: false }), (r) => `${r.changed} students no longer have access.`)} className={secondaryButton}>Take access away</button>
          <p className="w-full text-xs text-slate-500">Only students who have a portal account are changed.</p>
        </section>
      )}
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search people" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Name, username or ID" className={`${filterClass} min-w-[16rem]`} />
        <select aria-label="Who" value={filters.kind} onChange={(e) => setFilters({ ...filters, kind: e.target.value })} className={filterClass}>
          <option value="">Everyone</option><option value="STUDENT">Students</option><option value="STAFF">Staff and teachers</option>
        </select>
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Person", "Papers", "May read", "May post", "Blocked from", "Block"]} isLoading={isLoading} hasRows={people.length > 0} emptyMessage="No one matches.">
          {people.map((person) => (
            <tr key={person.userId} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3 font-medium text-slate-800">{person.name}<span className="block text-xs font-normal text-slate-500">{label(person.kind)} · {person.number || person.username}{person.runsModule ? " · runs the module" : ""}</span></td>
              <td className="px-4 py-3 tabular-nums">{person.papers}</td>
              <td className="px-4 py-3"><input type="checkbox" checked={person.mayRead} onChange={(e) => toggle(person, "read", e.target.checked)} aria-label={`${person.name} may read`} /></td>
              <td className="px-4 py-3"><input type="checkbox" checked={person.mayPost} onChange={(e) => toggle(person, "post", e.target.checked)} aria-label={`${person.name} may post`} /></td>
              <td className="px-4 py-3">
                {person.blocks.length === 0 ? <span className="text-slate-500">—</span> : (
                  <ul className="space-y-1">
                    {person.blocks.map((b) => (
                      <li key={b.scope} className="text-red-700">{SCOPES.find(([k]) => k === b.scope)[1]}: {b.reason}
                        <button onClick={() => act(() => research.unblockPerson(person.userId, b.scope), `Lifted the block on ${person.name}.`)} className={`${linkButton} ml-2`}>Lift</button></li>
                    ))}
                  </ul>
                )}
              </td>
              <td className="px-4 py-3">
                {person.runsModule ? <span className="text-xs text-slate-500">Cannot be blocked</span> : (
                  <div className="flex flex-wrap gap-2">
                    {SCOPES.filter(([scope]) => !person.blocks.some((b) => b.scope === scope)).map(([scope, name]) => (
                      <button key={scope} onClick={() => block(person, scope)} className="text-xs font-medium text-red-600 hover:text-red-800" aria-label={`Block ${person.name} from ${name}`}>{name}</button>
                    ))}
                  </div>
                )}
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
    </SystemShell>
  );
}
