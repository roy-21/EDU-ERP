"use client";

import { useCallback, useState } from "react";
import { studentsApi } from "@/lib/academicsApi";
import { CATEGORY_LABEL, GROUPS, ItemCard, openBase64 } from "@/components/erp/PortfolioViews";
import { friendlyError, inputClass, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// The student's skills and achievements as the institution sees them: verify, check with the issuer,
// withdraw a verification, or record something the institution itself awarded.
export default function PortfolioPanel({ studentId, canVerify, onMessage, onError }) {
  const load = useCallback(() => studentsApi.portfolio(studentId), [studentId]);
  const { data, reload } = useData(load);
  const [adding, setAdding] = useState(false);
  const [award, setAward] = useState({ category: "AWARD", title: "", dateFrom: "", description: "" });
  const act = async (work, text) => {
    try {
      await work();
      onMessage(text);
      reload();
      return true;
    } catch (err) {
      onError(friendlyError(err));
      return false;
    }
  };
  const verify = (item, verification) => {
    const question = verification === "SELF_DECLARED" ? "Why withdraw the verification?" : verification === "EXTERNALLY_VERIFIED" ? "How was it checked with the issuer?" : "What did you check?";
    const note = window.prompt(question);
    if (note) act(() => studentsApi.verifyPortfolioItem(studentId, item.id, verification, note), verification === "SELF_DECLARED" ? "Verification withdrawn." : `"${item.title}" verified.`);
  };
  if (!data) return null;
  const p = data.profile;
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold text-slate-800">Skills & portfolio</h3>
        <p className="text-xs text-slate-500">Public profile: {p.visibility === "OFF" ? "off" : p.visibility === "LINK" ? "shared by private link" : "public"}{p.visibility !== "OFF" ? ` · seen ${p.views} time(s)` : ""}</p>
      </div>
      {data.items.length === 0 && <p className="text-sm text-slate-500">The student has not added anything yet. They add skills and achievements from the student portal.</p>}
      {GROUPS.map(([key, label, test]) => {
        const list = data.items.filter(test);
        if (!list.length) return null;
        return (
          <div key={key}>
            <p className="mb-1 text-xs font-semibold uppercase text-slate-500">{label}</p>
            <ul className="space-y-2">
              {list.map((item) => (
                <ItemCard key={item.id} item={item} showPrivate
                  onOpenFile={async (e) => { try { openBase64(await studentsApi.portfolioEvidence(studentId, e.id)); } catch (err) { onError(friendlyError(err)); } }}
                  actions={canVerify ? {
                    item: (it) => (
                      <>
                        {it.verification !== "INSTITUTION_VERIFIED" && <button onClick={() => verify(it, "INSTITUTION_VERIFIED")} className="font-medium text-emerald-700">Verify</button>}
                        {it.verification !== "EXTERNALLY_VERIFIED" && it.kind !== "SKILL" && <button onClick={() => verify(it, "EXTERNALLY_VERIFIED")} className="font-medium text-blue-700">Checked with the issuer</button>}
                        {it.verification !== "SELF_DECLARED" && <button onClick={() => verify(it, "SELF_DECLARED")} className="font-medium text-red-600">Withdraw verification</button>}
                        {it.verificationNote && <span className="text-xs text-slate-500">Note: {it.verificationNote}</span>}
                      </>
                    ),
                  } : undefined} />
              ))}
            </ul>
          </div>
        );
      })}
      {canVerify && !adding && <button onClick={() => setAdding(true)} className={secondaryButton}>Record an award or achievement</button>}
      {canVerify && adding && (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3">
          <p className="text-xs text-slate-500">Something this institution awarded or saw: it is added already verified by the institution.</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <select aria-label="Category" value={award.category} onChange={(e) => setAward({ ...award, category: e.target.value })} className={inputClass}>
              {["AWARD", "ACADEMIC", "COMPETITION", "EXTRACURRICULAR", "VOLUNTEER", "PROJECT", "RESEARCH"].map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </select>
            <input aria-label="Award title" placeholder="Title *" value={award.title} maxLength={150} onChange={(e) => setAward({ ...award, title: e.target.value })} className={inputClass} />
            <input aria-label="Award date" type="date" value={award.dateFrom} onChange={(e) => setAward({ ...award, dateFrom: e.target.value })} className={inputClass} />
          </div>
          <input aria-label="Award description" placeholder="Description" value={award.description} maxLength={2000} onChange={(e) => setAward({ ...award, description: e.target.value })} className={inputClass} />
          <div className="flex gap-2">
            <button disabled={!award.title.trim()} onClick={() => act(() => studentsApi.addPortfolioItem(studentId, { kind: "ACHIEVEMENT", ...award }), "Recorded.").then((saved) => { if (!saved) return; setAdding(false); setAward({ category: "AWARD", title: "", dateFrom: "", description: "" }); })} className={`${primaryButton} disabled:opacity-50`}>Record</button>
            <button onClick={() => setAdding(false)} className={secondaryButton}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
