"use client";

import { backHtml, frontHtml } from "@/lib/idCard";

export const CARD_STATE = {
  NONE: ["No card", "bg-slate-100 text-slate-700"], READY: ["To hand over", "bg-blue-50 text-blue-800"], GOOD: ["Good", "bg-emerald-50 text-emerald-800"],
  EXPIRING: ["Ends within 30 days", "bg-amber-50 text-amber-900"], EXPIRED: ["Out of date", "bg-red-50 text-red-800"], LOST: ["Lost", "bg-red-50 text-red-800"],
};
export const CardState = ({ state }) => <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${CARD_STATE[state][1]}`}>{CARD_STATE[state][0]}</span>;

// Both sides as they print. The markup is made in lib/idCard with every text escaped.
export function CardFaces({ design, institution, card, backToo = true }) {
  return (
    <div className="flex flex-wrap gap-4" role="img" aria-label={`ID card of ${card.name}, ${card.studentNo}`}>
      <div dangerouslySetInnerHTML={{ __html: frontHtml(design, institution, card) }} />
      {backToo && <div dangerouslySetInnerHTML={{ __html: backHtml(design, card) }} />}
    </div>
  );
}
