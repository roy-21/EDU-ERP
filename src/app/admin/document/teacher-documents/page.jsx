import DocumentDesk from "@/components/erp/DocumentDesk";

export default function TeacherDocumentsPage() {
  return <DocumentDesk path="/admin/document/teacher-documents" title="Teacher documents" subtitle="Appointment letters, certificates and contracts of teachers." kinds={["TEACHER"]} />;
}
