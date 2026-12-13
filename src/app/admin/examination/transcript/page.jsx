"use client";

import { useCallback, useState } from "react";
import { examinationApi } from "@/lib/examinationApi";
import { escapeHtml, printPage, tableHtml } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { StudentSearch, examCrumbs, todayLocal } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, NoAccess, StatGrid, SystemShell, secondaryButton, useData } from "@/components/erp/ui";

const resitText = (resit) => (resit ? `${resit.kind === "RETAKE" ? "Retake" : "Improvement"}: ${resit.percent}% (first ${resit.before}%)` : "");

function Transcript({ data }) {
  const [problem, setProblem] = useState("");
  const { student, transcript } = data;
  const print = () => {
    const facts = [["Name", student.fullName], ["Student ID", student.studentNo], ["Program", student.program], ["Department", student.department], ["Date of birth", student.dateOfBirth]].filter(([, value]) => value);
    try {
      printPage({
        title: `Transcript ${student.studentNo}`,
        body: `<h1 class="center">${escapeHtml(student.institution)}</h1><p class="center">Academic transcript</p>
          ${facts.map(([name, value]) => `<p><b>${escapeHtml(name)}:</b> ${escapeHtml(value)}</p>`).join("")}
          ${transcript.terms.map((term) => `<h2>${escapeHtml(`${term.session}, ${term.term}`)}</h2>${tableHtml(["Course", "Title", "Credits", "Grade", "Point", "Note"], term.courses.map((course) => [course.courseCode, course.courseTitle, course.credits, course.letter, course.gradePoint.toFixed(2), course.resit ? (course.resit.kind === "RETAKE" ? "Retake" : "Improvement") : ""]))}<p>GPA ${escapeHtml(term.gpa?.toFixed(2))}, ${term.credits} credits</p>`).join("")}
          <h2>CGPA ${escapeHtml(transcript.cgpa?.toFixed(2) ?? "—")} out of ${escapeHtml(transcript.scale)}, ${transcript.totalCredits} credits</h2>
          <p class="muted">Printed on ${todayLocal()}.</p><div class="sign"><span>Prepared by</span><span>Controller of examinations</span></div>`,
      });
    } catch (err) {
      setProblem(err.message);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-800">{student.fullName}</h2>
          <p className="text-sm text-slate-600">{student.studentNo} · {student.program}{student.department ? ` · ${student.department}` : ""}</p>
        </div>
        <button onClick={print} disabled={!transcript.terms.length} className={`${secondaryButton} disabled:opacity-50`}>Print transcript</button>
      </div>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      <StatGrid stats={[{ label: `CGPA (of ${transcript.scale})`, value: transcript.cgpa?.toFixed(2) ?? "—" }, { label: "Credits counted", value: transcript.totalCredits }, { label: "Terms", value: transcript.terms.length }]} />
      {transcript.terms.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">No published results yet.</p>}
      {transcript.terms.map((term) => (
        <section key={`${term.session}-${term.term}`} className="rounded-xl border border-slate-200 bg-white">
          <p className="p-4 font-semibold text-slate-800">{term.session}, {term.term} · GPA {term.gpa?.toFixed(2)} · {term.credits} credits</p>
          <DataTable columns={["Course", "Credits", "Total %", "Grade", "Point", "Note"]} hasRows minWidth="min-w-[640px]">
            {term.courses.map((course) => (
              <tr key={course.classId} className="border-b border-slate-100">
                <td className="px-4 py-2 text-slate-800">{course.courseCode} · {course.courseTitle}</td>
                <td className="px-4 py-2 text-slate-600">{course.credits}</td>
                <td className="px-4 py-2 text-slate-600">{course.percent}</td>
                <td className={`px-4 py-2 font-semibold ${course.passed ? "text-slate-800" : "text-red-700"}`}>{course.letter}{course.passed ? "" : " (failed)"}</td>
                <td className="px-4 py-2 text-slate-600">{course.gradePoint.toFixed(2)}</td>
                <td className="px-4 py-2 text-xs text-slate-600">{resitText(course.resit)}</td>
              </tr>
            ))}
          </DataTable>
        </section>
      ))}
    </div>
  );
}

export default function TranscriptPage() {
  const { can, isReady } = useMe();
  const [student, setStudent] = useState(null);
  const id = student?.id;
  const load = useCallback(() => (id ? examinationApi.transcript(id) : Promise.resolve(null)), [id]);
  const { data, error } = useData(load);
  if (isReady && !can("examination.approve")) return <NoAccess message="Transcripts are made by the exam office." />;
  return (
    <SystemShell title="Transcripts" subtitle="All published results of one student, term by term. Retakes and improvements are counted." crumbs={examCrumbs}>
      <section className="rounded-xl border border-slate-200 bg-white p-4"><StudentSearch onPick={setStudent} /></section>
      <ErrorBanner message={error} />
      {data && data.student.id === id ? <Transcript data={data} /> : id && !error && <p className="text-sm text-slate-500">Loading...</p>}
    </SystemShell>
  );
}
