"use client";

import { useCallback, useState } from "react";
import { examinationApi } from "@/lib/examinationApi";
import { escapeHtml, printPage, tableHtml } from "@/lib/paper";
import { useMe } from "@/lib/useMe";
import { Published, dayLabel, examCrumbs, useExamChoice } from "@/components/erp/ExamParts";
import { DataTable, ErrorBanner, NoAccess, SystemShell, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

const cell = "rounded border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-blue-500";

// The timetable of one exam. Edits stay on the page until they are saved together.
function Timetable({ view, canManage, onSaved }) {
  const [edits, setEdits] = useState({});
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { exam, papers, warnings } = view;
  const now = (paper) => ({ examDate: paper.examDate || "", startsAt: paper.startsAt || "", endsAt: paper.endsAt || "", ...edits[paper.assessmentId] });
  const set = (paper, key) => (event) => setEdits({ ...edits, [paper.assessmentId]: { ...now(paper), [key]: event.target.value } });
  const changed = Object.keys(edits).length;

  const run = async (work, text) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await work();
      setNotice(typeof text === "function" ? text(result) : text);
      setEdits({});
      onSaved();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(
    () => examinationApi.saveTimetable(exam.id, papers.filter((paper) => edits[paper.assessmentId]).map((paper) => ({ assessmentId: paper.assessmentId, ...now(paper), examDate: now(paper).examDate || null }))),
    (result) => `Saved.${result.seatsCleared ? ` ${result.seatsCleared} seats of the moved papers were removed; make those seat plans again.` : ""}`);
  const publish = () => {
    if (view.undated && !window.confirm(`${view.undated} paper(s) have no date yet. Students will not see those. Publish anyway?`)) return;
    run(() => examinationApi.publishTimetable(exam.id, true), "Published. Students and guardians see it in their portal.");
  };
  const print = () => {
    const dated = papers.filter((paper) => paper.examDate);
    try {
      printPage({
        title: `${exam.name} timetable`, body: `<h1>${escapeHtml(exam.name)}: timetable</h1><p class="muted">${escapeHtml(exam.sessionName)}</p>${
          tableHtml(["Date", "Time", "Course", "Section", "Students"], dated.map((paper) => [dayLabel(paper.examDate), `${paper.startsAt} to ${paper.endsAt}`, `${paper.courseCode} ${paper.courseTitle}`, paper.section, paper.students]))}`,
      });
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Published at={exam.publishedAt} what="Timetable" />
        <span className="text-sm text-slate-600">{exam.startsOn ? `Exam days: ${exam.startsOn} to ${exam.endsOn || "?"}` : "This exam has no dates yet; any date can be used."}</span>
        <span className="ml-auto flex flex-wrap gap-2">
          <button onClick={print} disabled={!papers.some((paper) => paper.examDate)} className={`${secondaryButton} disabled:opacity-50`}>Print</button>
          {canManage && (exam.publishedAt
            ? <button disabled={busy} onClick={() => run(() => examinationApi.publishTimetable(exam.id, false), "Students no longer see the timetable.")} className={secondaryButton}>Withdraw</button>
            : <button disabled={busy || changed > 0} onClick={publish} className={`${secondaryButton} disabled:opacity-50`}>Publish</button>)}
          {canManage && <button disabled={busy || !changed} onClick={save} className={`${primaryButton} disabled:opacity-50`}>{changed ? `Save ${changed} change(s)` : "Saved"}</button>}
        </span>
      </div>
      <ErrorBanner message={error} onDismiss={() => setError("")} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {warnings.map((text) => <p key={text} className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{text}</p>)}
      <section className="rounded-xl border border-slate-200 bg-white">
        <DataTable columns={["Course", "Section", "Students", "Date", "Starts", "Ends", "Day"]} hasRows={papers.length > 0} emptyMessage="No class in this session yet." minWidth="min-w-[860px]">
          {papers.map((paper) => {
            const value = now(paper);
            const name = `${paper.courseCode} ${paper.section}`;
            return (
              <tr key={paper.assessmentId} className={`border-b border-slate-100 ${edits[paper.assessmentId] ? "bg-blue-50" : ""}`}>
                <td className="px-4 py-2"><p className="font-medium text-slate-800">{paper.courseCode}</p><p className="text-xs text-slate-500">{paper.courseTitle}{paper.teacher ? ` · ${paper.teacher}` : ""}</p></td>
                <td className="px-4 py-2 text-slate-700">{paper.section}</td>
                <td className="px-4 py-2 text-slate-600">{paper.students}</td>
                {canManage ? (
                  <>
                    <td className="px-4 py-2"><input aria-label={`Date of ${name}`} type="date" min={exam.startsOn || undefined} max={exam.endsOn || undefined} value={value.examDate} onChange={set(paper, "examDate")} className={cell} /></td>
                    <td className="px-4 py-2"><input aria-label={`Start of ${name}`} type="time" value={value.startsAt} onChange={set(paper, "startsAt")} className={cell} /></td>
                    <td className="px-4 py-2"><input aria-label={`End of ${name}`} type="time" value={value.endsAt} onChange={set(paper, "endsAt")} className={cell} /></td>
                  </>
                ) : (
                  <>
                    <td className="px-4 py-2 text-slate-700">{paper.examDate || "—"}</td>
                    <td className="px-4 py-2 text-slate-700">{paper.startsAt || "—"}</td>
                    <td className="px-4 py-2 text-slate-700">{paper.endsAt || "—"}</td>
                  </>
                )}
                <td className="px-4 py-2 text-xs text-slate-500">{value.examDate ? dayLabel(value.examDate).split(",")[0] : "—"}</td>
              </tr>
            );
          })}
        </DataTable>
      </section>
    </>
  );
}

export default function ExamSchedulePage() {
  const { can, isReady } = useMe();
  const { exam, picker, error, isEmpty } = useExamChoice();
  const examId = exam?.id;
  const load = useCallback(() => (examId ? examinationApi.timetable(examId) : Promise.resolve(null)), [examId]);
  const { data: view, error: loadError, reload } = useData(load);
  if (isReady && !can("examination.read")) return <NoAccess />;
  return (
    <SystemShell title="Exam timetable" subtitle="The day and time of each paper. A section cannot have two papers at once; students see it after you publish." crumbs={examCrumbs}>
      <div className="flex flex-wrap gap-3">{picker}</div>
      <ErrorBanner message={error || loadError} />
      {isEmpty && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Add an exam to this session on the Examinations page first.</p>}
      {view && view.exam.id === examId && <Timetable key={examId} view={view} canManage={can("examination.approve")} onSaved={reload} />}
    </SystemShell>
  );
}
