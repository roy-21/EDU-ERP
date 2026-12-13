// How CERIMS looks and reads for this person: what their institution chose on the Settings pages, and
// their own choice of theme and language where the institution allows one. Kept in this browser, so a
// page is right before its first paint, and the sign-in page stays the institution's own.
import { useSyncExternalStore } from "react";
import api from "./api";
import { CHOICE, isLookPage, LANDING, LOOK } from "./look-paint";

const CHANGED = "cerims-look";
const USUAL = { theme: "light", allowTheme: true, language: "en", allowLanguage: true, dateFormat: "D MMM YYYY", timeFormat: "24" };
const FILES = (process.env.NEXT_PUBLIC_CORE_API_URL || "http://localhost:4000/api/v1").replace(/\/$/, "");

const kept = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key)) || {};
  } catch {
    return {};
  }
};
const keep = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A blocked storage only means the choice is forgotten on the next page.
  }
};

const landingLanguage = () => {
  try {
    return localStorage.getItem(LANDING);
  } catch {
    return null;
  }
};

let current = null, isOwn = null;
const read = () => {
  const own = kept(LOOK), choice = kept(CHOICE), look = { ...USUAL, language: landingLanguage() || USUAL.language, ...own };
  if (!isOwn) return { ...USUAL, language: choice.language || landingLanguage() || look.language };
  return { ...look, theme: (look.allowTheme && choice.theme) || look.theme, language: (look.allowLanguage && choice.language) || look.language };
};

// The look now, for code that is not a component (dates, printed papers).
export const look = () => {
  if (typeof window === "undefined") return USUAL;
  // A public page has its reader's language and nothing else of this institution.
  const own = isLookPage(window.location.pathname);
  if (own !== isOwn) { isOwn = own; current = null; }
  return (current ??= read());
};

export const changed = () => {
  current = null;
  window.__paintLook?.();
  window.dispatchEvent(new Event(CHANGED));
};

const subscribe = (listener) => {
  const fromOtherTab = (event) => { if (event.key === LOOK || event.key === CHOICE) changed(); };
  window.addEventListener(CHANGED, listener);
  window.addEventListener("storage", fromOtherTab);
  return () => {
    window.removeEventListener(CHANGED, listener);
    window.removeEventListener("storage", fromOtherTab);
  };
};
export const useLook = () => useSyncExternalStore(subscribe, look, () => USUAL);

// Asks the server again, for example after a setting was saved.
export const refreshLook = async () => {
  const fresh = await api.get("/settings/look");
  if (JSON.stringify(fresh) === localStorage.getItem(LOOK)) return;
  const before = look();
  keep(LOOK, fresh);
  changed();
  // Words and dates already on the page were written the old way.
  if (before.language !== look().language || before.dateFormat !== look().dateFormat || before.timeFormat !== look().timeFormat) window.location.reload();
};

export const chooseTheme = (theme) => { keep(CHOICE, { ...kept(CHOICE), theme }); changed(); };
// The words change at once; a fresh page also writes its days anew, unless someone is filling in a form on it.
export const chooseLanguage = (language) => {
  keep(CHOICE, { ...kept(CHOICE), language });
  changed();
  const isFilling = [...document.querySelectorAll("input:not([type=hidden],[type=checkbox],[type=radio]),textarea")].some((field) => field.value);
  if (!isFilling) window.location.reload();
};

export const fileUrl = (path) => (path ? `${FILES}${path}` : null);
// The name at the top of every screen.
export const brandOf = (l) => l.brandName || l.shortName || "CERIMS";
