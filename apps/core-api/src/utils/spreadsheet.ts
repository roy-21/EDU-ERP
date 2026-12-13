import { deflateRawSync, inflateRawSync } from "node:zlib";
import { fail } from "../modules/academics/academics.common";

// Reading and writing Excel (.xlsx) and CSV without a library: an .xlsx file is a ZIP of small XML files.

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (data: Buffer) => {
  let c = 0xffffffff;
  for (const byte of data) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const zip = (files: [string, string][]): Buffer => {
  const parts: Buffer[] = [], index: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content, "utf8"), packed = deflateRawSync(data), title = Buffer.from(name, "utf8");
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0); head.writeUInt16LE(0x0800, 2); head.writeUInt16LE(8, 4); head.writeUInt16LE(0, 6); head.writeUInt16LE(0x21, 8);
    head.writeUInt32LE(crc32(data), 10); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(title.length, 22);
    parts.push(Buffer.from("PK\x03\x04", "latin1"), head, title, packed);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    index.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), head, tail, title);
    offset += 30 + title.length + packed.length;
  }
  const directory = Buffer.concat(index), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1"); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
};

// Control characters are not allowed in XML at all.
// eslint-disable-next-line no-control-regex
const xml = (value: unknown) => String(value ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" } as Record<string, string>)[c]);
const letter = (index: number): string => (index < 26 ? "" : letter(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));
const DAY = 86_400_000, EPOCH = Date.UTC(1899, 11, 30);

export type SheetColumn = { label: string; type?: string };
export const writeXlsx = (sheet: string, columns: SheetColumn[], rows: unknown[][]): Buffer => {
  const cell = (value: unknown, at: string, type?: string) => {
    if (value === null || value === undefined || value === "") return "";
    if (typeof value === "number" && Number.isFinite(value)) return `<c r="${at}"${type === "money" ? ' s="3"' : ""}><v>${value}</v></c>`;
    if (type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(String(value))) return `<c r="${at}" s="2"><v>${(Date.parse(`${value}T00:00:00Z`) - EPOCH) / DAY}</v></c>`;
    return `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${xml(String(value).slice(0, 32_000))}</t></is></c>`;
  };
  const widths = columns.map((column, index) => Math.min(50, Math.max(10, column.label.length + 2, ...rows.slice(0, 200).map((row) => String(row[index] ?? "").length + 2))));
  const body = [
    `<row r="1">${columns.map((column, index) => `<c r="${letter(index)}1" t="inlineStr" s="1"><is><t>${xml(column.label)}</t></is></c>`).join("")}</row>`,
    ...rows.map((row, n) => `<row r="${n + 2}">${columns.map((column, index) => cell(row[index], `${letter(index)}${n + 2}`, column.type)).join("")}</row>`),
  ].join("");
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zip([
    ["[Content_Types].xml", `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${head}<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${xml(sheet.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Sheet1")}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${head}<styleSheet xmlns="${main}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="4" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `${head}<worksheet xmlns="${main}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${body}</sheetData></worksheet>`],
  ]);
};

// A cell that starts like a formula would run when a spreadsheet opens the file, so it is kept as text.
const csvCell = (value: unknown) => {
  const given = String(value ?? "");
  const safe = typeof value === "number" || !/^[=+\-@\t\r]/.test(given) ? given : `'${given}`;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
// The mark at the start makes Excel read Bangla text correctly.
export const writeCsv = (columns: SheetColumn[], rows: unknown[][]): Buffer =>
  Buffer.from(`﻿${[columns.map((item) => item.label), ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")}`, "utf8");

// ---- Reading --------------------------------------------------------------------------

const MAX_PART = 60 * 1024 * 1024;
const MAX_ROWS = 20_000;
const unzip = (file: Buffer): ((name: string) => string | null) => {
  let end = -1;
  for (let at = file.length - 22; at >= Math.max(0, file.length - 66_000); at -= 1) if (file.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  if (end < 0) fail(400, "This file is not a valid Excel file.");
  const entries = new Map<string, { at: number; size: number; method: number }>();
  let at = file.readUInt32LE(end + 16);
  for (let n = file.readUInt16LE(end + 10); n > 0 && at + 46 <= file.length && file.readUInt32LE(at) === 0x02014b50; n -= 1) {
    const nameLength = file.readUInt16LE(at + 28);
    entries.set(file.subarray(at + 46, at + 46 + nameLength).toString("utf8"), { at: file.readUInt32LE(at + 42), size: file.readUInt32LE(at + 20), method: file.readUInt16LE(at + 10) });
    at += 46 + nameLength + file.readUInt16LE(at + 30) + file.readUInt16LE(at + 32);
  }
  return (name) => {
    const entry = entries.get(name);
    if (!entry) return null;
    const from = entry.at + 30 + file.readUInt16LE(entry.at + 26) + file.readUInt16LE(entry.at + 28);
    const data = file.subarray(from, from + entry.size);
    return (entry.method === 0 ? data : inflateRawSync(data, { maxOutputLength: MAX_PART })).toString("utf8");
  };
};
const plain = (value: string) => value.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (all, name: string) =>
  ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[name.toLowerCase()] ?? (name[0] === "#" ? String.fromCodePoint(Math.min(0x10ffff, parseInt(name[1].toLowerCase() === "x" ? name.slice(2) : name.slice(1), name[1].toLowerCase() === "x" ? 16 : 10) || 32)) : all));
const textsIn = (part: string) => [...part.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((match) => plain(match[1])).join("");

const readXlsx = (file: Buffer): string[][] => {
  const part = unzip(file);
  const book = part("xl/workbook.xml");
  if (!book) return fail(400, "This file is not a valid Excel file.");
  const firstId = /<(?:\w+:)?sheet\s[^>]*?r:id="([^"]+)"/.exec(book)?.[1];
  const target = [...(part("xl/_rels/workbook.xml.rels") || "").matchAll(/<Relationship\s[^>]*>/g)].map((match) => match[0]).find((item) => item.includes(`Id="${firstId}"`))?.match(/Target="([^"]+)"/)?.[1] || "worksheets/sheet1.xml";
  const sheet = part(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  if (!sheet) return fail(400, "The first sheet of this Excel file could not be read.");
  const shared = [...(part("xl/sharedStrings.xml") || "").matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((match) => textsIn(match[1]));
  const rows: string[][] = [];
  for (const match of sheet.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const row: string[] = [];
    for (const cell of match[1].matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const attributes = cell[1] || "", name = /r="([A-Z]+)\d+"/.exec(attributes)?.[1];
      const index = name ? [...name].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1 : row.length;
      if (index > 200) continue;
      const type = /t="(\w+)"/.exec(attributes)?.[1], value = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(cell[2] || "")?.[1];
      while (row.length < index) row.push("");
      row[index] = (type === "inlineStr" ? textsIn(cell[2] || "") : type === "s" ? shared[Number(value)] ?? "" : value === undefined ? "" : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : plain(value)).trim();
    }
    rows.push(row);
    if (rows.length > MAX_ROWS) fail(413, `A file may have at most ${MAX_ROWS} rows.`);
  }
  return rows;
};

export const readCsv = (content: string): string[][] => {
  const clean = content.replace(/^﻿/, ""), firstLine = clean.slice(0, clean.indexOf("\n") + 1 || undefined);
  const comma = [",", ";", "\t"].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let at = 0; at < clean.length; at += 1) {
    const char = clean[at];
    if (quoted) {
      if (char === '"' && clean[at + 1] === '"') { cell += '"'; at += 1; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === comma) { row.push(cell.trim()); cell = ""; }
    else if (char === "\n") {
      row.push(cell.trim()); rows.push(row); row = []; cell = "";
      if (rows.length > MAX_ROWS) fail(413, `A file may have at most ${MAX_ROWS} rows.`);
    } else if (char !== "\r") cell += char;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
};

// Any of the two, told apart by what is inside. Empty rows are left out.
export const readTable = (file: Buffer): string[][] => {
  if (!file.length) fail(400, "The file is empty.");
  if (file.subarray(0, 4).toString("latin1") === "\xd0\xcf\x11\xe0") fail(400, "Old .xls files cannot be read. Save it as .xlsx or CSV.");
  let rows: string[][] = [];
  if (file.subarray(0, 2).toString("latin1") === "PK") {
    try { rows = readXlsx(file); } catch (err: any) { if (err?.statusCode || err?.status) throw err; fail(400, "This Excel file could not be read. Save it again, or save it as CSV."); }
  } else {
    if (file.includes(0)) fail(400, "This file is not CSV or Excel.");
    rows = readCsv(file.toString("utf8"));
  }
  return rows.filter((row) => row.some(Boolean));
};

// Excel keeps a date as a number of days; people also write 31/12/2026.
export const readDate = (value: string): string | null => {
  if (/^\d{4}-\d{1,2}-\d{1,2}/.test(value)) return check(value.slice(0, 10).split(/\D/).map(Number));
  if (/^\d{5}(\.\d+)?$/.test(value)) return new Date(EPOCH + Math.floor(Number(value)) * DAY).toISOString().slice(0, 10);
  const parts = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(value);
  return parts ? check([Number(parts[3]), Number(parts[2]), Number(parts[1])]) : null;
};
const check = ([year, month, day]: number[]): string | null => {
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
};
