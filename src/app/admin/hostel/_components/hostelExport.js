import { showDateTime } from "@/lib/dates";
import { escapeHtml, printPage, tableHtml } from "@/lib/paper";

// Reads text from a CSV file, supporting quoted cells and any line ending.
export const parseCsv = (text) => {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  const source = text.replace(/^﻿/, "");

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];

    if (inQuotes) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  row.push(cell);
  rows.push(row);

  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
};

// A leading = + - or @ makes a spreadsheet run the cell as a formula.
const csvCell = (value) => {
  const text = value === null || value === undefined ? "" : String(value);
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
};

const cellValues = (columns, rows) =>
  rows.map((row) => columns.map((column) => column.value(row)));

export const downloadCsv = (filename, columns, rows) => {
  const lines = [
    columns.map((column) => csvCell(column.label)).join(","),
    ...cellValues(columns, rows).map((cells) => cells.map(csvCell).join(",")),
  ];

  // The byte order mark lets Excel read Bangla text correctly.
  const blob = new Blob([`﻿${lines.join("\r\n")}`], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

// Opens a clean page with the browser print dialog, which can save it as a PDF.
export const printTable = (title, columns, rows) => {
  printPage({
    title,
    landscape: columns.length > 6,
    body: `<h1>${escapeHtml(title)}</h1><p class="muted">Generated ${escapeHtml(showDateTime(new Date()))}</p>${tableHtml(columns.map((column) => column.label), cellValues(columns, rows))}`,
  });
};
