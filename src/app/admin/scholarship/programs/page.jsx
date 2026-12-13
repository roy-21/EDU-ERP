"use client";

import { useState } from "react";
import { structureApi } from "@/lib/academicsApi";
import { scholarshipApi } from "@/lib/scholarshipApi";
import { useMe } from "@/lib/useMe";
import { todayLocal } from "@/components/erp/ExamParts";
import { FEE_LABEL, KIND_LABEL, ScholarshipBadge, awardLabel, scholarshipCrumbs } from "@/components/erp/ScholarshipParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SelectField, SystemShell, TextField, dangerButton, filterClass, friendlyError, inputClass, linkButton, money, primaryButton, useData } from "@/components/erp/ui";

const loadStudies = () => structureApi.list("programs");
const kinds = Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label }));

function Ticks({ legend, hint, options, chosen, onChange }) {
  return (
    <fieldset className="sm:col-span-2">
      <legend className="text-sm font-medium text-slate-700">{legend}</legend>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
        {options.map(([id, label]) => <label key={id} className="flex items-center gap-1.5"><input type="checkbox" checked={chosen.includes(id)} onChange={(e) => onChange(e.target.checked ? [...chosen, id] : chosen.filter((item) => item !== id))} />{label}</label>)}
      </div>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
    </fieldset>
  );
}

function ProgramForm({ item, copy, onClose, onSaved }) {
  const { data: sponsors } = useData(scholarshipApi.sponsors);
  const { data: studies } = useData(loadStudies);
  const str = (value) => (value === null || value === undefined ? "" : String(value));
  const [form, setForm] = useState({
    name: item ? (copy ? `${item.name} (copy)` : item.name) : "", kind: item?.kind || "MERIT", sponsorId: item?.sponsorId || "", description: item?.description || "", awardType: item?.awardType || "PERCENT", awardValue: str(item?.awardValue), instalments: str(item?.instalments || 1), covers: item?.covers || [],
    seats: str(item?.seats), opensOn: copy ? todayLocal() : item?.opensOn || todayLocal(), closesOn: copy ? "" : item?.closesOn || "", minCgpa: str(item?.minCgpa), minAttendance: str(item?.minAttendance), maxIncome: str(item?.maxIncome), studyIds: item?.studyIds || [], onlyOne: item?.onlyOne || false, status: copy ? "DRAFT" : item?.status || "DRAFT",
  });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const submit = async () => {
    await scholarshipApi.saveProgram(copy ? null : item?.id, form);
    onSaved(form.name);
  };
  return (
    <FormModal title={item && !copy ? `Change ${item.name}` : "Offer a scholarship"} onSubmit={submit} onClose={onClose}>
      <TextField id="sp-name" label="Name *" value={form.name} maxLength={150} onChange={set("name")} />
      <SelectField id="sp-kind" label="Kind" value={form.kind} onChange={set("kind")} options={kinds} />
      <SelectField id="sp-sponsor" label="Paid for by" value={form.sponsorId} onChange={set("sponsorId")} options={[{ value: "", label: "The institution itself" }, ...(sponsors || []).filter((s) => s.isActive || s.id === form.sponsorId).map((s) => ({ value: s.id, label: s.name }))]} />
      <SelectField id="sp-status" label="State" value={form.status} onChange={set("status")} options={[{ value: "DRAFT", label: "Draft: only staff see it" }, { value: "OPEN", label: "Open to students" }, { value: "CLOSED", label: "Closed" }]} />
      <SelectField id="sp-type" label="What it gives" value={form.awardType} onChange={set("awardType")} options={[{ value: "PERCENT", label: "Part of the fees (%)" }, { value: "AMOUNT", label: "One sum off the fees" }, { value: "PAYMENT", label: "Money to the student" }]} />
      <TextField id="sp-value" label={form.awardType === "PERCENT" ? "Percent *" : form.awardType === "PAYMENT" ? "Amount of each payment (Tk) *" : "Amount (Tk) *"} type="number" min="1" max={form.awardType === "PERCENT" ? "100" : undefined} value={form.awardValue} onChange={set("awardValue")} />
      {form.awardType === "PAYMENT" && <TextField id="sp-inst" label="Monthly payments (1 to 24)" type="number" min="1" max="24" value={form.instalments} onChange={set("instalments")} />}
      {form.awardType !== "PAYMENT" && <Ticks legend="Fees it covers" hint="None ticked: every fee." options={Object.entries(FEE_LABEL)} chosen={form.covers} onChange={set("covers")} />}
      <TextField id="sp-seats" label="Places (empty: no limit)" type="number" min="1" value={form.seats} onChange={set("seats")} />
      <TextField id="sp-open" label="Opens on" type="date" value={form.opensOn} onChange={set("opensOn")} />
      <TextField id="sp-close" label="Last day to apply (empty: no end)" type="date" min={form.opensOn} value={form.closesOn} onChange={set("closesOn")} />
      <TextField id="sp-cgpa" label="Lowest CGPA (empty: not asked)" type="number" min="0" step="0.01" value={form.minCgpa} onChange={set("minCgpa")} />
      <TextField id="sp-att" label="Lowest attendance % (empty: not asked)" type="number" min="1" max="100" value={form.minAttendance} onChange={set("minAttendance")} />
      <TextField id="sp-income" label="Highest family income a month, Tk (empty: not asked)" type="number" min="0" value={form.maxIncome} onChange={set("maxIncome")} />
      <Ticks legend="Programs it is for" hint="None ticked: every program." options={(studies || []).map((s) => [s.id, s.name])} chosen={form.studyIds} onChange={set("studyIds")} />
      <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2"><input type="checkbox" checked={form.onlyOne} onChange={(e) => set("onlyOne")(e.target.checked)} /> Cannot be held together with another scholarship</label>
      <label className="block text-sm font-medium text-slate-700 sm:col-span-2">What students should know
        <textarea id="sp-desc" rows={3} maxLength={2000} value={form.description} onChange={(e) => set("description")(e.target.value)} className={inputClass} />
      </label>
      <p className="text-xs text-slate-500 sm:col-span-2">The rules stop an application that clearly does not fit. Who gets the scholarship is always decided by people.</p>
    </FormModal>
  );
}

