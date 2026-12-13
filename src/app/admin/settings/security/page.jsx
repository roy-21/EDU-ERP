"use client";

import { Suspense, useCallback, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ActivityList } from "@/components/erp/ActivityViews";
import SignInList from "@/components/erp/SignInList";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, ViewModal, filterClass, formatDateTime, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import { identityService } from "@/lib/identityServices";
import { securityApi } from "@/lib/securityApi";
import { useMe } from "@/lib/useMe";

const PAGE = "/admin/settings/security";
const TABS = [["", "Overview"], ["people", "Accounts"], ["sign-ins", "Sign-ins"], ["activity", "Activity Log"]];

const LEVELS = { BAD: ["bg-red-100 text-red-800", "✕", "Fix this"], WARN: ["bg-amber-100 text-amber-800", "!", "Needs a look"], OK: ["bg-green-100 text-green-800", "✓", "Good"] };
function Level({ level }) {
  const [style, icon, word] = LEVELS[level];
  return <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${style}`}><span aria-hidden="true">{icon}</span>{word}</span>;
}

// What is wrong comes first.
const ORDER = { BAD: 0, WARN: 1, OK: 2 };
function Checks({ title, note, items }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-800">{title}</h2>
      <p className="mt-1 text-sm text-slate-500">{note}</p>
      <ul className="mt-3 divide-y divide-slate-100">
        {[...items].sort((a, b) => ORDER[a.level] - ORDER[b.level]).map((item) => (
          <li key={item.key} className="flex flex-col gap-2 py-3 text-sm sm:flex-row sm:items-start sm:gap-4">
            <span className="sm:w-32 sm:shrink-0"><Level level={item.level} /></span>
            <span className="min-w-0 flex-1">
              <span className="font-medium text-slate-900">{item.title}</span>
              {item.detail && <span className="mt-1 block break-words text-slate-600">{item.detail}</span>}
            </span>
            {item.link && item.level !== "OK" && <Link href={item.link} className={linkButton}>Open</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}

const loadOverview = () => securityApi.overview();
function Overview() {
  const { data, error } = useData(loadOverview);
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p role="status" className="text-sm text-slate-500">Loading...</p>;
  return (
    <>
      <StatGrid isLoading={false} stats={[
        { label: "Sign-ins in 7 days", value: data.week.signIns },
        { label: "Failed sign-ins in 7 days", value: data.week.failed },
        { label: "Accounts locked now", value: data.locked, color: data.locked ? "text-red-700" : undefined },
        { label: "Staff with two-step sign-in", value: `${data.twoStep} of ${data.staff}` },
      ]} />
      <Checks title="Accounts" note="Read from your institution's accounts just now." items={data.accounts} />
      {data.whole && <Checks title="The server" note="Only the platform's super admin sees this. These are set in the server's .env files, not here." items={data.server} />}
      <section className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
        <h2 className="font-semibold text-slate-800">Always on</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Five wrong passwords or codes lock an account for a while.</li>
          <li>Passwords are kept only as hashes. Nobody can read them, not even the platform.</li>
          <li>Every sign-in and every change is written to the activity log.</li>
        </ul>
      </section>
    </>
  );
}

const FILTERS = [["", "All staff"], ["locked", "Locked now"], ["no-two-step", "Without two-step sign-in"], ["two-step", "With two-step sign-in"], ["temporary", "Old temporary password"], ["unused", "Not used for half a year"]];
const ACTIONS = {
  unlock: { title: "Unlock this account", button: "Unlock", text: "They can try to sign in again at once.", work: (id) => identityService.updateUser(id, { unlock: true }) },
  signOut: { title: "Sign out of every device", button: "Sign out", text: "Every device they use now must sign in again. Their password stays the same.", work: (id) => securityApi.signOut(id) },
  removeTwoStep: { title: "Switch off two-step sign-in", button: "Switch off", text: "For someone who lost their phone and their recovery codes. First make sure it is really them, for example face to face. Until they set it up again, their password alone lets them in.", work: (id) => securityApi.removeTwoStep(id) },
};

function Confirm({ person, action, onClose, onDone }) {
  const { title, button, text, work } = ACTIONS[action];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setBusy(true);
    setError("");
    try {
      await work(person.id);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
      return;
    }
    onDone();
  };
  return (
    <ViewModal title={title} onClose={onClose}>
      <div className="space-y-4 text-sm text-slate-700">
        <p><strong>{person.name}</strong> ({person.username})</p>
        <p>{text}</p>
        <ErrorBanner message={error} />
        <div className="flex flex-wrap gap-2">
          <button onClick={go} disabled={busy} className={primaryButton}>{busy ? "Please wait..." : button}</button>
          <button onClick={onClose} className={secondaryButton}>Cancel</button>
        </div>
      </div>
    </ViewModal>
  );
}

function People({ filter, onFilter }) {
  const load = useCallback(() => securityApi.people(filter), [filter]);
  const { data, error, isLoading, reload } = useData(load);
  const [asked, setAsked] = useState(null);
  const items = data?.items || [];
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <label className="block text-sm font-medium text-slate-700">Show{" "}
        <select value={filter} onChange={(e) => onFilter(e.target.value)} className={`${filterClass} ml-2 font-normal`}>
          {FILTERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <DataTable columns={["Person", "Last sign-in", "Two-step sign-in", "State", "Actions"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} hasRows={items.length > 0} emptyMessage="Nobody here." minWidth="min-w-[820px]">
        {items.map((person) => (
          <tr key={person.id} className="border-b border-slate-100 align-top">
            <td className="px-4 py-3"><span className="font-medium text-slate-900">{person.name}</span><span className="block text-xs text-slate-500">{person.username} · {person.roleName}</span></td>
            <td className="whitespace-nowrap px-4 py-3">{person.lastLoginAt ? formatDateTime(person.lastLoginAt) : "Never"}</td>
            <td className="px-4 py-3">{person.twoStep ? "On" : "Off"}</td>
            <td className="px-4 py-3">{[person.locked && "Locked", person.temporaryPassword && "Temporary password"].filter(Boolean).join(", ") || "—"}</td>
            <td className="px-4 py-3">
              <span className="flex flex-wrap gap-x-4 gap-y-1">
                {person.locked && <button onClick={() => setAsked({ person, action: "unlock" })} className={linkButton}>Unlock</button>}
                <button onClick={() => setAsked({ person, action: "signOut" })} className={linkButton}>Sign out everywhere</button>
                {person.twoStep && <button onClick={() => setAsked({ person, action: "removeTwoStep" })} className={linkButton}>Lost phone</button>}
              </span>
            </td>
          </tr>
        ))}
      </DataTable>
      {data && data.total > items.length && <p className="text-sm text-slate-500">Showing {items.length} of {data.total}. Choose a filter to see the others.</p>}
      {asked && <Confirm {...asked} onClose={() => setAsked(null)} onDone={() => { setAsked(null); reload(); }} />}
    </section>
  );
}

// One search's pages. Mounted anew for every search, so pages never mix.
function SignInPages({ failed, search }) {
  const first = useCallback(() => securityApi.signIns({ failed: failed ? "1" : "", search }), [failed, search]);
  const { data, error } = useData(first);
  const [more, setMore] = useState({ items: [], next: undefined, busy: false, error: "" });
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p role="status" className="text-sm text-slate-500">Loading...</p>;
  const next = more.next === undefined ? data.nextBefore : more.next;
  const older = async () => {
    setMore((previous) => ({ ...previous, busy: true, error: "" }));
    try {
      const page = await securityApi.signIns({ failed: failed ? "1" : "", search, before: next });
      setMore((previous) => ({ items: [...previous.items, ...page.items], next: page.nextBefore, busy: false, error: "" }));
    } catch (err) {
      setMore((previous) => ({ ...previous, busy: false, error: friendlyError(err) }));
    }
  };
  return (
    <>
      <SignInList items={[...data.items, ...more.items]} withPerson emptyMessage={failed || search ? "Nothing matches." : undefined} />
      <ErrorBanner message={more.error} />
      {next && <button onClick={older} disabled={more.busy} className={secondaryButton}>{more.busy ? "Loading..." : "Show older"}</button>}
    </>
  );
}

function SignIns() {
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [failed, setFailed] = useState(false);
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
      <form onSubmit={(e) => { e.preventDefault(); setSearch(text.trim()); }} className="flex flex-wrap items-center gap-3">
        <input aria-label="Search sign-ins" value={text} onChange={(e) => setText(e.target.value)} placeholder="Name, username or IP address" className={`${filterClass} min-w-0 flex-1 basis-56`} />
        <button type="submit" className={secondaryButton}>Search</button>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} /> Failed only</label>
      </form>
      <SignInPages key={`${failed}|${search}`} failed={failed} search={search} />
      <p className="text-xs text-slate-500">A try with a username that does not exist is not listed, because it belongs to nobody.</p>
    </section>
  );
}

const loadActivity = (params) => identityService.activity(params);

function SecurityCenter() {
  const params = useSearchParams();
  const router = useRouter();
  const { isReady, can } = useMe();
  if (!isReady) return <p className="p-6 text-sm text-slate-500" role="status">Loading...</p>;
  if (!can("system.manage_users")) return <NoAccess />;
  const tab = TABS.some(([key]) => key === params.get("tab")) ? params.get("tab") : "";
  const filter = FILTERS.some(([key]) => key === params.get("filter")) ? params.get("filter") : "";
  return (
    <SystemShell title="Security Center" subtitle="Who signs in, whose account is at risk, and what to do about it." actions={<Link href="/admin/account" className={secondaryButton}>My sign-in security</Link>}>
      <nav aria-label="Security sections" className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-1">
        {TABS.map(([key, label]) => (
          <Link key={key} href={key ? `${PAGE}?tab=${key}` : PAGE} aria-current={tab === key ? "page" : undefined}
            className={`rounded-lg px-3 py-2 text-sm font-medium ${tab === key ? "bg-blue-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{label}</Link>
        ))}
      </nav>
      {tab === "" && <Overview />}
      {tab === "people" && <People filter={filter} onFilter={(value) => router.replace(`${PAGE}?tab=people${value ? `&filter=${value}` : ""}`)} />}
      {tab === "sign-ins" && <SignIns />}
      {tab === "activity" && <section className="rounded-xl border border-slate-200 bg-white p-5"><ActivityList load={loadActivity} /></section>}
    </SystemShell>
  );
}

export default function SecurityCenterPage() {
  return <Suspense fallback={null}><SecurityCenter /></Suspense>;
}
