"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { printCards } from "@/lib/idCard";
import { idCardApi } from "@/lib/peopleApi";
import { dayLabel } from "@/components/erp/ExamParts";
import { CardFaces, CardState } from "@/components/erp/IdCardParts";
import { ErrorBanner, ViewModal, dangerButton, friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const PAST = { LOST: "Lost", REPLACED: "Replaced", CANCELLED: "Cancelled", ISSUED: "In use" };

// One student's card: both sides, its chip, what happened to it, and the earlier ones.
export default function CardModal({ row, onClose, onChanged }) {
  const card = row.card;
  const load = useCallback(() => Promise.all([card ? idCardApi.print([card.id], true) : null, idCardApi.history(row.id)]), [card, row.id]);
  const { data, error } = useData(load);
  const [face, history] = data || [];
  const [chip, setChip] = useState(card?.chipNo || "");
  const [problem, setProblem] = useState("");
  const run = async (work, message) => {
    setProblem("");
    try {
      await work();
      onChanged(message);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const ask = (question, work) => {
    const note = window.prompt(question, "");
    if (note !== null) work(note);
  };
  const print = async () => {
    setProblem("");
    try {
      printCards(await idCardApi.print([card.id]), false);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <ViewModal title={`${row.name} (${row.studentNo})`} wide onClose={onClose}>
      <div className="space-y-5">
        <ErrorBanner message={error || problem} />
        <p className="flex flex-wrap items-center gap-3 text-sm text-slate-600"><CardState state={row.state} />{row.section}{card && <span>Good until {dayLabel(card.validUntil)}</span>}{!row.hasPhoto && <Link href="/admin/student/information" className="text-amber-800 underline">No photo yet: add it to the student&apos;s documents</Link>}</p>
        {row.asked && <p className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">This student asked for a new card: {row.asked.toLowerCase()}. The request is finished when the card is handed over.</p>}
        {face?.cards[0] && <div className="overflow-x-auto"><CardFaces design={face.design} institution={face.institution} card={face.cards[0]} /></div>}
        <div className="flex flex-wrap gap-2">
          {!card && <button onClick={() => run(() => idCardApi.issue({ studentIds: [row.id] }), `A new card was made for ${row.name}.`)} className={primaryButton}>Make a Card</button>}
          {card && <button onClick={print} className={primaryButton}>Print</button>}
          {card && !card.handedAt && <button onClick={() => run(() => idCardApi.handOver(card.id), `The card was handed to ${row.name}.`)} className={secondaryButton}>Handed Over</button>}
          {card && <button onClick={() => ask("Why is a new card made? The old one stops working.", (note) => run(() => idCardApi.issue({ studentIds: [row.id], replace: true, note }), `${row.name} has a new card. The old one no longer works.`))} className={secondaryButton}>Replace</button>}
          {card && <button onClick={() => ask("When and where was it lost? (optional)", (note) => run(() => idCardApi.lost(card.id, note), "The card is marked lost and no longer works."))} className={secondaryButton}>Mark Lost</button>}
          {card && <button onClick={() => ask("Why is this card cancelled?", (note) => run(() => idCardApi.cancel(card.id, note), "The card is cancelled."))} className={`${dangerButton} px-3`}>Cancel Card</button>}
        </div>
        {card && (
          <form onSubmit={(event) => { event.preventDefault(); run(() => idCardApi.setChip(card.id, chip.trim()), chip.trim() ? "The chip number is kept. The library desk can read it now." : "The chip number was removed."); }} className="flex flex-wrap items-end gap-2 border-t border-slate-200 pt-4">
            <label className="min-w-0 flex-1 text-sm font-medium text-slate-700">RFID or NFC chip number, if the card has one
              <input id="card-chip" value={chip} onChange={(e) => setChip(e.target.value)} maxLength={64} autoComplete="off" placeholder="Hold the card to a reader, or type it" className={`${inputClass} mt-1`} />
            </label>
            <button type="submit" className={secondaryButton}>Keep Number</button>
          </form>
        )}
        {history?.length > 0 && (
          <div className="border-t border-slate-200 pt-4">
            <h3 className="font-semibold text-slate-800">All cards</h3>
            <ul className="mt-2 space-y-1 text-sm text-slate-700">
              {history.map((item) => <li key={item.id}>Card {item.copyNo}: {PAST[item.status]}, given {dayLabel(item.issuedOn)}{item.closedAt ? `, ended ${dayLabel(item.closedAt.slice(0, 10))}` : ""}{item.note ? `. ${item.note}` : ""}</li>)}
            </ul>
          </div>
        )}
      </div>
    </ViewModal>
  );
}
