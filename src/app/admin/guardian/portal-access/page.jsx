"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ACCOUNT_STATUS, guardiansApi } from "@/lib/guardiansApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, StatGrid, SystemShell, filterClass, formatDateTime, friendlyError } from "@/components/erp/ui";
import Pill from "../_components/Pill";

// Guardians' sign-in to the portal: who has an account, who never signed in, sending new sign-in
// details, turning an account off or on, and making accounts for guardians who have none.

const CRUMBS = [{ href: "/admin/guardian/profiles", label: "Guardian Management" }];

export default function PortalAccessPage() {
  const { can } = useMe();
  const [filters, setFilters] = useState({ account: "", search: "" });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(() => guardiansApi.list(filters).then((result) => { setData(result); setError(""); }).catch((err) => setError(friendlyError(err))), [filters]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (key, work, done) => {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const result = await work();
      setNotice(typeof done === "function" ? done(result) : done);
      load();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy("");
    }
  };

  const c = data?.counts || {};
  const stats = [
    { label: "Accounts turned on", value: c.active ?? 0 },
    { label: "Never signed in", value: c.neverSignedIn ?? 0, color: c.neverSignedIn ? "text-amber-700" : undefined },
    { label: "Turned off", value: (c.accounts ?? 0) - (c.active ?? 0) },
    { label: "Guardians without an account", value: c.withoutAccount ?? 0, color: c.withoutAccount ? "text-amber-700" : undefined },
  ];
  const rows = data?.guardians || [];
  const canUpdate = can("guardian.update");
  const canCreate = can("guardian.create");

  return (
    <SystemShell title="Guardian Portal Access" crumbs={CRUMBS} subtitle="Sign-in to the guardian portal: results, attendance alerts, fees, teacher messages, complaints and meetings.">
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <StatGrid stats={stats} isLoading={!data && !error} />
      <p className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-600">
        Sign-in details go to the guardian&apos;s email with a temporary password; they must choose their own at first sign-in. Passwords are never shown here.
        A guardian sees only the children linked in <Link href="/admin/guardian/mapping" className="font-medium text-blue-600">Student-Guardian Mapping</Link>.
      </p>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Show" value={filters.account} onChange={(e) => setFilters((f) => ({ ...f, account: e.target.value }))} className={filterClass}>
          <option value="">Everyone</option>
          <option value="never">Never signed in</option>
          <option value="inactive">Turned off</option>
          <option value="no">Without an account</option>
        </select>
        <input aria-label="Search" placeholder="Search name, email or child" value={filters.search} onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} className={`${filterClass} min-w-72`} />
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-1">
        <DataTable columns={["Guardian", "Children", "Account", "Last sign-in", ""]} isLoading={!data && !error} hasRows={rows.length > 0} emptyMessage="No guardians match.">
          {rows.map((g) => (
            <tr key={g.key} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3">
                <span className="font-medium text-slate-800">{g.fullName}</span>
                <span className="block text-xs text-slate-500">{g.email || "No email"}{g.username ? ` · ${g.username}` : ""}</span>
              </td>
              <td className="px-4 py-3 text-slate-600">{g.children.map((child) => child.name).join(", ") || "—"}</td>
              <td className="px-4 py-3"><Pill map={ACCOUNT_STATUS} value={g.status} /></td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                {g.hasAccount ? (g.lastLoginAt ? formatDateTime(g.lastLoginAt) : <span className="text-amber-700">Never{g.credentialsSentAt ? ` (details sent ${formatDateTime(g.credentialsSentAt)})` : ""}</span>) : "—"}
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-right text-sm">
                {g.hasAccount && canUpdate && (
                  <span className="flex justify-end gap-3">
                    {g.status === "ACTIVE" && g.email && (
                      <button disabled={Boolean(busy)} onClick={() => act(g.key, () => guardiansApi.sendSignIn(g.id), `New sign-in details sent to ${g.email}.`)} className="font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50">
                        {busy === g.key ? "Sending…" : "Send sign-in details"}
                      </button>
                    )}
                    <button disabled={Boolean(busy)} onClick={() => act(g.key, () => guardiansApi.update(g.id, { status: g.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" }), `${g.fullName}: account turned ${g.status === "ACTIVE" ? "off" : "on"}.`)}
                      className={`font-medium disabled:opacity-50 ${g.status === "ACTIVE" ? "text-red-600 hover:text-red-800" : "text-green-700 hover:text-green-900"}`}>
                      {g.status === "ACTIVE" ? "Turn off" : "Turn on"}
                    </button>
                  </span>
                )}
                {!g.hasAccount && canCreate && (g.email ? (
                  <button disabled={Boolean(busy)} onClick={() => act(g.key, () => guardiansApi.createAccount(g.children[0].studentId), (r) => `Account ${r.username} made for ${g.fullName}; sign-in details sent.`)}
                    className="font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50">{busy === g.key ? "Creating…" : "Create account"}</button>
                ) : <span className="text-xs text-slate-500">Needs an email on the student&apos;s record</span>)}
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
    </SystemShell>
  );
}
