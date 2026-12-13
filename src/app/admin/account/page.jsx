import MyChannels from "@/components/erp/MyChannels";
import MySecurity from "@/components/erp/MySecurity";
import { SystemShell } from "@/components/erp/ui";

export default function MyAccountPage() {
  return (
    <SystemShell title="My Account" subtitle="Where you get messages, how you sign in, and where your account was used.">
      <div className="max-w-3xl space-y-6"><MyChannels /><MySecurity /></div>
    </SystemShell>
  );
}
