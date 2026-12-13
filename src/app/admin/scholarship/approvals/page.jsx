import { redirect } from "next/navigation";

// Applications are listed and decided in one place.
export default function Page() {
  redirect("/admin/scholarship/applications");
}
