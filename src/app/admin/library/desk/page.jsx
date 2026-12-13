"use client";

import { useState } from "react";
import { lib } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import { label } from "@/components/erp/QuickForm";
import { ScanBox, ScanResult } from "@/components/erp/LibraryViews";
import { ErrorBanner, NoAccess, SystemShell, friendlyError, inputClass, linkButton, money, primaryButton, secondaryButton } from "@/components/erp/ui";
import { openBlob, placeOf } from "@/lib/libraryApi";
import { showTime } from "@/lib/dates";

// The circulation desk. Lend: scan the reader's card, then each book. Return: scan each book.
// A desk reader (QR, barcode or RFID) types the code and presses Enter, so nobody needs the mouse.
const MODES = [
  ["TICKET", "Ticket", "Scan or type the reader's ticket (TK-...). For an allocated book, fetch the copy from where it is kept and confirm the handover; for a book coming back, take it back."],
  ["ISSUE", "Lend", "Scan the reader's card (or type their ID), then scan each book. A reader's ticket hands over their allocated book."],
  ["RETURN", "Take back", "Scan each book, or the reader's ticket, as it comes back. A fine or a waiting reservation is shown at once."],
  ["LOOKUP", "Look up", "Scan anything to see what it is: a book's copy, a reader's card or an ISBN."],
];

function MemberPanel({ member, onClear }) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label(member.type)} · {member.no}</p>
          <p className="text-lg font-bold text-slate-800">{member.name}</p>
        </div>
        {onClear && <button onClick={onClear} className={secondaryButton}>Next reader</button>}
      </div>
      <p className={`rounded-lg p-2 text-sm ${member.canBorrow ? "bg-green-50 text-green-800" : "bg-red-50 text-red-800"}`}>
        {member.canBorrow ? `May borrow ${member.maxLoans - member.open.length} more` : `Cannot borrow: ${member.blockers.join("; ")}`}
      </p>
      <div>
        <p className="text-sm font-semibold text-slate-700">Has now ({member.open.length})</p>
        <ul className="mt-1 space-y-1 text-sm">
          {member.open.length === 0 && <li className="text-slate-500">Nothing.</li>}
          {member.open.map((loan) => (
            <li key={loan.id} className={loan.state === "OVERDUE" ? "text-red-700" : "text-slate-700"}>
              {loan.bookTitle} <span className="font-mono text-xs">{loan.accessionNo}</span> — due {loan.dueOn}{loan.state === "OVERDUE" ? ` (${loan.lateDays} days late, ${money(loan.fineAmount)})` : ""}
            </li>
          ))}
        </ul>
      </div>
      {member.holds.length > 0 && (
        <div>
          <p className="text-sm font-semibold text-slate-700">Reservations</p>
          <ul className="mt-1 space-y-1 text-sm">
            {member.holds.map((hold) => <li key={hold.id}>{hold.bookTitle} — {hold.status === "READY" ? `ready: ${hold.accessionNo} on the reservation shelf` : `#${hold.position} in the queue`}</li>)}
          </ul>
        </div>
      )}
      {member.finesDue > 0 && <p className="text-sm text-red-700">Unpaid fines: {money(member.finesDue)} (take payment on the Fines page).</p>}
    </section>
  );
}

const STAGE_STYLE = { COLLECT: "bg-green-100 text-green-800", RETURN: "bg-blue-100 text-blue-800", EXPIRED: "bg-red-100 text-red-800" };
const STAGE_NAME = { COLLECT: "Allocated · to collect", RETURN: "On loan · to return", RETURNED: "Returned", EXPIRED: "Expired", CANCELLED: "Cancelled", CLOSED: "Closed" };

