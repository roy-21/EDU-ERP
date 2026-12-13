"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { promotionApi, structureApi } from "@/lib/academicsApi";
import { useMe } from "@/lib/useMe";
import {
  DataTable,
  ErrorBanner,
  NoAccess,
  SystemShell,
  filterClass,
  friendlyError,
  inputClass,
  linkButton,
  primaryButton,
  secondaryButton,
  useData,
} from "@/components/erp/ui";

const OUTCOME = { PROMOTED: "Promoted", CONDITIONAL: "On condition", DETAINED: "Detained (repeat)", GRADUATED: "Graduated" };
const OUTCOME_STYLE = { PROMOTED: "text-emerald-700", CONDITIONAL: "text-amber-700", DETAINED: "text-red-700", GRADUATED: "text-blue-700" };
const loadSetup = () => Promise.all([structureApi.list("sections"), structureApi.list("programs"), promotionApi.rules()]);
const ruleForm = (rule) => ({
  minAttendance: rule?.minAttendance ?? 0, minGpa: rule?.minGpa ?? "", maxFailedToPromote: rule?.maxFailedToPromote ?? 0,
  maxFailedConditional: rule?.maxFailedConditional ?? 0, requirePublished: rule?.requirePublished ?? true,
});

function RuleEditor({ rules, programs, onSaved }) {
  const [programId, setProgramId] = useState("");
  const current = programId ? rules.programs.find((rule) => rule.programId === programId) : rules.default;
  const [form, setForm] = useState(() => ruleForm(rules.default));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pick = (id) => {
    setProgramId(id);
    setForm(ruleForm(id ? rules.programs.find((rule) => rule.programId === id) || rules.default : rules.default));
  };
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const save = async (remove = false) => {
    setSaving(true);
    setError("");
    try {
      await promotionApi.saveRule(remove ? { programId, remove: true } : { programId: programId || undefined, ...form, minGpa: form.minGpa === "" ? null : form.minGpa });
      onSaved(remove ? "The program follows the default rule again." : "Promotion rule saved.");
      if (remove) pick("");
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="space-y-3">
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label htmlFor="rule-program" className="font-medium text-slate-700">Rule for</label>
        <select id="rule-program" value={programId} onChange={(e) => pick(e.target.value)} className={filterClass}>
          <option value="">Every program (default)</option>
          {programs.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}{rules.programs.some((rule) => rule.programId === p.id) ? " (own rule)" : ""}</option>)}
        </select>
        {programId && !current && <span className="text-xs text-slate-500">Uses the default now; saving gives it its own rule.</span>}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-sm text-slate-700">Minimum attendance (%)<input type="number" min={0} max={100} value={form.minAttendance} onChange={set("minAttendance")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Minimum GPA (blank = none)<input type="number" min={0} max={10} step="0.01" value={form.minGpa} onChange={set("minGpa")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Failed courses allowed to promote<input type="number" min={0} max={50} value={form.maxFailedToPromote} onChange={set("maxFailedToPromote")} className={inputClass} /></label>
        <label className="text-sm text-slate-700">Failed courses allowed on condition (0 = no conditional)<input type="number" min={0} max={50} value={form.maxFailedConditional} onChange={set("maxFailedConditional")} className={inputClass} /></label>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={form.requirePublished} onChange={set("requirePublished")} />Every class&apos;s results must be published before promotion</label>
      <div className="flex gap-2">
        <button onClick={() => save(false)} disabled={saving} className={`${primaryButton} disabled:opacity-50`}>Save rule</button>
        {programId && current && <button onClick={() => save(true)} disabled={saving} className={secondaryButton}>Use the default instead</button>}
      </div>
    </div>
  );
}

