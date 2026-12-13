"use client";

import { useCallback, useState } from "react";
import { scholarshipApi } from "@/lib/scholarshipApi";
import { saveCsv } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { todayLocal } from "@/components/erp/ExamParts";
import { RuleList, awardLabel, scholarshipCrumbs } from "@/components/erp/ScholarshipParts";
import { DataTable, ErrorBanner, FormModal, NoAccess, SystemShell, TextField, filterClass, money, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const WORDS = { YES: ["Fits every rule", "text-green-800"], CHECK: ["Something to check", "text-amber-800"], NO: ["Does not fit", "text-red-700"] };

function GiveForm({ program, count, onGive, onClose }) {
  const [form, setForm] = useState({ awardValue: String(program.awardValue), instalments: String(program.instalments), firstOn: todayLocal(), endsOn: "", note: "" });
  const set = (key) => (value) => setForm((previous) => ({ ...previous, [key]: value }));
  const percent = program.awardType === "PERCENT";
  return (
    <FormModal title={`Give ${program.name} to ${count} student(s)`} submitLabel={`Give to ${count}`} onSubmit={() => onGive(form)} onClose={onClose}>
      <TextField id="gv-value" label={percent ? "Percent" : program.awardType === "PAYMENT" ? "Each payment (Tk)" : "Amount (Tk)"} type="number" min="1" value={form.awardValue} onChange={set("awardValue")} />
      {program.awardType === "PAYMENT" && <><TextField id="gv-inst" label="Monthly payments" type="number" min="1" max="24" value={form.instalments} onChange={set("instalments")} /><TextField id="gv-first" label="First payment on" type="date" value={form.firstOn} onChange={set("firstOn")} /></>}
      {percent && <TextField id="gv-ends" label="Also on fees billed until" type="date" min={todayLocal()} value={form.endsOn} onChange={set("endsOn")} />}
      <TextField id="gv-note" label="Note for the record" value={form.note} maxLength={500} onChange={set("note")} />
      <p className="text-sm text-slate-600 sm:col-span-2">
        {percent ? "It comes off each unpaid invoice now, and off every fee billed until the date you choose. Without a date, only today's unpaid invoices count." : program.awardType === "AMOUNT" ? "It comes off the unpaid invoices, oldest first. A student without an unpaid invoice cannot get it yet." : "The payments are listed under Awards and payments, to be marked paid there."}
        {" "}The students are told.
      </p>
    </FormModal>
  );
}

export default function EligibilityPage() {
  const { can, isReady } = useMe();
  const { data: programs } = useData(scholarshipApi.programs);
  const [programId, setProgramId] = useState("");
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState("");
  const [chosen, setChosen] = useState([]);
  const [giving, setGiving] = useState(false);
  const [notice, setNotice] = useState("");
  const current = programId || programs?.find((item) => item.state === "OPEN")?.id || programs?.[0]?.id || "";
  const load = useCallback(() => (current ? scholarshipApi.candidates(current) : Promise.resolve(null)), [current]);
  const { data, error, isLoading, reload } = useData(load);
  if (isReady && !can("scholarship.read")) return <NoAccess />;
  const fits = (item) => (!only || (only === "APPLIED" ? item.applied : item.qualifies === only)) && (!search || `${item.name} ${item.studentNo}`.toLowerCase().includes(search.toLowerCase()));
  const rows = (data?.students || []).filter(fits);
  const open = rows.filter((item) => !item.has);
  const program = data?.program;
  const left = program?.seats ? program.seats - program.given : null;
  const give = async (form) => {
    const done = await scholarshipApi.give(current, { ...form, studentIds: chosen });
    setGiving(false);
    setChosen([]);
    setNotice(`Given to ${done.given} student(s), ${money(done.total)} so far.`);
    reload();
  };
  return (
    <SystemShell title="Who qualifies" subtitle="Each student against the rules of a scholarship, best results first. The committee chooses." crumbs={scholarshipCrumbs}
      actions={<>
        <button disabled={!rows.length} onClick={() => saveCsv(`${program?.name}.csv`, ["Student no.", "Name", "Program", "CGPA", "Attendance %", "Family income", "Result", "Has it"], rows.map((item) => [item.studentNo, item.name, item.study, item.cgpa ?? "", item.attendancePercent ?? "", item.income ?? "", WORDS[item.qualifies][0], item.has ? "Yes" : ""]))} className={`${secondaryButton} disabled:opacity-50`}>Save as CSV</button>
        {can("scholarship.approve") && <button disabled={!chosen.length || program?.state === "DRAFT"} onClick={() => setGiving(true)} className={`${primaryButton} disabled:opacity-50`}>Give to {chosen.length}</button>}
      </>}>
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      <div className="flex flex-wrap gap-3">
        <select aria-label="Scholarship" value={current} onChange={(e) => { setProgramId(e.target.value); setChosen([]); }} className={filterClass}>
          {!programs?.length && <option value="">No scholarship yet</option>}
          {(programs || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select aria-label="Show" value={only} onChange={(e) => setOnly(e.target.value)} className={filterClass}>
          <option value="">Every student</option><option value="YES">Fits every rule</option><option value="CHECK">Something to check</option><option value="NO">Does not fit</option><option value="APPLIED">Applied</option>
        </select>
        <input aria-label="Find a student" placeholder="Name or student no." value={search} onChange={(e) => setSearch(e.target.value)} className={filterClass} />
      </div>
      {program && <p className="text-sm text-slate-700">{awardLabel(program)}{left !== null ? ` · ${left} of ${program.seats} place(s) left` : ""}{program.state === "DRAFT" ? " · still a draft, open it to give it" : ""}</p>}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Choose", "Student", "CGPA", "Attendance", "Rules", "Result"]} isLoading={isLoading} hasRows={rows.length > 0} emptyMessage={current ? "No student matches." : "Offer a scholarship first."} minWidth="min-w-[820px]">
          {rows.map((item) => (
            <tr key={item.studentId} className="border-b border-slate-100 align-top">
              <td className="px-4 py-3"><input type="checkbox" aria-label={`Choose ${item.name}`} disabled={Boolean(item.has)} checked={chosen.includes(item.studentId)} onChange={(e) => setChosen(e.target.checked ? [...chosen, item.studentId] : chosen.filter((id) => id !== item.studentId))} /></td>
              <td className="px-4 py-3"><p className="font-medium text-slate-800">{item.name}</p><p className="text-xs text-slate-500">{item.studentNo}, {item.study}{item.term ? `, ${item.term}` : ""}</p>{item.applied && <p className="text-xs font-medium text-blue-800">Applied</p>}</td>
              <td className="px-4 py-3 text-slate-700">{item.cgpa?.toFixed(2) ?? "-"}</td>
              <td className="px-4 py-3 text-slate-700">{item.attendancePercent === null ? "-" : `${item.attendancePercent}%`}</td>
              <td className="px-4 py-3"><RuleList rules={item.rules} /></td>
              <td className={`px-4 py-3 font-medium ${WORDS[item.qualifies][1]}`}>{item.has ? <span className="text-slate-700">Has it</span> : WORDS[item.qualifies][0]}{item.other && <span className="block text-xs font-normal text-slate-500">Also has {item.other}</span>}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      {can("scholarship.approve") && open.length > 0 && <button onClick={() => setChosen(open.filter((item) => item.qualifies === "YES").slice(0, left ?? undefined).map((item) => item.studentId))} className={secondaryButton}>Choose those who fit every rule{left !== null ? `, up to ${left}` : ""}</button>}
      {giving && program && <GiveForm program={program} count={chosen.length} onGive={give} onClose={() => setGiving(false)} />}
    </SystemShell>
  );
}
