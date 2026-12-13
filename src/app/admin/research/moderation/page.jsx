"use client";

import { useCallback, useState } from "react";
import { research } from "@/lib/researchApi";
import { label } from "@/components/erp/QuickForm";
import { DataTable, ErrorBanner, NoAccess, SystemShell, filterClass, friendlyError, linkButton, useData } from "@/components/erp/ui";

// For people who run the research module (research.manage_papers): every posted paper, with hiding
// (the author sees the reason; readers and the public lose it) and deleting (for good, with a
// reason kept in the audit log).
export default function ResearchModerationPage() {
  const { data: me, isLoading: meLoading } = useData(research.me);
  const [filters, setFilters] = useState({ status: "", search: "" });
  const load = useCallback(() => research.papers(filters), [filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  if (!meLoading && me && !me.canManagePapers) return <NoAccess message="Only people who run the research module can open this page." />;
  const rows = (data || []).filter((paper) => paper.status === "POSTED");

  const act = async (work, message) => {
    setActionError("");
    try {
      await work();
      setNotice(message);
      reload();
    } catch (err) {
      setActionError(friendlyError(err));
    }
  };
  const hide = (paper) => {
    const reason = window.prompt(`Why hide "${paper.title}"? ${paper.authorName} sees this.`);
    if (reason?.trim()) act(() => research.block(paper.id, reason.trim()), `"${paper.title}" is hidden.`);
  };
  const remove = (paper) => {
    const reason = window.prompt(`Why delete "${paper.title}" by ${paper.authorName}? It is gone for good; the reason is kept in the audit log.`);
    if (reason?.trim()) act(() => research.remove(paper.id, reason.trim()), `"${paper.title}" is deleted.`);
  };

  return (
    <SystemShell title="Research Moderation" subtitle="Hide papers that should not be read, or delete them. Every action is in the audit log."
      crumbs={[{ href: "/admin/research", label: "Research Papers" }]}>
      <ErrorBanner message={error || actionError} onDismiss={actionError ? () => setActionError("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      <div className="flex flex-wrap gap-3">
        <input aria-label="Search papers" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} placeholder="Title, author or keyword" className={`${filterClass} min-w-[16rem]`} />
        <select aria-label="Which papers" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className={filterClass}>
          <option value="">All posted papers</option><option value="BLOCKED">Hidden</option><option value="PUBLIC">Public</option>
        </select>
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Paper", "Author", "Posted", "Public", "Reads", "State", ""]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage="No papers.">
          {rows.map((paper) => (
            <tr key={paper.id} className="border-b border-slate-100">
              <td className="px-4 py-3 font-medium text-slate-800">{paper.title}<span className="block text-xs font-normal text-slate-500">{label(paper.paperType)}{paper.field ? ` · ${paper.field}` : ""}</span></td>
              <td className="px-4 py-3">{paper.authorName}<span className="block text-xs text-slate-500">{label(paper.authorKind)}</span></td>
              <td className="px-4 py-3">{paper.postedAt ? new Date(paper.postedAt).toLocaleDateString("en-GB") : "—"}</td>
              <td className="px-4 py-3">{paper.visibility === "PUBLIC" ? "Yes" : "No"}</td>
              <td className="px-4 py-3 tabular-nums">{paper.views + paper.publicViews}</td>
              <td className="px-4 py-3">{paper.blocked ? <span className="text-red-700">Hidden: {paper.blockReason}</span> : "Shown"}</td>
              <td className="px-4 py-3">
                <div className="flex flex-wrap gap-3">
                  {paper.blocked
                    ? <button onClick={() => act(() => research.unblock(paper.id), `"${paper.title}" is shown again.`)} className={linkButton}>Show again</button>
                    : <button onClick={() => hide(paper)} className={linkButton} aria-label={`Hide ${paper.title}`}>Hide</button>}
                  <button onClick={() => remove(paper)} className="font-medium text-red-600 hover:text-red-800" aria-label={`Delete ${paper.title}`}>Delete</button>
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
      </section>
    </SystemShell>
  );
}
