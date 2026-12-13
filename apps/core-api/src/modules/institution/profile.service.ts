import { postgresService } from "../../database/postgres";
import { HostelError, newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { kindOfType, levelOfType } from "../identity/tenant-types";

// Where a subscriber is and what it has. A national authority's dashboard and the resource allocator
// read this, so it is kept as fields that can be counted and compared, not free text. Figures the
// modules already hold (students, teachers, books, hostel seats) are read from them; the "reported"
// figures are only for subscribers that do not use those modules.

const fail = (status: number, message: string): never => {
  throw new HostelError(status, message);
};

// Bangladesh: 8 divisions and their 64 districts. Elsewhere, region and district are free text.
export const BD_DIVISIONS: Record<string, string[]> = {
  Barishal: ["Barguna", "Barishal", "Bhola", "Jhalokati", "Patuakhali", "Pirojpur"],
  Chattogram: ["Bandarban", "Brahmanbaria", "Chandpur", "Chattogram", "Cox's Bazar", "Cumilla", "Feni", "Khagrachhari", "Lakshmipur", "Noakhali", "Rangamati"],
  Dhaka: ["Dhaka", "Faridpur", "Gazipur", "Gopalganj", "Kishoreganj", "Madaripur", "Manikganj", "Munshiganj", "Narayanganj", "Narsingdi", "Rajbari", "Shariatpur", "Tangail"],
  Khulna: ["Bagerhat", "Chuadanga", "Jashore", "Jhenaidah", "Khulna", "Kushtia", "Magura", "Meherpur", "Narail", "Satkhira"],
  Mymensingh: ["Jamalpur", "Mymensingh", "Netrokona", "Sherpur"],
  Rajshahi: ["Bogura", "Chapainawabganj", "Joypurhat", "Naogaon", "Natore", "Pabna", "Rajshahi", "Sirajganj"],
  Rangpur: ["Dinajpur", "Gaibandha", "Kurigram", "Lalmonirhat", "Nilphamari", "Panchagarh", "Rangpur", "Thakurgaon"],
  Sylhet: ["Habiganj", "Moulvibazar", "Sunamganj", "Sylhet"],
};

export const AREAS = ["URBAN", "SEMI_URBAN", "RURAL", "REMOTE"] as const;
export const OWNERSHIP = ["GOVERNMENT", "MPO", "PRIVATE", "NGO", "RELIGIOUS", "OTHER"] as const;
export const LEVELS = ["PRE_PRIMARY", "PRIMARY", "SECONDARY", "HIGHER_SECONDARY", "TERTIARY", "TECHNICAL", "MADRASA"] as const;

const text = (value: unknown, label: string, max: number) => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") fail(400, `${label} must be text.`);
  const result = (value as string).trim();
  if (result.length > max) fail(400, `${label} must be ${max} characters or fewer.`);
  return result;
};
const pick = <T extends string>(value: unknown, label: string, allowed: readonly T[]): T | "" => {
  if (value === undefined || value === null || value === "") return "";
  if (!allowed.includes(value as T)) fail(400, `${label} must be one of: ${allowed.join(", ")}.`);
  return value as T;
};
const whole = (value: unknown, label: string, min: number, max: number): number | null => {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) fail(400, `${label} must be a whole number from ${min} to ${max}.`);
  return n;
};
const decimal = (value: unknown, label: string, min: number, max: number): number | null => {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) fail(400, `${label} must be from ${min} to ${max}.`);
  return Math.round(n * 1e6) / 1e6;
};
const yesNo = (value: unknown, label: string): boolean | null => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "boolean") fail(400, `${label} must be yes, no or not known.`);
  return value as boolean;
};

