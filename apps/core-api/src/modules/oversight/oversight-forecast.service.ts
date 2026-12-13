import { postgresService } from "../../database/postgres";
import { HostelError } from "../hostel/hostel.common";
import { kindOfType, levelOfType } from "../identity/tenant-types";
import { aiRequest, AiUnavailable } from "../classroom/classroom-ai.service";
import { STATS_MAX_AGE_MS, statsOf } from "./oversight-dashboard.service";

// Teacher need, for an authority: from each linked institution that shares both enrolment and staff,
// its students, teachers, and last year's admissions and leavers (totals only). ai-api projects the
// students and the teachers needed; the result is grouped like the dashboard.

const fail = (status: number, message: string): never => {
  throw new HostelError(status, message);
};
const GROUP: Record<string, "division" | "district" | "upazila" | "area"> = { NATIONAL: "division", DIVISION: "district", DISTRICT: "upazila", UPAZILA: "area" };
const AREA: Record<string, string> = { URBAN: "Urban", SEMI_URBAN: "Semi-urban", RURAL: "Rural", REMOTE: "Remote" };

export const teacherForecastService = {
  async get(tenantId: string, options: { ratio?: number; years?: number; fresh?: boolean }) {
    const { rows: me } = await postgresService.query("SELECT type FROM erp_tenants WHERE id = $1", [tenantId]);
    if (!me[0] || kindOfType(me[0].type) !== "AUTHORITY") fail(403, "Only an education authority has this forecast.");
    const level = levelOfType(me[0].type) || "NATIONAL";
    const ratio = Number(options.ratio) || 30;
    if (ratio < 5 || ratio > 100) fail(400, "Students per teacher must be from 5 to 100.");
    const years = Math.min(Math.max(Number(options.years) || 3, 1), 5);
    const { rows } = await postgresService.query(
      `SELECT t.id, t.name, t.type, p.division, p.district, p.upazila, p.area, p.students_reported, p.teachers_reported, l.shares
       FROM erp_authority_links l JOIN erp_tenants t ON t.id = l.institution_id LEFT JOIN erp_institution_profiles p ON p.tenant_id = t.id
       WHERE l.authority_id = $1 AND l.status = 'ACTIVE' AND t.status = 'ACTIVE' ORDER BY p.division, p.district, p.upazila, t.name`, [tenantId]);
    const usable = rows.filter((r: any) => r.shares.includes("ENROLMENT") && r.shares.includes("STAFF"));
    const kept = await statsOf(usable.map((r: any) => r.id), options.fresh ? 0 : STATS_MAX_AGE_MS);
    const input = usable.map((r: any) => {
      const st = kept.get(r.id)!.stats;
      return { id: r.id, students: st.students || r.students_reported || 0, teachers: st.teachers || r.teachers_reported || 0, admitted12m: st.admitted12m, left12m: st.left12m };
    });
    let result: any = { institutions: [], totals: [] };
    if (input.length) {
      try {
        result = await aiRequest("/forecast/teacher-need", { targetRatio: ratio, years, institutions: input }, 60_000);
      } catch (err: any) {
        if (err instanceof AiUnavailable) fail(503, `The forecast could not be worked out: ${err.message}`);
        throw err;
      }
    }
    const byId = new Map<string, any>(result.institutions.map((r: any) => [r.id, r]));
    const institutions = usable.map((r: any, k: number) => ({
      id: r.id, name: r.name, type: r.type, division: r.division || "", district: r.district || "", upazila: r.upazila || "", area: r.area || "",
      students: input[k].students, admitted12m: input[k].admitted12m, left12m: input[k].left12m, ...byId.get(r.id),
    }));
    const key = GROUP[level];
    const nameOf = (i: any) => (key === "area" ? AREA[i.area] : i[key]) || "Not given";
    const groups = [...new Set(institutions.map(nameOf))].sort().map((name) => {
      const list = institutions.filter((i: any) => nameOf(i) === name);
      return {
        name, institutions: list.length, students: list.reduce((a: number, i: any) => a + i.students, 0), teachers: list.reduce((a: number, i: any) => a + i.teachersNow, 0),
        years: Array.from({ length: years }, (_, y) => ({
          year: y + 1,
          students: list.reduce((a: number, i: any) => a + i.years[y].students, 0),
          needed: list.reduce((a: number, i: any) => a + i.years[y].needed, 0),
          shortage: list.reduce((a: number, i: any) => a + Math.max(i.years[y].shortage, 0), 0),
        })),
      };
    });
    return {
      ratio, years, groupBy: key === "area" ? "Area" : key[0].toUpperCase() + key.slice(1),
      included: usable.length, left: rows.length - usable.length, totals: result.totals, groups, institutions,
    };
  },
};
