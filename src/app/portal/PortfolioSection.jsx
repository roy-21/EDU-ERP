"use client";

import { useCallback, useState } from "react";
import { portfolioApi } from "@/lib/identityServices";
import { fileToBase64 } from "@/lib/assistantApi";
import { CATEGORY_LABEL, GROUPS, ItemCard, KIND_LABEL, LEVEL_LABEL, openBase64 } from "@/components/erp/PortfolioViews";
import { ErrorBanner, friendlyError, primaryButton, secondaryButton, useData } from "@/components/erp/ui";

// The student's skills, achievements and experience, with proof, and their public profile.
const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-blue-500";
const SECTION_LABEL = {
  photo: "Photo", education: "Schools and colleges", skills: "Skills", achievements: "Achievements", projects: "Projects", certifications: "Certifications",
  experience: "Experience", results: "Results (GPA by class)",
};
const blank = { kind: "SKILL", category: "PROGRAMMING", title: "", level: "INTERMEDIATE", organization: "", dateFrom: "", dateTo: "", description: "", externalReference: "", isPublic: true };

function ItemForm({ kinds, initial, onSave, onCancel }) {
  const [form, setForm] = useState({ ...blank, ...initial });
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  return (
    <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="text-sm text-slate-700">Type
          <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, category: kinds[e.target.value][0], level: e.target.value === "SKILL" ? "INTERMEDIATE" : "" })} className={input}>
            {Object.keys(kinds).map((kind) => <option key={kind} value={kind}>{KIND_LABEL[kind]}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-700">Category
          <select value={form.category} onChange={set("category")} className={input}>{kinds[form.kind].map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select>
        </label>
        {form.kind === "SKILL" && (
          <label className="text-sm text-slate-700">Level
            <select value={form.level} onChange={set("level")} className={input}>{Object.entries(LEVEL_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          </label>
        )}
      </div>
      <label className="block text-sm text-slate-700">Title *<input value={form.title} maxLength={150} onChange={set("title")} placeholder={form.kind === "SKILL" ? "e.g. Python, public speaking, football" : "e.g. National Math Olympiad, bronze"} className={input} /></label>
      {form.kind !== "SKILL" && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="text-sm text-slate-700">{form.kind === "EXPERIENCE" ? "Organisation" : "Organiser or issuer"}<input value={form.organization} maxLength={150} onChange={set("organization")} className={input} /></label>
          <label className="text-sm text-slate-700">{form.kind === "EXPERIENCE" ? "From" : "Date"}<input type="date" value={form.dateFrom || ""} onChange={set("dateFrom")} className={input} /></label>
          <label className="text-sm text-slate-700">To (if it lasted)<input type="date" value={form.dateTo || ""} onChange={set("dateTo")} className={input} /></label>
        </div>
      )}
      <label className="block text-sm text-slate-700">Description<textarea rows={2} value={form.description} maxLength={2000} onChange={set("description")} className={input} /></label>
      {form.kind !== "SKILL" && <label className="block text-sm text-slate-700">Certificate number or verification link<input value={form.externalReference} maxLength={300} onChange={set("externalReference")} className={input} /></label>}
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={form.isPublic} onChange={set("isPublic")} />Show on my public profile</label>
      {initial?.verification && initial.verification !== "SELF_DECLARED" && <p className="text-xs text-amber-800">This item is verified. Changing what it says makes it self-declared again; hiding it does not.</p>}
      <div className="flex gap-2">
        <button disabled={!form.title.trim()} onClick={() => onSave(form)} className={`${primaryButton} disabled:opacity-50`}>Save</button>
        <button onClick={onCancel} className={secondaryButton}>Cancel</button>
      </div>
    </div>
  );
}

function Proof({ api, item, onAdded, onError }) {
  const [link, setLink] = useState({ url: "", label: "" });
  const [busy, setBusy] = useState(false);
  const run = async (body) => {
    setBusy(true);
    try {
      await api.addEvidence(item.id, body);
      setLink({ url: "", label: "" });
      onAdded();
    } catch (err) {
      onError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
      <input aria-label={`Link for ${item.title}`} placeholder="https://github.com/… or a video link" value={link.url} onChange={(e) => setLink({ ...link, url: e.target.value })} className="min-w-[14rem] flex-1 rounded border border-slate-300 px-2 py-1" />
      <input aria-label={`Link label for ${item.title}`} placeholder="Label" value={link.label} onChange={(e) => setLink({ ...link, label: e.target.value })} className="w-28 rounded border border-slate-300 px-2 py-1" />
      <button disabled={busy || !link.url.trim()} onClick={() => run({ kind: "LINK", ...link })} className="rounded border border-slate-300 px-2 py-1 disabled:opacity-50">Add link</button>
      <label className="cursor-pointer rounded border border-slate-300 px-2 py-1">
        Upload file
        <input type="file" accept="image/png,image/jpeg,application/pdf" className="sr-only" disabled={busy}
          onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) run({ kind: "FILE", fileName: file.name, label: file.name, contentBase64: await fileToBase64(file) }); }} />
      </label>
    </div>
  );
}

