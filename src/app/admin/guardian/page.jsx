import { redirect } from "next/navigation";

// Guardian Management has no page of its own: it opens on the profiles.
export default function GuardianPage() {
  redirect("/admin/guardian/profiles");
}
