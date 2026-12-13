"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { assistantApi, fileToBase64 } from "@/lib/assistantApi";
import { useMe } from "@/lib/useMe";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, ViewModal, filterClass, formatDateTime, friendlyError, inputClass, linkButton, primaryButton, useData } from "@/components/erp/ui";
import { CRUMBS, Notice, Pill, SectionTabs, textareaClass } from "../_components/assistantUi";
import LeaveApprovalFields, { leaveApprovalReady } from "@/components/assistant/LeaveApprovalFields";

// Leave of responsible persons. Approved leave makes a person unavailable for new questions on
// its dates (for everything, or for some categories only); it starts and ends by itself.

const STATUS = { PENDING: ["Waiting", "amber"], APPROVED: ["Approved", "green"], REJECTED: ["Rejected", "red"], CANCELLED: ["Cancelled", "slate"] };
const TYPES = [["CASUAL", "Casual"], ["SICK", "Sick"], ["ANNUAL", "Annual"], ["OFFICIAL", "Official duty"], ["OTHER", "Other"]];
// Today on the user's own calendar (toISOString would give the UTC date, a day behind before 6 am in Dhaka).
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

const LeaveStatus = ({ leave }) => {
  const [label, tone] = STATUS[leave.status] || [leave.status, "slate"];
  return (
    <span className="flex flex-col items-start gap-1">
      <Pill tone={tone}>{label}</Pill>
      {leave.isActiveToday && <Pill tone="blue">On leave today</Pill>}
      {leave.expiredAt && <span className="text-xs text-slate-500">Ended</span>}
      <ApplicationLink leave={leave} />
    </span>
  );
};

// The leave's application in Application Management, and where its signature flow stands.
const ApplicationLink = ({ leave }) => {
  const app = leave.application;
  if (!app) return null;
  return (
    <span className="text-xs text-slate-500">
      <Link href={`/admin/application/${app.id}`} className="font-medium text-blue-600 hover:text-blue-800">{app.referenceNo}</Link>
      {app.status === "IN_PROGRESS" && <span className="block">{app.waitingForDecision ? "Waiting for the decision" : `Waiting for: ${app.currentStep}`}{app.stepCount ? ` · ${app.stepsDone}/${app.stepCount} signed` : ""}</span>}
    </span>
  );
};

const scopeText = (leave) => (leave.scope === "FULL" ? "All responsibilities" : `Only: ${(leave.categoryNames || []).join(", ") || "—"}`);
const dates = (leave) => {
  const start = leave.approvedStart || leave.startDate;
  const end = leave.approvedEnd || leave.endDate;
  return start === end ? start : `${start} → ${end}`;
};

function ApplyForm({ categories, onClose, onDone }) {
  const [form, setForm] = useState({ title: "", reason: "", leaveType: "CASUAL", scope: "FULL", categoryIds: [], startDate: today(), endDate: today(), comments: "" });
  const [file, setFile] = useState(null);
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const toggle = (id) => setForm({ ...form, categoryIds: form.categoryIds.includes(id) ? form.categoryIds.filter((item) => item !== id) : [...form.categoryIds, id] });
  return (
    <FormModal title="Apply for leave" submitLabel="Submit application" onClose={onClose}
      submitDisabled={!form.title.trim() || !form.reason.trim() || (form.scope === "CATEGORY" && form.categoryIds.length === 0)}
      onSubmit={async () => {
        const body = { ...form };
        if (file) Object.assign(body, { documentName: file.name, documentBase64: await fileToBase64(file) });
        await assistantApi.applyLeave(body);
        onDone("Submitted. It goes through the signature flow in Application Management; you can follow it from its reference number.");
      }}>
      <div className="sm:col-span-2">
        <label htmlFor="l-title" className="mb-1 block text-sm font-medium text-slate-700">Title *</label>
        <input id="l-title" value={form.title} onChange={set("title")} maxLength={150} className={inputClass} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="l-reason" className="mb-1 block text-sm font-medium text-slate-700">Reason *</label>
        <textarea id="l-reason" rows={3} value={form.reason} onChange={set("reason")} maxLength={1000} className={textareaClass} />
      </div>
      <div>
        <label htmlFor="l-type" className="mb-1 block text-sm font-medium text-slate-700">Leave type</label>
        <select id="l-type" value={form.leaveType} onChange={set("leaveType")} className={inputClass}>{TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
      </div>
      <div>
        <label htmlFor="l-scope" className="mb-1 block text-sm font-medium text-slate-700">Leave from</label>
        <select id="l-scope" value={form.scope} onChange={set("scope")} className={inputClass}>
          <option value="FULL">All my responsibilities</option>
          <option value="CATEGORY">Some categories only</option>
        </select>
      </div>
      {form.scope === "CATEGORY" && (
        <fieldset className="sm:col-span-2">
          <legend className="mb-1 text-sm font-medium text-slate-700">Categories *</legend>
          {categories.length === 0 ? <p className="text-sm text-slate-500">No categories are set up.</p> : (
            <div className="flex flex-wrap gap-3">
              {categories.map((category) => (
                <label key={category.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.categoryIds.includes(category.id)} onChange={() => toggle(category.id)} />{category.name}</label>
              ))}
            </div>
          )}
        </fieldset>
      )}
      <div>
        <label htmlFor="l-start" className="mb-1 block text-sm font-medium text-slate-700">From *</label>
        <input id="l-start" type="date" value={form.startDate} onChange={set("startDate")} className={inputClass} />
      </div>
      <div>
        <label htmlFor="l-end" className="mb-1 block text-sm font-medium text-slate-700">To *</label>
        <input id="l-end" type="date" value={form.endDate} min={form.startDate} onChange={set("endDate")} className={inputClass} />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="l-doc" className="mb-1 block text-sm font-medium text-slate-700">Supporting document (optional — PDF, Word or picture, up to 3 MB)</label>
        <input id="l-doc" type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] || null)} className="text-sm" />
      </div>
      <div className="sm:col-span-2">
        <label htmlFor="l-comments" className="mb-1 block text-sm font-medium text-slate-700">Comments</label>
        <input id="l-comments" value={form.comments} onChange={set("comments")} maxLength={1000} className={inputClass} />
      </div>
    </FormModal>
  );
}

