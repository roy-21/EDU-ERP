import { escapeHtml, printPage } from "./paper";
import { showDate } from "./dates";
import { fileUrl, look } from "./look";

// A student ID card as markup in real sizes (85.6 × 54 mm, like a bank card). The same markup is shown
// on the screen and printed, so what the office sees is what comes out. Every text in it is escaped;
// the QR code and the barcode are pictures made by the server.

const nice = (value) => (value ? showDate(value) : "");
const css = (rules) => Object.entries(rules).map(([key, value]) => `${key}:${value}`).join(";");
const LONG = 85.6, SHORT = 54;
export const sizeOf = (layout) => (layout === "PORTRAIT" ? { width: SHORT, height: LONG } : { width: LONG, height: SHORT });

const box = (design, inside) => {
  const { width, height } = sizeOf(design.layout);
  return `<div style="${css({ width: `${width}mm`, height: `${height}mm`, "box-sizing": "border-box", border: "0.2mm solid #94a3b8", "border-radius": "3mm", overflow: "hidden", background: "#fff", color: "#0f172a", "font-family": "Arial, 'Noto Sans Bengali', sans-serif", display: "flex", "flex-direction": "column", "-webkit-print-color-adjust": "exact", "print-color-adjust": "exact", "text-align": "left" })}">${inside}</div>`;
};
const band = (design, text, size, logo) => `<div style="${css({ background: design.colour, color: "#fff", padding: logo ? "1mm 3mm" : "1.6mm 3mm", "font-weight": 700, "font-size": `${size}mm`, "line-height": 1.15, "text-align": "center", display: "flex", "align-items": "center", "justify-content": "center", gap: "2mm" })}">${logo ? `<img alt="" src="${escapeHtml(logo)}" style="height:7mm;max-width:12mm;object-fit:contain;background:#fff;border-radius:1mm;padding:0.4mm">` : ""}<span>${escapeHtml(text)}</span></div>`;
const line = (label, value) => (value ? `<div style="font-size:2.5mm;line-height:1.35"><span style="color:#475569">${label}</span> <b>${escapeHtml(value)}</b></div>` : "");
const photo = (card, width, height) =>
  (card.photo
    ? `<img alt="" src="${card.photo}" style="${css({ width: `${width}mm`, height: `${height}mm`, "object-fit": "cover", "border-radius": "1mm", border: "0.2mm solid #cbd5e1" })}">`
    : `<div style="${css({ width: `${width}mm`, height: `${height}mm`, "border-radius": "1mm", border: "0.2mm dashed #94a3b8", display: "flex", "align-items": "center", "justify-content": "center", "font-size": "2.4mm", color: "#64748b" })}">Photo</div>`);
const facts = (card) => [line("ID", card.studentNo), line("", card.section), line("Blood", card.blood), line("Guardian", card.guardianPhone), line("Valid to", nice(card.validUntil))].join("");
const svg = (markup, width, height) => (markup ? `<div style="width:${width}mm;height:${height}mm">${markup.replace("<svg", `<svg style="width:100%;height:100%;display:block"`)}</div>` : "");

export const frontHtml = (design, institution, card) => {
  const name = `<div style="font-size:${card.name.length > 24 ? 3 : 3.6}mm;font-weight:700;line-height:1.15">${escapeHtml(card.name)}</div>${card.nameBn ? `<div style="font-size:2.8mm">${escapeHtml(card.nameBn)}</div>` : ""}<div style="font-size:2.5mm;color:#334155;margin-bottom:0.8mm">${escapeHtml(card.program)}</div>`;
  const size = institution.length > 36 ? 3 : 3.6, logo = fileUrl(look().logo);
  if (design.layout === "PORTRAIT") {
    return box(design, `${band(design, institution, size, logo)}<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:1.4mm;padding:2.5mm 3mm;text-align:center">${photo(card, 22, 27)}<div>${name}${facts(card)}</div></div>${band(design, "STUDENT", 2.6)}`);
  }
  return box(design, `${band(design, institution, size, logo)}<div style="flex:1;display:flex;gap:3mm;padding:2.5mm 3mm;align-items:flex-start">${photo(card, 20, 25)}<div style="flex:1;min-width:0">${name}${facts(card)}</div></div>${band(design, "STUDENT", 2.4)}`);
};

export const backHtml = (design, card) => {
  const tall = design.layout === "PORTRAIT";
  const sign = design.signerName || design.signerTitle
    ? `<div style="text-align:center;font-size:2.3mm;min-width:24mm"><div style="border-top:0.2mm solid #0f172a;margin-top:6mm;padding-top:0.6mm"><b>${escapeHtml(design.signerName)}</b><br>${escapeHtml(design.signerTitle)}</div></div>` : "";
  const words = `<div style="font-size:2.4mm;line-height:1.35">${escapeHtml(design.backText)}</div>${line("Permanent ID", card.permanentId)}${line("Card", `${card.copyNo}, given ${nice(card.issuedOn)}`)}`;
  const codes = card.qr ? `<div>${svg(card.qr, 18, 18)}<div style="font-size:1.9mm;text-align:center;color:#475569">Scan to check</div></div>` : "";
  const bars = card.barcode ? `<div style="margin:0 auto;width:${tall ? 46 : 60}mm">${svg(card.barcode, tall ? 46 : 60, 8)}<div style="font-size:2.2mm;text-align:center;letter-spacing:0.3mm">${escapeHtml(card.studentNo)}</div></div>` : "";
  return box(design, `<div style="height:3mm;background:${design.colour}"></div><div style="flex:1;display:flex;flex-direction:column;justify-content:space-between;gap:1.5mm;padding:2.5mm 3mm">${
    tall ? `<div>${words}</div><div style="display:flex;justify-content:center">${codes}</div><div style="display:flex;justify-content:center">${sign}</div>` : `<div style="display:flex;gap:3mm;justify-content:space-between"><div style="flex:1">${words}${sign ? `<div style="display:flex">${sign}</div>` : ""}</div>${codes}</div>`}${bars}</div>`);
};

// On A4 the front and the back of each card are side by side, to cut and fold. A card printer takes one side a page.
export const printCards = ({ design, institution, cards }, forCardPrinter) => {
  const { width, height } = sizeOf(design.layout);
  const sides = cards.map((card) => [frontHtml(design, institution, card), backHtml(design, card)]);
  if (forCardPrinter) {
    return printPage({ title: "Student ID cards", head: false, style: `@page{size:${width}mm ${height}mm;margin:0}.side{break-after:page;width:${width}mm;height:${height}mm;overflow:hidden}`, body: sides.flat().map((side) => `<div class="side">${side}</div>`).join("") });
  }
  return printPage({ title: "Student ID cards", head: false, style: "@page{margin:10mm}.sheet{display:flex;flex-wrap:wrap;gap:4mm}.pair{display:flex;break-inside:avoid}", body: `<div class="sheet">${sides.map((pair) => `<div class="pair">${pair.join("")}</div>`).join("")}</div>` });
};
