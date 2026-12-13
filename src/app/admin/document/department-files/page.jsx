import DocumentDesk from "@/components/erp/DocumentDesk";

export default function DepartmentFilesPage() {
  return <DocumentDesk path="/admin/document/department-files" title="Department and office files" subtitle="Policies, minutes, syllabuses and reports." kinds={["DEPARTMENT", "OFFICE"]} />;
}
