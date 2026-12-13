"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { guardiansApi } from "@/lib/guardiansApi";
import { useMe } from "@/lib/useMe";
import { ErrorBanner, SystemShell, filterClass, friendlyError, inputClass } from "@/components/erp/ui";

// Which students each guardian account may see in the portal, and what each link allows:
// the primary guardian (one per student), emergency contact, and who may pick the child up.

const CRUMBS = [{ href: "/admin/guardian/profiles", label: "Guardian Management" }];

function Toggle({ label, checked, disabled, onChange }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${checked ? "bg-blue-600" : "bg-slate-300"} disabled:opacity-50`}>
        <span className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${checked ? "translate-x-4" : "translate-x-0.5"}`} />
      </button>
      <span className="text-slate-700">{label}</span>
    </label>
  );
}

function Links({ guardian, canEdit, onChanged }) {
  const [children, setChildren] = useState(guardian.children);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [found, setFound] = useState([]);
  const [relationship, setRelationship] = useState("");
  const [removing, setRemoving] = useState("");

  const act = async (work) => {
    setBusy(true);
    setError("");
    try {
      setChildren((await work()).children);
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const lookup = (text) => {
    setSearch(text);
    if (text.trim().length < 2) return setFound([]);
    guardiansApi.searchStudents(text).then((result) => setFound(result.students)).catch(() => setFound([]));
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="text-lg font-bold text-slate-900">{guardian.fullName}</h2>
        <p className="text-sm text-slate-600">{[guardian.phone, guardian.email].filter(Boolean).join(" · ")} · <Link href={`/admin/guardian/profiles?open=${guardian.id}`} className="text-blue-600 hover:text-blue-800">Profile</Link></p>
      </div>
      <ErrorBanner message={error} />
      {children.length === 0 && <p className="text-sm text-slate-500">Not linked to any student yet.</p>}
      <ul className="space-y-3">
        {children.map((c) => (
          <li key={c.studentNo} className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="text-sm"><span className="font-medium text-slate-900">{c.name}</span> <span className="text-slate-500">{c.studentNo} · {c.className || "No class"}</span></p>
              {canEdit && (removing === c.studentNo ? (
                <span className="flex items-center gap-2 text-sm">
                  Remove? {guardian.fullName} will no longer see {c.name} in the portal.
                  <button disabled={busy} onClick={() => act(() => guardiansApi.removeLink(guardian.id, c.studentNo)).then(() => setRemoving(""))} className="font-medium text-red-600 hover:text-red-800">Yes, remove</button>
                  <button onClick={() => setRemoving("")} className="text-slate-500">No</button>
                </span>
              ) : <button onClick={() => setRemoving(c.studentNo)} className="text-sm text-red-600 hover:text-red-800">Remove</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <label className="flex items-center gap-2 text-sm">
                <span className="text-slate-700">Relationship</span>
                <input defaultValue={c.relationship} disabled={!canEdit || busy} aria-label={`Relationship to ${c.name}`}
                  onBlur={(e) => e.target.value.trim() !== c.relationship && act(() => guardiansApi.updateLink(guardian.id, c.studentNo, { relationship: e.target.value.trim() }))}
                  className="w-32 rounded-md border border-slate-300 px-2 py-1 text-sm" />
              </label>
              <Toggle label="Primary guardian" checked={c.isPrimary} disabled={!canEdit || busy} onChange={(v) => act(() => guardiansApi.updateLink(guardian.id, c.studentNo, { isPrimary: v }))} />
              <Toggle label="Emergency contact" checked={c.emergencyContact} disabled={!canEdit || busy} onChange={(v) => act(() => guardiansApi.updateLink(guardian.id, c.studentNo, { emergencyContact: v }))} />
              <Toggle label="May pick up" checked={c.canPickup} disabled={!canEdit || busy} onChange={(v) => act(() => guardiansApi.updateLink(guardian.id, c.studentNo, { canPickup: v }))} />
            </div>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <p className="text-sm font-medium text-slate-700">Link another student</p>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-72 flex-1">
              <input aria-label="Find a student" value={search} onChange={(e) => lookup(e.target.value)} placeholder="Student name or ID" className={inputClass} />
              {found.length > 0 && (
                <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow">
                  {found.map((s) => (
                    <li key={s.studentNo}>
                      <button type="button" disabled={busy} onClick={() => { act(() => guardiansApi.addLink(guardian.id, s.studentNo, relationship)); setSearch(""); setFound([]); }}
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50">
                        {s.name} <span className="text-xs text-slate-500">{s.studentNo} · {s.className}{s.guardianName ? ` · guardian on record: ${s.guardianName}` : ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <input aria-label="Relationship" value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Relationship (e.g. Mother)" className={`${filterClass} w-56`} />
          </div>
          <p className="text-xs text-slate-500">Pick the student from the list to link them. The guardian sees them in the portal at once.</p>
        </div>
      )}
    </div>
  );
}

const linkedGuardian = () => {
  try {
    return typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("guardian") || "";
  } catch {
    return "";
  }
};

export default function MappingPage() {
  const { can } = useMe();
  const [search, setSearch] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(linkedGuardian);
  const [version, setVersion] = useState(0);

  const load = useCallback(() => guardiansApi.list({ account: "yes", search }).then((result) => { setData(result); setError(""); }).catch((err) => setError(friendlyError(err))), [search]);
  useEffect(() => {
    load();
  }, [load, version]);
  const rows = data?.guardians || [];
  const selected = rows.find((g) => g.id === open);

  return (
    <SystemShell title="Student-Guardian Mapping" crumbs={CRUMBS} subtitle="Which children each guardian sees in the portal, the primary guardian, emergency contacts and who may pick a child up.">
      <ErrorBanner message={error} />
      <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600">
        Only guardians with a portal account are listed. Guardians only written on a student&apos;s record are in <Link href="/admin/guardian/profiles" className="font-medium text-blue-600">Guardian Profiles</Link>, where you can give them an account.
      </p>
      <input aria-label="Search" placeholder="Search guardian or child" value={search} onChange={(e) => setSearch(e.target.value)} className={`${filterClass} min-w-72`} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="rounded-xl border border-slate-200 bg-white">
          {data && rows.length === 0 && <p className="p-4 text-sm text-slate-500">No guardian accounts match.</p>}
          <ul className="divide-y divide-slate-100">
            {rows.map((g) => (
              <li key={g.id}>
                <button onClick={() => setOpen(g.id)} className={`w-full p-4 text-left hover:bg-slate-50 ${open === g.id ? "bg-blue-50" : ""}`}>
                  <span className="block font-medium text-slate-900">{g.fullName}{g.status !== "ACTIVE" ? " (turned off)" : ""}</span>
                  <span className="block text-xs text-slate-500">
                    {g.children.length ? g.children.map((c) => `${c.name}${c.isPrimary ? " ★" : ""}`).join(", ") : "No children linked"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {selected ? <Links key={selected.id} guardian={selected} canEdit={can("guardian.update")} onChanged={() => setVersion((v) => v + 1)} /> : (
          data && <div className="rounded-xl border border-dashed border-slate-300 p-6 text-sm text-slate-500">Choose a guardian to see and change their links. ★ marks the primary guardian.</div>
        )}
      </div>
      {!data && !error && <p className="text-sm text-slate-500">Loading…</p>}
      {selected && <p className="text-xs text-slate-500">Changes are saved at once and recorded in the audit log.</p>}
    </SystemShell>
  );
}
