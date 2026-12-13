import { redirect } from "next/navigation";

// The old sample page; every class now has its own lessons, progress, discussion, AI and analytics.
export default function OldClassroomPage() {
  redirect("/admin/classroom");
}
