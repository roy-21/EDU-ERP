import { redirect } from "next/navigation";

// Every report can be saved as Excel, CSV or PDF where it is shown.
export default function Page() {
  redirect("/admin/reports/custom-report-builder");
}
