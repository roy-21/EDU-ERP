"use client";

import { useCallback, useState } from "react";
import { assistantApi } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, filterClass, formatDateTime, friendlyError, linkButton, useData } from "@/components/erp/ui";
import { CRUMBS, Notice, Pill, SectionTabs, textareaClass } from "../_components/assistantUi";

// The internal check of the assistant's answers. Only people with this permission see it; the
// person who asked never does. "No" sends the question to a responsible person for the right
// answer, which is reviewed like any other before the assistant learns it.

const SOURCE = { DOCUMENT: "From a document", KNOWLEDGE: "From an approved answer", ERP: "From live CERIMS records" };

function WrongForm({ item, onClose, onDone }) {
  const [comment, setComment] = useState("");
  return (
    <FormModal title="Mark the answer incorrect" submitLabel="Mark incorrect" submitDisabled={comment.trim().length < 3} onClose={onClose}
      onSubmit={async () => {
        await assistantApi.verify(item.id, "NO", comment);
        onDone("Recorded. The question went to a responsible person for the right answer; it is reviewed before the assistant uses it.");
      }}>
      <div className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm sm:col-span-2">
        <p><span className="font-medium">Question:</span> {item.question}</p>
        <p className="whitespace-pre-line"><span className="font-medium">Assistant answered:</span> {item.answer}</p>
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="v-comment" className="mb-1 block text-sm font-medium text-slate-700">What is wrong or missing? *</label>
        <textarea id="v-comment" rows={4} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} className={textareaClass} />
      </div>
    </FormModal>
  );
}

export default function VerifyPage() {
  const { can, isReady } = useMe();
  const canVerify = can("voice-ai.verify_answers");
  const [filters, setFilters] = useState({ verdict: "UNVERIFIED", search: "" });
  const load = useCallback(() => (canVerify ? assistantApi.verifications(filters) : Promise.resolve([])), [canVerify, filters]);
  const { data, error, isLoading, reload } = useData(load);
  const [wrong, setWrong] = useState(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");

  if (!isReady) return null;
  if (!canVerify) return <NoAccess />;
  const markRight = async (item) => {
    setProblem("");
    try {
      await assistantApi.verify(item.id, "YES", "");
      setNotice("Marked correct.");
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };

  return (
    <SystemShell title="AI Answer Verification" crumbs={CRUMBS} subtitle="Check the assistant's answers. This is internal: the person who asked never sees it.">
      <SectionTabs can={can} />
      <ErrorBanner message={error || problem} />
      <Notice text={notice} />
      <div className="flex flex-wrap gap-2">
        <select aria-label="Verdict" value={filters.verdict} onChange={(e) => setFilters({ ...filters, verdict: e.target.value })} className={filterClass}>
          <option value="UNVERIFIED">Not checked yet</option><option value="YES">Marked correct</option><option value="NO">Marked incorrect</option><option value="">All</option>
        </select>
        <input aria-label="Search" placeholder="Search questions" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} className={filterClass} />
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-1">
        <DataTable columns={["Question", "Assistant's answer", "Source", "Asked", "Check", ""]} isLoading={isLoading} hasRows={(data || []).length > 0}
          emptyMessage="No answers to show.">
          {(data || []).map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="max-w-xs px-4 py-3 font-medium text-slate-800">{item.question}<span className="block text-xs font-normal text-slate-400">{item.askerName} ({item.askerRole}){item.channel === "VOICE" ? " · voice" : ""}</span></td>
              <td className="max-w-sm px-4 py-3 text-slate-700"><span className="line-clamp-4 whitespace-pre-line">{item.answer}</span></td>
              <td className="px-4 py-3 text-slate-600">{SOURCE[item.answerSource] || item.answerSource}{item.sources?.[0]?.title && <span className="block text-xs text-slate-400">{item.sources[0].title}</span>}</td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-500">{formatDateTime(item.askedAt)}</td>
              <td className="px-4 py-3">
                {item.verdict === "YES" && <Pill tone="green">Correct</Pill>}
                {item.verdict === "NO" && <Pill tone="red">Incorrect</Pill>}
                {!item.verdict && <Pill>Not checked</Pill>}
                {item.verdict && <span className="mt-1 block text-xs text-slate-500">{item.verifiedBy} · {formatDateTime(item.verifiedAt)}</span>}
                {item.comment && <span className="block max-w-[14rem] text-xs text-slate-600">{item.comment}</span>}
              </td>
              <td className="px-4 py-3">
                <div className="flex flex-col gap-1.5">
                  {item.verdict !== "YES" && <button onClick={() => markRight(item)} className={linkButton}>✓ Yes, correct</button>}
                  {item.verdict !== "NO" && <button onClick={() => setWrong(item)} className="text-left text-sm font-medium text-red-600 hover:text-red-800">✗ No, incorrect</button>}
                </div>
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
      {wrong && <WrongForm item={wrong} onClose={() => setWrong(null)} onDone={(text) => { setWrong(null); setNotice(text); reload(); }} />}
    </SystemShell>
  );
}
