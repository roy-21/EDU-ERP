"use client";

import { useEffect, useState } from "react";
import { systemService } from "@/lib/erpServices";
import { showDateTime } from "@/lib/dates";
import { refreshLook } from "@/lib/look";

const toBase64 = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });

const startOf = (fields, saved) => ({ ...Object.fromEntries(fields.map((field) => [field.name, field.value])), ...saved });
const inputStyle = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500";
const smallButton = "rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50";

// A picture: what is saved or newly chosen, a way to choose another, and a way to take it away.
function Picture({ id, label, value, onChange }) {
  const [chosen, setChosen] = useState(null);
  const shown = value instanceof File ? chosen : value?.contentBase64 ? `data:${value.mimeType};base64,${value.contentBase64}` : null;
  const choose = (file) => {
    if (!file) return;
    if (chosen) URL.revokeObjectURL(chosen);
    setChosen(URL.createObjectURL(file));
    onChange(file);
  };
  return (
    <div className="flex flex-wrap items-center gap-4">
      <span className="flex h-20 w-32 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 p-2">
        {/* eslint-disable-next-line @next/next/no-img-element -- a picture from this computer or from core-api */}
        {shown ? <img src={shown} alt={`${label} now`} className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-slate-600">No picture</span>}
      </span>
      <div className="flex flex-wrap gap-2">
        <input id={id} type="file" accept="image/png,image/jpeg" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ""; }} className="peer sr-only" />
        <label htmlFor={id} className={`${smallButton} cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500`}>{shown ? "Choose another" : "Choose a picture"}</label>
        {shown && <button type="button" onClick={() => onChange(null)} className={smallButton}>Remove</button>}
      </div>
    </div>
  );
}

function FieldInput({ id, field, value, onChange }) {
  if (field.type === "select") {
    return <select id={id} value={value ?? field.value} onChange={(e) => onChange(e.target.value)} className={inputStyle}>{field.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
  }
  if (field.type === "textarea") return <textarea id={id} rows={3} maxLength={500} placeholder={field.placeholder} value={value ?? ""} onChange={(e) => onChange(e.target.value)} className={inputStyle} />;
  if (field.type === "file") return <Picture id={id} label={field.label} value={value} onChange={onChange} />;
  if (field.type === "color") {
    return (
      <div className="flex items-center gap-3">
        <input id={id} type="color" value={value || field.empty} onChange={(e) => onChange(e.target.value)} className="h-10 w-16 cursor-pointer rounded border border-slate-300" />
        <span className="text-sm text-slate-600">{value || "The usual colour"}</span>
        {value && <button type="button" onClick={() => onChange("")} className={smallButton}>Use the usual colour</button>}
      </div>
    );
  }
  return <input id={id} type={field.type} required={field.required} maxLength={field.maxLength} placeholder={field.placeholder} value={value ?? ""} onChange={(e) => onChange(e.target.value)} className={inputStyle} />;
}

// How the colours look together, before they are saved.
function ColourSample({ main, menu }) {
  return (
    <div aria-label="How it looks" className="flex overflow-hidden rounded-lg border border-slate-200 md:col-span-2">
      <div className="w-40 space-y-2 p-4 text-sm text-[#fff]" style={{ background: menu }}><p className="font-bold">Menu</p><p>Students</p><p>Teachers</p></div>
      <div className="flex flex-1 flex-wrap items-center gap-4 bg-[#fff] p-4 text-sm">
        <span className="rounded-lg px-4 py-2 font-medium text-[#fff]" style={{ background: main }}>Save</span>
        <span className="font-medium underline" style={{ color: main }}>Open the page</span>
      </div>
    </div>
  );
}

// Each page is saved on the server for this institution only. The form opens once the saved values
// are here, so nobody saves the empty ones over them.
export default function SettingsForm({ config }) {
  const [formData, setFormData] = useState(() => startOf(config.fields));
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  const [server, setServer] = useState(null);

  useEffect(() => {
    let isCurrent = true;
    systemService
      .getSettingsSection(config.section)
      .then((result) => {
        if (!isCurrent) return;
        setServer(result);
        setFormData(startOf(config.fields, result.data));
      })
      .catch((err) => isCurrent && setServer({ error: err.message, notes: [] }));
    return () => { isCurrent = false; };
  }, [config]);

  const set = (name, value) => {
    setFormData((previous) => ({ ...previous, [name]: value }));
    setMessage(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {};
      for (const field of config.fields) {
        const value = formData[field.name];
        if (field.type !== "file") payload[field.name] = value ?? field.value;
        // A saved picture stays as it is; only a new one, or its removal, is sent.
        else if (value instanceof File) payload[field.name] = { fileName: value.name, contentBase64: await toBase64(value) };
        else if (!value) payload[field.name] = null;
      }
      const result = await systemService.saveSettingsSection(config.section, payload);
      setServer(result);
      setFormData(startOf(config.fields, result.data));
      setMessage({ ok: true, text: "Saved for your institution." });
      await refreshLook().catch(() => {});
    } catch (err) {
      setMessage({ ok: false, text: `Not saved: ${err.message}` });
    } finally {
      setSaving(false);
    }
  };

  const colour = (name) => formData[name] || config.fields.find((field) => field.name === name)?.empty;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">{config.title}</h1>
        <p className="mt-1 text-sm text-slate-600">{config.description}</p>
      </div>

      {server?.notes?.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-blue-100 bg-blue-50 p-4 text-sm text-blue-800">
          {server.notes.map((note) => <li key={note}>{note}</li>)}
        </ul>
      )}
      {server?.error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">Could not load saved settings: {server.error}</p>}
      {!server && <p role="status" className="text-sm text-slate-500">Loading...</p>}

      {server && !server.error && !server.managedElsewhere && (
        <form onSubmit={handleSubmit} className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {config.fields.map((field) => {
              const id = `setting-${field.name}`;
              if (field.type === "checkbox") {
                return <label key={field.name} className="flex cursor-pointer items-center gap-3 text-sm text-slate-700 md:col-span-2"><input id={id} type="checkbox" checked={Boolean(formData[field.name])} onChange={(e) => set(field.name, e.target.checked)} className="h-4 w-4 accent-blue-600" />{field.label}</label>;
              }
              return (
                <div key={field.name} className={field.type === "textarea" || field.type === "file" ? "md:col-span-2" : ""}>
                  <label htmlFor={id} className="mb-2 block text-sm font-medium text-slate-700">{field.label}</label>
                  <FieldInput id={id} field={field} value={formData[field.name]} onChange={(value) => set(field.name, value)} />
                  {field.hint && <p className="mt-1 text-xs text-slate-600">{field.hint}</p>}
                </div>
              );
            })}
            {config.section === "branding" && <ColourSample main={colour("primaryColor")} menu={colour("secondaryColor")} />}
          </div>

          {message && <p role={message.ok ? "status" : "alert"} className={`mt-5 rounded-lg p-3 text-sm ${message.ok ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{message.text}</p>}

          <div className="mt-6 flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-5">
            <button type="button" onClick={() => { setFormData(startOf(config.fields, server.data)); setMessage(null); }} className="rounded-lg border border-slate-200 px-5 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Undo changes</button>
            <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60">{saving ? "Saving..." : "Save Settings"}</button>
          </div>
        </form>
      )}

      {server?.updatedAt && <p className="text-xs text-slate-500">Last saved {showDateTime(server.updatedAt)} by {server.updatedBy}.</p>}
    </div>
  );
}
