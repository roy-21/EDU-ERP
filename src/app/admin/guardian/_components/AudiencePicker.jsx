"use client";

import { useEffect, useState } from "react";
import { guardiansApi } from "@/lib/guardiansApi";
import { filterClass, friendlyError } from "@/components/erp/ui";

// Who a message or meeting goes to: every guardian, a program, a class, or chosen students.
// Shows how many guardians that reaches before anything is sent.
export default function AudiencePicker({ options, value, onChange }) {
  const [search, setSearch] = useState("");
  const [found, setFound] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [preview, setPreview] = useState(null);
  const [problem, setProblem] = useState("");
  const complete = value.type === "ALL" || (value.type === "PROGRAM" && value.programId) || (value.type === "SECTION" && value.sectionId) || (value.type === "STUDENTS" && value.studentNos?.length);

  useEffect(() => {
    if (!complete) return undefined;
    let current = true;
    guardiansApi.preview(value).then((result) => { if (current) { setPreview(result); setProblem(""); } }).catch((err) => { if (current) setProblem(friendlyError(err)); });
    return () => { current = false; };
  }, [value, complete]);

  const lookup = (text) => {
    setSearch(text);
    if (text.trim().length < 2) return setFound([]);
    guardiansApi.searchStudents(text).then((result) => setFound(result.students)).catch(() => setFound([]));
  };
  const add = (student) => {
    const next = chosen.some((s) => s.studentNo === student.studentNo) ? chosen : [...chosen, student];
    setChosen(next);
    setSearch("");
    setFound([]);
    onChange({ type: "STUDENTS", studentNos: next.map((s) => s.studentNo) });
  };
  const drop = (studentNo) => {
    const next = chosen.filter((s) => s.studentNo !== studentNo);
    setChosen(next);
    onChange({ type: "STUDENTS", studentNos: next.map((s) => s.studentNo) });
  };

  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium text-slate-700">Send to</legend>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Send to" value={value.type} onChange={(e) => onChange({ type: e.target.value })} className={filterClass}>
          <option value="ALL">All guardians</option>
          <option value="PROGRAM">Guardians in a program</option>
          <option value="SECTION">Guardians of a class</option>
          <option value="STUDENTS">Guardians of chosen students</option>
        </select>
        {value.type === "PROGRAM" && (
          <select aria-label="Program" value={value.programId || ""} onChange={(e) => onChange({ type: "PROGRAM", programId: e.target.value })} className={filterClass}>
            <option value="">Choose a program…</option>
            {options.programs.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.students} students)</option>)}
          </select>
        )}
        {value.type === "SECTION" && (
          <select aria-label="Class" value={value.sectionId || ""} onChange={(e) => onChange({ type: "SECTION", sectionId: e.target.value })} className={filterClass}>
            <option value="">Choose a class…</option>
            {options.sections.map((s) => <option key={s.id} value={s.id}>{s.label} ({s.students} students)</option>)}
          </select>
        )}
      </div>
      {value.type === "STUDENTS" && (
        <div className="space-y-2">
          <div className="relative max-w-md">
            <input aria-label="Find a student" value={search} onChange={(e) => lookup(e.target.value)} placeholder="Type a student's name or ID" className={`${filterClass} w-full`} />
            {found.length > 0 && (
              <ul className="absolute z-10 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow">
                {found.map((s) => (
                  <li key={s.studentNo}>
                    <button type="button" onClick={() => add(s)} className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50">
                      {s.name} <span className="text-xs text-slate-500">{s.studentNo} · {s.className}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {chosen.map((s) => (
              <span key={s.studentNo} className="flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-xs text-blue-800">
                {s.name}<button type="button" aria-label={`Remove ${s.name}`} onClick={() => drop(s.studentNo)} className="text-blue-500 hover:text-blue-800">×</button>
              </span>
            ))}
          </div>
        </div>
      )}
      {problem && <p className="text-sm text-red-700">{problem}</p>}
      {complete && preview && (
        <p className="text-sm text-slate-600">
          {preview.label}: <span className="font-semibold text-slate-800">{preview.withAccount}</span> guardian{preview.withAccount === 1 ? "" : "s"} in the portal
          {" "}({preview.withEmail} with email){preview.emailOnly ? `, and ${preview.emailOnly} more by email only (no portal account)` : ""} · {preview.students} students.
        </p>
      )}
    </fieldset>
  );
}
