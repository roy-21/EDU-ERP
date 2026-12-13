import { postgresService } from "../../database/postgres";
import { HostelError } from "../hostel/hostel.common";
import { computeClass } from "../academics/teaching.service";
import { kindOfType, levelOfType } from "../identity/tenant-types";

// An authority's dashboard: totals across the institutions linked with it, built only from what
// each one agreed to share (a figure an institution does not share is left out, never guessed),
// and never a row about a person. Grouped one level below the authority (a ministry by division,
// a district office by upazila) and by urban / rural / remote, to show where help is needed.

const fail = (status: number, message: string): never => {
  throw new HostelError(status, message);
};

const AT_RISK_BELOW = 75; // attendance %, over the last 30 days
const MIN_MARKS_FOR_RISK = 5;

type Figures = {
  students: number | null; girls: number | null; boys: number | null;
  attendanceRate: number | null; present: number | null; marked: number | null; atRisk: number | null;
  passRate: number | null; passed: number | null; graded: number | null;
  dropped12m: number | null;
  teachers: number | null; otherStaff: number | null;
  classrooms: number | null; scienceLabs: number | null; computerLabs: number | null; computers: number | null;
  hasElectricity: boolean | null; hasInternet: boolean | null; hasSafeWater: boolean | null; hasSeparateToilets: boolean | null;
  studentsPerTeacher: number | null; studentsPerClassroom: number | null; studentsPerComputer: number | null;
};

const pct = (part: number | null, whole: number | null) => (part !== null && whole ? Math.round((part / whole) * 1000) / 10 : null);
const ratio = (a: number | null, b: number | null) => (a !== null && b ? Math.round((a / b) * 10) / 10 : null);

// ---- Institution totals, worked out once and kept (inst_stats) ----------------------------------

export type Stats = {
  students: number; girls: number; boys: number; present: number; marked: number; atRisk: number; dropped12m: number;
  passed: number; graded: number; teachers: number; otherStaff: number; admitted12m: number; left12m: number;
};
export const STATS_MAX_AGE_MS = Number(process.env.STATS_MAX_AGE_HOURS || 6) * 3_600_000;
const STATS_CONCURRENCY = Math.max(1, Number(process.env.STATS_CONCURRENCY || 8));

