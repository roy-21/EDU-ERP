"use client";

import { formatDateTime } from "@/components/erp/ui";

// A read-only view of an institution profile ({ institution, profile, live, indicators, completeness }),
// for the platform owner (and later a national authority).
const AREA = { URBAN: "City / town", SEMI_URBAN: "Semi-urban", RURAL: "Rural", REMOTE: "Remote" };
const OWNERSHIP = { GOVERNMENT: "Government", MPO: "Private, MPO-listed", PRIVATE: "Private", NGO: "NGO / trust", RELIGIOUS: "Religious body", OTHER: "Other" };
const LEVEL = { PRE_PRIMARY: "Pre-primary", PRIMARY: "Primary", SECONDARY: "Secondary", HIGHER_SECONDARY: "Higher secondary", TERTIARY: "Tertiary", TECHNICAL: "Technical", MADRASA: "Madrasa" };
const yesNo = (value) => (value === true ? "Yes" : value === false ? "No" : "Not known");
const fmt = (value) => (value === null || value === undefined ? "—" : value.toLocaleString());

function Item({ label, value }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-sm font-medium text-slate-800">{value || "—"}</dd>
    </div>
  );
}

export default function ProfileSummary({ data }) {
  const { institution, profile: p, live, indicators: i, completeness } = data;
  const education = institution.kind === "EDUCATION";
  if (institution.kind === "AUTHORITY") {
    return (
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Item label="Type" value={institution.type} />
        <Item label="Covers" value={institution.level === "NATIONAL" ? `The whole of ${p.country}` : [p.upazila, p.district, p.division].filter(Boolean).join(", ") || "Area not set yet"} />
        <Item label="Area set" value={completeness.percent === 100 ? "Yes" : `No (missing: ${completeness.missing.join(", ")})`} />
      </dl>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        Profile {completeness.percent}% complete{completeness.missing.length ? ` (missing: ${completeness.missing.join(", ")})` : ""}.
        {p.updatedAt ? ` Last saved ${formatDateTime(p.updatedAt)} by ${p.updatedBy}.` : " Not filled in yet."}
      </p>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Item label="Type" value={institution.type} />
        <Item label="Place" value={[p.upazila, p.district, p.division, p.country].filter(Boolean).join(", ")} />
        <Item label="Area" value={AREA[p.area]} />
        <Item label="Ownership" value={OWNERSHIP[p.ownership]} />
        {education && <Item label="EIIN" value={p.eiin} />}
        <Item label="Established" value={p.establishedYear} />
        {education && <Item label="Levels" value={p.levels.map((l) => LEVEL[l] || l).join(", ")} />}
        {p.latitude !== null && <Item label="Location" value={`${p.latitude}, ${p.longitude}`} />}
      </dl>
      {education ? (
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-4">
          <Item label={`Students${i.studentsFrom ? ` (${i.studentsFrom})` : ""}`} value={fmt(i.students)} />
          <Item label={`Teachers${i.teachersFrom ? ` (${i.teachersFrom})` : ""}`} value={fmt(i.teachers)} />
          <Item label="Students per teacher" value={fmt(i.studentsPerTeacher)} />
          <Item label="Students per classroom" value={fmt(i.studentsPerClassroom)} />
          <Item label="Classrooms" value={fmt(p.classrooms)} />
          <Item label="Science / computer labs" value={`${fmt(p.scienceLabs)} / ${fmt(p.computerLabs)}`} />
          <Item label="Working computers" value={fmt(p.computers)} />
          <Item label="Students per computer" value={fmt(i.studentsPerComputer)} />
        </dl>
      ) : (
        <dl className="grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3">
          <Item label="Hostel seats" value={fmt(live.hostelSeats)} />
          <Item label="Residents now" value={fmt(live.residents)} />
        </dl>
      )}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Item label="Electricity" value={yesNo(p.hasElectricity)} />
        <Item label="Internet" value={yesNo(p.hasInternet)} />
        <Item label="Safe water" value={yesNo(p.hasSafeWater)} />
        <Item label="Girls' toilets" value={yesNo(p.hasSeparateToilets)} />
        <Item label="Step-free access" value={yesNo(p.hasRamp)} />
      </dl>
    </div>
  );
}
