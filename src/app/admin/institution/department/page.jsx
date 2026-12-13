import { redirect } from "next/navigation";

export default function Page() {
  redirect("/admin/institution/academic?tab=departments");
}