function Decide({ sectionId, onApplied }) {
  const load = useCallback(() => promotionApi.preview(sectionId), [sectionId]);
  const { data, error, reload } = useData(load);
  const [choices, setChoices] = useState({});
  const [targets, setTargets] = useState({ promoteToSectionId: "", repeatSectionId: "", rolls: "BY_MERIT" });
  const [busy, setBusy] = useState(false);
  const [applyError, setApplyError] = useState("");
  if (error) return <ErrorBanner message={error} />;
  if (!data) return <p className="text-sm text-slate-500">Working out results...</p>;

  const choiceOf = (student) => choices[student.studentId] || { include: Boolean(student.suggested), outcome: student.suggested || "", note: "" };
  const setChoice = (student, patch) => setChoices({ ...choices, [student.studentId]: { ...choiceOf(student), ...patch } });
  const options = data.section.isFinalTerm ? ["GRADUATED", "DETAINED"] : ["PROMOTED", "CONDITIONAL", "DETAINED"];
  const chosen = data.students.filter((student) => choiceOf(student).include);
  const needsReason = (student) => {
    const choice = choiceOf(student);
    return choice.outcome === "CONDITIONAL" || (choice.outcome && choice.outcome !== student.suggested);
  };
  const goingUp = chosen.some((student) => ["PROMOTED", "CONDITIONAL"].includes(choiceOf(student).outcome));
  const repeating = chosen.some((student) => choiceOf(student).outcome === "DETAINED");
  const missing = chosen.filter((student) => !choiceOf(student).outcome || (needsReason(student) && !choiceOf(student).note.trim()));
  const ready = chosen.length > 0 && missing.length === 0 && (!goingUp || targets.promoteToSectionId) && (!repeating || targets.repeatSectionId) && !data.blocked;
  const counts = Object.keys(OUTCOME).map((key) => [key, chosen.filter((student) => choiceOf(student).outcome === key).length]).filter(([, n]) => n);

  const apply = async () => {
    if (!window.confirm(`Apply: ${counts.map(([key, n]) => `${n} ${OUTCOME[key].toLowerCase()}`).join(", ")}? Each student's term is closed with its results; this is not undone.`)) return;
    setBusy(true);
    setApplyError("");
    try {
      const result = await promotionApi.apply(sectionId, {
        decisions: chosen.map((student) => ({ studentId: student.studentId, outcome: choiceOf(student).outcome, note: choiceOf(student).note })),
        promoteToSectionId: goingUp ? targets.promoteToSectionId : undefined,
        repeatSectionId: repeating ? targets.repeatSectionId : undefined,
        rolls: targets.rolls,
      });
      setChoices({});
      onApplied(`${result.section}: ${result.promoted} promoted, ${result.conditional} on condition, ${result.detained} detained, ${result.graduated} graduated.`);
      reload();
    } catch (err) {
      setApplyError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold text-slate-800">{data.section.label}</h2>
        <p className="text-xs text-slate-500">
          Rule{data.rule.programId ? " for this program" : " (default)"}: attendance ≥ {data.rule.minAttendance}%{data.rule.minGpa !== null ? `, GPA ≥ ${data.rule.minGpa}` : ""}, up to {data.rule.maxFailedToPromote} failed to promote{data.rule.maxFailedConditional ? `, ${data.rule.maxFailedConditional} on condition` : ", no conditional"}.
          {data.section.isFinalTerm && " This is the last class of the program: students graduate or repeat."}
        </p>
      </div>
      {data.blocked && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{data.blocked}</p>}
      <ErrorBanner message={applyError} onDismiss={() => setApplyError("")} />
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Decide", "Roll", "Student", "GPA", "Failed", "Attendance", "Results", "Rules suggest", "Decision", "Reason / condition"]} hasRows={data.students.length > 0} emptyMessage="No active students in this section." minWidth="min-w-[1200px]">
          {data.students.map((student) => {
            const choice = choiceOf(student);
            return (
              <tr key={student.studentId} className="border-b border-slate-100 align-top">
                <td className="px-3 py-2"><input type="checkbox" aria-label={`Decide for ${student.fullName}`} checked={choice.include} onChange={(e) => setChoice(student, { include: e.target.checked })} /></td>
                <td className="px-3 py-2 text-slate-600">{student.rollNo || "—"}</td>
                <td className="px-3 py-2"><p className="font-medium text-slate-800">{student.fullName}</p><p className="font-mono text-xs text-slate-500">{student.studentNo}</p></td>
                <td className="px-3 py-2 text-slate-700">{student.gpa ?? "—"}</td>
                <td className={`px-3 py-2 ${student.failed ? "font-semibold text-red-600" : "text-slate-600"}`}>{student.failed}{student.missing ? <span className="block text-xs text-amber-700">{student.missing} incomplete</span> : null}</td>
                <td className="px-3 py-2 text-slate-600">{student.attendancePercent === null ? "—" : `${student.attendancePercent}%`}</td>
                <td className="px-3 py-2 text-xs text-slate-600">{student.courses.map((course) => <span key={course.courseCode} className={`mr-2 inline-block ${course.passed === false ? "text-red-600" : ""}`}>{course.courseTitle}: {course.letter || "—"}</span>)}</td>
                <td className="px-3 py-2 text-xs"><p className={`font-semibold ${OUTCOME_STYLE[student.suggested] || "text-slate-500"}`}>{student.suggested ? OUTCOME[student.suggested] : "Cannot judge"}</p><p className="text-slate-500">{student.reasons.join("; ")}</p></td>
                <td className="px-3 py-2">
                  <select aria-label={`Decision for ${student.fullName}`} value={choice.outcome} disabled={!choice.include} onChange={(e) => setChoice(student, { outcome: e.target.value })} className={filterClass}>
                    <option value="">Choose...</option>
                    {options.map((key) => <option key={key} value={key}>{OUTCOME[key]}</option>)}
                  </select>
                </td>
                <td className="px-3 py-2">
                  {choice.include && needsReason(student) && (
                    <input aria-label={`Reason for ${student.fullName}`} value={choice.note} onChange={(e) => setChoice(student, { note: e.target.value })} maxLength={500}
                      placeholder={choice.outcome === "CONDITIONAL" ? "Condition, e.g. clear English" : "Why not the suggestion?"} className={`${inputClass} ${choice.note.trim() ? "" : "border-amber-400"}`} />
                  )}
                </td>
              </tr>
            );
          })}
        </DataTable>
      </section>

      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-3">
        {goingUp && (
          <label className="text-sm text-slate-700">Promote to
            <select value={targets.promoteToSectionId} onChange={(e) => setTargets({ ...targets, promoteToSectionId: e.target.value })} className={inputClass}>
              <option value="">Choose the next class&apos;s section...</option>
              {data.promoteTo.map((option) => <option key={option.id} value={option.id}>{option.label} · {option.free} free</option>)}
            </select>
            {data.promoteTo.length === 0 && <span className="text-xs text-amber-700">No section of the next class yet. <Link href="/admin/institution/academic" className={linkButton}>Add one</Link>.</span>}
          </label>
        )}
        {repeating && (
          <label className="text-sm text-slate-700">Detained students repeat in
            <select value={targets.repeatSectionId} onChange={(e) => setTargets({ ...targets, repeatSectionId: e.target.value })} className={inputClass}>
              <option value="">Choose a section of the same class...</option>
              {data.repeatIn.map((option) => <option key={option.id} value={option.id}>{option.label} · {option.free} free</option>)}
            </select>
            {data.repeatIn.length === 0 && <span className="text-xs text-amber-700">No other section of this class yet. <Link href="/admin/institution/academic" className={linkButton}>Add one</Link> (usually next session).</span>}
          </label>
        )}
        <label className="text-sm text-slate-700">Roll numbers in the new section
          <select value={targets.rolls} onChange={(e) => setTargets({ ...targets, rolls: e.target.value })} className={inputClass}>
            <option value="BY_MERIT">By result (best GPA first)</option>
            <option value="CLEAR">Leave blank, give later</option>
            <option value="KEEP">Keep the current roll</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={apply} disabled={!ready || busy} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Applying..." : `Apply to ${chosen.length} student(s)`}</button>
        {counts.length > 0 && <span className="text-sm text-slate-600">{counts.map(([key, n]) => `${n} ${OUTCOME[key].toLowerCase()}`).join(" · ")}</span>}
        {missing.length > 0 && <span className="text-sm text-amber-700">{missing.length} decision(s) still need a choice or a reason.</span>}
      </div>
    </div>
  );
}

export default function PromotionPage() {
  const { can, isReady } = useMe();
  const { data, error, reload } = useData(loadSetup);
  const [sectionId, setSectionId] = useState("");
  const [notice, setNotice] = useState("");
  const [showRules, setShowRules] = useState(false);
  if (isReady && !can("student.promote")) return <NoAccess />;
  const [sections, programs, rules] = data || [[], [], null];

  return (
    <SystemShell
      title="Promotion"
      subtitle="At the end of a session, decide for each section who moves up, who moves up on condition, who repeats and who graduates. Each student's finished class is kept with its results."
      crumbs={[{ href: "/admin/student/information", label: "Students" }]}
      actions={<button onClick={() => setShowRules(!showRules)} className={secondaryButton}>{showRules ? "Hide" : "Promotion"} rules</button>}
    >
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {showRules && rules && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <RuleEditor rules={rules} programs={programs} onSaved={(text) => { setNotice(text); reload(); }} />
        </section>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="promo-section" className="text-sm font-medium text-slate-700">Section</label>
        <select id="promo-section" value={sectionId} onChange={(e) => { setSectionId(e.target.value); setNotice(""); }} className={`${filterClass} min-w-[20rem]`}>
          <option value="">Choose a section...</option>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.label} · {s.students} active</option>)}
        </select>
      </div>
      {sectionId && <Decide key={`${sectionId}-${notice}`} sectionId={sectionId} onApplied={(text) => { setNotice(text); reload(); }} />}
    </SystemShell>
  );
}