// One ticket at the desk: what it is for, where the copy is kept, who it belongs to, and the action.
function TicketPanel({ ticket, busy, onCollect, onReturn }) {
  const [damaged, setDamaged] = useState(false);
  const [charge, setCharge] = useState("");
  const [note, setNote] = useState("");
  const { book, hold, loan, member } = ticket;
  return (
    <section className="space-y-3 rounded-xl border-2 border-blue-200 bg-white p-4" aria-label={`Ticket ${ticket.ticketNo}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-2xl font-bold tracking-wider text-slate-900">{ticket.ticketNo}</p>
        <span className={`rounded-full px-3 py-1 text-sm font-medium ${STAGE_STYLE[ticket.stage] || "bg-slate-200 text-slate-700"}`}>{STAGE_NAME[ticket.stage]}</span>
      </div>
      <p className="text-sm text-slate-600">{ticket.message}</p>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="text-slate-500">Book</dt><dd className="font-semibold text-slate-900">{book.title}{book.author ? ` · ${book.author}` : ""}</dd></div>
        <div><dt className="text-slate-500">Copy</dt><dd className="font-mono text-slate-900">{book.accessionNo || "—"}</dd></div>
        <div><dt className="text-slate-500">Kept at</dt><dd className="text-slate-900">{placeOf(book) || "Place not recorded"}{book.callNumber ? ` · call no. ${book.callNumber}` : ""}</dd></div>
        <div><dt className="text-slate-500">Reader</dt><dd className="text-slate-900">{member ? `${member.name} (${member.no})` : (loan || hold)?.borrowerName}</dd></div>
        {ticket.stage === "COLLECT" && <div><dt className="text-slate-500">Collect by</dt><dd className="text-slate-900">{hold.readyUntil}</dd></div>}
        {loan && <div><dt className="text-slate-500">Taken / due</dt><dd className={loan.state === "OVERDUE" ? "font-medium text-red-700" : "text-slate-900"}>{loan.issuedOn} → {loan.dueOn}{loan.lateDays > 0 ? ` · ${loan.lateDays} days late` : ""}</dd></div>}
        {loan && loan.fineAmount > 0 && <div><dt className="text-slate-500">{loan.returnedOn ? "Fine" : "Fine if returned today"}</dt><dd className="font-semibold text-red-700">{money(loan.fineAmount)}</dd></div>}
      </dl>
      {ticket.stage === "COLLECT" && member && !member.canBorrow && <p className="rounded-lg bg-red-50 p-2 text-sm text-red-800">Cannot borrow: {member.blockers.join("; ")}</p>}
      {ticket.stage === "RETURNED" && loan && (
        <button onClick={() => openBlob(lib.receipt(loan.id), `return-receipt-${ticket.ticketNo}.pdf`)} className={secondaryButton}>Print return receipt</button>
      )}
      {ticket.stage === "COLLECT" && (
        <button onClick={onCollect} disabled={busy} className={primaryButton}>Confirm &amp; hand over the book</button>
      )}
      {ticket.stage === "RETURN" && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700"><input type="checkbox" checked={damaged} onChange={(e) => setDamaged(e.target.checked)} /> The book is damaged</label>
          {damaged && (
            <div className="flex flex-wrap gap-2">
              <input aria-label="Damage charge" type="number" min="0" step="0.01" placeholder="Charge ৳" value={charge} onChange={(e) => setCharge(e.target.value)} className={`${inputClass} w-32`} />
              <input aria-label="What is damaged" placeholder="What is damaged *" value={note} onChange={(e) => setNote(e.target.value)} className={`${inputClass} w-64`} />
            </div>
          )}
          <button onClick={() => onReturn(damaged ? { condition: "DAMAGED", damageCharge: charge || 0, note } : {})} disabled={busy || (damaged && !note.trim())} className={primaryButton}>Take the book back</button>
        </div>
      )}
    </section>
  );
}

export default function DeskPage() {
  const { can, isReady } = useMe();
  const [mode, setMode] = useState("TICKET");
  const [ticket, setTicket] = useState(null);
  const [member, setMember] = useState(null);
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [damage, setDamage] = useState({ on: false, charge: "", note: "" });

  if (isReady && !can("library.create", "library.update")) return <NoAccess />;

  const note = (result, code) => setLog((previous) => [{ ...result, code, at: showTime(new Date(), { seconds: true }) }, ...previous].slice(0, 30));
  const ticketAction = async (work, code) => {
    setBusy(true);
    setError("");
    try {
      const view = await work();
      setTicket(view);
      if (view.member) setMember(view.member);
      return view;
    } catch (err) {
      note({ result: "REFUSED", message: friendlyError(err) }, code);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const collect = async () => {
    const view = await ticketAction(() => lib.collectTicket(ticket.ticketNo), ticket.ticketNo);
    if (view) note({ result: "OK", message: `Handed over "${view.book.title}" (${view.book.accessionNo}) to ${view.loan.borrowerName}. Due ${view.loan.dueOn}; the same ticket returns it.` }, view.ticketNo);
  };
  const giveBack = async (body) => {
    const view = await ticketAction(() => lib.returnTicket(ticket.ticketNo, body), ticket.ticketNo);
    if (!view) return;
    const parts = [`"${view.book.title}" returned by ${view.loan.borrowerName}.`];
    if (view.loan.fineAmount > 0) parts.push(`Fine due: ${money(view.loan.fineAmount)}.`);
    if (view.setAside) parts.push(`Allocated to ${view.setAside.borrowerName} (${view.setAside.borrowerNo}), ticket ${view.setAside.ticketNo}: put it on the reservation shelf.`);
    note({ result: view.loan.fineAmount > 0 || view.setAside ? "ALERT" : "OK", message: parts.join(" ") }, view.ticketNo);
  };

  const scan = async (code, source) => {
    if (mode === "TICKET") {
      const view = await ticketAction(() => lib.ticket(code), code);
      if (view) note({ result: ["COLLECT", "RETURN"].includes(view.stage) ? "OK" : "ALERT", message: `${view.ticketNo} — "${view.book.title}": ${view.message}` }, code);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const body = { code, source, action: mode };
      if (mode === "ISSUE" && member && !/^[ST]:/i.test(code)) Object.assign(body, { borrowerType: member.type, borrower: member.id });
      if (mode === "ISSUE" && !member) body.action = "LOOKUP";
      if (mode === "RETURN" && damage.on) Object.assign(body, { condition: "DAMAGED", damageCharge: damage.charge || 0, note: damage.note });
      const result = await lib.scan(body);
      if (result.kind === "MEMBER") setMember(result.member);
      else if (result.member) setMember(result.member);
      if (mode === "ISSUE" && !member && result.kind === "COPY") result.message = `Scan the reader's card first. ${result.message}`;
      if (mode === "RETURN" && damage.on && result.result !== "REFUSED") setDamage({ on: false, charge: "", note: "" });
      setLog((previous) => [{ ...result, code, at: showTime(new Date(), { seconds: true }) }, ...previous].slice(0, 30));
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  const [, title, help] = MODES.find(([key]) => key === mode);
  return (
    <SystemShell title="Circulation Desk" subtitle="Lend and take back books by scanning their QR labels or RFID tags." crumbs={[{ href: "/admin/library", label: "Library" }]}>
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Desk mode">
        {MODES.map(([key, name]) => (
          <button key={key} role="tab" aria-selected={mode === key} onClick={() => { setMode(key); setLog([]); setTicket(null); if (key !== "ISSUE") setMember(null); }}
            className={`rounded-lg px-4 py-2 text-sm font-medium ${mode === key ? "bg-blue-700 text-white" : "border border-slate-300 bg-white text-slate-700"}`}>{name}</button>
        ))}
      </div>
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-sm text-slate-600"><strong>{title}:</strong> {help}</p>
        <ScanBox onScan={scan} busy={busy} label={mode === "TICKET" ? "Reader's ticket" : mode === "ISSUE" && !member ? "Reader's card or ID" : "Book's label or tag"}
          placeholder={mode === "TICKET" ? "Scan the ticket's QR code, or type it, e.g. TK-7KQ4MX" : mode === "ISSUE" && !member ? "Scan the library card, or type S:<student ID> / T:<employee no.>" : "Scan the QR label or RFID tag"} />
        {mode === "TICKET" && ticket && <TicketPanel key={`${ticket.ticketNo}-${ticket.stage}`} ticket={ticket} busy={busy} onCollect={collect} onReturn={giveBack} />}
        {mode === "RETURN" && (
          <div className="flex flex-wrap items-end gap-3 text-sm">
            <label className="flex items-center gap-2 font-medium text-slate-700"><input type="checkbox" checked={damage.on} onChange={(e) => setDamage({ ...damage, on: e.target.checked })} /> The next book is damaged</label>
            {damage.on && (
              <>
                <input aria-label="Damage charge" type="number" min="0" step="0.01" placeholder="Charge ৳" value={damage.charge} onChange={(e) => setDamage({ ...damage, charge: e.target.value })} className={`${inputClass} w-32`} />
                <input aria-label="What is damaged" placeholder="What is damaged *" value={damage.note} onChange={(e) => setDamage({ ...damage, note: e.target.value })} className={`${inputClass} w-64`} />
              </>
            )}
          </div>
        )}
      </section>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <h2 className="font-bold text-slate-800">This session</h2>
          {log.length === 0 && <p className="text-sm text-slate-500">Scans appear here, newest first.</p>}
          {log.map((entry, index) => (
            <div key={`${entry.at}-${index}`}>
              <ScanResult result={entry} big={index === 0} />
              <p className="mt-0.5 text-right text-xs text-slate-400">{entry.at} · {entry.code}</p>
            </div>
          ))}
        </div>
        <div className="space-y-2">
          {member ? <MemberPanel member={member} onClear={() => setMember(null)} /> : (
            <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-600">
              {mode === "ISSUE" ? "No reader chosen yet. Scan their card." : "Readers are shown when you scan a card in Lend or Look up."}
            </p>
          )}
          <p className="text-xs text-slate-500">No card? Type <span className="font-mono">S:</span> and the student ID, or <span className="font-mono">T:</span> and the employee number. Cards are printed on the <a href="/admin/library/qr-rfid" className={linkButton}>QR &amp; RFID</a> page.</p>
        </div>
      </div>
    </SystemShell>
  );
}
