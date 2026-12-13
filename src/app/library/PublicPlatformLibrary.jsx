"use client";

import { publicEngagement } from "@/lib/libraryApi";
import PlatformLibrary from "@/components/erp/PlatformLibrary";

export default function PublicPlatformLibrary() {
  return <PlatformLibrary engagement={publicEngagement} />;
}
