import DocumentDesk from "@/components/erp/DocumentDesk";

export default function DocumentsPage() {
  return <DocumentDesk path="/admin/document" title="Documents" subtitle="Papers of students, teachers, departments and the office. A changed file becomes a new version; the old ones stay." kinds={["STUDENT", "TEACHER", "DEPARTMENT", "OFFICE"]} showStats />;
}
