import { fileUrl, look } from "./look";

// Printing and saving lists. A print window shows only text put in here, escaped.
export const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// The institution's logo, name and contact at the top of a paper.
const letterhead = () => {
  const l = look();
  if (!l.institutionName) return "";
  const contact = [l.address, l.phone, l.institutionEmail, l.website].filter(Boolean).join(" · ");
  return `<header class="head">${l.logo ? `<img src="${escapeHtml(fileUrl(l.logo))}" alt="">` : ""}<div><b>${escapeHtml(l.institutionName)}</b>${contact ? `<span>${escapeHtml(contact)}</span>` : ""}</div></header>`;
};

// Prints once the pictures are there, or after three seconds without them.
export const printWhenReady = (win) => {
  const pictures = Promise.all([...win.document.images].map((image) => image.decode().catch(() => {})));
  Promise.race([pictures, new Promise((resolve) => { win.setTimeout(resolve, 3000); })]).then(() => win.setTimeout(() => win.print(), 150));
};

// Opens a print window. `body` is markup made with escapeHtml. Cards and passes have no letterhead.
export const printPage = ({ title, body, landscape = false, style = "", head = true }) => {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups for this site to print.");
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
    @page{size:A4 ${landscape ? "landscape" : "portrait"};margin:14mm}
    body{font-family:Arial,"Noto Sans Bengali",sans-serif;color:#0f172a;font-size:12px;margin:0}
    h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:16px 0 6px}p{margin:2px 0}
    table{border-collapse:collapse;width:100%;margin-top:8px}th,td{border:1px solid #94a3b8;padding:4px 6px;text-align:left;vertical-align:top}
    th{background:#f1f5f9;font-size:11px}thead{display:table-header-group}tr{break-inside:avoid}
    .muted{color:#475569}.center{text-align:center}.sign{display:flex;justify-content:space-between;margin-top:48px}.sign span{border-top:1px solid #0f172a;padding-top:4px;min-width:140px;text-align:center}
    .head{display:flex;gap:12px;align-items:center;border-bottom:1px solid #94a3b8;padding-bottom:8px;margin-bottom:12px}.head img{height:48px;max-width:120px;object-fit:contain}.head b{display:block;font-size:17px}.head span{color:#475569}
    ${style}</style></head><body>${head ? letterhead() : ""}${body}</body></html>`);
  win.document.close();
  win.focus();
  printWhenReady(win);
};

// A receipt or a slip: names on the left, values on the right. `note` is a warning under the title.
export const printSlip = ({ title, name = title, rows, note = "" }) => {
  try {
    printPage({
      title: name,
      style: "table.slip td{border:0;border-bottom:1px solid #e2e8f0;padding:8px 4px;font-size:13px}table.slip td:first-child{color:#475569;width:40%}.void{color:#b91c1c;font-weight:bold}",
      body: `<h1>${escapeHtml(title)}</h1>${note ? `<p class="void">${escapeHtml(note)}</p>` : ""}<table class="slip">${rows.map(([key, value]) => `<tr><td>${escapeHtml(key)}</td><td>${escapeHtml(value)}</td></tr>`).join("")}</table>`,
    });
  } catch (err) {
    window.alert(err.message);
  }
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
