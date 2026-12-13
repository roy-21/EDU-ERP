"use client";

import { useState } from "react";
import { structureApi } from "@/lib/academicsApi";
import { hrApi } from "@/lib/operationsApi";
import { escapeHtml, printPage } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { todayLocal } from "@/components/erp/ExamParts";
import { CHANGE, hrCrumbs } from "@/components/erp/HrParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, filterClass, linkButton, money, useData } from "@/components/erp/ui";

const loadAll = () => Promise.all([hrApi.careerCandidates(), hrApi.career({})]);
const loadDepartments = () => structureApi.list("departments");
const STATES = { PROPOSED: ["Waits for a decision", "bg-amber-100 text-amber-900"], APPROVED: ["Approved, waits for its day", "bg-blue-100 text-blue-900"], DONE: ["Carried out", "bg-green-100 text-green-900"], REJECTED: ["Not approved", "bg-red-100 text-red-900"], CANCELLED: ["Cancelled", "bg-slate-200 text-slate-800"] };

const whatChanges = (item) => [item.toDesignation !== item.fromDesignation && `Post: ${item.fromDesignation || "none"} to ${item.toDesignation}`, item.toDepartment !== item.fromDepartment && `Department: ${item.fromDepartment || "none"} to ${item.toDepartment}`, item.toBasic !== null && `Basic pay: ${item.fromBasic === null ? "not set" : money(item.fromBasic)} to ${money(item.toBasic)}`].filter(Boolean);

const printOrder = (item) => printPage({
  title: `Order, ${item.fullName}`,
  style: "body{font-size:12pt;line-height:1.7}.head{text-align:center;margin-bottom:12mm}.head h1{font-size:18pt;margin:0}.sign{margin-top:30mm;text-align:right}",
  body: `<div class="head"><h1>${escapeHtml(item.institution)}</h1><p>Office order</p></div><p>Date: ${escapeHtml(todayLocal())}</p><p>To<br><b>${escapeHtml(item.fullName)}</b> (${escapeHtml(item.employeeNo)})<br>${escapeHtml(item.fromDesignation)}${item.fromDepartment ? `, ${escapeHtml(item.fromDepartment)}` : ""}</p><p><b>Subject: ${escapeHtml(CHANGE[item.kind])} from ${escapeHtml(item.effectiveOn)}</b></p><p>The authority has approved the following change in your service, which takes effect on ${escapeHtml(item.effectiveOn)}.</p><ul>${whatChanges(item).map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul><p>The other terms of your service stay the same.</p><p class="sign">____________________<br>Authorised signature</p>`,
});

