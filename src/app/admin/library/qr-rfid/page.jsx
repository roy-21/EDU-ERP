"use client";

import { useCallback, useState } from "react";
import { structureApi } from "@/lib/academicsApi";
import { lib, openBlob } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import { label } from "@/components/erp/QuickForm";
import { ScanBox, ScanResult } from "@/components/erp/LibraryViews";
import { DataTable, ErrorBanner, NoAccess, SystemShell, filterClass, formatDateTime, friendlyError, linkButton, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// QR and RFID: print QR labels for copies and library cards for readers, tie RFID tags to copies,
// watch the exit gate, and see every scan.
const TABS = [["labels", "QR labels"], ["cards", "Library cards"], ["rfid", "RFID tagging"], ["gate", "Exit gate"], ["log", "Scan log"]];

function Labels({ setError }) {
  const [search, setSearch] = useState("");
  const [books, setBooks] = useState([]);
  const find = async (value) => {
    setSearch(value);
    try {
      setBooks(value.trim().length > 1 ? await lib.books({ search: value }) : []);
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  const print = (params, name) => openBlob(lib.labels(params), name).catch((err) => setError(friendlyError(err)));
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">Each label carries the copy&apos;s accession number as a QR code, with the title and call number. 24 labels fit an A4 sheet (3 × 8).</p>
      <div className="flex flex-wrap gap-2">
        <input aria-label="Find a title" value={search} onChange={(e) => find(e.target.value)} placeholder="Find a title to print its copies' labels" className={`${filterClass} min-w-[18rem]`} />
        <button onClick={() => print({}, "all-labels.pdf")} className={secondaryButton}>Print every copy&apos;s label</button>
      </div>
      {books.length > 0 && (
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
          {books.map((book) => (
            <li key={book.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span>{book.title} <span className="text-slate-500">· {book.totalCopies} copies</span></span>
              <button onClick={() => print({ bookId: book.id }, "labels.pdf")} className={linkButton}>Print labels</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Cards({ setError }) {
  const load = useCallback(() => structureApi.list("sections"), []);
  const { data: sections } = useData(load);
  const [sectionId, setSectionId] = useState("");
  const print = (params) => openBlob(lib.cards(params), "library-cards.pdf").catch((err) => setError(friendlyError(err)));
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">A card shows the reader&apos;s name and ID with a QR code (S:&lt;student ID&gt; or T:&lt;employee no.&gt;) that the desk scans. Ten cards fit an A4 sheet. Students also see their card in the portal.</p>
      <div className="flex flex-wrap items-end gap-2">
        <select aria-label="Section" value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={filterClass}>
          <option value="">All active students</option>
          {(sections || []).map((s) => <option key={s.id} value={s.id}>{s.programName} · {s.sessionName} · {s.termLabel || "Term"} {s.termNo} {s.name}</option>)}
        </select>
        <button onClick={() => print({ type: "STUDENT", sectionId })} className={primaryButton}>Print student cards</button>
        <button onClick={() => print({ type: "TEACHER" })} className={secondaryButton}>Print teacher cards</button>
      </div>
    </section>
  );
}

// Tag a copy: scan its QR label, then read the tag with the RFID reader.
function Tagging({ setError }) {
  const [copy, setCopy] = useState(null);
  const [done, setDone] = useState([]);
  const [busy, setBusy] = useState(false);
  const step = async (code) => {
    setBusy(true);
    setError("");
    try {
      if (!copy) setCopy(await lib.copy(code));
      else {
        const saved = await lib.updateCopy(copy.id, { rfidTag: code });
        setDone((list) => [{ ...saved }, ...list].slice(0, 20));
        setCopy(null);
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">1. Scan the copy&apos;s QR label. 2. Hold the RFID tag on the reader. The tag is then that copy&apos;s, for the desk, self-checkout, stock checks and the gate.</p>
      {copy && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Copy <span className="font-mono">{copy.accessionNo}</span> — {copy.title}{copy.rfidTag ? ` (now ${copy.rfidTag}; a new read replaces it)` : ""}. Now read its tag.
        <button onClick={() => setCopy(null)} className={`${linkButton} ml-3`}>Start again</button></p>}
      <ScanBox key={copy ? "tag" : "copy"} onScan={step} busy={busy} source={copy ? "RFID" : "QR"} label={copy ? "RFID tag" : "Copy's QR label"} />
      {done.length > 0 && (
        <ul className="space-y-1 text-sm">
          {done.map((c) => <li key={c.id} className="text-green-800">✓ <span className="font-mono">{c.accessionNo}</span> {c.title} → <span className="font-mono">{c.rfidTag}</span></li>)}
        </ul>
      )}
    </section>
  );
}

// The exit gate: each tag leaving is checked; a copy that was not lent raises an alarm.
function Gate({ setError }) {
  const [last, setLast] = useState(null);
  const [busy, setBusy] = useState(false);
  const check = async (code, source) => {
    setBusy(true);
    try {
      setLast(await lib.gate({ code, source }));
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">Leave this screen open on the gate computer with the RFID reader. Every tag read is checked against the loans; alarms are kept in the scan log.</p>
      <ScanBox onScan={check} busy={busy} source="RFID" label="Tag at the gate" />
      {last && <ScanResult result={last} big />}
    </section>
  );
}

function ScanLog() {
  const [filters, setFilters] = useState({ action: "", result: "" });
  const load = useCallback(() => lib.scans(filters), [filters]);
  const { data, error, isLoading } = useData(load);
  const rows = data || [];
  return (
    <section className="space-y-3">
      <ErrorBanner message={error} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Where" value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })} className={filterClass}>
          <option value="">Everywhere</option><option value="ISSUE">Lending</option><option value="RETURN">Returns</option><option value="LOOKUP">Look-ups</option>
          <option value="GATE">Gate</option><option value="STOCK">Stock checks</option><option value="SELF_ISSUE">Self-checkout</option>
        </select>
        <select aria-label="Result" value={filters.result} onChange={(e) => setFilters({ ...filters, result: e.target.value })} className={filterClass}>
          <option value="">Any result</option><option value="OK">OK</option><option value="ALERT">Alerts</option><option value="REFUSED">Refused</option><option value="UNKNOWN">Unknown code</option>
        </select>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["When", "Where", "Reader", "Code", "Result", "What happened", "By"]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage="No scans yet.">
          {rows.map((row) => (
            <tr key={row.id} className="border-b border-slate-100">
              <td className="whitespace-nowrap px-4 py-2">{formatDateTime(row.at)}</td>
              <td className="px-4 py-2">{label(row.action)}</td>
              <td className="px-4 py-2">{label(row.source)}</td>
              <td className="px-4 py-2 font-mono text-xs">{row.code}</td>
              <td className={`px-4 py-2 font-medium ${row.result === "OK" ? "text-green-700" : row.result === "ALERT" || row.result === "REFUSED" ? "text-red-700" : "text-slate-600"}`}>{label(row.result)}</td>
              <td className="px-4 py-2">{row.message}</td>
              <td className="px-4 py-2 text-xs">{row.by}</td>
            </tr>
          ))}
        </DataTable>
      </div>
    </section>
  );
}

export default function QrRfidPage() {
  const { can, isReady } = useMe();
  const [tab, setTab] = useState("labels");
  const [error, setError] = useState("");
  if (isReady && !can("library.read")) return <NoAccess />;
  const desk = can("library.create", "library.update");
  const tabs = TABS.filter(([key]) => desk || key === "labels");
  return (
    <SystemShell title="QR & RFID" subtitle="Every copy has a QR label with its accession number; an RFID tag can be added. Desk, gate, self-checkout and stock checks read both."
      crumbs={[{ href: "/admin/library", label: "Library" }]}>
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="QR and RFID">
        {tabs.map(([key, name]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === key ? "bg-blue-700 text-white" : "border border-slate-300 bg-white text-slate-700"}`}>{name}</button>
        ))}
      </div>
      {tab === "labels" && <Labels setError={setError} />}
      {tab === "cards" && desk && <Cards setError={setError} />}
      {tab === "rfid" && desk && <Tagging setError={setError} />}
      {tab === "gate" && desk && <Gate setError={setError} />}
      {tab === "log" && desk && <ScanLog />}
      <p className="text-xs text-slate-500">Readers that act as a keyboard (most USB QR, barcode and desktop RFID readers) work without any setup: click the box and scan.</p>
    </SystemShell>
  );
}