// Everything an authority could be shown about one institution, from its records. Which parts it is
// shown is decided later, by the link's shares.
export const computeStats = async (id: string): Promise<Stats> => {
  const [enrol, attendance, staff, moves] = await Promise.all([
    postgresService.query(
      `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE gender = 'FEMALE') AS girls, COUNT(*) FILTER (WHERE gender = 'MALE') AS boys
       FROM acad_students WHERE institution_id = $1 AND status = 'ACTIVE'`, [id]),
    // Per student over the last 30 days; excused absences do not count against anyone.
    postgresService.query(
      `SELECT m.student_id, COUNT(*) FILTER (WHERE m.status IN ('PRESENT', 'LATE')) AS present, COUNT(*) FILTER (WHERE m.status <> 'EXCUSED') AS marked
       FROM acad_attendance_marks m JOIN acad_attendance_sessions s ON s.id = m.session_id JOIN acad_students st ON st.id = m.student_id
       WHERE s.institution_id = $1 AND st.status = 'ACTIVE' AND s.held_on >= (NOW() AT TIME ZONE 'Asia/Dhaka')::date - 30 GROUP BY m.student_id`, [id]),
    postgresService.query(
      `SELECT (SELECT COUNT(*) FROM acad_teachers WHERE institution_id = $1 AND status = 'ACTIVE') AS teachers,
              (SELECT COUNT(*) FROM hr_staff WHERE institution_id = $1 AND status = 'ACTIVE') AS staff`, [id]),
    postgresService.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'DROPPED' AND updated_at >= NOW() - INTERVAL '365 days') AS dropped,
              COUNT(*) FILTER (WHERE admission_date >= (NOW() AT TIME ZONE 'Asia/Dhaka')::date - 365) AS admitted,
              COUNT(*) FILTER (WHERE status IN ('DROPPED', 'TRANSFERRED', 'GRADUATED', 'ALUMNI') AND updated_at >= NOW() - INTERVAL '365 days') AS left_
       FROM acad_students WHERE institution_id = $1`, [id]),
  ]);
  // Course results in the current session's published classes, by the institution's own grading.
  const { rows: classes } = await postgresService.query(
    `SELECT k.id FROM acad_classes k JOIN acad_sections s ON s.id = k.section_id JOIN acad_sessions se ON se.id = s.session_id
     WHERE k.institution_id = $1 AND k.results_published_at IS NOT NULL AND se.is_current`, [id]);
  let passed = 0;
  let graded = 0;
  for (const row of classes) {
    const { results } = await computeClass(row.id, id);
    for (const r of results) {
      if (!r.complete) continue;
      graded += 1;
      if (r.passed) passed += 1;
    }
  }
  const perStudent = attendance.rows;
  return {
    students: Number(enrol.rows[0].total), girls: Number(enrol.rows[0].girls), boys: Number(enrol.rows[0].boys),
    present: perStudent.reduce((sum: number, r: any) => sum + Number(r.present), 0),
    marked: perStudent.reduce((sum: number, r: any) => sum + Number(r.marked), 0),
    atRisk: perStudent.filter((r: any) => Number(r.marked) >= MIN_MARKS_FOR_RISK && (Number(r.present) / Number(r.marked)) * 100 < AT_RISK_BELOW).length,
    dropped12m: Number(moves.rows[0].dropped), passed, graded,
    teachers: Number(staff.rows[0].teachers), otherStaff: Number(staff.rows[0].staff),
    admitted12m: Number(moves.rows[0].admitted), left12m: Number(moves.rows[0].left_),
  };
};

// Work an institution's totals out again and keep them (and today's copy in the history).
export const refreshStats = async (id: string) => {
  const started = Date.now();
  const stats = await computeStats(id);
  const took = Date.now() - started;
  await postgresService.query(
    `INSERT INTO inst_stats (institution_id, stats, computed_at, took_ms) VALUES ($1, $2, NOW(), $3)
     ON CONFLICT (institution_id) DO UPDATE SET stats = EXCLUDED.stats, computed_at = NOW(), took_ms = EXCLUDED.took_ms`, [id, JSON.stringify(stats), took]);
  await postgresService.query(
    `INSERT INTO inst_stats_history (institution_id, on_date, stats) VALUES ($1, (NOW() AT TIME ZONE 'Asia/Dhaka')::date, $2)
     ON CONFLICT (institution_id, on_date) DO UPDATE SET stats = EXCLUDED.stats`, [id, JSON.stringify(stats)]);
  return { stats, computedAt: new Date().toISOString() };
};

// Kept totals when fresh enough; otherwise worked out now. maxAgeMs = 0 always works them out.
export const statsOf = async (ids: string[], maxAgeMs = STATS_MAX_AGE_MS) => {
  const out = new Map<string, { stats: Stats; computedAt: string }>();
  if (maxAgeMs > 0 && ids.length) {
    const { rows } = await postgresService.query(
      "SELECT institution_id, stats, computed_at FROM inst_stats WHERE institution_id = ANY($1) AND computed_at > NOW() - ($2::bigint * INTERVAL '1 millisecond')", [ids, maxAgeMs]);
    for (const row of rows) out.set(row.institution_id, { stats: row.stats, computedAt: new Date(row.computed_at).toISOString() });
  }
  // The rest are worked out a few at a time (each uses several database connections at once).
  const missing = ids.filter((id) => !out.has(id));
  for (let k = 0; k < missing.length; k += STATS_CONCURRENCY) {
    const batch = missing.slice(k, k + STATS_CONCURRENCY);
    const done = await Promise.all(batch.map((id) => refreshStats(id)));
    batch.forEach((id, j) => out.set(id, done[j]));
  }
  return out;
};

// What an authority is shown: only the categories the institution shares. Reported figures from
// the profile fill in for an institution that keeps no student or teacher records.
const figuresOf = (s: Stats, shares: string[], profile: any): Figures => {
  const has = (x: string) => shares.includes(x);
  const f: Figures = {
    students: null, girls: null, boys: null, attendanceRate: null, present: null, marked: null, atRisk: null, passRate: null, passed: null, graded: null,
    dropped12m: null, teachers: null, otherStaff: null, classrooms: null, scienceLabs: null, computerLabs: null, computers: null,
    hasElectricity: null, hasInternet: null, hasSafeWater: null, hasSeparateToilets: null, studentsPerTeacher: null, studentsPerClassroom: null, studentsPerComputer: null,
  };
  if (has("ENROLMENT")) {
    f.students = s.students || profile?.students_reported || 0;
    f.girls = s.students ? s.girls : null;
    f.boys = s.students ? s.boys : null;
  }
  if (has("ATTENDANCE")) {
    f.present = s.present;
    f.marked = s.marked;
    f.attendanceRate = pct(s.present, s.marked);
  }
  if (has("DROPOUT")) {
    f.atRisk = s.atRisk;
    f.dropped12m = s.dropped12m;
  }
  if (has("RESULTS")) {
    f.passed = s.passed;
    f.graded = s.graded;
    f.passRate = pct(s.passed, s.graded);
  }
  if (has("STAFF")) {
    f.teachers = s.teachers || profile?.teachers_reported || 0;
    f.otherStaff = s.otherStaff;
  }
  if (has("PROFILE") && profile) {
    f.classrooms = profile.classrooms;
    f.scienceLabs = profile.science_labs;
    f.computerLabs = profile.computer_labs;
    f.computers = profile.computers;
    f.hasElectricity = profile.has_electricity;
    f.hasInternet = profile.has_internet;
    f.hasSafeWater = profile.has_safe_water;
    f.hasSeparateToilets = profile.has_separate_toilets;
  }
  f.studentsPerTeacher = ratio(f.students, f.teachers);
  f.studentsPerClassroom = ratio(f.students, f.classrooms);
  f.studentsPerComputer = ratio(f.students, f.computers);
  return f;
};

const SUMMED = ["students", "girls", "boys", "present", "marked", "atRisk", "passed", "graded", "dropped12m", "teachers", "otherStaff", "classrooms", "scienceLabs", "computerLabs", "computers"] as const;
const FACILITY = ["hasElectricity", "hasInternet", "hasSafeWater", "hasSeparateToilets"] as const;

// Totals for a set of institutions. Each figure says how many institutions it is built from, and
// ratios use only institutions that gave both parts.
const totalsOf = (rows: { figures: Figures }[]) => {
  const t: any = { institutions: rows.length };
  for (const key of SUMMED) {
    const given = rows.filter((r) => r.figures[key] !== null);
    t[key] = given.length ? given.reduce((sum, r) => sum + (r.figures[key] as number), 0) : null;
    t[`${key}From`] = given.length;
  }
  t.attendanceRate = pct(t.present, t.marked);
  t.passRate = pct(t.passed, t.graded);
  t.girlsShare = pct(t.girls, (t.girls ?? 0) + (t.boys ?? 0) || null);
  const both = (a: keyof Figures, b: keyof Figures) => rows.filter((r) => r.figures[a] !== null && r.figures[b]);
  const sum = (list: { figures: Figures }[], key: keyof Figures) => list.reduce((s, r) => s + (r.figures[key] as number), 0);
  const st = both("students", "teachers");
  t.studentsPerTeacher = st.length ? ratio(sum(st, "students"), sum(st, "teachers")) : null;
  const sc = both("students", "classrooms");
  t.studentsPerClassroom = sc.length ? ratio(sum(sc, "students"), sum(sc, "classrooms")) : null;
  const sp = both("students", "computers");
  t.studentsPerComputer = sp.length ? ratio(sum(sp, "students"), sum(sp, "computers")) : null;
  for (const key of FACILITY) {
    const known = rows.filter((r) => r.figures[key] !== null);
    t[`${key}Share`] = known.length ? pct(known.filter((r) => r.figures[key]).length, known.length) : null;
    t[`${key}From`] = known.length;
  }
  return t;
};

const GROUP_BY: Record<string, { key: "division" | "district" | "upazila" | "area"; label: string }> = {
  NATIONAL: { key: "division", label: "Division" },
  DIVISION: { key: "district", label: "District" },
  DISTRICT: { key: "upazila", label: "Upazila" },
  UPAZILA: { key: "area", label: "Area" },
};
const AREA_LABEL: Record<string, string> = { URBAN: "Urban", SEMI_URBAN: "Semi-urban", RURAL: "Rural", REMOTE: "Remote", "": "Not given" };

export const oversightDashboardService = {
  async get(tenantId: string, filters: { district?: string; area?: string; type?: string } = {}, options: { fresh?: boolean } = {}) {
    const { rows: me } = await postgresService.query("SELECT type FROM erp_tenants WHERE id = $1", [tenantId]);
    if (!me[0] || kindOfType(me[0].type) !== "AUTHORITY") fail(403, "Only an education authority has this dashboard.");
    const level = levelOfType(me[0].type) || "NATIONAL";
    const { rows: links } = await postgresService.query(
      `SELECT l.shares, l.decided_at, t.id, t.name, t.type, p.* FROM erp_authority_links l JOIN erp_tenants t ON t.id = l.institution_id
       LEFT JOIN erp_institution_profiles p ON p.tenant_id = t.id
       WHERE l.authority_id = $1 AND l.status = 'ACTIVE' AND t.status = 'ACTIVE'
         AND ($2 = '' OR p.district = $2) AND ($3 = '' OR COALESCE(p.area, '') = $3) AND ($4 = '' OR t.type = $4)
       ORDER BY p.division, p.district, p.upazila, t.name`, [tenantId, filters.district || "", filters.area || "", filters.type || ""]);
    const kept = await statsOf(links.map((l: any) => l.id), options.fresh ? 0 : STATS_MAX_AGE_MS);
    const institutions: { id: string; name: string; type: string; division: string; district: string; upazila: string; area: string;
      shares: string[]; linkedSince: Date; figures: Figures }[] = links.map((row: any) => ({
      id: row.id, name: row.name, type: row.type, division: row.division || "", district: row.district || "", upazila: row.upazila || "",
      area: row.area || "", shares: row.shares, linkedSince: row.decided_at, figures: figuresOf(kept.get(row.id)!.stats, row.shares, row.tenant_id ? row : null),
    }));
    // The oldest kept totals behind this view ("figures as of").
    const asOf = [...kept.values()].map((k) => k.computedAt).sort()[0] || new Date().toISOString();
    const group = GROUP_BY[level];
    const groupName = (i: (typeof institutions)[number]) => (group.key === "area" ? AREA_LABEL[i.area] : i[group.key as "division" | "district" | "upazila"]) || "Not given";
    const groups = [...new Set(institutions.map(groupName))].sort().map((name) => ({ name, ...totalsOf(institutions.filter((i) => groupName(i) === name)) }));
    const areas = ["URBAN", "SEMI_URBAN", "RURAL", "REMOTE", ""].map((area) => ({ area, name: AREA_LABEL[area], ...totalsOf(institutions.filter((i) => i.area === area)) }))
      .filter((a) => a.institutions > 0);
    const shareCounts = Object.fromEntries(["PROFILE", "ENROLMENT", "ATTENDANCE", "RESULTS", "STAFF", "DROPOUT"].map((s) => [s, institutions.filter((i) => i.shares.includes(s)).length]));
    return {
      level, groupBy: group.label, generatedAt: new Date().toISOString(), statsAsOf: asOf,
      rules: { atRiskBelow: AT_RISK_BELOW, minMarksForRisk: MIN_MARKS_FOR_RISK, attendanceDays: 30 },
      totals: totalsOf(institutions), shareCounts, groups, areas, institutions,
      filters: {
        districts: [...new Set(links.map((l: any) => l.district).filter(Boolean))].sort(),
        types: [...new Set(links.map((l: any) => l.type))].sort(),
      },
    };
  },
};
