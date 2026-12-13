"use client";

// Skills and achievements, shared by the portal, the staff view and the public CV.

export const KIND_LABEL = { SKILL: "Skill", ACHIEVEMENT: "Achievement", EXPERIENCE: "Experience" };
export const CATEGORY_LABEL = {
  TECHNICAL: "Technical", PROGRAMMING: "Programming", COMMUNICATION: "Communication", LEADERSHIP: "Leadership", CREATIVE: "Creative", SPORTS: "Sports",
  LANGUAGE: "Language", OTHER: "Other", COMPETITION: "Competition", AWARD: "Award", ACADEMIC: "Academic", CERTIFICATION: "Certification", PROJECT: "Project",
  RESEARCH: "Research", VOLUNTEER: "Volunteer", EXTRACURRICULAR: "Extracurricular", INTERNSHIP: "Internship", JOB: "Job", VOLUNTEER_WORK: "Volunteer work",
};
export const LEVEL_LABEL = { BEGINNER: "Beginner", INTERMEDIATE: "Intermediate", ADVANCED: "Advanced", EXPERT: "Expert" };

// Which part of the CV an item belongs to.
export const GROUPS = [
  ["skills", "Skills", (item) => item.kind === "SKILL"],
  ["projects", "Projects and research", (item) => item.kind === "ACHIEVEMENT" && ["PROJECT", "RESEARCH"].includes(item.category)],
  ["certifications", "Certifications", (item) => item.kind === "ACHIEVEMENT" && item.category === "CERTIFICATION"],
  ["achievements", "Achievements and activities", (item) => item.kind === "ACHIEVEMENT" && !["PROJECT", "RESEARCH", "CERTIFICATION"].includes(item.category)],
  ["experience", "Experience", (item) => item.kind === "EXPERIENCE"],
];

export function VerificationBadge({ item }) {
  if (item.verification === "INSTITUTION_VERIFIED") {
    return <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">✓ Verified by {item.verifiedInstitution || "the institution"}</span>;
  }
  if (item.verification === "EXTERNALLY_VERIFIED") {
    return <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">✓ Checked with the issuer{item.verifiedInstitution ? ` by ${item.verifiedInstitution}` : ""}</span>;
  }
  return <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Self-declared</span>;
}

const period = (item) => {
  const from = item.dateFrom ? item.dateFrom.slice(0, 7) : "";
  const to = item.dateTo ? item.dateTo.slice(0, 7) : "";
  return from && to ? `${from} – ${to}` : from || "";
};

// One item. evidenceHref gives a link for a file; actions are buttons beside the item.
export function ItemCard({ item, evidenceHref, onOpenFile, actions, showPrivate }) {
  return (
    <li className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium text-slate-900">{item.title}{item.level ? <span className="ml-2 text-sm font-normal text-slate-600">{LEVEL_LABEL[item.level]}</span> : null}</p>
          <p className="text-xs text-slate-500">{[CATEGORY_LABEL[item.category], item.organization, period(item)].filter(Boolean).join(" · ")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <VerificationBadge item={item} />
          {showPrivate && !item.isPublic && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">Hidden from the public profile</span>}
        </div>
      </div>
      {item.description && <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{item.description}</p>}
      {item.externalReference && <p className="mt-1 text-xs text-slate-500">Reference: {/^https?:\/\//.test(item.externalReference) ? <a href={item.externalReference} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-600 underline">{item.externalReference}</a> : item.externalReference}</p>}
      {item.evidence?.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2 text-xs">
          {item.evidence.map((e) => (
            <li key={e.id}>
              {e.kind === "LINK"
                ? <a href={e.url} target="_blank" rel="noopener noreferrer nofollow" className="rounded-full border border-slate-300 px-2 py-0.5 text-blue-700 hover:bg-slate-50">🔗 {e.label || e.url}</a>
                : evidenceHref
                  ? <a href={evidenceHref(e)} target="_blank" rel="noopener noreferrer" className="rounded-full border border-slate-300 px-2 py-0.5 text-blue-700 hover:bg-slate-50">📄 {e.label || e.fileName || "File"}</a>
                  : <button onClick={() => onOpenFile?.(e)} className="rounded-full border border-slate-300 px-2 py-0.5 text-blue-700 hover:bg-slate-50">📄 {e.label || e.fileName || "File"}</button>}
              {actions?.evidence?.(e)}
            </li>
          ))}
        </ul>
      )}
      {actions?.item && <div className="mt-2 flex flex-wrap gap-3 text-sm">{actions.item(item)}</div>}
    </li>
  );
}

export const openBase64 = (file) => {
  const bytes = Uint8Array.from(atob(file.contentBase64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};
