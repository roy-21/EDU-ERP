"use client";

import { useEffect, useRef, useState } from "react";
import { ACCEPT, ITEM_TYPES, fetchBlob, saveBlob, sizeOf } from "@/lib/libraryApi";
import { BookEngagement, useReadingPing } from "./BookEngagement";
import { label } from "./QuickForm";
import { Field, FormModal, friendlyError, inputClass, linkButton, primaryButton, secondaryButton } from "./ui";

// Shared pieces of the library screens: the scan box, the camera scanner, scan results, the file
// viewer, the e-book / repository form and list, and the library card.

// QR, barcode and most RFID desk readers type the code and press Enter, like a keyboard. The box
// keeps the focus so the next scan lands in it. Where the browser can read codes from the camera
// (BarcodeDetector), a camera button is offered too.
export function ScanBox({ onScan, placeholder = "Scan or type a code, then Enter", busy, source: initialSource = "QR", label: title = "Code" }) {
  const [code, setCode] = useState("");
  const [source, setSource] = useState(initialSource);
  const [camera, setCamera] = useState(false);
  const input = useRef(null);
  const canCamera = typeof window !== "undefined" && "BarcodeDetector" in window && Boolean(navigator.mediaDevices?.getUserMedia);

  const submit = async (value, from = source) => {
    const clean = value.trim();
    if (!clean || busy) return;
    setCode("");
    await onScan(clean, from);
    input.current?.focus();
  };

  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-[16rem] flex-1 text-sm font-medium text-slate-700">
        {title}
        <input ref={input} autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder={placeholder} disabled={busy}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(code); } }}
          className={`${inputClass} mt-1 font-mono`} aria-label={title} />
      </label>
      <label className="text-sm font-medium text-slate-700">
        Reader
        <select value={source} onChange={(e) => setSource(e.target.value)} className={`${inputClass} mt-1`} aria-label="Reader">
          <option value="QR">QR scanner</option><option value="RFID">RFID reader</option><option value="BARCODE">Barcode scanner</option><option value="MANUAL">Typed</option>
        </select>
      </label>
      <button type="button" onClick={() => submit(code)} disabled={busy || !code.trim()} className={primaryButton}>{busy ? "Working..." : "Go"}</button>
      {canCamera && <button type="button" onClick={() => setCamera(true)} className={secondaryButton}>Camera</button>}
      {camera && <CameraScanner onClose={() => setCamera(false)} onCode={(value) => { setCamera(false); submit(value, "QR"); }} />}
    </div>
  );
}

// Reads one QR code or barcode from the camera.
export function CameraScanner({ onCode, onClose }) {
  const video = useRef(null);
  const found = useRef(onCode);
  const [error, setError] = useState("");
  useEffect(() => {
    found.current = onCode;
  });

  useEffect(() => {
    let stream;
    let stopped = false;
    let timer;
    const detector = new window.BarcodeDetector({ formats: ["qr_code", "code_128", "code_39", "ean_13"] });
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } })
      .then((media) => {
        stream = media;
        if (!video.current) return;
        video.current.srcObject = media;
        video.current.play();
        const look = async () => {
          if (stopped || !video.current) return;
          try {
            const [hit] = await detector.detect(video.current);
            if (hit?.rawValue) return found.current(hit.rawValue);
          } catch {
            // the frame was not ready
          }
          timer = setTimeout(look, 250);
        };
        look();
      })
      .catch(() => setError("The camera could not be opened. Allow camera access, or use a scanner."));
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-4" role="dialog" aria-modal="true" aria-label="Camera scanner">
      <div className="w-full max-w-md space-y-3 rounded-xl bg-white p-4">
        <p className="font-semibold text-slate-800">Point the camera at the QR label</p>
        {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p> : <video ref={video} muted playsInline className="w-full rounded-lg bg-black" />}
        <div className="flex justify-end"><button onClick={onClose} className={secondaryButton}>Close</button></div>
      </div>
    </div>
  );
}

const RESULT_STYLES = {
  OK: ["border-green-200 bg-green-50 text-green-800", "✓"],
  ALERT: ["border-amber-200 bg-amber-50 text-amber-900", "!"],
  REFUSED: ["border-red-200 bg-red-50 text-red-800", "✕"],
  UNKNOWN: ["border-slate-200 bg-slate-50 text-slate-700", "?"],
};

