import { Suspense } from "react";
import { ImportDesk } from "@/components/erp/ImportParts";

export default function Page() {
  return <Suspense fallback={null}><ImportDesk mode="CREATE" title="Add from a File" subtitle="New students, teachers, staff or courses from Excel or CSV." /></Suspense>;
}
