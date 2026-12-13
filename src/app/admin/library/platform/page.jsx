"use client";

import { lib } from "@/lib/libraryApi";
import { useMe } from "@/lib/useMe";
import PlatformLibrary from "@/components/erp/PlatformLibrary";
import { NoAccess, SystemShell } from "@/components/erp/ui";

// The platform-wide library for staff and teachers: public titles of every institution, shared
// printed catalogues, and their own shelf.
export default function PlatformLibraryPage() {
  const { can, isReady } = useMe();
  if (isReady && !can("library.read")) return <NoAccess />;
  return (
    <SystemShell title="All Institutions" subtitle="Public e-books, theses and papers from every institution on the platform, and the printed catalogues they share."
      crumbs={[{ href: "/admin/library", label: "Library" }]}>
      <PlatformLibrary engagement={lib.engagement} />
    </SystemShell>
  );
}