export function ScanResult({ result, big = false }) {
  if (!result) return null;
  const [style, mark] = RESULT_STYLES[result.result] || RESULT_STYLES.UNKNOWN;
  return (
    <div role="status" className={`flex items-start gap-3 rounded-lg border p-3 ${style} ${big ? "text-lg" : "text-sm"}`}>
      <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-full border border-current font-bold ${big ? "h-10 w-10 text-xl" : "h-6 w-6"}`}>{mark}</span>
      <div>
        <p className="font-semibold">{label(result.result)}</p>
        <p>{result.message}</p>
      </div>
    </div>
  );
}

// A file from the API shown in the page: PDFs and pictures in a frame, audio and video in a player,
// other formats offered for download only.
// With `engagement` and `itemId`, the viewer checks in while open so the title shows who is reading now.
export function FileViewer({ path, title, mimeType, canDownload, onDownload, onClose, engagement, itemId }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const readingNow = useReadingPing(engagement, itemId, Boolean(engagement && itemId));
  useEffect(() => {
    let made = "";
    fetchBlob(path).then((blob) => { made = URL.createObjectURL(blob); setUrl(made); }).catch((err) => setError(friendlyError(err)));
    return () => { if (made) URL.revokeObjectURL(made); };
  }, [path]);
  const inline = /pdf|image/.test(mimeType || "");
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-900/80 p-2 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="flex items-center justify-between gap-3 rounded-t-xl bg-white px-4 py-3">
        <p className="truncate font-semibold text-slate-800">{title}</p>
        <div className="flex shrink-0 items-center gap-2">
          {readingNow > 0 && <span className="hidden items-center gap-1.5 text-xs font-medium text-green-700 sm:flex"><span className="h-2 w-2 rounded-full bg-green-500" aria-hidden="true" />{readingNow} reading now</span>}
          {canDownload && <button onClick={onDownload} className={secondaryButton}>Download</button>}
          <button onClick={onClose} className={primaryButton}>Close</button>
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center rounded-b-xl bg-slate-100">
        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        {!error && !url && <p className="text-sm text-slate-600">Loading...</p>}
        {url && inline && <iframe src={url} title={title} className="h-full w-full rounded-b-xl bg-white" />}
        {url && /audio/.test(mimeType) && <audio src={url} controls className="w-full max-w-xl" />}
        {url && /video/.test(mimeType) && <video src={url} controls className="max-h-full max-w-full" />}
        {url && !inline && !/audio|video/.test(mimeType) && (
          <p className="max-w-md p-6 text-center text-sm text-slate-700">This format cannot be shown in the browser.{canDownload ? " Use Download to open it in an e-book reader or office app." : " Ask the library for a PDF copy."}</p>
        )}
      </div>
    </div>
  );
}

const EMPTY = { itemType: "", title: "", authors: "", supervisor: "", publisher: "", publishedYear: "", isbn: "", doi: "", language: "", subject: "", department: "",
  keywords: "", abstract: "", licence: "", audience: "MEMBERS", allowDownload: true, lending: "OPEN", copiesLicensed: "", embargoUntil: "" };

// The form for an e-book or a repository item, with the file. `upload` sends the file and returns its id.
export function DigitalItemForm({ collection, item, upload, onSubmit, onClose, isStudent = false, canManage = false }) {
  const [values, setValues] = useState(() => ({ ...EMPTY, itemType: ITEM_TYPES[collection][0], ...(item || {}), publishedYear: item?.publishedYear ?? "",
    copiesLicensed: item?.copiesLicensed ?? "", embargoUntil: item?.embargoUntil ?? "" }));
  const [file, setFile] = useState(null);
  const set = (key) => (e) => setValues((v) => ({ ...v, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const repo = collection === "REPOSITORY";

  const submit = async () => {
    if (!item && !file) throw new Error("Choose the file to upload.");
    const fileId = file ? (await upload(file)).fileId : undefined;
    const body = { ...values, collection, fileId, publishedYear: values.publishedYear === "" ? null : Number(values.publishedYear),
      copiesLicensed: values.lending === "LIMITED" ? Number(values.copiesLicensed) : null, embargoUntil: values.embargoUntil || null };
    for (const key of ["id", "status", "access", "views", "downloads", "fileName", "mimeType", "format", "sizeBytes", "activeLoans", "createdAt", "updatedAt",
      "reviewNote", "reviewedAt", "reviewedBy", "publishedAt", "submitterName", "submitterType"]) delete body[key];
    if (!fileId) delete body.fileId;
    return onSubmit(body);
  };

  const text = (key, title, { wide, ...props } = {}) => (
    <Field id={`dg-${key}`} label={title} wide={wide}>
      <input id={`dg-${key}`} value={values[key] ?? ""} onChange={set(key)} className={inputClass} {...props} />
    </Field>
  );

  return (
    <FormModal title={item ? `Edit ${item.title}` : repo ? (canManage ? "Add to the Repository" : "Submit to the Repository") : "Upload an E-book"}
      submitLabel={item ? "Save" : canManage ? "Upload and publish" : "Submit for review"} onSubmit={submit} onClose={onClose}>
      <Field id="dg-file" label={item ? "Replace the file (optional)" : "File *"} wide>
        <input id="dg-file" type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] || null)} className={inputClass} />
        <p className="mt-1 text-xs text-slate-500">PDF, EPUB, Word, PowerPoint, MP3, MP4, JPG or PNG, up to 50 MB.{file ? ` Chosen: ${file.name} (${sizeOf(file.size)}).` : item ? ` Now: ${item.fileName}.` : ""}</p>
      </Field>
      <Field id="dg-type" label="Type">
        <select id="dg-type" value={values.itemType} onChange={set("itemType")} className={inputClass}>
          {ITEM_TYPES[collection].map((type) => <option key={type} value={type}>{label(type)}</option>)}
        </select>
      </Field>
      {text("title", "Title *", { wide: false })}
      {text("authors", repo ? "Authors * (separate with ;)" : "Authors")}
      {repo && text("supervisor", "Supervisor")}
      {!repo && text("publisher", "Publisher")}
      {text("publishedYear", "Year", { type: "number", min: 1400, max: 2200 })}
      {!repo && text("isbn", "ISBN")}
      {repo && text("doi", "DOI (10.xxxx/...)")}
      {text("subject", "Subject")}
      {repo && text("department", "Department")}
      {text("language", "Language")}
      {text("keywords", "Keywords (separate with , or ;)", { wide: true })}
      <Field id="dg-abstract" label={repo ? "Abstract" : "Description"} wide>
        <textarea id="dg-abstract" rows={4} value={values.abstract} onChange={set("abstract")} className={inputClass} />
      </Field>
      <Field id="dg-audience" label="Who can read it">
        <select id="dg-audience" value={values.audience} onChange={set("audience")} className={inputClass}>
          <option value="MEMBERS">Students and staff of this institution</option>
          <option value="STAFF">Staff only</option>
          <option value="PUBLIC">Everyone (open access on the web)</option>
        </select>
      </Field>
      {text("licence", "Licence (e.g. CC BY 4.0)")}
      {!isStudent && (
        <>
          {!repo && (
            <Field id="dg-lending" label="Lending">
              <select id="dg-lending" value={values.lending} onChange={set("lending")} className={inputClass}>
                <option value="OPEN">Open: anyone allowed reads any time</option>
                <option value="LIMITED">Licensed copies: borrowed one reader per copy</option>
              </select>
            </Field>
          )}
          {!repo && values.lending === "LIMITED" && text("copiesLicensed", "Licensed copies *", { type: "number", min: 1 })}
          {text("embargoUntil", "Embargo until (file hidden until then)", { type: "date" })}
          <label className="flex items-center gap-2 self-end pb-2 text-sm font-medium text-slate-700">
            <input type="checkbox" checked={values.allowDownload} onChange={set("allowDownload")} /> Readers may download the file
          </label>
        </>
      )}
      {isStudent && <p className="text-xs text-slate-500 sm:col-span-2">The library checks your submission before it is published. You can correct it until then.</p>}
    </FormModal>
  );
}

const STATUS_STYLE = { PUBLISHED: "bg-green-100 text-green-800", SUBMITTED: "bg-amber-100 text-amber-900", REJECTED: "bg-red-100 text-red-800", WITHDRAWN: "bg-slate-200 text-slate-700" };

// A list of e-books or repository items with read, borrow and (for the library) review actions.
// A side panel with a title's readers: live counts, ratings and reviews, saving.
export function ReadersPanel({ engagement, kind, id, title, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/50" role="dialog" aria-modal="true" aria-label={`Readers of ${title}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="h-full w-full max-w-2xl overflow-y-auto bg-slate-50 p-4 shadow-xl sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold text-slate-900">{title}</h2>
          <button onClick={onClose} className={secondaryButton}>Close</button>
        </div>
        <BookEngagement api={engagement} kind={kind} id={id} />
      </div>
    </div>
  );
}

