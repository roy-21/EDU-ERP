"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ACCOUNT_STATUS, guardiansApi } from "@/lib/guardiansApi";
import { COMPLAINT_STATUS } from "@/lib/complaintsApi";
import { useMe } from "@/lib/useMe";
import Pill from "../_components/Pill";
import { ErrorBanner, StatGrid, SystemShell, filterClass, formatDateTime, friendlyError, inputClass, money, primaryButton, secondaryButton } from "@/components/erp/ui";

// Every guardian of the institution: those with a portal account, and those only written on a
// student's record. Open one to see their children, what they have done in the portal, and to
// change their contact details or give them an account.

const CRUMBS = [{ href: "/admin/guardian/profiles", label: "Guardian Management" }];

function Flags({ child }) {
  const flags = [child.isPrimary && "Primary", child.emergencyContact && "Emergency contact", child.canPickup ? "May pick up" : "May not pick up"].filter(Boolean);
  return <span className="text-xs text-slate-500">{flags.join(" · ")}</span>;
}

function Profile({ id, canEdit, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => guardiansApi.get(id).then(setData).catch((err) => setError(friendlyError(err))), [id]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (work, done) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await work();
      if (result?.guardian) setData(result);
      setNotice(done);
      setEditing(null);
      onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-500">{error || "Loading…"}</div>;
  const g = data.guardian;
  const a = data.activity;
  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-100 text-xl font-bold text-blue-800" aria-hidden="true">{g.fullName.charAt(0)}</span>
          <div>
            <h2 className="text-lg font-bold text-slate-900">{g.fullName}</h2>
            <p className="text-sm text-slate-600">Username {g.username}</p>
          </div>
        </div>
        <Pill map={ACCOUNT_STATUS} value={g.status} />
      </div>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p>}

      {editing ? (
        <form onSubmit={(e) => { e.preventDefault(); act(() => guardiansApi.update(id, editing), "Saved."); }} className="grid gap-3 sm:grid-cols-3">
          {[["fullName", "Name"], ["phone", "Phone"], ["email", "Email"]].map(([key, label]) => (
            <label key={key} className="text-sm">
              <span className="mb-1 block font-medium text-slate-700">{label}</span>
              <input value={editing[key]} onChange={(e) => setEditing((f) => ({ ...f, [key]: e.target.value }))} className={inputClass} required={key === "fullName"} />
            </label>
          ))}
          <div className="flex gap-2 sm:col-span-3">
            <button type="submit" disabled={busy} className={primaryButton}>Save</button>
            <button type="button" onClick={() => setEditing(null)} className={secondaryButton}>Cancel</button>
          </div>
        </form>
      ) : (
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-slate-500">Phone</dt><dd className="text-slate-900">{g.phone || "—"}</dd></div>
          <div><dt className="text-xs text-slate-500">Email</dt><dd className="break-all text-slate-900">{g.email || "—"}</dd></div>
          <div><dt className="text-xs text-slate-500">Last sign-in</dt><dd className="text-slate-900">{g.lastLoginAt ? formatDateTime(g.lastLoginAt) : "Never"}</dd></div>
        </dl>
      )}
      {canEdit && !editing && (
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setEditing({ fullName: g.fullName, phone: g.phone, email: g.email })} className={secondaryButton}>Edit details</button>
          {g.status === "ACTIVE" && <button disabled={busy || !g.email} onClick={() => act(() => guardiansApi.sendSignIn(id), `New sign-in details sent to ${g.email}.`)} className={secondaryButton}>Send new sign-in details</button>}
          <button disabled={busy} onClick={() => act(() => guardiansApi.update(id, { status: g.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" }), g.status === "ACTIVE" ? "Portal account turned off." : "Portal account turned on.")}
            className={g.status === "ACTIVE" ? "w-fit rounded-lg border border-red-200 bg-white px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50" : primaryButton}>
            {g.status === "ACTIVE" ? "Turn off portal account" : "Turn on portal account"}
          </button>
        </div>
      )}

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold text-slate-800">Children ({data.children.length})</h3>
          <Link href={`/admin/guardian/mapping?guardian=${id}`} className="text-sm font-medium text-blue-600 hover:text-blue-800">Change links</Link>
        </div>
        {data.children.length === 0 ? <p className="text-sm text-slate-500">Not linked to any student: this guardian sees nothing in the portal.</p> : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {data.children.map((c) => (
              <li key={c.studentNo} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <span>
                  <span className="font-medium text-slate-900">{c.name}</span> <span className="text-slate-500">{c.studentNo} · {c.className || "No class"}{c.relationship ? ` · ${c.relationship}` : ""}</span>
                </span>
                <Flags child={c} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h3 className="mb-2 font-semibold text-slate-800">In the portal</h3>
        <dl className="grid gap-3 text-sm sm:grid-cols-4">
          <div className="rounded-lg bg-slate-50 p-3"><dt className="text-xs text-slate-500">Messages with teachers</dt><dd className="text-lg font-semibold text-slate-900">{a.chat.messages}</dd><dd className="text-xs text-slate-500">{a.chat.threads} conversation{a.chat.threads === 1 ? "" : "s"}</dd></div>
          <div className="rounded-lg bg-slate-50 p-3"><dt className="text-xs text-slate-500">Paid online</dt><dd className="text-lg font-semibold text-slate-900">{money(a.onlinePayments.total)}</dd><dd className="text-xs text-slate-500">{a.onlinePayments.count} payment{a.onlinePayments.count === 1 ? "" : "s"}</dd></div>
          <div className="rounded-lg bg-slate-50 p-3"><dt className="text-xs text-slate-500">Meetings</dt><dd className="text-lg font-semibold text-slate-900">{a.meetings.YES} coming</dd><dd className="text-xs text-slate-500">{a.meetings.NO} no · {a.meetings.PENDING} no answer</dd></div>
          <div className="rounded-lg bg-slate-50 p-3"><dt className="text-xs text-slate-500">Complaints</dt><dd className="text-lg font-semibold text-slate-900">{a.complaints.length}</dd><dd className="text-xs text-slate-500">latest five</dd></div>
        </dl>
        {a.complaints.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {a.complaints.map((c) => (
              <li key={c.id}>
                <Link href={`/admin/objection/complaint?open=${c.id}`} className="text-blue-600 hover:text-blue-800">{c.referenceNo}</Link> · {c.subject} · {c.studentName} · <Pill map={COMPLAINT_STATUS} value={c.status} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-xs text-slate-400">Account made {formatDateTime(g.createdAt)}{g.credentialsSentAt ? ` · sign-in details last sent ${formatDateTime(g.credentialsSentAt)}` : ""}</p>
    </div>
  );
}

// A guardian only on a student's record: no account yet.
function RecordOnly({ entry, canCreate, onCreated }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async (studentId) => {
    setBusy(true);
    setError("");
    try {
      const result = await guardiansApi.createAccount(studentId);
      onCreated(`Portal account ${result.username} ready${result.existing ? " (linked to their existing account)" : ""}. The sign-in details were sent by email.`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">{entry.fullName}</h2>
          <p className="text-sm text-slate-600">{entry.phone || "No phone"} · {entry.email || "No email"}</p>
        </div>
        <Pill map={ACCOUNT_STATUS} value="NO_ACCOUNT" />
      </div>
      <ErrorBanner message={error} />
      <p className="text-sm text-slate-600">Written on the record of {entry.children.map((c) => c.name).join(", ")}. Without a portal account this guardian gets no alerts and cannot see results, pay fees or message teachers.</p>
      {canCreate && (
        entry.email ? (
          <button disabled={busy} onClick={() => create(entry.children[0].studentId)} className={primaryButton}>{busy ? "Creating…" : "Create portal account"}</button>
        ) : <p className="text-sm text-amber-800">Add the guardian&apos;s email on the student&apos;s record first: the sign-in details are sent there.</p>
      )}
    </div>
  );
}

const linkedOpen = () => {
  try {
    return typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("open") || "";
  } catch {
    return "";
  }
};

export default function GuardianProfilesPage() {
  const { can } = useMe();
  const [filters, setFilters] = useState({ search: "", account: "" });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(() => (linkedOpen() ? `user:${linkedOpen()}` : ""));
  const [notice, setNotice] = useState("");

  const load = useCallback(() => guardiansApi.list(filters).then((result) => { setData(result); setError(""); }).catch((err) => setError(friendlyError(err))), [filters]);
  useEffect(() => {
    load();
  }, [load]);

  const c = data?.counts || {};
  const stats = [
    { label: "Portal accounts", value: c.accounts ?? 0 },
    { label: "Never signed in", value: c.neverSignedIn ?? 0, color: c.neverSignedIn ? "text-amber-700" : undefined },
    { label: "Guardians without an account", value: c.withoutAccount ?? 0, color: c.withoutAccount ? "text-amber-700" : undefined },
    { label: "Students with no guardian", value: c.studentsWithoutGuardian ?? 0, color: c.studentsWithoutGuardian ? "text-red-600" : undefined },
  ];
  const rows = data?.guardians || [];
  const selected = rows.find((g) => g.key === open);

  return (
    <SystemShell title="Guardian Profiles" crumbs={CRUMBS} subtitle="Every guardian: with a portal account, or only written on a student's record.">
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <StatGrid stats={stats} isLoading={!data && !error} />
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search" placeholder="Search name, phone, email or child" value={filters.search} onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))} className={`${filterClass} min-w-72`} />
        <select aria-label="Account" value={filters.account} onChange={(e) => setFilters((f) => ({ ...f, account: e.target.value }))} className={filterClass}>
          <option value="">Everyone</option>
          <option value="yes">With a portal account</option>
          <option value="never">Never signed in</option>
          <option value="inactive">Account turned off</option>
          <option value="no">Without a portal account</option>
        </select>
      </div>
      <div className={`grid gap-4 ${open && data ? "lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : ""}`}>
        <div className="rounded-xl border border-slate-200 bg-white">
          {data && rows.length === 0 && <p className="p-4 text-sm text-slate-500">No guardians match.</p>}
          {!data && !error && <p className="p-4 text-sm text-slate-500">Loading…</p>}
          <ul className="divide-y divide-slate-100">
            {rows.map((g) => (
              <li key={g.key}>
                <button onClick={() => { setOpen(g.key); setNotice(""); }} className={`flex w-full items-start justify-between gap-2 p-4 text-left hover:bg-slate-50 ${open === g.key ? "bg-blue-50" : ""}`}>
                  <span>
                    <span className="block font-medium text-slate-900">{g.fullName}</span>
                    <span className="block text-xs text-slate-500">{[g.phone, g.email].filter(Boolean).join(" · ") || "No contact details"}</span>
                    <span className="block text-xs text-slate-500">{g.children.map((child) => `${child.name}${child.className ? ` (${child.className})` : ""}`).join(", ") || "No children linked"}</span>
                  </span>
                  <Pill map={ACCOUNT_STATUS} value={g.status} />
                </button>
              </li>
            ))}
          </ul>
        </div>
        {open && data && (selected?.hasAccount || (!selected && open.startsWith("user:"))) && (
          <Profile key={open} id={open.slice(5)} canEdit={can("guardian.update")} onChanged={load} />
        )}
        {open && selected && !selected.hasAccount && (
          <RecordOnly key={open} entry={selected} canCreate={can("guardian.create")} onCreated={(text) => { setNotice(text); setOpen(""); load(); }} />
        )}
      </div>
    </SystemShell>
  );
}
