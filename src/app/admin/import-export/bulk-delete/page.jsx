"use client";

import { useCallback, useState } from "react";
import { structureApi } from "@/lib/academicsApi";
import { hrApi } from "@/lib/operationsApi";
import { useMe } from "@/lib/useMe";
import { BulkResult, PickTable, importCrumbs, useBulk } from "@/components/erp/ImportParts";
import { NoAccess, SystemShell, dangerButton, inputClass, useData } from "@/components/erp/ui";

const own = (kind) => ({ list: () => structureApi.list(kind), remove: (row) => structureApi.remove(kind, row.id) });
const KINDS = {
  courses: { label: "Courses", needs: "institution.delete", ...own("courses"), columns: ["Code", "Title", "Department"], cells: (row) => [row.code, row.title, row.departmentCode] },
  classes: { label: "Classes", needs: "classroom.delete", ...own("classes"), columns: ["Course", "Section", "Session"], cells: (row) => [`${row.courseCode} ${row.courseTitle}`, row.sectionLabel, row.sessionName] },
  sections: { label: "Sections", needs: "institution.delete", ...own("sections"), columns: ["Section", "Students"], cells: (row) => [row.label, row.students] },
  programs: { label: "Programs", needs: "institution.delete", ...own("programs"), columns: ["Code", "Name"], cells: (row) => [row.code, row.name] },
  departments: { label: "Departments", needs: "institution.delete", ...own("departments"), columns: ["Code", "Name"], cells: (row) => [row.code, row.name] },
  staff: { label: "Staff", needs: "hr.delete", list: () => hrApi.employees().then((rows) => rows.filter((row) => row.personType === "STAFF")), remove: (row) => hrApi.removeStaff(row.id), columns: ["Employee number", "Name", "Post"], cells: (row) => [row.employeeNo, row.fullName, row.designation] },
};

export default function BulkDeletePage() {
  const { can, isReady } = useMe();
  const [chosen, setChosen] = useState("");
  const kinds = Object.entries(KINDS).filter(([, kind]) => can(kind.needs));
  const key = chosen || kinds[0]?.[0];
  if (isReady && (!can("import-export.read") || !kinds.length)) return <NoAccess />;
  return (
    <SystemShell title="Delete Many Records" subtitle="Only what nothing uses can be deleted. Students and teachers are never deleted: change their status instead." crumbs={importCrumbs}>
      <label className="block max-w-xs text-sm font-medium text-slate-700">What to delete<select id="bd-kind" value={key || ""} onChange={(e) => setChosen(e.target.value)} className={inputClass}>{kinds.map(([value, kind]) => <option key={value} value={value}>{kind.label}</option>)}</select></label>
      {key && <List key={key} kind={KINDS[key]} />}
    </SystemShell>
  );
}

function List({ kind }) {
  const load = useCallback(() => kind.list(), [kind]);
  const { data, error, isLoading, reload } = useData(load);
  const [picked, setPicked] = useState(() => new Set());
  const [search, setSearch] = useState("");
  const bulk = useBulk();
  const name = (row) => kind.cells(row).slice(0, 2).join(" ");
  const rows = (data || []).filter((row) => kind.cells(row).join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const go = async () => {
    const chosen = rows.filter((row) => picked.has(row.id));
    if (!chosen.length || !window.confirm(`Delete ${chosen.length} ${kind.label.toLowerCase()}? This cannot be undone.`)) return;
    await bulk.run(chosen, name, kind.remove);
    setPicked(new Set());
    reload();
  };
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white py-5">
      <div className="flex flex-wrap items-end gap-3 px-5"><label className="min-w-56 flex-1 text-sm font-medium text-slate-700">Find<input id="bd-find" value={search} onChange={(e) => { setSearch(e.target.value); setPicked(new Set()); }} className={inputClass} /></label><button onClick={go} disabled={!picked.size || bulk.busy} className={dangerButton}>Delete {picked.size || ""}</button></div>
      <div className="px-5"><BulkResult bulk={bulk} word="deleted" /></div>
      <PickTable columns={kind.columns} rows={rows} cells={kind.cells} picked={picked} setPicked={setPicked} label={name} isLoading={isLoading && !data} loadError={error} onRetry={reload} emptyMessage="Nothing here." minWidth="min-w-[560px]" />
    </section>
  );
}