export function DigitalList({ items, api, onChange, canManage, onEdit, onReview, onDelete, setError, showStatus = false }) {
  const [viewing, setViewing] = useState(null);
  const [opening, setOpening] = useState(null);
  const [details, setDetails] = useState(null);
  const engagement = api.engagement;

  const open = async (item) => {
    setError?.("");
    setOpening(item.id);
    try {
      const full = await api.digitalItem(item.id);
      if (!full.access.canOpen) {
        if (full.access.needsLoan && !full.access.myLoanExpiresAt && full.access.copiesFree > 0 && window.confirm(`Borrow "${item.title}" to read it?`)) {
          await api.borrowDigital(item.id);
          onChange?.();
        } else if (full.access.reason) {
          throw new Error(full.access.reason + (full.access.needsLoan && full.access.copiesFree === 0 ? " All licensed copies are out right now." : ""));
        } else return;
      }
      const again = full.access.canOpen ? full : await api.digitalItem(item.id);
      setViewing(again);
    } catch (err) {
      setError?.(friendlyError(err));
    } finally {
      setOpening(null);
    }
  };

  if (!items.length) return <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">Nothing here yet.</p>;
  return (
    <>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => (
          <article key={item.id} className="flex flex-col rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label(item.itemType)} · {item.format}{item.publishedYear ? ` · ${item.publishedYear}` : ""}</p>
                <h3 className="mt-1 font-semibold text-slate-800">{item.title}</h3>
                {item.authors && <p className="text-sm text-slate-600">{item.authors}</p>}
              </div>
              {(showStatus || item.status !== "PUBLISHED") && <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[item.status]}`}>{label(item.status)}</span>}
            </div>
            {item.abstract && <p className="mt-2 line-clamp-3 text-sm text-slate-600">{item.abstract}</p>}
            {item.reviewNote && item.status === "REJECTED" && <p className="mt-2 rounded bg-red-50 p-2 text-xs text-red-800">Library note: {item.reviewNote}</p>}
            <div className="mt-2 flex flex-wrap gap-1 text-xs">
              <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">{item.audience === "PUBLIC" ? "Open access" : item.audience === "STAFF" ? "Staff only" : "Members"}</span>
              {item.lending === "LIMITED" && <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-800">{item.copiesLicensed - (item.activeLoans || 0)} of {item.copiesLicensed} licensed copies free</span>}
              {!item.allowDownload && <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">Read online only</span>}
              {item.embargoUntil && <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-900">Embargo until {item.embargoUntil}</span>}
              {item.licence && <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">{item.licence}</span>}
            </div>
            <p className="mt-2 text-xs text-slate-500">{sizeOf(item.sizeBytes)} · {item.views} views · {item.downloads} downloads{item.submitterName ? ` · from ${item.submitterName}` : ""}</p>
            <div className="mt-auto flex flex-wrap gap-3 pt-3 text-sm">
              <button onClick={() => open(item)} disabled={opening === item.id} className={linkButton}>{opening === item.id ? "Opening..." : "Read"}</button>
              {engagement && item.status === "PUBLISHED" && <button onClick={() => setDetails(item)} className={linkButton}>Ratings &amp; readers</button>}
              {canManage && onReview && item.status !== "PUBLISHED" && <button onClick={() => onReview(item, "PUBLISH")} className={linkButton}>Publish</button>}
              {canManage && onReview && item.status === "SUBMITTED" && <button onClick={() => onReview(item, "REJECT")} className={linkButton}>Send back</button>}
              {canManage && onReview && item.status === "PUBLISHED" && <button onClick={() => onReview(item, "WITHDRAW")} className={linkButton}>Withdraw</button>}
              {onEdit && <button onClick={() => onEdit(item)} className={linkButton}>Edit</button>}
              {onDelete && <button onClick={() => onDelete(item)} className="font-medium text-red-600 hover:text-red-800">Delete</button>}
            </div>
          </article>
        ))}
      </div>
      {viewing && (
        <FileViewer path={api.digitalFile(viewing.id)} title={viewing.title} mimeType={viewing.mimeType} canDownload={viewing.access.canDownload}
          engagement={viewing.status === "PUBLISHED" ? engagement : undefined} itemId={viewing.id}
          onDownload={() => saveBlob(api.digitalFile(viewing.id, true), viewing.fileName).catch((err) => setError?.(friendlyError(err)))}
          onClose={() => { setViewing(null); onChange?.(); }} />
      )}
      {details && <ReadersPanel engagement={engagement} kind="DIGITAL" id={details.id} title={details.title} onClose={() => { setDetails(null); onChange?.(); }} />}
    </>
  );
}

// The member's library card: the QR the desk scans.
export function LibraryCard({ name, no, code, svg, institution }) {
  return (
    <div className="w-full max-w-sm overflow-hidden rounded-xl border border-blue-900 bg-white">
      <div className="bg-blue-900 px-4 py-2 text-sm font-semibold text-white">{institution ? `${institution} Library` : "Library card"}</div>
      <div className="flex items-center gap-4 p-4">
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold text-slate-900">{name}</p>
          <p className="text-xs text-slate-500">ID</p>
          <p className="font-mono font-semibold text-slate-900">{no}</p>
          <p className="mt-2 text-xs text-slate-500">Show this at the desk to borrow and return.</p>
        </div>
        {/* The SVG is made by the server's QR encoder from the member code only. */}
        <div className="h-28 w-28 shrink-0" aria-label={`QR code ${code}`} role="img" dangerouslySetInnerHTML={{ __html: svg }} />
      </div>
    </div>
  );
}
