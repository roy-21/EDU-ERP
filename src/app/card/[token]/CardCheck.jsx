"use client";

import { useCallback } from "react";
import { idCardApi } from "@/lib/peopleApi";
import { useData } from "@/components/erp/ui";

const RESULT = {
  VALID: ["✓", "This card is good", "border-green-300 bg-green-50 text-green-900"],
  EXPIRED: ["✕", "This card is out of date", "border-amber-300 bg-amber-50 text-amber-900"],
  LOST: ["✕", "This card was reported lost. Do not accept it.", "border-red-300 bg-red-50 text-red-900"],
  REPLACED: ["✕", "This card was replaced by a newer one. Do not accept it.", "border-red-300 bg-red-50 text-red-900"],
  CANCELLED: ["✕", "This card was cancelled. Do not accept it.", "border-red-300 bg-red-50 text-red-900"],
  LEFT: ["✕", "The holder is no longer a student there. Do not accept it.", "border-red-300 bg-red-50 text-red-900"],
};
const nice = (value) => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default function CardCheck({ token }) {
  const load = useCallback(() => idCardApi.check(token), [token]);
  const { data, error } = useData(load);
  if (error) return <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{error}</p>;
  if (!data) return <p role="status" className="text-sm text-slate-600">Checking…</p>;
  const [icon, text, tone] = RESULT[data.result];
  return (
    <div className="space-y-4">
      <p role="status" className={`flex items-start gap-3 rounded-xl border p-4 font-medium ${tone}`}><span aria-hidden className="text-xl leading-6">{icon}</span>{text}</p>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {[["Name", data.name], ["Student ID", data.studentNo], ["Program", data.program], ["Good until", data.validUntil && nice(data.validUntil)], ["Institution", data.institution]]
          .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="font-medium text-slate-900">{value}</dd></div>)}
      </dl>
      {data.result === "VALID" ? <p className="text-sm text-slate-600">Compare the name and the photo on the card with the person in front of you.</p>
        : <p className="text-sm text-slate-600">If you found it, please return it to {data.institution}{data.address ? `, ${data.address}` : ""}{data.phone ? `. Phone: ${data.phone}` : "."}</p>}
    </div>
  );
}
