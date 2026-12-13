"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { pathAccess } from "@/lib/access";
import { useMe } from "@/lib/useMe";

// For a module without a front page of its own: opens the first of its pages this person may use.
export default function ModuleHome({ pages }) {
  const router = useRouter();
  const { me, isReady } = useMe();
  const target = isReady ? pages.find((href) => pathAccess(me, href).ok) || "/admin" : null;

  useEffect(() => {
    if (target) router.replace(target);
  }, [router, target]);

  return <p role="status" className="p-6 text-sm text-slate-500">Opening…</p>;
}
