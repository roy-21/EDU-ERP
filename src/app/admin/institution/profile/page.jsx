"use client";

import { useState } from "react";
import api from "@/lib/api";
import { useMe } from "@/lib/useMe";
import { ErrorBanner, NoAccess, SystemShell, formatDateTime, friendlyError, inputClass, primaryButton, useData } from "@/components/erp/ui";

// The institution profile: where it is and what it has. It feeds the national view and the resource
// allocator, so it is kept as choices and numbers. Counts the modules know are shown, not typed in.
const AREA = { URBAN: "City / town", SEMI_URBAN: "Semi-urban", RURAL: "Rural", REMOTE: "Remote (hill, char, haor, coastal)" };
const OWNERSHIP = { GOVERNMENT: "Government", MPO: "Private, MPO-listed", PRIVATE: "Private", NGO: "NGO / trust", RELIGIOUS: "Religious body", OTHER: "Other" };
const LEVEL = { PRE_PRIMARY: "Pre-primary", PRIMARY: "Primary", SECONDARY: "Secondary", HIGHER_SECONDARY: "Higher secondary", TERTIARY: "Tertiary (degree and above)", TECHNICAL: "Technical / vocational", MADRASA: "Madrasa" };
const FACILITIES = [["hasElectricity", "Electricity"], ["hasInternet", "Internet"], ["hasSafeWater", "Safe drinking water"], ["hasSeparateToilets", "Separate toilets for girls"], ["hasRamp", "Ramp or step-free access"]];
const loadProfile = () => api.get("/institution/profile");
const loadPlaces = () => api.get("/institution/profile/places");
const loadHistory = () => api.get("/institution/profile/history");

const fromNumber = (value) => (value === null || value === undefined ? "" : String(value));
const toNumber = (value) => (value === "" ? null : Number(value));
const fromBool = (value) => (value === true ? "yes" : value === false ? "no" : "");
const toBool = (value) => (value === "yes" ? true : value === "no" ? false : null);

function Section({ title, hint, children }) {
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="font-semibold text-slate-800">{title}</h2>
        {hint && <p className="text-sm text-slate-500">{hint}</p>}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
}

function Labeled({ label, children, wide }) {
  return <label className={`block text-sm text-slate-700 ${wide ? "sm:col-span-2 lg:col-span-3" : ""}`}>{label}{children}</label>;
}