const valuesOf = (body: any) => {
  const country = text(body?.country, "Country", 60) || "Bangladesh";
  let division = text(body?.division, "Division", 60);
  let district = text(body?.district, "District", 60);
  if (country === "Bangladesh") {
    if (division && !BD_DIVISIONS[division]) fail(400, `Division must be one of: ${Object.keys(BD_DIVISIONS).join(", ")}.`);
    if (district && !division) fail(400, "Choose the division before the district.");
    if (district && !BD_DIVISIONS[division].includes(district)) fail(400, `${district} is not a district of ${division} division.`);
  }
  const eiin = text(body?.eiin, "EIIN", 12);
  if (eiin && !/^\d{4,12}$/.test(eiin)) fail(400, "EIIN is a number of 4 to 12 digits.");
  const levels = Array.isArray(body?.levels) ? [...new Set(body.levels as unknown[])] : [];
  levels.forEach((level) => pick(level, "Level", LEVELS));
  const thisYear = new Date().getFullYear();
  return {
    country, division, district,
    upazila: text(body?.upazila, "Upazila / thana", 100),
    area: pick(body?.area, "Area", AREAS),
    latitude: decimal(body?.latitude, "Latitude", -90, 90),
    longitude: decimal(body?.longitude, "Longitude", -180, 180),
    eiin,
    established_year: whole(body?.establishedYear, "Year established", 1800, thisYear),
    ownership: pick(body?.ownership, "Ownership", OWNERSHIP),
    levels: levels as string[],
    shifts: whole(body?.shifts, "Shifts", 1, 3),
    classrooms: whole(body?.classrooms, "Classrooms", 0, 100000),
    science_labs: whole(body?.scienceLabs, "Science labs", 0, 10000),
    computer_labs: whole(body?.computerLabs, "Computer labs", 0, 10000),
    computers: whole(body?.computers, "Working computers", 0, 1000000),
    has_electricity: yesNo(body?.hasElectricity, "Electricity"),
    has_internet: yesNo(body?.hasInternet, "Internet"),
    has_safe_water: yesNo(body?.hasSafeWater, "Safe drinking water"),
    has_separate_toilets: yesNo(body?.hasSeparateToilets, "Separate toilets for girls"),
    has_ramp: yesNo(body?.hasRamp, "Ramp or step-free access"),
    students_reported: whole(body?.studentsReported, "Students", 0, 10000000),
    teachers_reported: whole(body?.teachersReported, "Teachers", 0, 1000000),
    books_reported: whole(body?.booksReported, "Library books", 0, 100000000),
  };
};
type Values = ReturnType<typeof valuesOf>;
const COLUMNS = Object.keys(valuesOf({})) as (keyof Values)[];

const profileFromRow = (row: any) => ({
  country: row?.country || "Bangladesh", division: row?.division || "", district: row?.district || "", upazila: row?.upazila || "", area: row?.area || "",
  latitude: row?.latitude === null || row?.latitude === undefined ? null : Number(row.latitude),
  longitude: row?.longitude === null || row?.longitude === undefined ? null : Number(row.longitude),
  eiin: row?.eiin || "", establishedYear: row?.established_year ?? null, ownership: row?.ownership || "", levels: row?.levels || [], shifts: row?.shifts ?? null,
  classrooms: row?.classrooms ?? null, scienceLabs: row?.science_labs ?? null, computerLabs: row?.computer_labs ?? null, computers: row?.computers ?? null,
  hasElectricity: row?.has_electricity ?? null, hasInternet: row?.has_internet ?? null, hasSafeWater: row?.has_safe_water ?? null,
  hasSeparateToilets: row?.has_separate_toilets ?? null, hasRamp: row?.has_ramp ?? null,
  studentsReported: row?.students_reported ?? null, teachersReported: row?.teachers_reported ?? null, booksReported: row?.books_reported ?? null,
  updatedBy: row?.updated_by || "", updatedAt: toIso(row?.updated_at),
});
type Profile = ReturnType<typeof profileFromRow>;

const count = async (sql: string, id: string) => Number((await postgresService.query(sql, [id])).rows[0]?.n || 0);

// Live figures from the modules the subscriber uses; null where it does not use the module.
const liveFigures = async (tenantId: string, modules: string[]) => ({
  students: modules.includes("student") ? await count("SELECT COUNT(*) AS n FROM acad_students WHERE institution_id = $1 AND status = 'ACTIVE'", tenantId) : null,
  teachers: modules.includes("teacher") ? await count("SELECT COUNT(*) AS n FROM acad_teachers WHERE institution_id = $1 AND status = 'ACTIVE'", tenantId) : null,
  books: modules.includes("library") ? await count("SELECT COALESCE(SUM(total_copies), 0) AS n FROM lib_books WHERE institution_id = $1", tenantId) : null,
  hostelSeats: modules.includes("hostel") ? await count("SELECT COUNT(*) AS n FROM hostel_seats WHERE institution_id = $1", tenantId) : null,
  residents: modules.includes("hostel") ? await count("SELECT COUNT(*) AS n FROM hostel_allocations WHERE institution_id = $1 AND status = 'Allocated'", tenantId) : null,
});

const ratio = (a: number | null, b: number | null) => (a !== null && b ? Math.round((a / b) * 10) / 10 : null);

// The figures used for comparison: live where a module keeps them (and has data), else reported.
const indicatorsOf = (profile: Profile, live: Awaited<ReturnType<typeof liveFigures>>) => {
  const students = live.students || profile.studentsReported;
  const teachers = live.teachers || profile.teachersReported;
  const books = live.books || profile.booksReported;
  return {
    students: students ?? null, studentsFrom: live.students ? "Student module" : profile.studentsReported !== null ? "Reported" : null,
    teachers: teachers ?? null, teachersFrom: live.teachers ? "Teacher module" : profile.teachersReported !== null ? "Reported" : null,
    books: books ?? null, booksFrom: live.books ? "Library module" : profile.booksReported !== null ? "Reported" : null,
    studentsPerTeacher: ratio(students ?? null, teachers ?? null),
    studentsPerClassroom: ratio(students ?? null, profile.classrooms),
    studentsPerComputer: ratio(students ?? null, profile.computers),
    booksPerStudent: ratio(books ?? null, students ?? null),
  };
};

