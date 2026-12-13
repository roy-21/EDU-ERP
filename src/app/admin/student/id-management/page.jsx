"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { structureApi } from "@/lib/academicsApi";
import { printCards } from "@/lib/idCard";
import { idCardApi } from "@/lib/peopleApi";
import { useMe } from "@/lib/useMe";
import { dayLabel, todayLocal } from "@/components/erp/ExamParts";
import { CARD_STATE, CardState } from "@/components/erp/IdCardParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, filterClass, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";
import CardDesign from "./CardDesign";
import CardModal from "./CardModal";

const FILTERS = [["ASKED", "Asked for a card"], ["NONE", CARD_STATE.NONE[0]], ["READY", CARD_STATE.READY[0]], ["GOOD", CARD_STATE.GOOD[0]], ["EXPIRING", CARD_STATE.EXPIRING[0]], ["EXPIRED", CARD_STATE.EXPIRED[0]], ["LOST", CARD_STATE.LOST[0]]];
const MOST = 60;
const loadSections = () => structureApi.list("sections");

function Cards() {
  const [filters, setFilters] = useState({ state: "", sectionId: "", search: "" });
  const [text, setText] = useState("");
  const load = useCallback(() => idCardApi.list(filters), [filters]);
  const { data, error, isLoading, reload } = useData(load);
  const { data: sections } = useData(loadSections);
  const [picked, setPicked] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [forPrinter, setForPrinter] = useState(false);
  const [state, setState] = useState({ notice: "", problem: "" });
  const rows = data?.students || [], open = rows.find((row) => row.id === openId);
  const chosen = rows.filter((row) => picked.includes(row.id)), withCard = chosen.filter((row) => row.card), without = chosen.filter((row) => !row.card || row.state === "EXPIRED");
  const filter = (change) => { setFilters({ ...filters, ...change }); setPicked([]); };
  const run = async (work, message) => {
    setState({ notice: "", problem: "" });
    try {
      const result = await work();
      setState({ notice: message(result), problem: "" });
      setPicked([]);
      reload();
    } catch (err) {
      setState({ notice: "", problem: friendlyError(err) });
    }
  };
  const print = () => run(async () => { const pages = await idCardApi.print(withCard.map((row) => row.card.id)); printCards(pages, forPrinter); return pages.cards.length; }, (n) => `${n} card${n === 1 ? "" : "s"} sent to the print window.`);
  const make = () => run(() => idCardApi.issue({ studentIds: without.map((row) => row.id), replace: true }), (result) => `${result.issued} new card${result.issued === 1 ? "" : "s"} made. Print and hand them over.`);
  return (
    <div className="space-y-5">
      <ErrorBanner message={error || state.problem} />
      {state.notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{state.notice}</p>}
      <div className="flex flex-wrap gap-2" aria-label="Show">
        {FILTERS.map(([key, label]) => (
          <button key={key} aria-pressed={filters.state === key} onClick={() => filter({ state: filters.state === key ? "" : key })} className={`rounded-lg border bg-white px-3 py-2 text-left text-sm ${filters.state === key ? "border-blue-500 text-blue-800" : "border-slate-200 text-slate-700"}`}>
            <span className="block text-lg font-bold text-slate-900">{data ? data.counts[key] : "—"}</span>{label}
          </button>
        ))}
      </div>
      <form onSubmit={(event) => { event.preventDefault(); filter({ search: text.trim() }); }} className="flex flex-wrap items-center gap-2">
        <select aria-label="Section" value={filters.sectionId} onChange={(e) => filter({ sectionId: e.target.value })} className={`${filterClass} max-w-full`}>
          <option value="">All sections</option>
          {(sections || []).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <input aria-label="Name or student ID" placeholder="Name or student ID" value={text} onChange={(e) => setText(e.target.value)} className={filterClass} />
        <button type="submit" className={secondaryButton}>Search</button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => setPicked(chosen.length ? [] : rows.slice(0, MOST).map((row) => row.id))} disabled={!rows.length} className={secondaryButton}>{chosen.length ? "Choose none" : rows.length > MOST ? `Choose the first ${MOST}` : "Choose all shown"}</button>
        <button onClick={make} disabled={!without.length || without.length > MOST} className={`${primaryButton} disabled:opacity-50`}>Make Cards{without.length ? ` (${without.length})` : ""}</button>
        <button onClick={print} disabled={!withCard.length || withCard.length > MOST} className={`${primaryButton} disabled:opacity-50`}>Print{withCard.length ? ` (${withCard.length})` : ""}</button>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={forPrinter} onChange={(e) => setForPrinter(e.target.checked)} />For a card printer, one side a page</label>
      </div>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Choose", "Student", "Section", "Card", "Good until", "Photo", "Actions"]} isLoading={isLoading && !data} loadError={error} onRetry={reload} hasRows={rows.length > 0} emptyMessage="No students match." minWidth="min-w-[820px]">
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100">
              <td className="px-4 py-3"><input type="checkbox" aria-label={`Choose ${row.name}`} checked={picked.includes(row.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, row.id] : picked.filter((id) => id !== row.id))} /></td>
              <td className="px-4 py-3"><span className="font-medium text-slate-800">{row.name}</span><span className="block text-xs text-slate-500">{row.studentNo}</span></td>
              <td className="px-4 py-3 text-slate-600">{row.section}</td>
              <td className="px-4 py-3"><CardState state={row.state} />{row.asked && <span className="mt-1 block text-xs text-blue-800">Asked: {row.asked.toLowerCase()}</span>}{row.card && !row.card.printedAt && <span className="mt-1 block text-xs text-slate-500">Not printed yet</span>}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{row.card ? dayLabel(row.card.validUntil) : "—"}</td>
              <td className="px-4 py-3 text-slate-600">{row.hasPhoto ? "Yes" : "No"}</td>
              <td className="px-4 py-3"><button onClick={() => setOpenId(row.id)} aria-label={`Open the card of ${row.name}`} className={linkButton}>Open</button></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {data?.hasMore && <p className="text-sm text-slate-600">Only the first 500 are shown. Choose a section.</p>}
      <p className="text-sm text-slate-600">Students ask for a card in their portal; the office decides in <Link href="/admin/application/id-card" className="text-blue-700 underline">ID Card Requests</Link>, and approved ones appear under &quot;Asked for a card&quot;.</p>
      {open && <CardModal key={`${open.id}-${open.card?.id}-${open.card?.handedAt}`} row={open} onClose={() => setOpenId(null)} onChanged={(notice) => { setState({ notice, problem: "" }); setOpenId(null); reload(); }} />}
    </div>
  );
}

export default function IdManagementPage() {
  const { can, isReady, me } = useMe();
  const [tab, setTab] = useState("cards");
  if (!isReady) return null;
  if (!can("student.manage_cards")) return <NoAccess />;
  return (
    <SystemShell title="Student ID Cards" subtitle="Design the card once, then make, print and replace cards for a section or one student.">
      <div role="tablist" className="flex gap-2 border-b border-slate-200">
        {[["cards", "Cards"], ["design", "Design"]].map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`px-4 py-2 text-sm font-medium ${tab === key ? "border-b-2 border-blue-600 text-blue-700" : "text-slate-500 hover:text-slate-700"}`}>{label}</button>
        ))}
      </div>
      {tab === "cards" ? <Cards /> : <CardDesign institution={me?.institutionName || "Your institution"} today={todayLocal()} />}
    </SystemShell>
  );
}
