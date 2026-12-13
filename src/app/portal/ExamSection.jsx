"use client";

import { useCallback, useState } from "react";
import { examinationApi } from "@/lib/examinationApi";
import { dayLabel, todayLocal } from "@/components/erp/ExamParts";
import { ResitBadge } from "@/components/erp/ResitWorkspace";
import { DataTable, ErrorBanner, FormModal, TextField, friendlyError, linkButton, secondaryButton, useData } from "@/components/erp/ui";

// The published exam timetable with the student's own seats, and asking to sit a course again.

function Ask({ choices, onClose, onSaved }) {
  const [classId, setClassId] = useState("");
  const [reason, setReason] = useState("");
  const submit = async () => {
    await examinationApi.ask({ classId, reason });
    onSaved();
  };
  return (
    <FormModal title="Sit a course again" submitLabel="Send" onSubmit={submit} onClose={onClose} submitDisabled={!classId}>
      <fieldset className="space-y-1 sm:col-span-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">Course</legend>
        {choices.map((item) => (
          <label key={item.classId} className="flex items-center gap-2 text-sm text-slate-800">
            <input type="radio" name="ask-course" checked={classId === item.classId} onChange={() => setClassId(item.classId)} />
            {item.courseCode} {item.courseTitle}, {item.letter} · {item.kind === "RETAKE" ? "retake" : "improvement"}
          </label>
        ))}
      </fieldset>
      <TextField id="ask-reason" label="Reason" value={reason} maxLength={500} wide onChange={setReason} />
      <p className="text-sm text-slate-600 sm:col-span-2">The exam office decides and tells you the day. The better of your two results counts.</p>
    </FormModal>
  );
}

function Exams({ data, isStudent, onChanged }) {
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState("");
  const { exams, resits, choices, isOpen } = data;
  const today = todayLocal();
  const takeBack = async (item) => {
    if (!window.confirm(`Take back your request for ${item.courseCode}?`)) return;
    setProblem("");
    try {
      await examinationApi.takeBack(item.id);
      onChanged();
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const mayAsk = isStudent && isOpen && choices.length > 0;
  if (!exams.length && !resits.length && !mayAsk) return null;
  return (
    <section id="exams" className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-slate-800">Exams</h2>
        {mayAsk && <button onClick={() => setAsking(true)} className={secondaryButton}>Sit a course again</button>}
      </div>
      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      {exams.map((exam) => (
        <div key={exam.id}>
          <p className="mb-1 text-sm font-medium text-slate-700">{exam.name}</p>
          <DataTable columns={["Day", "Time", "Course", "Your seat"]} hasRows minWidth="min-w-[520px]">
            {exam.papers.map((paper) => (
              <tr key={`${paper.courseCode}-${paper.date}`} className={`border-b border-slate-100 ${paper.date < today ? "text-slate-500" : "text-slate-800"}`}>
                <td className="px-4 py-2">{dayLabel(paper.date)}{paper.date < today ? " (over)" : paper.date === today ? " (today)" : ""}</td>
                <td className="px-4 py-2">{paper.startsAt} to {paper.endsAt}</td>
                <td className="px-4 py-2">{paper.courseCode} · {paper.courseTitle}</td>
                <td className="px-4 py-2">{paper.seat ? `${paper.seat.room}${paper.seat.building ? `, ${paper.seat.building}` : ""}: row ${paper.seat.row}, seat ${paper.seat.column}` : "Not given yet"}</td>
              </tr>
            ))}
          </DataTable>
        </div>
      ))}
      {resits.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium text-slate-700">Retakes and improvements</p>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {resits.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <div>
                  <p className="font-medium text-slate-800">{item.courseCode} {item.courseTitle} · {item.kind === "RETAKE" ? "retake" : "improvement"}</p>
                  <p className="text-slate-600">
                    {item.status === "APPROVED" && `${item.examDate ? dayLabel(item.examDate) : "The day will be told"}${item.startsAt ? `, ${item.startsAt}` : ""}${item.venue ? `, ${item.venue}` : ""}`}
                    {item.status === "DONE" && (item.wasAbsent ? "Absent. The first result stays." : `New result ${item.percent}%, first ${item.oldPercent}%.`)}
                    {item.status === "REJECTED" && item.note}
                  </p>
                </div>
                <span className="flex items-center gap-3"><ResitBadge status={item.status} />{isStudent && item.status === "REQUESTED" && <button onClick={() => takeBack(item)} className={linkButton}>Take back</button>}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {asking && <Ask choices={choices} onClose={() => setAsking(false)} onSaved={() => { setAsking(false); onChanged(); }} />}
    </section>
  );
}

export default function ExamSection({ student, isGuardian }) {
  const load = useCallback(() => examinationApi.mine(student || undefined), [student]);
  const { data, error, reload } = useData(load);
  if (error) return <ErrorBanner message={error} />;
  return data ? <Exams data={data} isStudent={!isGuardian} onChanged={reload} /> : null;
}