function ProfileForm({ view, places, canEdit, onSaved }) {
  const p = view.profile;
  const [form, setForm] = useState({
    ...p, latitude: fromNumber(p.latitude), longitude: fromNumber(p.longitude), establishedYear: fromNumber(p.establishedYear), shifts: fromNumber(p.shifts),
    classrooms: fromNumber(p.classrooms), scienceLabs: fromNumber(p.scienceLabs), computerLabs: fromNumber(p.computerLabs), computers: fromNumber(p.computers),
    studentsReported: fromNumber(p.studentsReported), teachersReported: fromNumber(p.teachersReported), booksReported: fromNumber(p.booksReported),
    ...Object.fromEntries(FACILITIES.map(([key]) => [key, fromBool(p[key])])),
  });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const education = view.institution.kind === "EDUCATION";
  // An authority's profile is only the area it covers.
  const authority = view.institution.kind === "AUTHORITY";
  const level = view.institution.level;
  const showDivision = !authority || level !== "NATIONAL";
  const showDistrict = !authority || level === "DISTRICT" || level === "UPAZILA";
  const showUpazila = !authority || level === "UPAZILA";
  const bangladesh = form.country === "Bangladesh";
  const districts = bangladesh && form.division ? places.divisions[form.division] || [] : [];
  const save = async () => {
    setBusy(true);
    setProblem("");
    try {
      const numbers = ["latitude", "longitude", "establishedYear", "shifts", "classrooms", "scienceLabs", "computerLabs", "computers", "studentsReported", "teachersReported", "booksReported"];
      const body = { ...form, ...Object.fromEntries(numbers.map((key) => [key, toNumber(form[key])])), ...Object.fromEntries(FACILITIES.map(([key]) => [key, toBool(form[key])])) };
      await onSaved(await api.put("/institution/profile", body));
    } catch (err) {
      setProblem(friendlyError(err));
    } finally {
      setBusy(false);
    }
  };
  const live = (key, label, from) => view.live[key] !== null && view.live[key] !== undefined && (
    <p className="text-xs text-emerald-700">{view.live[key].toLocaleString()} {label} in the {from} module{view.live[key] ? " (used)" : "; until it has records, the number below is used"}</p>
  );

  return (
    <fieldset disabled={!canEdit} className="space-y-4">
      <Section title={authority ? "Your area" : "Where it is"} hint={authority ? "The institutions in this area are the ones you can ask to link." : "Used to compare institutions by area and to give remote places their due."}>
        <Labeled label="Country">
          <input value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value, division: "", district: "" })} maxLength={60} className={inputClass} />
        </Labeled>
        {showDivision && <Labeled label={bangladesh ? "Division" : "Region / state"}>
          {bangladesh ? (
            <select value={form.division} onChange={(e) => setForm({ ...form, division: e.target.value, district: "" })} className={inputClass}>
              <option value="">Choose...</option>
              {Object.keys(places.divisions).map((d) => <option key={d}>{d}</option>)}
            </select>
          ) : <input value={form.division} onChange={set("division")} maxLength={60} className={inputClass} />}
        </Labeled>}
        {showDistrict && <Labeled label="District">
          {bangladesh ? (
            <select value={form.district} onChange={set("district")} disabled={!form.division} className={inputClass}>
              <option value="">{form.division ? "Choose..." : "Choose the division first"}</option>
              {districts.map((d) => <option key={d}>{d}</option>)}
            </select>
          ) : <input value={form.district} onChange={set("district")} maxLength={60} className={inputClass} />}
        </Labeled>}
        {showUpazila && <Labeled label="Upazila / thana"><input value={form.upazila} onChange={set("upazila")} maxLength={100} className={inputClass} /></Labeled>}
        {!authority && <Labeled label="Area">
          <select value={form.area} onChange={set("area")} className={inputClass}>
            <option value="">Choose...</option>
            {places.areas.map((a) => <option key={a} value={a}>{AREA[a]}</option>)}
          </select>
        </Labeled>}
        {!authority && <div className="grid grid-cols-2 gap-2">
          <Labeled label="Latitude"><input type="number" step="0.000001" value={form.latitude} onChange={set("latitude")} className={inputClass} /></Labeled>
          <Labeled label="Longitude"><input type="number" step="0.000001" value={form.longitude} onChange={set("longitude")} className={inputClass} /></Labeled>
        </div>}
      </Section>

      {!authority && <Section title="About the institution">
        <Labeled label="Ownership">
          <select value={form.ownership} onChange={set("ownership")} className={inputClass}>
            <option value="">Choose...</option>
            {places.ownership.map((o) => <option key={o} value={o}>{OWNERSHIP[o]}</option>)}
          </select>
        </Labeled>
        {education && <Labeled label="EIIN (if any)"><input inputMode="numeric" value={form.eiin} onChange={(e) => setForm({ ...form, eiin: e.target.value.replace(/\D/g, "") })} maxLength={12} className={inputClass} /></Labeled>}
        <Labeled label="Year established"><input type="number" min="1800" max={new Date().getFullYear()} value={form.establishedYear} onChange={set("establishedYear")} className={inputClass} /></Labeled>
        {education && (
          <>
            <Labeled label="Shifts"><select value={form.shifts} onChange={set("shifts")} className={inputClass}><option value="">Choose...</option>{[1, 2, 3].map((n) => <option key={n}>{n}</option>)}</select></Labeled>
            <div className="sm:col-span-2 lg:col-span-3">
              <p className="text-sm text-slate-700">Levels taught</p>
              <div className="mt-1 flex flex-wrap gap-3">
                {places.levels.map((level) => (
                  <label key={level} className="flex items-center gap-1 text-sm text-slate-700">
                    <input type="checkbox" checked={form.levels.includes(level)} onChange={(e) => setForm({ ...form, levels: e.target.checked ? [...form.levels, level] : form.levels.filter((l) => l !== level) })} />
                    {LEVEL[level]}
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
      </Section>}

      {education && (
        <Section title="Buildings and equipment" hint="What is there and working today.">
          <Labeled label="Classrooms"><input type="number" min="0" value={form.classrooms} onChange={set("classrooms")} className={inputClass} /></Labeled>
          <Labeled label="Science labs"><input type="number" min="0" value={form.scienceLabs} onChange={set("scienceLabs")} className={inputClass} /></Labeled>
          <Labeled label="Computer labs"><input type="number" min="0" value={form.computerLabs} onChange={set("computerLabs")} className={inputClass} /></Labeled>
          <Labeled label="Working computers for students"><input type="number" min="0" value={form.computers} onChange={set("computers")} className={inputClass} /></Labeled>
        </Section>
      )}

      {!authority && <Section title="Facilities" hint="Leave as “Not known” if you are not sure.">
        {FACILITIES.map(([key, label]) => (
          <Labeled key={key} label={label}>
            <select value={form[key]} onChange={set(key)} className={inputClass}>
              <option value="">Not known</option><option value="yes">Yes</option><option value="no">No</option>
            </select>
          </Labeled>
        ))}
      </Section>}

      {education && (
        <Section title="Numbers" hint="Taken from your modules where you use them. Fill these in only for what the system does not keep yet.">
          <Labeled label="Students">{live("students", "active students", "Student")}<input type="number" min="0" value={form.studentsReported} onChange={set("studentsReported")} className={inputClass} /></Labeled>
          <Labeled label="Teachers">{live("teachers", "active teachers", "Teacher")}<input type="number" min="0" value={form.teachersReported} onChange={set("teachersReported")} className={inputClass} /></Labeled>
          <Labeled label="Library books">{live("books", "copies", "Library")}<input type="number" min="0" value={form.booksReported} onChange={set("booksReported")} className={inputClass} /></Labeled>
        </Section>
      )}

      <ErrorBanner message={problem} onDismiss={() => setProblem("")} />
      {canEdit && <button type="button" onClick={save} disabled={busy} className={`${primaryButton} disabled:opacity-50`}>{busy ? "Saving..." : "Save profile"}</button>}
    </fieldset>
  );
}

const fmt = (value, suffix = "") => (value === null || value === undefined ? "—" : `${value.toLocaleString()}${suffix}`);

export default function InstitutionProfilePage() {
  const { can } = useMe();
  const { data: view, error, reload } = useData(loadProfile);
  const { data: places } = useData(loadPlaces);
  const { data: history, reload: reloadHistory } = useData(loadHistory);
  const [notice, setNotice] = useState("");
  if (error && /permission/i.test(error)) return <NoAccess message={error} />;
  const canEdit = can("institution.update");
  const i = view?.indicators;
  return (
    <SystemShell title="Institution profile" subtitle="Where your institution is and what it has. Used for regional and national planning, and kept with every past version.">
      <ErrorBanner message={error} />
      {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700">{notice}</p>}
      {view && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-1">
            <p className="text-sm text-slate-500">Profile complete</p>
            <p className={`text-3xl font-bold ${view.completeness.percent === 100 ? "text-emerald-700" : "text-amber-700"}`}>{view.completeness.percent}%</p>
            <div className="mt-2 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-blue-600" style={{ width: `${view.completeness.percent}%` }} /></div>
            {view.completeness.missing.length > 0 && <p className="mt-2 text-xs text-slate-600">Still to fill: {view.completeness.missing.join(", ")}</p>}
            {view.profile.updatedAt && <p className="mt-2 text-xs text-slate-400">Last saved {formatDateTime(view.profile.updatedAt)} by {view.profile.updatedBy}</p>}
          </div>
          {view.institution.kind === "EDUCATION" ? (
            <dl className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-4 lg:col-span-2">
              {[["Students", fmt(i.students), i.studentsFrom], ["Teachers", fmt(i.teachers), i.teachersFrom], ["Students per teacher", fmt(i.studentsPerTeacher)],
                ["Students per classroom", fmt(i.studentsPerClassroom)], ["Students per computer", fmt(i.studentsPerComputer)], ["Books per student", fmt(i.booksPerStudent)]].map(([label, value, from]) => (
                <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="text-xl font-bold text-slate-800">{value}</dd>{from && <dd className="text-xs text-slate-400">{from}</dd>}</div>
              ))}
            </dl>
          ) : view.institution.kind === "AUTHORITY" ? (
            <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600 lg:col-span-2">
              Your area decides which institutions you can find and ask to link (on the Regional &amp; National Oversight page). A {view.institution.type.toLowerCase()} covers {view.institution.level === "NATIONAL" ? "the whole country" : `one ${view.institution.level.toLowerCase()}`}.
            </p>
          ) : (
            <dl className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
              <div><dt className="text-xs text-slate-500">Seats</dt><dd className="text-xl font-bold text-slate-800">{fmt(view.live.hostelSeats)}</dd></div>
              <div><dt className="text-xs text-slate-500">Residents now</dt><dd className="text-xl font-bold text-slate-800">{fmt(view.live.residents)}</dd></div>
            </dl>
          )}
        </div>
      )}
      {view && places && (
        <ProfileForm key={view.profile.updatedAt || "new"} view={view} places={places} canEdit={canEdit} onSaved={() => {
          setNotice("Profile saved. The earlier version is kept below.");
          reload();
          reloadHistory();
        }} />
      )}
      {!canEdit && view && <p className="text-sm text-slate-500">You can view the profile. Changing it needs permission to edit the institution.</p>}
      {history && history.length > 0 && (
        <details className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
          <summary className="cursor-pointer font-semibold text-slate-800">Saved versions ({history.length})</summary>
          <ul className="mt-2 space-y-1 text-slate-600">
            {history.map((h) => <li key={h.id}>{formatDateTime(h.savedAt)} by {h.savedBy}: {[h.snapshot.upazila, h.snapshot.district, h.snapshot.division].filter(Boolean).join(", ") || "no location"}{h.snapshot.classrooms !== null ? `, ${h.snapshot.classrooms} classrooms` : ""}{h.snapshot.computers !== null ? `, ${h.snapshot.computers} computers` : ""}</li>)}
          </ul>
        </details>
      )}
    </SystemShell>
  );
}
