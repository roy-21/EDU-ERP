import DocumentDesk from "@/components/erp/DocumentDesk";

export default function DigitalArchivePage() {
  return <DocumentDesk path="/admin/document/digital-archive" title="Archive" subtitle="Documents no longer in use. They can be brought back, or deleted for good." kinds={["STUDENT", "TEACHER", "DEPARTMENT", "OFFICE"]} archived />;
}
