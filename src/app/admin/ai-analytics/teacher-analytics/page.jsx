import { Board } from "@/components/erp/AnalyticsParts";

export default function Page() {
  return <Board kind="teacher" title="Teachers" subtitle="Teaching load, attendance in class and published results."><p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Attendance and results depend on the students, the course and the time of the class as well as on the teacher. Use these figures to ask questions, not to judge anybody.</p></Board>;
}
