"use client";

import { useMe } from "@/lib/useMe";
import ManagedArea from "../_components/ManagedArea";

// Every institution shares one database, so backups are the platform's work and not a setting of one institution.
export default function BackupPage() {
  const { can } = useMe();
  return (
    <ManagedArea area="backup" title="Backup" description="How your data is backed up."
      link={can("monitoring.read") ? { href: "/admin/monitoring/backups", label: "See when the last backup was made" } : undefined}>
      <p>CERIMS copies its whole database once a day, for all institutions together. Your records and uploaded files are in that copy.</p>
      <p>The time, the folder and how long copies are kept are set on the server by the people who run the platform. If you need lost data back, ask them.</p>
    </ManagedArea>
  );
}
