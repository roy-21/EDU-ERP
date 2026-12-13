"use client";

import { useCallback, useState } from "react";
import { examinationApi } from "@/lib/examinationApi";
import { escapeHtml, printPage, saveCsv, tableHtml } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { examCrumbs } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, filterClass, secondaryButton, useData } from "@/components/erp/ui";

const cellText = (cell) => (!cell || !cell.complete ? "—" : `${cell.percent} (${cell.letter})`);
const two = (value) => (value === null ? "—" : value.toFixed(2));

function Sheet({ data }) {
  const [problem, setProblem] = useState("");
  const { section, courses, students, summary, scale } = data;
  const columns = ["ID", "Name", ...courses.map((course) => course.code), "GPA", "Failed", "Place"];
  const rows = students.map((row) => [row.studentNo, row.fullName, ...courses.map((course) => cellText(row.cells[course.classId])), two(row.gpa), row.complete ? row.failed : "", row.position ?? ""]);
  const heading = `${section.label}, ${section.session}`;
  const print = () => {
    try {
      printPage({
        title: `Tabulation ${heading}`, landscape: true,
        body: `<h1>Tabulation sheet</h1><p>${escapeHtml(`${section.program} · ${heading}`)}</p><p class="muted">${escapeHtml(courses.map((course) => `${course.code}: ${course.title} (${course.credits})`).join(" · "))}</p>${tableHtml(columns, rows)}
          <p>${escapeHtml(`${summary.complete} complete results, ${summary.passed} passed everything. GPA out of ${scale}.`)}</p><div class="sign"><span>Tabulator</span><span>Class teacher</span><span>Controller of examinations</span></div>`,
      });
    } catch (err) {
      setProblem(err.message);
    }
  };
  const hidden = courses.filter((course) => !course.published);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <button onClick={print} className={secondaryButton}>Print</button>
        <button onClick={() => saveCsv(`tabulation-${section.label.replace(/[^\w]+/g, "-")}.csv`, columns, rows)} className={secondaryButton}>Save as CSV</button>
      </div>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <StatGrid stats={[
        { label: "Students", value: summary.students }, { label: "Complete results", value: summary.complete }, { label: "Passed everything", value: summary.passPercent === null ? "—" : `${summary.passed} (${summary.passPercent}%)` },
        { label: `Average GPA (of ${scale})`, value: two(summary.averageGpa) }, { label: "Class teacher", value: section.classTeacher || "—", color: "text-slate-800 text-base" },
      ]} />
      {hidden.length > 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Not published to students yet: {hidden.map((course) => course.code).join(", ")}.</p>}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={columns} hasRows={students.length > 0} emptyMessage="No students in this section." minWidth="min-w-[860px]">
          {students.map((row) => (
            <tr key={row.studentId} className="border-b border-slate-100">
              <td className="px-4 py-2 font-mono text-xs text-slate-600">{row.studentNo}</td>
              <td className="px-4 py-2 text-slate-800">{row.fullName}</td>
              {courses.map((course) => {
                const cell = row.cells[course.classId];
                return (
                  <td key={course.classId} className={`whitespace-nowrap px-4 py-2 ${cell?.complete && !cell.passed ? "font-medium text-red-700" : "text-slate-700"}`}>
                    {cellText(cell)}{cell?.complete && !cell.passed ? " fail" : ""}
                    {cell?.resit && <span className="block text-xs text-slate-500">{cell.resit.kind === "RETAKE" ? "retake" : "improvement"}, first {cell.resit.before}</span>}
                  </td>
                );
              })}
              <td className="px-4 py-2 font-semibold text-slate-800">{two(row.gpa)}</td>
              <td className="px-4 py-2 text-slate-600">{row.complete ? row.failed : "—"}</td>
              <td className="px-4 py-2 text-slate-600">{row.position ?? "—"}</td>
            </tr>
          ))}
        </DataTable>
      </section>
      <p className="text-sm text-slate-600">A cell is the percentage and grade of the course. The GPA counts credits. Students who passed every course come first, then the GPA and the average decide; equal students share a place. A dash means that marks are still missing.</p>
    </>
  );
}

export default function TabulationPage() {
  const { can, isReady } = useMe();
  const { data: sections, error } = useData(examinationApi.tabulationSections);
  const [sectionId, setSectionId] = useState("");
  const current = sectionId || sections?.[0]?.id || "";
  const load = useCallback(() => (current ? examinationApi.tabulation(current) : Promise.resolve(null)), [current]);
  const { data, error: loadError } = useData(load);
  if (isReady && !can("examination.read")) return <NoAccess />;
  return (
    <SystemShell title="Tabulation sheet" subtitle="All courses of a section side by side, with the GPA and the place of each student." crumbs={examCrumbs}>
      <ErrorBanner message={error || loadError} />
      {sections && sections.length === 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">There is no section you can open. The exam office sees every section; a class teacher sees their own.</p>}
      {sections && sections.length > 0 && (
        <select aria-label="Section" value={current} onChange={(e) => setSectionId(e.target.value)} className={`${filterClass} w-full max-w-md`}>
          {sections.map((item) => <option key={item.id} value={item.id}>{item.label} · {item.session}</option>)}
        </select>
      )}
      {data && data.section.id === current ? <Sheet data={data} /> : current && !loadError && <p className="text-sm text-slate-500">Loading...</p>}
    </SystemShell>
  );
}
