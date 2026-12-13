"use client";

import { useEffect, useRef, useState } from "react";
import { IMAGE_KINDS, MAX_BOOK_IMAGES, MAX_BOOK_IMAGE_MB, fetchBlob } from "@/lib/libraryApi";

// Pictures of a printed book: the cover, contents pages and the like. They are served only to
// signed-in readers, so they are fetched with the sign-in and shown from a local object URL.

const KIND_LABEL = Object.fromEntries(IMAGE_KINDS);
const ACCEPT_IMAGES = "image/jpeg,image/png,image/webp";

export function BookImage({ path, alt, className = "" }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let made = "";
    let stopped = false;
    fetchBlob(path).then((blob) => {
      if (stopped) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    }).catch(() => { if (!stopped) setFailed(true); });
    return () => { stopped = true; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  if (failed) return <div className={`flex items-center justify-center bg-slate-100 text-xs text-slate-500 ${className}`}>No picture</div>;
  if (!url) return <div className={`animate-pulse bg-slate-100 ${className}`} aria-label="Loading picture" />;
  // eslint-disable-next-line @next/next/no-img-element -- a signed-in blob URL, not a static asset
  return <img src={url} alt={alt} className={`object-cover ${className}`} />;
}

// Thumbnails; a click shows the picture large. `actions(image)` adds buttons under each (staff).
export function BookGallery({ images, pathOf, title, actions }) {
  const [large, setLarge] = useState(null);
  useEffect(() => {
    if (!large) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setLarge(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [large]);
  if (!images?.length) return null;
  return (
    <>
      <ul className="grid grid-cols-3 gap-3 sm:grid-cols-5">
        {images.map((image) => (
          <li key={image.id} className="space-y-1">
            <button type="button" onClick={() => setLarge(image)} className="block w-full overflow-hidden rounded-lg border border-slate-200 bg-white" aria-label={`Show ${KIND_LABEL[image.kind] || "picture"} large`}>
              <BookImage path={pathOf(image)} alt={`${title}: ${KIND_LABEL[image.kind] || "picture"}`} className="aspect-[3/4] w-full" />
            </button>
            <p className="truncate text-xs text-slate-600">{KIND_LABEL[image.kind]}{image.caption ? ` · ${image.caption}` : ""}</p>
            {actions?.(image)}
          </li>
        ))}
      </ul>
      {large && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-slate-900/90 p-4" role="dialog" aria-modal="true" aria-label="Picture"
          onClick={() => setLarge(null)}>
          <BookImage path={pathOf(large)} alt={`${title}: ${KIND_LABEL[large.kind] || "picture"}`} className="max-h-[80vh] max-w-full rounded-lg object-contain" />
          <p className="text-sm text-white">{KIND_LABEL[large.kind]}{large.caption ? ` · ${large.caption}` : ""}</p>
          <button type="button" className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-slate-800">Close</button>
        </div>
      )}
    </>
  );
}

// Picking pictures in a form before the book is saved: up to `room` files, each with what it shows.
export function ImagePicker({ value, onChange, room = MAX_BOOK_IMAGES, firstKind = "COVER" }) {
  const [error, setError] = useState("");
  // Previews made here are released when the form closes.
  const made = useRef(new Set());
  useEffect(() => {
    const urls = made.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  const add = (files) => {
    setError("");
    const fresh = [];
    for (const file of files) {
      if (value.length + fresh.length >= room) { setError(`At most ${MAX_BOOK_IMAGES} pictures per book.`); break; }
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { setError(`${file.name}: use JPG, PNG or WebP.`); continue; }
      if (file.size > MAX_BOOK_IMAGE_MB * 1048576) { setError(`${file.name} is larger than ${MAX_BOOK_IMAGE_MB} MB.`); continue; }
      const url = URL.createObjectURL(file);
      made.current.add(url);
      fresh.push({ file, url, kind: value.length + fresh.length === 0 ? firstKind : "CONTENTS" });
    }
    onChange([...value, ...fresh]);
  };
  const setKind = (index, kind) => onChange(value.map((item, i) => (i === index ? { ...item, kind } : kind === "COVER" && item.kind === "COVER" ? { ...item, kind: "OTHER" } : item)));
  const drop = (index) => { URL.revokeObjectURL(value[index].url); onChange(value.filter((_, i) => i !== index)); };
  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {value.map((item, index) => (
            <li key={item.url} className="space-y-1">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of a file being picked */}
              <img src={item.url} alt={`Picture ${index + 1}`} className="aspect-[3/4] w-full rounded-lg border border-slate-200 object-cover" />
              <select aria-label={`Picture ${index + 1} shows`} value={item.kind} onChange={(e) => setKind(index, e.target.value)} className="w-full rounded border border-slate-300 px-1 py-1 text-xs">
                {IMAGE_KINDS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
              <button type="button" onClick={() => drop(index)} className="text-xs font-medium text-red-600 hover:text-red-800">Remove</button>
            </li>
          ))}
        </ul>
      )}
      {value.length < room && (
        <input type="file" multiple accept={ACCEPT_IMAGES} aria-label="Add pictures" className="block text-sm"
          onChange={(e) => { add([...(e.target.files || [])]); e.target.value = ""; }} />
      )}
      <p className="text-xs text-slate-500">Up to {room} picture{room === 1 ? "" : "s"} (JPG, PNG or WebP, {MAX_BOOK_IMAGE_MB} MB each): the cover, the contents or index pages, the title page.</p>
      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}

// Uploads picked pictures to a saved book, in order. Returns how many failed.
export const uploadPicked = async (upload, picked) => {
  let failed = 0;
  for (const item of picked) {
    try {
      await upload(item.file, item.kind);
    } catch {
      failed += 1;
    }
  }
  return failed;
};
