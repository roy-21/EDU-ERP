import { redirect } from "next/navigation";

// Every document keeps its versions; they are in the document itself.
export default function Page() {
  redirect("/admin/document");
}
