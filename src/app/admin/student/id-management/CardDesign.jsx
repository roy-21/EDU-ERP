"use client";

import { useState } from "react";
import { idCardApi } from "@/lib/peopleApi";
import { CardFaces } from "@/components/erp/IdCardParts";
import { ErrorBanner, SelectField, TextField, friendlyError, inputClass, primaryButton, useData } from "@/components/erp/ui";

// Squares standing for the codes: the real ones are made with each card.
const SAMPLE_QR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7 7" shape-rendering="crispEdges"><path d="M0 0h3v3h-3zM4 0h3v3h-3zM0 4h3v3h-3zM4 4h1v1h-1zM6 4h1v2h-1zM5 5h1v2h-1z" fill="#0f172a"/></svg>`;
const SAMPLE_BARS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 10" preserveAspectRatio="none" shape-rendering="crispEdges"><path d="${Array.from({ length: 20 }, (_, n) => `M${n * 3} 0h${1 + (n * 7) % 2}v10h-${1 + (n * 7) % 2}z`).join("")}" fill="#0f172a"/></svg>`;
const addMonths = (day, months) => { const date = new Date(`${day}T00:00:00Z`); date.setUTCMonth(date.getUTCMonth() + (Number(months) || 0)); return date.toISOString().slice(0, 10); };
const sampleOf = (design, day) => ({
  name: "Sample Student", nameBn: "", program: "Program name", section: "Section", studentNo: "S-2026-001", permanentId: "", copyNo: 1, issuedOn: day, validUntil: addMonths(day, design.validMonths),
  blood: design.showBlood ? "O+" : "", guardianPhone: design.showGuardian ? "01XXXXXXXXX" : "", photo: null, qr: design.showQr ? SAMPLE_QR : "", barcode: design.showBarcode ? SAMPLE_BARS : "",
});

function DesignForm({ saved, institution, today, onSaved }) {
  const [form, setForm] = useState(saved);
  const [state, setState] = useState({ error: "", notice: "" });
  const set = (key) => (value) => { setForm((previous) => ({ ...previous, [key]: value })); setState({ error: "", notice: "" }); };
  const save = async (event) => {
    event.preventDefault();
    try {
      await idCardApi.saveDesign({ ...form, validMonths: Number(form.validMonths) });
      setState({ error: "", notice: "Saved. Cards printed from now on look like this." });
      onSaved();
    } catch (err) {
      setState({ error: friendlyError(err), notice: "" });
    }
  };
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <form onSubmit={save} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <ErrorBanner message={state.error} />
        {state.notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{state.notice}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField id="card-layout" label="Shape" value={form.layout} onChange={set("layout")} options={[{ value: "LANDSCAPE", label: "Wide" }, { value: "PORTRAIT", label: "Tall" }]} />
          <div>
            <label htmlFor="card-colour" className="mb-1 block text-sm font-medium text-slate-700">Colour</label>
            <input id="card-colour" type="color" value={form.colour} onChange={(e) => set("colour")(e.target.value)} className="h-10 w-full rounded-lg border border-slate-300 bg-white p-1" />
          </div>
          <TextField id="card-months" label="Good for (months) *" type="number" min="1" max="84" required value={form.validMonths} onChange={set("validMonths")} />
          <fieldset className="text-sm text-slate-700 sm:col-span-2">
            <legend className="mb-1 font-medium">On the card</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {[["showQr", "QR code: anyone can check the card"], ["showBarcode", "Barcode: the library desk reads it"], ["showBlood", "Blood group"], ["showGuardian", "Guardian's phone"]].map(([key, label]) => (
                <label key={key} className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={form[key]} onChange={(e) => set(key)(e.target.checked)} />{label}</label>
              ))}
            </div>
          </fieldset>
          <TextField id="card-signer" label="Name under the signature" maxLength={150} value={form.signerName} onChange={set("signerName")} />
          <TextField id="card-signer-title" label="Title under the signature" maxLength={150} value={form.signerTitle} onChange={set("signerTitle")} />
          <div className="sm:col-span-2">
            <label htmlFor="card-back" className="mb-1 block text-sm font-medium text-slate-700">Words on the back</label>
            <textarea id="card-back" rows={3} maxLength={400} value={form.backText} onChange={(e) => set("backText")(e.target.value)} placeholder="Empty: where to return a card that was found, with the main campus's address and phone" className={inputClass} />
          </div>
        </div>
        <button type="submit" className={primaryButton}>Save Design</button>
      </form>
      <section aria-label="How it looks" className="min-w-0 space-y-3 overflow-x-auto rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold text-slate-800">How it looks</h2>
        <CardFaces design={{ ...form, backText: form.backText || `If found, please return this card to ${institution}.` }} institution={institution} card={sampleOf(form, today)} />
        <p className="text-sm text-slate-600">The size of a bank card: 85.6 × 54 mm. The photo comes from the student&apos;s documents.</p>
      </section>
    </div>
  );
}

export default function CardDesign({ institution, today }) {
  const { data, error, reload } = useData(idCardApi.design);
  if (!data) return <>{error ? <ErrorBanner message={error} /> : <p role="status" className="text-sm text-slate-600">Loading…</p>}</>;
  return <DesignForm saved={data} institution={institution} today={today} onSaved={reload} />;
}
