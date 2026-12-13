"use client";

import { useState } from "react";
import { money } from "./ui";

// A reader's own library at a glance: books allocated and waiting to be collected (with the ticket
// and the days left to collect), books they have (days left or days late, the fine so far, the
// ticket to return with), their place in waiting lists, allocations that lapsed, and what they
// returned and when. Used by the student portal and a teacher's My Library page.

const small = "rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
// Days from today in Dhaka (the library's calendar) to a date.
const daysTo = (value) => {
  if (!value) return null;
  const today = new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
  return Math.round((Date.parse(`${value}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
};
const day = (value) => (value ? new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");

export function DaysBadge({ days, collect = false }) {
  if (days === null || days === undefined) return null;
  const [text, style] = days < 0
    ? [`${-days} day${days === -1 ? "" : "s"} late`, "bg-red-100 text-red-800"]
    : days === 0 ? [collect ? "Last day to collect" : "Due today", "bg-amber-100 text-amber-900"]
      : [`${days} day${days === 1 ? "" : "s"} left`, days <= 3 ? "bg-amber-100 text-amber-900" : "bg-green-100 text-green-800"];
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{text}</span>;
}

// The ticket number, large, with its QR code for the desk to scan.
export function Ticket({ no, qr, compact = false }) {
  return (
    <div className={`flex items-center gap-3 rounded-lg border-2 border-dashed border-blue-300 bg-blue-50 ${compact ? "p-2" : "p-3"}`}>
      {/* The SVG is made by the server's QR encoder from the ticket number only. */}
      {qr && <div className={`${compact ? "h-16 w-16" : "h-24 w-24"} shrink-0 bg-white`} role="img" aria-label={`QR code of ticket ${no}`} dangerouslySetInnerHTML={{ __html: qr }} />}
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-blue-800">Ticket</p>
        <p className={`font-mono font-bold tracking-wider text-blue-950 ${compact ? "text-lg" : "text-2xl"}`}>{no}</p>
        <p className="text-xs text-blue-900">Show this at the library desk.</p>
      </div>
    </div>
  );
}

function Section({ title, count, children }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold text-slate-700">{title}{count !== undefined ? ` (${count})` : ""}</h3>
      {children}
    </section>
  );
}

// Online fine payments and receipts are optional: `online` ({ bkash, sandbox }) with `onPay`, and
// `onReceipt(loan)` / `payments` with `onPaymentReceipt(payment)`.
export default function ReaderBoard({ loans, holds, lapsed = [], stats, maxLoans, finesDue = 0, readOnly = false, canRenew, onRenew, onCancel,
  online, onPay, onReceipt, payments = [], onPaymentReceipt }) {
  const [shown, setShown] = useState(null);
  const [paying, setPaying] = useState(false);
  const open = loans.filter((loan) => !loan.returnedOn);
  const returned = loans.filter((loan) => loan.returnedOn);
  const ready = holds.filter((hold) => hold.status === "READY");
  const waiting = holds.filter((hold) => hold.status === "WAITING");

  return (
    <div className="space-y-5">
      {stats && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[["Books this year", stats.thisYear], ["Borrowed in all", stats.total], ["Returned on time", stats.onTimeRate === null ? "—" : `${stats.onTimeRate}%`], ["Fines paid", money(stats.finesPaid)]].map(([name, value]) => (
            <div key={name} className="rounded-lg border border-slate-200 bg-white p-3"><p className="text-xs text-slate-500">{name}</p><p className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{value}</p></div>
          ))}
        </div>
      )}
      {finesDue > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
          <p>Unpaid library fines: <strong>{money(finesDue)}</strong>. Borrowing is blocked until they are paid{online?.bkash && onPay ? ", online or at the library desk." : " at the library desk."}</p>
          {online?.bkash && onPay && !readOnly && (
            <button disabled={paying} onClick={async () => { setPaying(true); try { await onPay(); } finally { setPaying(false); } }}
              className="rounded-lg bg-pink-700 px-4 py-2 text-sm font-semibold text-white hover:bg-pink-800 disabled:opacity-60">
              {paying ? "Opening bKash..." : `Pay ${money(finesDue)} with bKash`}{online.sandbox ? " (test)" : ""}
            </button>
          )}
        </div>
      )}

      {ready.length > 0 && (
        <Section title={readOnly ? "Allocated, waiting to be collected" : "Allocated to me: collect at the desk"} count={ready.length}>
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {ready.map((hold) => (
              <li key={hold.id} className="space-y-2 rounded-xl border border-green-300 bg-green-50 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-semibold text-slate-900">{hold.bookTitle}</p>
                  <DaysBadge days={hold.daysLeft ?? daysTo(hold.readyUntil)} collect />
                </div>
                <p className="text-sm text-green-900">Collect by <strong>{day(hold.readyUntil)}</strong>. If it is not collected by then, the allocation is cancelled and the book goes to the next reader.</p>
                {hold.ticketNo && <Ticket no={hold.ticketNo} qr={hold.ticketQr} />}
                {!readOnly && onCancel && <button onClick={() => onCancel(hold)} className={small}>I don&apos;t need it any more</button>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={readOnly ? "Books they have" : "Books I have"} count={`${open.length}${maxLoans ? ` of ${maxLoans}` : ""}`}>
        {open.length === 0 ? <p className="text-sm text-slate-500">None right now.</p> : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {open.map((loan) => (
              <li key={loan.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className={`font-medium ${loan.state === "OVERDUE" ? "text-red-800" : "text-slate-900"}`}>{loan.bookTitle}</p>
                    <p className="text-xs text-slate-500">
                      {[loan.accessionNo, `taken ${day(loan.issuedOn)}`, `due ${day(loan.dueOn)}`, loan.renewals ? `renewed ${loan.renewals}×` : ""].filter(Boolean).join(" · ")}
                    </p>
                    {loan.state === "OVERDUE" && <p className="text-xs font-medium text-red-700">Fine so far {money(loan.fineAmount)} — it grows each late day until the book is back.</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <DaysBadge days={loan.daysLeft ?? daysTo(loan.dueOn)} />
                    {loan.ticketNo && <button onClick={() => setShown(shown === loan.id ? null : loan.id)} aria-expanded={shown === loan.id} className={small}>{shown === loan.id ? "Hide ticket" : "Ticket"}</button>}
                    {!readOnly && onRenew && canRenew?.(loan) && <button onClick={() => onRenew(loan)} className={small}>Renew</button>}
                  </div>
                </div>
                {shown === loan.id && <Ticket no={loan.ticketNo} qr={loan.ticketQr} compact />}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Waiting list" count={waiting.length}>
        {waiting.length === 0 ? <p className="text-sm text-slate-500">Not waiting for anything.</p> : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
            {waiting.map((hold) => (
              <li key={hold.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <div>
                  <p className="font-medium text-slate-900">{hold.bookTitle}</p>
                  <p className="text-xs text-slate-500">#{hold.position} in the queue · {hold.expectedBy ? `may be ready around ${day(hold.expectedBy)}` : "no date yet"}. You get a ticket by email{hold.collectDays ? ` and have ${hold.collectDays} days to collect` : ""} when it is allocated.</p>
                </div>
                {!readOnly && onCancel && <button onClick={() => onCancel(hold)} className={small}>Leave the queue</button>}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {lapsed.length > 0 && (
        <Section title="Allocations not collected in time" count={lapsed.length}>
          <ul className="space-y-1 text-sm text-slate-700">
            {lapsed.map((hold) => <li key={hold.id}>{hold.bookTitle} — ticket <span className="font-mono">{hold.ticketNo}</span>, kept until {day(hold.readyUntil)}, then passed on.</li>)}
          </ul>
        </Section>
      )}

      {returned.length > 0 && (
        <Section title="Returned" count={returned.length}>
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-3 py-2">Book</th><th className="px-3 py-2">Taken</th><th className="px-3 py-2">Due</th><th className="px-3 py-2">Returned</th><th className="px-3 py-2">On time?</th><th className="px-3 py-2">Fine</th>{onReceipt && <th className="px-3 py-2" />}</tr>
              </thead>
              <tbody>
                {returned.map((loan) => {
                  const late = loan.lateDays > 0;
                  return (
                    <tr key={loan.id} className="border-b border-slate-100">
                      <td className="px-3 py-2">{loan.bookTitle}{loan.ticketNo && <span className="block font-mono text-xs text-slate-500">{loan.ticketNo}</span>}</td>
                      <td className="px-3 py-2">{day(loan.issuedOn)}</td>
                      <td className="px-3 py-2">{day(loan.dueOn)}</td>
                      <td className="px-3 py-2">{loan.state === "LOST" ? "Lost" : day(loan.returnedOn)}</td>
                      <td className={`px-3 py-2 ${late ? "text-red-700" : "text-green-700"}`}>{loan.state === "LOST" ? "—" : late ? `${loan.lateDays} day${loan.lateDays === 1 ? "" : "s"} late` : "On time"}</td>
                      <td className="px-3 py-2">{loan.fineAmount > 0 ? `${money(loan.fineAmount)} · ${loan.fineStatus.toLowerCase()}` : "—"}</td>
                      {onReceipt && <td className="px-3 py-2"><button onClick={() => onReceipt(loan)} className={small} aria-label={`Receipt for ${loan.bookTitle}`}>Receipt</button></td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {payments.length > 0 && (
        <Section title="Online fine payments" count={payments.length}>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white text-sm">
            {payments.map((payment) => (
              <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span>{money(payment.amount)} · {new Date(payment.createdAt).toLocaleString("en-GB")} · <strong>{payment.status === "Completed" ? "Paid" : payment.status === "Review" ? "Being checked by the library" : payment.status}</strong>
                  {payment.receiptNo && <span className="text-slate-500"> · {payment.receiptNo} · bKash {payment.trxId}</span>}</span>
                {payment.status === "Completed" && onPaymentReceipt && <button onClick={() => onPaymentReceipt(payment)} className={small}>Receipt</button>}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