function ProposeForm({ person, onClose, onSaved }) {
  const { data: departments } = useData(loadDepartments);
  const [form, setForm] = useState({ kind: "PROMOTION", toDesignation: "", toDepartment: "", toDepartmentId: "", toBasic: "", keepShare: true, effectiveOn: todayLocal(), reason: "" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  return (
    <FormModal title={`Propose a change for ${person.fullName}`} submitLabel="Propose" onSubmit={async () => { await hrApi.proposeChange({ ...form, personType: person.personType, personId: person.personId }); onSaved(`Change proposed for ${person.fullName}. It waits for a decision below.`); }} onClose={onClose}>
      <p className="text-sm text-slate-700 sm:col-span-2">Now: {person.designation || "no post"}{person.department ? `, ${person.department}` : ""}, basic pay {person.basic === null ? "not set" : money(person.basic)}. {person.yearsInPost === null ? "" : `${person.yearsInPost} year(s) in this post.`}{person.score !== null ? ` Last review ${person.score.toFixed(2)} of 5.` : ""}</p>
      <SelectField id="cr-kind" label="Kind" value={form.kind} onChange={set("kind")} options={Object.entries(CHANGE).map(([value, label]) => ({ value, label }))} />
      <TextField id="cr-from" label="From *" type="date" value={form.effectiveOn} onChange={set("effectiveOn")} />
      <TextField id="cr-post" label={form.kind === "PROMOTION" ? "New post *" : "New post, if it changes"} value={form.toDesignation} maxLength={100} onChange={set("toDesignation")} />
      {person.personType === "TEACHER" ? <SelectField id="cr-dept" label="New department, if it changes" value={form.toDepartmentId} onChange={set("toDepartmentId")} options={[{ value: "", label: "Same" }, ...(departments || []).map((item) => ({ value: item.id, label: item.name }))]} /> : <TextField id="cr-dept" label="New department, if it changes" value={form.toDepartment} maxLength={100} onChange={set("toDepartment")} />}
      <TextField id="cr-basic" label={form.kind === "INCREMENT" ? "New basic pay (Tk) *" : "New basic pay (Tk), if it changes"} type="number" min="0" step="0.01" value={form.toBasic} onChange={set("toBasic")} />
      {form.toBasic !== "" && <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700"><input type="checkbox" checked={form.keepShare} onChange={(e) => set("keepShare")(e.target.checked)} /> House rent and medical grow with it</label>}
      <TextField id="cr-reason" label="Reason or decision number *" value={form.reason} maxLength={1000} onChange={set("reason")} wide />
    </FormModal>
  );
}

function DecideForm({ item, onClose, onSaved }) {
  const [form, setForm] = useState({ decision: item.status === "APPROVED" ? "CANCEL" : "APPROVE", note: "" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const options = item.status === "APPROVED" ? [{ value: "CANCEL", label: "Cancel it" }] : [{ value: "APPROVE", label: "Approve" }, { value: "REJECT", label: "Do not approve" }, { value: "CANCEL", label: "Cancel it" }];
  return (
    <FormModal title={`${CHANGE[item.kind]} of ${item.fullName}`} submitLabel="Save decision" onSubmit={async () => { const saved = await hrApi.decideChange(item.id, form.decision, form.note); onSaved(saved.status === "DONE" ? `Carried out: the record and the pay of ${item.fullName} are changed.` : saved.status === "APPROVED" ? `Approved. It is carried out on ${item.effectiveOn}.` : "Decision saved."); }} onClose={onClose}>
      <div className="text-sm text-slate-700 sm:col-span-2"><ul className="list-disc pl-5">{whatChanges(item).map((line) => <li key={line}>{line}</li>)}</ul><p className="mt-2">From {item.effectiveOn}. {item.reason}. Proposed by {item.proposedBy}.</p></div>
      <SelectField id="cd-decision" label="Decision" value={form.decision} onChange={set("decision")} options={options} />
      <TextField id="cd-note" label={form.decision === "APPROVE" ? "Note" : "Reason *"} value={form.note} maxLength={500} onChange={set("note")} />
    </FormModal>
  );
}

export default function PromotionPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(loadAll);
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  if (isReady && !can("hr.read")) return <NoAccess />;
  const [people, changes] = data || [[], []];
  const shown = people.filter((person) => `${person.fullName} ${person.employeeNo} ${person.designation} ${person.department}`.toLowerCase().includes(search.trim().toLowerCase()));
  const saved = (text) => { setModal(null); setNotice(text); reload(); };
  return (
    <SystemShell title="Promotions and pay rises" subtitle="Propose, approve, and on its day the post, the department and the pay change together." crumbs={hrCrumbs}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <section className="rounded-xl border border-slate-200 bg-white">
        <h2 className="p-4 pb-2 font-bold text-slate-800">Changes</h2>
        <DataTable columns={["Person", "Change", "Starts", "State", "Actions"]} isLoading={isLoading} hasRows={changes.length > 0} emptyMessage="No change yet. Propose one from the list below." minWidth="min-w-[820px]">
          {changes.map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.fullName}</p><p className="text-xs text-slate-500">{item.employeeNo}</p></td>
              <td className="px-4 py-3 text-sm text-slate-700"><span className="font-medium">{CHANGE[item.kind]}</span>{whatChanges(item).map((line) => <span key={line} className="block">{line}</span>)}{item.decisionNote && <span className="block text-xs text-slate-500">{item.decisionNote}</span>}</td>
              <td className="px-4 py-3 text-slate-700">{item.effectiveOn}</td><td className="px-4 py-3"><span className={`rounded-full px-3 py-1 text-xs font-medium ${STATES[item.status][1]}`}>{STATES[item.status][0]}</span></td>
              <td className="px-4 py-3"><span className="flex flex-wrap gap-3">{["PROPOSED", "APPROVED"].includes(item.status) && can("hr.approve") && <button onClick={() => setModal({ type: "decide", item })} aria-label={`Decide on ${item.fullName}`} className={linkButton}>{item.status === "PROPOSED" ? "Decide" : "Cancel"}</button>}{["APPROVED", "DONE"].includes(item.status) && <button onClick={() => printOrder(item)} aria-label={`Print the order of ${item.fullName}`} className={linkButton}>Print order</button>}</span></td>
            </tr>
          ))}
        </DataTable>
      </section>
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 pb-2"><h2 className="font-bold text-slate-800">People, longest in their post first</h2><input aria-label="Search people" placeholder="Name, number, post" value={search} onChange={(e) => setSearch(e.target.value)} className={filterClass} /></div>
        <DataTable columns={["Employee", "Post", "Years in post", "Years here", "Basic pay", "Last review", "Actions"]} isLoading={isLoading} hasRows={shown.length > 0} emptyMessage="Nobody found." minWidth="min-w-[860px]">
          {shown.map((person) => (
            <tr key={`${person.personType}${person.personId}`} className="border-b border-slate-100">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{person.fullName}</p><p className="text-xs text-slate-500">{person.employeeNo}</p></td><td className="px-4 py-3 text-slate-700">{person.designation || "-"}<span className="block text-xs text-slate-500">{person.department}</span></td>
              <td className="px-4 py-3 text-slate-700">{person.yearsInPost ?? "No joining date"}</td><td className="px-4 py-3 text-slate-700">{person.yearsHere ?? "-"}</td><td className="px-4 py-3 text-slate-700">{person.basic === null ? "Not set" : money(person.basic)}{person.lastRiseOn && <span className="block text-xs text-slate-500">since {person.lastRiseOn}</span>}</td><td className="px-4 py-3 text-slate-700">{person.score === null ? "None" : `${person.score.toFixed(2)} of 5`}<span className="block text-xs text-slate-500">{person.cycle}</span></td>
              <td className="px-4 py-3">{can("hr.create") && <button onClick={() => setModal({ type: "propose", person })} aria-label={`Propose a change for ${person.fullName}`} className={linkButton}>Propose a change</button>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal?.type === "propose" && <ProposeForm person={modal.person} onClose={() => setModal(null)} onSaved={saved} />}
      {modal?.type === "decide" && <DecideForm item={modal.item} onClose={() => setModal(null)} onSaved={saved} />}
    </SystemShell>
  );
}