function Sharing({ api, data, onSaved, onError, childName }) {
  const p = data.profile;
  const [form, setForm] = useState({ visibility: p.visibility, headline: p.headline, about: p.about, contactEmail: p.contactEmail, sections: p.sections });
  const [copied, setCopied] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const link = data.permanentId ? `${origin}/student/${data.permanentId}${p.visibility === "LINK" ? `?k=${p.shareKey}` : ""}` : "";
  const save = async (extra = {}) => {
    try {
      await api.saveProfile({ ...form, ...extra });
      onSaved(extra.newShareKey ? "A new private link was made; the old one no longer works." : "Profile saved.");
    } catch (err) {
      onError(friendlyError(err));
    }
  };
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3">
      <p className="font-medium text-slate-800">{childName ? `${childName}'s public profile (digital CV)` : "My public profile (digital CV)"}</p>
      {!data.permanentId && <p className="text-sm text-amber-800">{childName ? `It can be shared once the school verifies ${childName}'s identity and gives a permanent Student ID.` : "You can share it once your school verifies your identity and gives you a permanent Student ID."}</p>}
      <div className="flex flex-wrap gap-4 text-sm" role="radiogroup" aria-label="Who can see it">
        {[["OFF", "Nobody (off)"], ["LINK", childName ? "Only people you send the private link to" : "Only people I send the private link to"], ["PUBLIC", childName ? "Anyone with the profile address" : "Anyone with my profile address"]].map(([value, label]) => (
          <label key={value} className="flex items-center gap-1.5"><input type="radio" name="visibility" checked={form.visibility === value} onChange={() => setForm({ ...form, visibility: value })} />{label}</label>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-sm text-slate-700">Headline<input value={form.headline} maxLength={150} onChange={(e) => setForm({ ...form, headline: e.target.value })} placeholder="e.g. Science student who builds apps" className={input} /></label>
        <label className="text-sm text-slate-700">Contact email to show (optional)<input type="email" value={form.contactEmail} maxLength={255} onChange={(e) => setForm({ ...form, contactEmail: e.target.value })} className={input} /></label>
      </div>
      <label className="block text-sm text-slate-700">{childName ? `About ${childName}` : "About me"}<textarea rows={3} value={form.about} maxLength={2000} onChange={(e) => setForm({ ...form, about: e.target.value })} className={input} /></label>
      <fieldset>
        <legend className="text-sm font-medium text-slate-700">Show these sections</legend>
        <div className="mt-1 flex flex-wrap gap-4 text-sm">
          {Object.entries(SECTION_LABEL).map(([key, label]) => (
            <label key={key} className="flex items-center gap-1.5"><input type="checkbox" checked={Boolean(form.sections[key])} onChange={(e) => setForm({ ...form, sections: { ...form.sections, [key]: e.target.checked } })} />{label}</label>
          ))}
        </div>
      </fieldset>
      <p className="text-xs text-slate-500">Never shown, whatever you choose: birth registration, NID, parents, address, phone numbers, health, fees and {childName ? `${childName}'s` : "your"} documents.</p>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => save()} className={primaryButton}>Save profile</button>
        {p.visibility === "LINK" && <button onClick={() => save({ newShareKey: true })} className={secondaryButton}>Make a new private link</button>}
      </div>
      {p.visibility !== "OFF" && link && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 p-2 text-sm">
          <a href={link} target="_blank" rel="noopener noreferrer" className="break-all text-blue-700 underline">{link}</a>
          <button onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the link is on screen to copy by hand */ } }} className={secondaryButton}>{copied ? "Copied" : "Copy link"}</button>
          <span className="text-xs text-slate-500">Seen {p.views} time(s)</span>
        </div>
      )}
    </div>
  );
}

