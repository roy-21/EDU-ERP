"use client";

import { useCallback, useState } from "react";
import { idCardApi } from "@/lib/peopleApi";
import { dayLabel } from "@/components/erp/ExamParts";
import { CardFaces } from "@/components/erp/IdCardParts";
import { friendlyError, secondaryButton, useData } from "@/components/erp/ui";

const ENDED = { LOST: "Reported lost", REPLACED: "Replaced", CANCELLED: "Cancelled" };

// The student's ID card on the screen, and the button for a lost one. Shown once a card was made.
export default function IdCardSection({ student }) {
  const load = useCallback(() => idCardApi.mine(student || undefined), [student]);
  const { data, reload } = useData(load);
  const [problem, setProblem] = useState("");
  const card = data?.cards[0];
  if (!card) return null;
  const lost = async () => {
    if (!window.confirm("Report this card as lost? It stops working at once, and cannot be used again even if you find it.")) return;
    try {
      await idCardApi.reportLost(student || undefined);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <section id="id-card" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h2 className="font-bold text-slate-800">Student ID Card</h2>
      {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
      {card.status === "ISSUED" ? (
        <>
          <div className="overflow-x-auto"><CardFaces design={data.design} institution={data.institution} card={card} /></div>
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-600">
            <span>{card.handedAt ? `Good until ${dayLabel(card.validUntil)}.` : "Your card is ready. Collect it from the office."}</span>
            <button onClick={lost} className={secondaryButton}>Report as Lost</button>
          </div>
        </>
      ) : <p className="text-sm text-slate-700">{ENDED[card.status]}{card.closedAt ? ` on ${dayLabel(card.closedAt.slice(0, 10))}` : ""}. Ask for a new one under Requests.</p>}
    </section>
  );
}
