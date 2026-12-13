import { redirect } from "next/navigation";

// The old list of links. The monitoring pages have tabs now.
export default function MonitoringFeaturesPage() {
  redirect("/admin/monitoring");
}
