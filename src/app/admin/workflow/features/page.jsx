import { redirect } from "next/navigation";

// The old list of links. The workflow pages have tabs now.
export default function WorkflowFeaturesPage() {
  redirect("/admin/workflow");
}
