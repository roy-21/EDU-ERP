// Dates and times the way the institution writes them (Settings, Date and time). CERIMS works in
// Bangladesh time, so a moment is always shown in it, wherever the reader is.
import { look } from "./look";

const ZONE = "Asia/Dhaka";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const locale = () => (look().language === "bn" ? "bn-BD-u-nu-latn" : "en-GB");
const write = (at, options) => new Intl.DateTimeFormat(locale(), options).format(at);
const numbers = (at, timeZone) => Object.fromEntries(new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone }).formatToParts(at).map((part) => [part.type, part.value]));

// `value` is a day ("2026-12-13") or a moment. Options: weekday, long (the month in full), noYear.
export const showDate = (value, { weekday = false, long = false, noYear = false } = {}) => {
  if (!value) return "—";
  const isDay = DAY.test(value);
  const at = new Date(isDay ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(at.getTime())) return String(value);
  const timeZone = isDay ? "UTC" : ZONE;
  const format = look().dateFormat;
  const name = weekday ? `${write(at, { weekday: "short", timeZone })}, ` : "";
  if (noYear || long || format === "D MMM YYYY") return name + write(at, { day: "numeric", month: long ? "long" : "short", year: noYear ? undefined : "numeric", timeZone });
  const { day, month, year } = numbers(at, timeZone);
  return name + { "DD/MM/YYYY": `${day}/${month}/${year}`, "MM/DD/YYYY": `${month}/${day}/${year}`, "YYYY-MM-DD": `${year}-${month}-${day}` }[format];
};

export const showTime = (value, { seconds = false } = {}) => {
  if (!value) return "—";
  const twelve = look().timeFormat === "12";
  return new Intl.DateTimeFormat("en-GB", { hour: twelve ? "numeric" : "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined, hour12: twelve, timeZone: ZONE }).format(new Date(value));
};

export const showDateTime = (value, options) => (value ? `${showDate(new Date(value).toISOString(), options)}, ${showTime(value)}` : "—");

// "2026-12" is "December 2026", or "Dec 2026" when short.
export const showMonth = (value, { short = false, noYear = false } = {}) =>
  (value ? write(new Date(`${String(value).slice(0, 7)}-01T00:00:00Z`), { month: short ? "short" : "long", year: noYear ? undefined : "numeric", timeZone: "UTC" }) : "—");
