// What kind of subscriber an account is. Any subscriber may take any module; the kind only decides
// the words the screens use ("student" or "resident") and which modules are suggested at sign-up.
//   EDUCATION      schools, colleges, universities, madrasas, coaching and training centres
//   ACCOMMODATION  a hostel, mess or boarding house run on its own (its people are residents)
//   AUTHORITY      a ministry, board or education office: it links with institutions (with their
//                  consent) and sees their figures in total; its "level" is the area it covers
//   OTHER          anything else
export type TenantKind = "EDUCATION" | "ACCOMMODATION" | "AUTHORITY" | "OTHER";
export type AuthorityLevel = "NATIONAL" | "DIVISION" | "DISTRICT" | "UPAZILA";

type TenantType = { id: string; label: string; kind: TenantKind; suggested: string[]; level?: AuthorityLevel };

const SCHOOL = ["student", "guardian", "teacher", "attendance", "examination", "finance", "application"];

export const TENANT_TYPES: TenantType[] = [
  { id: "University", label: "University", kind: "EDUCATION", suggested: [...SCHOOL, "classroom", "lms", "library", "hr"] },
  { id: "College", label: "College", kind: "EDUCATION", suggested: [...SCHOOL, "classroom", "lms", "library"] },
  { id: "School", label: "School", kind: "EDUCATION", suggested: SCHOOL },
  { id: "Madrasa", label: "Madrasa", kind: "EDUCATION", suggested: SCHOOL },
  { id: "Training Center", label: "Training centre", kind: "EDUCATION", suggested: ["student", "attendance", "examination", "finance", "certificate"] },
  { id: "Coaching Center", label: "Coaching centre", kind: "EDUCATION", suggested: ["student", "guardian", "attendance", "examination", "finance", "lms"] },
  { id: "Hostel", label: "Hostel, mess or boarding house", kind: "ACCOMMODATION", suggested: ["hostel"] },
  { id: "Ministry / Directorate", label: "Ministry or directorate (whole country)", kind: "AUTHORITY", level: "NATIONAL", suggested: ["oversight"] },
  { id: "Education Board", label: "Education board", kind: "AUTHORITY", level: "NATIONAL", suggested: ["oversight"] },
  { id: "Division Education Office", label: "Division education office", kind: "AUTHORITY", level: "DIVISION", suggested: ["oversight"] },
  { id: "District Education Office", label: "District education office", kind: "AUTHORITY", level: "DISTRICT", suggested: ["oversight"] },
  { id: "Upazila Education Office", label: "Upazila education office", kind: "AUTHORITY", level: "UPAZILA", suggested: ["oversight"] },
  { id: "Other", label: "Other", kind: "OTHER", suggested: [] },
];

export const TENANT_TYPE_IDS = TENANT_TYPES.map((type) => type.id);
export const kindOfType = (type: string | null | undefined): TenantKind => TENANT_TYPES.find((item) => item.id === type)?.kind || "EDUCATION";
export const levelOfType = (type: string | null | undefined): AuthorityLevel | null => TENANT_TYPES.find((item) => item.id === type)?.level || null;