export default function ProgramsPage() {
  const { can, isReady } = useMe();
  const { data, error, isLoading, reload } = useData(scholarshipApi.programs);
  const [filter, setFilter] = useState("");
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  if (isReady && !can("scholarship.read")) return <NoAccess />;
  const shown = (data || []).filter((item) => !filter || item.state === filter || item.kind === filter);
  const remove = async (item) => {
    if (!window.confirm(`Delete ${item.name}?`)) return;
    setProblem("");
    try {
      await scholarshipApi.deleteProgram(item.id);
      setNotice(`${item.name} deleted.`);
      reload();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const rulesOf = (item) => [item.minCgpa !== null && `CGPA ${item.minCgpa}+`, item.minAttendance && `attendance ${item.minAttendance}%+`, item.maxIncome !== null && `income up to ${money(item.maxIncome)}`, item.studyIds.length > 0 && `${item.studyIds.length} program(s)`].filter(Boolean).join(", ");
  return (
    <SystemShell title="Scholarships offered" subtitle="What each one gives, its places, and its rules." crumbs={scholarshipCrumbs} actions={can("scholarship.create") && <button onClick={() => setModal({})} className={primaryButton}>Offer a scholarship</button>}>
      <ErrorBanner message={error || problem} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)} className={filterClass}>
        <option value="">All</option>
        <optgroup label="State"><option value="OPEN">Open</option><option value="SOON">Opens later</option><option value="DRAFT">Draft</option><option value="CLOSED">Closed</option></optgroup>
        <optgroup label="Kind">{kinds.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</optgroup>
      </select>
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Scholarship", "Gives", "Places", "Apply until", "Rules", "State", "Actions"]} isLoading={isLoading} hasRows={shown.length > 0} emptyMessage="No scholarship here yet." minWidth="min-w-[980px]">
          {shown.map((item) => (
            <tr key={item.id} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.name}</p><p className="text-xs text-slate-500">{KIND_LABEL[item.kind]}, {item.sponsorName || "the institution"}</p></td>
              <td className="px-4 py-3 text-slate-700">{awardLabel(item)}</td>
              <td className="px-4 py-3 text-slate-700">{item.given}{item.seats ? ` of ${item.seats}` : " given"}<span className="block text-xs text-slate-500">{item.applications} application(s)</span></td>
              <td className="whitespace-nowrap px-4 py-3 text-slate-700">{item.closesOn || "No end"}</td>
              <td className="px-4 py-3 text-slate-700">{rulesOf(item) || "None"}</td>
              <td className="px-4 py-3"><ScholarshipBadge status={item.state} /></td>
              <td className="px-4 py-3"><span className="flex flex-wrap gap-3">
                {can("scholarship.update") && <button onClick={() => setModal({ item })} aria-label={`Change ${item.name}`} className={linkButton}>Change</button>}
                {can("scholarship.create") && <button onClick={() => setModal({ item, copy: true })} aria-label={`Copy ${item.name}`} className={linkButton}>Copy</button>}
                {can("scholarship.delete") && !item.given && !item.applications && <button onClick={() => remove(item)} aria-label={`Delete ${item.name}`} className={dangerButton}>Delete</button>}
              </span></td>
            </tr>
          ))}
        </DataTable>
      </section>
      {modal && <ProgramForm {...modal} onClose={() => setModal(null)} onSaved={(name) => { setModal(null); setNotice(`${name} saved.`); reload(); }} />}
    </SystemShell>
  );
}