// How much of what the allocator and the national view need is filled in.
const completenessOf = (profile: Profile, kind: string, indicators: ReturnType<typeof indicatorsOf>, type = "") => {
  // An authority: only the area it covers (the whole country, or a division, district or upazila).
  if (kind === "AUTHORITY") {
    const level = levelOfType(type);
    const checks: [string, boolean][] = [];
    if (level !== "NATIONAL") checks.push(["Division", Boolean(profile.division)]);
    if (level === "DISTRICT" || level === "UPAZILA") checks.push(["District", Boolean(profile.district)]);
    if (level === "UPAZILA") checks.push(["Upazila / thana", Boolean(profile.upazila)]);
    const missing = checks.filter(([, ok]) => !ok).map(([label]) => label);
    return { percent: checks.length ? Math.round(((checks.length - missing.length) / checks.length) * 100) : 100, missing };
  }
  const checks: [string, boolean][] = [
    ["Division", Boolean(profile.division)], ["District", Boolean(profile.district)], ["Upazila / thana", Boolean(profile.upazila)], ["Area", Boolean(profile.area)],
    ["Ownership", Boolean(profile.ownership)],
  ];
  if (kind === "EDUCATION") {
    checks.push(
      ["Levels taught", profile.levels.length > 0], ["Classrooms", profile.classrooms !== null], ["Labs", profile.scienceLabs !== null && profile.computerLabs !== null],
      ["Computers", profile.computers !== null], ["Electricity, internet and water", [profile.hasElectricity, profile.hasInternet, profile.hasSafeWater].every((v) => v !== null)],
      ["Students", indicators.students !== null], ["Teachers", indicators.teachers !== null],
    );
  }
  const missing = checks.filter(([, ok]) => !ok).map(([label]) => label);
  return { percent: Math.round(((checks.length - missing.length) / checks.length) * 100), missing };
};

export const institutionProfileService = {
  places: () => ({ divisions: BD_DIVISIONS, areas: AREAS, ownership: OWNERSHIP, levels: LEVELS }),

  async get(tenantId: string) {
    const [{ rows: tenant }, { rows }, { rows: modules }] = await Promise.all([
      postgresService.query("SELECT id, name, type, address FROM erp_tenants WHERE id = $1", [tenantId]),
      postgresService.query("SELECT * FROM erp_institution_profiles WHERE tenant_id = $1", [tenantId]),
      postgresService.query(
        `SELECT module_id FROM erp_tenant_modules WHERE tenant_id = $1 AND status = 'ACTIVE' AND starts_on <= CURRENT_DATE AND (ends_on IS NULL OR ends_on >= CURRENT_DATE)`, [tenantId]),
    ]);
    if (!tenant[0]) fail(404, "Institution not found.");
    const kind = kindOfType(tenant[0].type);
    const profile = profileFromRow(rows[0]);
    const live = await liveFigures(tenantId, modules.map((m: any) => m.module_id));
    const indicators = indicatorsOf(profile, live);
    return {
      institution: { id: tenant[0].id, name: tenant[0].name, type: tenant[0].type, kind, level: levelOfType(tenant[0].type), address: tenant[0].address },
      profile, live, indicators, completeness: completenessOf(profile, kind, indicators, tenant[0].type),
    };
  },

  async save(actor: Actor, body: any) {
    const values = valuesOf(body);
    await postgresService.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO erp_institution_profiles (tenant_id, ${COLUMNS.join(", ")}, updated_by, updated_at)
         VALUES ($1, ${COLUMNS.map((_, i) => `$${i + 2}`).join(", ")}, $${COLUMNS.length + 2}, NOW())
         ON CONFLICT (tenant_id) DO UPDATE SET ${COLUMNS.map((c) => `${c} = EXCLUDED.${c}`).join(", ")}, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [actor.institutionId, ...COLUMNS.map((c) => values[c]), actor.email]);
      await tx.query("INSERT INTO erp_institution_profile_history (id, tenant_id, snapshot, saved_by) VALUES ($1, $2, $3, $4)",
        [newId(), actor.institutionId, JSON.stringify(values), actor.email]);
      await audit(tx, actor, "Updated", "Institution Profile", actor.institutionId,
        `Profile saved: ${[values.upazila, values.district, values.division].filter(Boolean).join(", ") || "no location yet"}.`);
    });
    return this.get(actor.institutionId);
  },

  async history(tenantId: string) {
    const { rows } = await postgresService.query("SELECT id, snapshot, saved_by, saved_at FROM erp_institution_profile_history WHERE tenant_id = $1 ORDER BY saved_at DESC LIMIT 50", [tenantId]);
    return rows.map((row: any) => ({ id: row.id, savedBy: row.saved_by, savedAt: toIso(row.saved_at), snapshot: row.snapshot }));
  },
};
