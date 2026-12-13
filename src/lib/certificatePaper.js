import { fileUrl, look } from "./look";
import { escapeHtml, printWhenReady } from "./paper";
import { showDate } from "./dates";

// The certificate as a page of its own: the same markup is shown in the preview and printed.
export const COLOURS = { BLUE: ["Blue", "#1e3a8a"], GREEN: ["Green", "#14532d"], MAROON: ["Maroon", "#7f1d1d"], GOLD: ["Gold", "#854d0e"], BLACK: ["Black", "#0f172a"] };
const nice = (value) => (value ? showDate(value, { long: true }) : "");
export const paperSize = (layout) => (layout === "PORTRAIT" ? { width: 794, height: 1123 } : { width: 1123, height: 794 });

export const certificateHtml = (c) => {
  const colour = (COLOURS[c.colour] || COLOURS.BLUE)[1];
  const wide = c.layout !== "PORTRAIT";
  const logo = fileUrl(look().logo);
  const { width, height } = paperSize(c.layout);
  const signatures = (c.signatures || []).map((item) => `<div class="sign">${item.picture ? `<img src="${escapeHtml(item.picture)}" alt="">` : '<div class="room"></div>'}<div class="line">${escapeHtml(item.name)}</div><div class="small">${escapeHtml(item.designation)}</div>${item.signedAt ? `<div class="tiny">Signed ${escapeHtml(showDate(item.signedAt))}</div>` : ""}</div>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(`${c.title} ${c.number || ""}`)}</title><style>
    @page{size:A4 ${wide ? "landscape" : "portrait"};margin:0}*{box-sizing:border-box}
    html,body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .page{width:${width}px;height:${height - 2}px;padding:26px;font-family:Georgia,"Noto Serif Bengali","Nirmala UI",serif;color:#0f172a;position:relative;overflow:hidden}
    .frame{height:100%;border:6px double ${colour};padding:${wide ? "34px 64px" : "48px 52px"};display:flex;flex-direction:column;text-align:center}
    .logo{height:64px;max-width:220px;object-fit:contain;margin:0 auto 6px;display:block}.school{font-size:${wide ? 30 : 28}px;font-weight:bold;color:${colour}}
    h1{font-size:${wide ? 40 : 34}px;margin:${wide ? 14 : 34}px 0 6px;font-weight:normal}.rule{width:120px;height:2px;background:${colour};margin:8px auto ${wide ? 18 : 34}px}
    .body{font-size:${wide ? 20 : 18}px;line-height:1.75;white-space:pre-line;flex:1;${wide ? "" : "text-align:justify"}}
    .signs{display:flex;justify-content:space-around;gap:24px;align-items:flex-end;min-height:110px}.sign{min-width:150px;max-width:220px}.sign img{max-width:160px;max-height:56px;display:block;margin:0 auto}.room{height:56px}
    .line{border-top:1px solid #0f172a;padding-top:4px;font-size:15px}.small{font-size:13px}.tiny{font-size:10px;color:#475569}
    .foot{display:flex;justify-content:space-between;align-items:flex-end;margin-top:14px;font-size:12px;text-align:left;font-family:Arial,sans-serif}.qr svg{width:92px;height:92px;display:block}
    .mark{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:110px;color:#dc262640;transform:rotate(-28deg);font-family:Arial,sans-serif;font-weight:bold}
  </style></head><body><div class="page"><div class="frame">
    ${logo ? `<img class="logo" src="${escapeHtml(logo)}" alt="">` : ""}<div class="school">${escapeHtml(c.institution || "")}</div><h1>${escapeHtml(c.title)}</h1><div class="rule"></div><div class="body">${escapeHtml(c.body)}</div>
    <div class="signs">${signatures}</div>
    <div class="foot"><div>${c.number ? `No. ${escapeHtml(c.number)}<br>` : ""}Date: ${escapeHtml(nice(c.issuedOn))}</div>${c.qr ? `<div style="display:flex;gap:10px;align-items:flex-end"><div style="text-align:right">Check this certificate at<br>${escapeHtml(c.verifyUrl)}<br>Code ${escapeHtml(c.code)}</div><div class="qr">${c.qr}</div></div>` : ""}</div>
  </div>${c.status === "REVOKED" ? '<div class="mark">REVOKED</div>' : c.status && c.status !== "ISSUED" ? '<div class="mark">NOT ISSUED</div>' : ""}</div></body></html>`;
};

export const printCertificates = (items) => {
  const win = window.open("", "_blank");
  if (!win) throw new Error("Allow pop-ups for this site to print.");
  const pages = items.map((item) => certificateHtml(item));
  const body = pages.map((html) => html.match(/<body>([\s\S]*)<\/body>/)[1]).join('<div style="break-after:page"></div>');
  win.document.write(pages[0].replace(/<body>[\s\S]*<\/body>/, () => `<body>${body}</body>`));
  win.document.close();
  win.focus();
  printWhenReady(win);
};
