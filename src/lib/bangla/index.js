// Bangla for what students, guardians and everyone else sees: sign-in, the portal, the menu and common words.
// Pages one opens without signing in add ./guest, office pages add ./office. A text that is in neither stays in English.
// Keys: {0} is anything, {0#} a number, amount or day, "day[s]" both "day" and "days". See ../pageWords.js.
import { books } from "./books";
import { common } from "./common";
import { learning } from "./learning";
import { menu } from "./menu";
import { messages } from "./messages";
import { portal } from "./portal";
import { shell } from "./shell";

const name = (locale, options, at) => new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(at);
const names = (options, days) => Object.fromEntries(days.map((at) => [name("en-GB", options, at).replace("Sept", "Sep"), name("bn-BD", options, at)]));
const everyMonth = Array.from({ length: 12 }, (_, at) => Date.UTC(2026, at, 1)), week = Array.from({ length: 7 }, (_, at) => Date.UTC(2026, 0, at + 1));
const MONTHS = { ...names({ month: "long" }, everyMonth), ...names({ month: "short" }, everyMonth), Sept: name("bn-BD", { month: "short" }, everyMonth[8]) };
const DAYS = names({ weekday: "short" }, week);
const anyMonth = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const AFTER_DAY = new RegExp(`(?<=\\b\\d{1,2} )(?:${anyMonth})\\b`, "g"), BEFORE_YEAR = new RegExp(`\\b(?:${anyMonth})(?= \\d{4}\\b)`, "g");
const WEEKDAY = new RegExp(`\\b(?:${Object.keys(DAYS).join("|")})(?=,? \\d{1,2} )`, "g");

// Dates the server wrote into a sentence: "Sun, 13 Dec 2026". Dates of our own pages are Bangla already (dates.js).
export const banglaDates = (text) => text
  .replace(WEEKDAY, (day) => DAYS[day]).replace(AFTER_DAY, (month) => MONTHS[month]).replace(BEFORE_YEAR, (month) => MONTHS[month]);

export const bangla = { ...messages, ...books, ...learning, ...portal, ...menu, ...shell, ...common };
