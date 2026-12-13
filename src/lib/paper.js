// Printing and saving lists. A print window shows only text put in here, escaped.
export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Opens a print window. `body` is markup made with escapeHtml.
export const printPage = ({ title, body, landscape = false, style = "" }) => {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups for this site to print.");
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    @page{size:A4 ${landscape ? "landscape" : "portrait"};margin:14mm}
    body{font-family:Arial,"Noto Sans Bengali",sans-serif;color:#0f172a;font-size:12px;margin:0}
    h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:16px 0 6px}p{margin:2px 0}
    table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border:1px solid #94a3b8;padding:4px 6px;text-align:left;vertical-align:top}
    th{background:#f1f5f9;font-size:11px}thead{display:table-header-group}tr{break-inside:avoid}
    .muted{color:#475569}.center{text-align:center}.sign{display:flex;justify-content:space-between;margin-top:48px}.sign span{border-top:1px solid #0f172a;padding-top:4px;min-width:140px;text-align:center}
    ${style}</style></head><body>${body}</body></html>`);
  win.document.close();
  win.focus();
  win.setTimeout(() => win.print(), 150);
};

export const tableHtml = (columns, rows) =>
  `<table><thead><tr>${columns.map((item) => `<th>${escapeHtml(item)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

// A cell that starts like a formula would run when a spreadsheet opens the file, so it is kept as text.
const csvCell = (value) => {
  const text = String(value ?? "");
  const safe = typeof value === "number" || !/^[=+\-@\t\r]/.test(text) ? text : `'${text}`;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const saveFile = (blob, fileName) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

// The mark at the start makes Excel read Bangla text correctly.
export const saveCsv = (fileName, columns, rows) =>
  saveFile(new Blob(["﻿", [columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }), fileName);