function DecideModal({ leave, onClose, onDone }) {
  const [form, setForm] = useState({ startDate: leave.startDate, endDate: leave.endDate, note: "", scope: leave.scope, categoryIds: leave.categoryIds || [] });
  const [problem, setProblem] = useState("");
  const set = (key) => (event) => setForm({ ...form, [key]: event.target.value });
  const download = async () => {
    try {
      const doc = await assistantApi.leaveDocument(leave.id);
      const link = document.createElement("a");
      link.href = `data:${doc.mimeType};base64,${doc.contentBase64}`;
      link.download = doc.name;
      link.click();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const act = async (work, message) => {
    setProblem("");
    try {
      await work();
      onDone(message);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <ViewModal title={`Leave application: ${leave.userName}`} onClose={onClose}>
      <div className="space-y-4 p-5 text-sm">
        <ErrorBanner message={problem} />
        <dl className="grid grid-cols-3 gap-2">
          <dt className="text-slate-500">Title</dt><dd className="col-span-2 font-medium">{leave.title}</dd>
          <dt className="text-slate-500">Reason</dt><dd className="col-span-2 whitespace-pre-line">{leave.reason}</dd>
          <dt className="text-slate-500">Type</dt><dd className="col-span-2">{TYPES.find(([value]) => value === leave.leaveType)?.[1] || leave.leaveType}</dd>
          <dt className="text-slate-500">Leave from</dt><dd className="col-span-2">{scopeText(leave)}</dd>
          <dt className="text-slate-500">Asked for</dt><dd className="col-span-2">{leave.startDate} → {leave.endDate}</dd>
          {leave.comments && <><dt className="text-slate-500">Comments</dt><dd className="col-span-2">{leave.comments}</dd></>}
          {leave.hasDocument && <><dt className="text-slate-500">Document</dt><dd className="col-span-2"><button onClick={download} className={linkButton}>{leave.documentName}</button></dd></>}
        </dl>
        {leave.application && (
          <p className="rounded-lg bg-slate-50 p-3">
            Application <Link href={`/admin/application/${leave.application.id}`} className="font-medium text-blue-600">{leave.application.referenceNo}</Link>
            {leave.status === "PENDING" && !leave.application.waitingForDecision && <> is waiting for <span className="font-medium">{leave.application.currentStep}</span>. The decision opens after every signature; you can send it to someone for a signature from the application page.</>}
            {leave.status === "PENDING" && leave.application.waitingForDecision && <> has every signature it needs — or a step was declined (see the application). Decide below.</>}
          </p>
        )}
        {leave.status === "PENDING" && (!leave.application || leave.application.waitingForDecision) && (
          <div className="space-y-3 rounded-lg border border-slate-200 p-3">
            <LeaveApprovalFields value={form} onChange={setForm} />
            <label className="block text-slate-700">Comment (required to reject)<input value={form.note} onChange={set("note")} maxLength={1000} className={inputClass} /></label>
            <div className="flex flex-wrap gap-3">
              <button disabled={!leaveApprovalReady(form)} onClick={() => act(() => assistantApi.approveLeave(leave.id, form), "Approved. On these dates the person gets no new questions for what the leave covers; it ends by itself and they are active again the next day.")} className={`${primaryButton} disabled:opacity-50`}>Approve</button>
              <button disabled={!form.note.trim()} onClick={() => act(() => assistantApi.rejectLeave(leave.id, form.note), "Rejected.")} className="rounded-lg px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-40">Reject</button>
            </div>
          </div>
        )}
        {leave.history?.length > 0 && (
          <section>
            <h3 className="mb-1 font-semibold text-slate-800">History</h3>
            <ul className="space-y-1">
              {leave.history.map((item, index) => <li key={index} className="text-slate-600"><span className="font-medium">{item.action}</span> · {item.actor} · {formatDateTime(item.at)}{item.note ? ` — ${item.note}` : ""}</li>)}
            </ul>
          </section>
        )}
      </div>
    </ViewModal>
  );
}

export default function LeavePage() {
  const { can, isReady } = useMe();
  const canApply = can("voice-ai.answer_questions");
  const canManage = can("voice-ai.manage_leave");
  const [status, setStatus] = useState("PENDING");
  const loadMine = useCallback(() => (canApply ? Promise.all([assistantApi.myLeaves(), assistantApi.categories()]) : Promise.resolve([[], []])), [canApply]);
  const loadAll = useCallback(() => (canManage ? assistantApi.leaves({ status }) : Promise.resolve([])), [canManage, status]);
  const mine = useData(loadMine);
  const all = useData(loadAll);
  const [applying, setApplying] = useState(false);
  const [opened, setOpened] = useState(null);
  const [notice, setNotice] = useState("");
  const [myLeaves, categories] = mine.data || [[], []];

  if (!isReady) return null;
  if (!canApply && !canManage) return <NoAccess />;
  const open = async (id) => setOpened(await assistantApi.leave(id));

  return (
    <SystemShell title="Leave" crumbs={CRUMBS} subtitle="While leave is approved, no new questions go to the person for the responsibilities it covers. It starts and ends on its dates without anyone signing in.">
      <SectionTabs can={can} />
      <ErrorBanner message={mine.error || all.error} />
      <Notice text={notice} />

      {canApply && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-slate-800">My leave</h2>
            <button onClick={() => setApplying(true)} className={primaryButton}>Apply for leave</button>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-1">
            <DataTable columns={["Title", "Leave from", "Dates", "Status", "Decision", ""]} isLoading={mine.isLoading} hasRows={myLeaves.length > 0} emptyMessage="No leave applications.">
              {myLeaves.map((leave) => (
                <tr key={leave.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3 font-medium text-slate-800">{leave.title}</td>
                  <td className="px-4 py-3 text-slate-600">{scopeText(leave)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{dates(leave)}</td>
                  <td className="px-4 py-3"><LeaveStatus leave={leave} /></td>
                  <td className="px-4 py-3 text-slate-600">{leave.decidedBy ? `${leave.decidedBy}${leave.decisionNote ? `: ${leave.decisionNote}` : ""}` : "—"}</td>
                  <td className="px-4 py-3">{leave.status === "PENDING" && (
                    <button onClick={async () => { await assistantApi.cancelLeave(leave.id); setNotice("Cancelled."); mine.reload(); }} className={linkButton}>Cancel</button>
                  )}</td>
                </tr>
              ))}
            </DataTable>
          </div>
        </section>
      )}

      {canManage && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold text-slate-800">Leave applications</h2>
            <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className={filterClass}>
              <option value="PENDING">Waiting</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="ALL">All</option>
            </select>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-1">
            <DataTable columns={["Person", "Title", "Leave from", "Dates", "Status", ""]} isLoading={all.isLoading} hasRows={(all.data || []).length > 0} emptyMessage="No applications.">
              {(all.data || []).map((leave) => (
                <tr key={leave.id} className="border-b border-slate-100 align-top">
                  <td className="px-4 py-3 font-medium text-slate-800">{leave.userName}<span className="block text-xs text-slate-400">{formatDateTime(leave.createdAt)}</span></td>
                  <td className="px-4 py-3 text-slate-700">{leave.title}</td>
                  <td className="px-4 py-3 text-slate-600">{scopeText(leave)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-600">{dates(leave)}</td>
                  <td className="px-4 py-3"><LeaveStatus leave={leave} /></td>
                  <td className="px-4 py-3"><button onClick={() => open(leave.id)} className={linkButton}>{leave.status === "PENDING" ? "Review" : "View"}</button></td>
                </tr>
              ))}
            </DataTable>
          </div>
        </section>
      )}

      {applying && <ApplyForm categories={categories} onClose={() => setApplying(false)} onDone={(text) => { setApplying(false); setNotice(text); mine.reload(); }} />}
      {opened && <DecideModal leave={opened} onClose={() => setOpened(null)} onDone={(text) => { setOpened(null); setNotice(text); all.reload(); mine.reload(); }} />}
    </SystemShell>
  );
}
