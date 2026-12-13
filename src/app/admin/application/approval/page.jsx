"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Every application's approvals now live in Applications & Signatures.
export default function ApprovalPage() {
  const router = useRouter();
  useEffect(() => { router.replace("/admin/application"); }, [router]);
  return <p className="p-6 text-sm text-slate-500">Opening Applications &amp; Signatures…</p>;
}
