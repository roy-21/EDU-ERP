"use client";

import { useEffect } from "react";
import { LanguageBar } from "./LookChoices";
import { usePathname } from "next/navigation";
import { brandOf, changed, fileUrl, refreshLook, useLook } from "@/lib/look";
import { isLookPage } from "@/lib/look-paint";
import { makeTranslator, startPageWords } from "@/lib/pageWords";

// Keeps the institution's look on every signed-in page: colours, theme, tab title and icon, language
// and the way days are written. Public pages only get the reader's language, and a switch for it.
export default function LookProvider() {
  const pathname = usePathname();
  const look = useLook();
  const on = isLookPage(pathname), isOffice = pathname.startsWith("/admin");
  // The front page is written in both languages and has its own switch; the office and the portal have one in their menus.
  const isFront = pathname === "/", isGuest = !isFront && !isOffice && !pathname.startsWith("/portal");
  const brand = brandOf(look);
  const icon = fileUrl(look.favicon || look.logo);

  useEffect(() => {
    window.__paintLook?.();
    if (isLookPage(pathname) && localStorage.getItem("erp_access_token")) refreshLook().catch(() => {});
  }, [pathname]);

  // "As the device" follows the device while the page is open.
  useEffect(() => {
    const device = window.matchMedia("(prefers-color-scheme: dark)");
    device.addEventListener("change", changed);
    return () => device.removeEventListener("change", changed);
  }, []);

  useEffect(() => {
    if (!on) return undefined;
    const put = () => {
      if (brand !== "CERIMS" && document.title !== brand) document.title = brand;
      if (icon) for (const link of document.querySelectorAll('link[rel~="icon"]')) if (link.href !== icon) link.href = icon;
    };
    put();
    // Next writes the head again after a move to another page.
    const observer = new MutationObserver(put);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [on, brand, icon, pathname]);

  const { language } = look;
  useEffect(() => {
    if (isFront) return undefined;
    let stop = null, isCurrent = true;
    (async () => {
      const [words, more] = language === "bn" ? await Promise.all([import("@/lib/bangla"), isOffice ? import("@/lib/bangla/office") : isGuest ? import("@/lib/bangla/guest") : null]) : [];
      const translate = words && makeTranslator({ ...(more?.office || more?.guest), ...words.bangla }, words.banglaDates);
      // React first has to recognise the whole page as the server wrote it, parts that arrive late included.
      await new Promise((resolve) => (window.requestIdleCallback ? window.requestIdleCallback(resolve, { timeout: 2000 }) : setTimeout(resolve, 200)));
      if (isCurrent) stop = startPageWords(translate);
    })();
    return () => { isCurrent = false; stop?.(); };
  }, [isFront, isOffice, isGuest, language]);

  return isGuest ? <LanguageBar isOver={on} /> : null;
}
