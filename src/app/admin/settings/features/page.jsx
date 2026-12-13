import { redirect } from "next/navigation";

// The old list of links, now the Settings front page itself.
export default function SettingsFeaturesPage() {
  redirect("/admin/settings");
}
