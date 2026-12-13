// The last touch on what a page shows: English words become the person's language, and days that pages
// print as they come from the server ("2026-12-13") are written the institution's way. It works on the
// finished page, so no page has to know about it.
//
// A sentence like "{n} of {m} students" reaches the page as several pieces of text side by side. They
// are read together, the translation goes into the first piece and the others are emptied. What each
// piece really said is remembered, so when React changes one of them the whole sentence is made again.
import { showDate } from "./dates";

// What people wrote themselves stays as they wrote it; on the pages it is the text that keeps its line breaks.
const SKIP = "script,style,code,pre,[contenteditable=true],[translate=no],.whitespace-pre-wrap,.whitespace-pre-line";
const ATTRIBUTES = ["placeholder", "title", "aria-label"];
const ISO_DAY = /(?<![\w/:.-])\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?![\w/:-])/g;
const squeeze = (text) => text.replace(/\s+/g, " ").trim();
const words = (text) => text.toLowerCase().match(/[a-z]+/g) || [];

// A number, an amount, a day or a short code: "12", "Tk 500", "Sun, 13 Dec 2026", "A-101".
const NUMBER = "((?:[\\p{L}\\p{M}]{2,7}, )?(?:Tk |BDT |৳|#|[+−-])?(?:[A-Z]{1,3}-?)?\\d(?:[^\\p{Script=Latin}]|[A-Z][a-z]{2,8}|[A-Z]|am|pm|ms)*?)", ANYTHING = "(.+?)";

