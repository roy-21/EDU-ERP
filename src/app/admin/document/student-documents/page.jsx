import DocumentDesk from "@/components/erp/DocumentDesk";

export default function StudentDocumentsPage() {
  return <DocumentDesk path="/admin/document/student-documents" title="Student documents" subtitle="Marksheets, letters and other papers of students. Admission papers are on the student's own page." kinds={["STUDENT"]} />;
}