export default function PortfolioSection({ student, childName }) {
  const api = portfolioApi(student);
  const load = useCallback(() => portfolioApi(student).get(), [student]);
  const { data, error, reload } = useData(load);
  const [editing, setEditing] = useState(null);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const done = (text) => { setNotice(text); setProblem(""); setEditing(null); reload(); };
  const save = async (form) => {
    try {
      if (editing === "new") await api.addItem(form);
      else await api.updateItem(editing.id, form);
      done("Saved.");
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  const act = async (work, text) => {
    try {
      await work();
      done(text);
    } catch (err) {
      setProblem(friendlyError(err));
    }
  };
  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-bold text-slate-800">{childName ? `${childName}'s skills & portfolio` : "Skills & portfolio"}</h2>
          <p className="text-sm text-slate-500">{childName ? `Add what ${childName} can do and has done, with proof. The school can verify items; changing a verified item removes its badge.` : "Add what you can do and what you have done, with proof. Your school can verify items; changing a verified item removes its badge."}</p>
        </div>
        {editing === null && data && <button onClick={() => setEditing("new")} className={primaryButton}>Add</button>}
      </div>
      <ErrorBanner message={error || problem} onDismiss={problem ? () => setProblem("") : undefined} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {data && editing === "new" && <ItemForm kinds={data.kinds} onSave={save} onCancel={() => setEditing(null)} />}
      {data && GROUPS.map(([key, label, test]) => {
        const list = data.items.filter(test);
        if (!list.length) return null;
        return (
          <div key={key}>
            <h3 className="mb-1 text-sm font-semibold text-slate-700">{label}</h3>
            <ul className="space-y-2">
              {list.map((item) => editing?.id === item.id ? (
                <li key={item.id}><ItemForm kinds={data.kinds} initial={item} onSave={save} onCancel={() => setEditing(null)} /></li>
              ) : (
                <ItemCard key={item.id} item={item} showPrivate
                  onOpenFile={async (e) => { try { openBase64(await api.evidenceFile(e.id)); } catch (err) { setProblem(friendlyError(err)); } }}
                  actions={{
                    evidence: (e) => <button aria-label={`Remove ${e.label || e.fileName || e.url}`} onClick={() => act(() => api.removeEvidence(e.id), "Proof removed.")} className="ml-1 text-red-600">×</button>,
                    item: (it) => (
                      <>
                        <button onClick={() => setEditing(it)} className="font-medium text-blue-600">Edit</button>
                        <button onClick={() => window.confirm(`Remove "${it.title}"?`) && act(() => api.removeItem(it.id), "Removed.")} className="font-medium text-red-600">Remove</button>
                        <Proof api={api} item={it} onAdded={() => done("Proof added.")} onError={setProblem} />
                      </>
                    ),
                  }} />
              ))}
            </ul>
          </div>
        );
      })}
      {data && data.items.length === 0 && editing === null && <p className="text-sm text-slate-500">Nothing added yet.</p>}
      {data && <Sharing api={api} key={`${data.profile.visibility}-${data.profile.shareKey}`} data={data} onSaved={done} onError={setProblem} childName={childName} />}
    </section>
  );
}
