import { redirect } from "next/navigation";

// Scanning the QR and typing the code are one thing.
export default function Page() {
  redirect("/admin/certificate/online-verification");
}