// The end of a sentence and the start of another one; "Dr. Amin" is neither.
const NEXT_SENTENCE = /(?<!\b(?:Dr|Md|Mr|Mrs|Ms|Prof|Engr|St|Sr|Jr|No|e\.g))[.?!]\s+["“]?[A-Z]/;
// Plain English words, as in "by department and post"; names start with a capital and codes have marks in them.
const PROSE = /(?<![\w.@/-])[a-z]{3,}(?![\w@/-])/;
const SLOT = /\{\d[#?]?\}/;

// Looks words up. Keys may hold {0}, {1}: whatever stands there is kept, and looked up itself. {0#} takes
// only a number, so "{0#} of {1#}" leaves "Faculty of Science" alone. {0?} may be empty, for an ending the
// page adds only sometimes ("Saved{0?}."); so may a {0} that follows a word without a space
// at the end or before a full stop, and one right before the first word. "day[s]" is both "day" and "days".
// tidy has the last word on every text, for things a list cannot hold, such as the months in dates.
export const makeTranslator = (dictionary, tidy = (text) => text) => {
  const exact = new Map(), patterns = new Map(), seen = new Map();
  const learn = (english, other) => {
    if (!SLOT.test(english)) { exact.set(english, other); return; }
    // Kept under its longest whole word, so only a few patterns are tried on each text.
    const whole = words(english.replace(/[a-z]*\{\d[#?]?\}[a-z]*/gi, " "));
    const anchor = (whole.length ? whole : words(english.replace(/\{\d[#?]?\}/g, " "))).sort((a, b) => b.length - a.length)[0];
    if (!anchor) return;
    const body = english.replace(/(?<=[^\s(\[“"·/:}-])\{(\d)\}(?=$|[.,;)])|^\{(\d)\}(?=[A-Z])/g, (_, after, before) => `{${after ?? before}?}`).split(/(\{\d[#?]?\})/).map((part) => (/^\{\d#\}$/.test(part) ? NUMBER : /^\{\d\?\}$/.test(part) ? "(.*?)" : /^\{\d\}$/.test(part) ? ANYTHING : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("");
    if (!patterns.has(anchor)) patterns.set(anchor, []);
    patterns.get(anchor).push({ body: `^${body}$`, pattern: null, other, size: english.replace(/\{\d[#?]?\}/g, "").length });
  };
  for (const [english, other] of Object.entries(dictionary)) {
    if (!english.includes("[s]")) learn(english, other);
    else for (const end of ["", "s"]) learn(english.replaceAll("[s]", end), other);
  }

  const find = (text, depth = 0) => {
    const direct = exact.get(text);
    if (direct !== undefined) return direct;
    if (depth > 4 || text.length > 900) return null;
    // "Open · 5 questions · 10 min" is three small texts in a row.
    if (text.includes("·")) {
      let known = false;
      const parts = text.split("·").map((part) => {
        const other = part.trim() && find(part.trim(), depth + 1);
        if (other) known = true;
        return other ? part.match(/^\s*/)[0] + other + part.match(/\s*$/)[0] : part;
      });
      return known ? parts.join("·") : null;
    }
    // The longest pattern first: "Cancel the order of {0}" before "Cancel {0}".
    const tries = [...new Set(words(text))].flatMap((word) => patterns.get(word) || []).sort((a, b) => b.size - a.size);
    for (const entry of tries) {
      // Made on first use: there are thousands and a page needs a few.
      entry.pattern ||= new RegExp(entry.body, "su");
      const found = text.match(entry.pattern);
      if (!found) continue;
      const pieces = found.slice(1).map((piece) => ({ piece, plain: piece.trim(), other: find(piece.trim(), depth + 1) }));
      // A piece that runs into a next, unknown sentence means this was not the pattern for the text.
      // Nor was it when a short pattern such as "{0} by {1}" is left with English nobody typed.
      if (pieces.some(({ plain, other }) => other === null && (NEXT_SENTENCE.test(plain) || (entry.size < 16 && PROSE.test(plain))))) continue;
      return entry.other.replace(/\{(\d)\}/g, (_, at) => { const { piece, plain, other } = pieces[at]; return piece.match(/^\s*/)[0] + (other ?? plain); });
    }
    // Sentences in a row, and lists such as "3 absent, 2 late", when every part is known.
    const sentences = text.split(/(?<=[.?!]) +/).map((part) => part && find(part, depth + 1));
    if (sentences.length > 1 && sentences.every(Boolean)) return sentences.join(" ");
    // An entry of a list may have a comma itself: "Attendance, month by month". The longest known one is taken.
    const items = text.split(/, +/), list = [];
    for (let at = 0; at < items.length && items.length > 1;) {
      let end = Math.min(items.length, at + 3), other = null;
      for (; end > at; end -= 1) {
        const entry = items.slice(at, end).join(", ");
        other = end - at === 1 ? find(entry, depth + 1) : exact.get(entry);
        if (other) break;
      }
      if (!other) { list.length = 0; break; }
      list.push(other);
      at = end;
    }
    if (list.length) return list.join(", ");
    // "Name *", "Status:", "Students (6)" and "← Back" are the words with something around them.
    const dressed = text.match(/^([^A-Za-z{]*)(.+?)(\s*(?:\*|:|…|\.\.\.|\?|\(\d+\)|→|▾))$/) || text.match(/^([^A-Za-z{]+)(.+)()$/);
    if (!dressed) return null;
    const inner = find(dressed[2], depth + 1);
    return inner === null ? null : dressed[1] + inner + dressed[3];
  };
  return (text) => {
    if (!/[A-Za-z]/.test(text)) return null;
    if (!seen.has(text)) {
      if (seen.size > 5000) seen.clear();
      const shown = tidy(find(text) ?? text);
      seen.set(text, shown === text ? null : shown);
    }
    return seen.get(text);
  };
};

export const startPageWords = (translate) => {
  const pieces = new WeakMap(), attributes = new WeakMap();
  const render = (text) => {
    const plain = squeeze(text);
    const other = plain && translate ? translate(plain) : null;
    const shown = other === null ? text : text.match(/^\s*/)[0] + other + text.match(/\s*$/)[0];
    return shown.includes("-") ? shown.replace(ISO_DAY, (day) => showDate(day)) : shown;
  };
  const originalOf = (node) => {
    const known = pieces.get(node);
    return known && known.shown === node.nodeValue ? known.original : node.nodeValue;
  };

  const doRun = (run) => {
    const originals = run.map(originalOf);
    const text = originals.join("");
    if (!text.trim()) return;
    const shown = render(text);
    const changes = shown !== text;
    run.forEach((node, at) => {
      const next = changes ? (at === 0 ? shown : "") : originals[at];
      if (changes) pieces.set(node, { original: originals[at], shown: next });
      else pieces.delete(node);
      if (node.nodeValue !== next) node.nodeValue = next;
    });
  };

  const doElement = (element) => {
    if (element.closest(SKIP)) return;
    // An option without a value takes its words as the value, so those are pinned first.
    if (element.tagName === "OPTION" && !element.hasAttribute("value")) element.setAttribute("value", squeeze(element.textContent));
    let run = [];
    for (const child of element.tagName === "TEXTAREA" ? [] : [...element.childNodes, null]) {
      if (child?.nodeType === Node.TEXT_NODE) run.push(child);
      else if (child?.nodeType !== Node.COMMENT_NODE && run.length) { doRun(run); run = []; }
    }
    if (element.tagName === "TITLE") return;
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (!value) continue;
      const known = attributes.get(element) || {};
      const original = known[name]?.shown === value ? known[name].original : value;
      const shown = render(original);
      if (shown !== original) attributes.set(element, { ...known, [name]: { original, shown } });
      if (shown !== value) element.setAttribute(name, shown);
    }
  };
  const doTree = (root) => {
    doElement(root);
    for (const element of root.querySelectorAll("*")) doElement(element);
  };

  const observer = new MutationObserver((records) => {
    const trees = new Set(), elements = new Set();
    for (const { type, target, addedNodes } of records) {
      if (type !== "childList") elements.add(type === "characterData" ? target.parentElement : target);
      else {
        elements.add(target);
        for (const node of addedNodes) if (node.nodeType === Node.ELEMENT_NODE) trees.add(node);
      }
    }
    for (const tree of trees) if (tree.isConnected) doTree(tree);
    for (const element of elements) if (element?.isConnected && !trees.has(element)) doElement(element);
    // Our own writing is not news.
    observer.takeRecords();
  });
  doTree(document.body);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  // Every text gets its own words back, for the other language to start from.
  return () => {
    observer.disconnect();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) { const original = originalOf(node); if (node.nodeValue !== original) node.nodeValue = original; continue; }
      for (const [name, { original, shown }] of Object.entries(attributes.get(node) || {})) if (node.getAttribute(name) === shown) node.setAttribute(name, original);
    }
  };
};
