import { redirect } from "next/navigation";

// Once a list of invented connections. Kept so an old link still leads somewhere.
export default function Page() {
  redirect("/admin/api/messages");
}
