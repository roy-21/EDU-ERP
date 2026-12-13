import { postgresService } from "../../database/postgres";
import { HostelError, newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { aiRequest, AiUnavailable } from "../classroom/classroom-ai.service";
import { oversightDashboardService } from "./oversight-dashboard.service";

// The Smart Resource Allocator, an authority's side. core-api turns each linked institution's shared
// figures into need indicators ("higher = more need"), sends them to ai-api with ids only (no names),
// and keeps every run: its exact input, settings and result. ai-api scores and splits; it stores nothing.

const fail = (status: number, message: string): never => {
  throw new HostelError(status, message);
};

// The need indicators, what each needs shared, and how it is worked out.
export const CRITERIA: Record<string, { label: string; needs: string[]; how: string }> = {
  enrolment: { label: "Students", needs: ["ENROLMENT"], how: "Active students (a bigger school needs more)." },
  teacherLoad: { label: "Students per teacher", needs: ["ENROLMENT", "STAFF"], how: "Students ÷ teachers (no teacher counts as half a teacher)." },
  classroomLoad: { label: "Students per classroom", needs: ["ENROLMENT", "PROFILE"], how: "Students ÷ classrooms (none counts as half a room)." },
  computerLoad: { label: "Students per computer", needs: ["ENROLMENT", "PROFILE"], how: "Students ÷ working computers (none counts as half a computer)." },
  remoteness: { label: "Remoteness", needs: ["PROFILE"], how: "Urban 0, semi-urban ⅓, rural ⅔, remote 1." },
  attendanceGap: { label: "Low attendance", needs: ["ATTENDANCE"], how: "100 − attendance % over the last 30 days." },
  failRate: { label: "Low results", needs: ["RESULTS"], how: "100 − pass % in published results." },
  risk: { label: "Students at risk or dropped out", needs: ["DROPOUT", "ENROLMENT"], how: "(At risk + dropped in 12 months) ÷ students × 100." },
  facilitiesGap: { label: "Missing facilities", needs: ["PROFILE"], how: "Share of electricity, internet, safe water and girls' toilets that are missing." },
};
const CRITERIA_IDS = Object.keys(CRITERIA);

// What each resource is, and the weights it starts from (the authority can change them).
export const RESOURCES: Record<string, { label: string; unit: string; weights: Record<string, number> }> = {
  COMPUTERS: { label: "Computers", unit: "computers", weights: { computerLoad: 0.35, enrolment: 0.15, remoteness: 0.15, facilitiesGap: 0.1, failRate: 0.1, risk: 0.1, attendanceGap: 0.05 } },
  BOOKS: { label: "Library books", unit: "books", weights: { enrolment: 0.2, failRate: 0.25, remoteness: 0.2, risk: 0.15, attendanceGap: 0.1, classroomLoad: 0.1 } },
  TEACHERS: { label: "Teacher posts", unit: "teachers", weights: { teacherLoad: 0.45, enrolment: 0.15, remoteness: 0.15, failRate: 0.15, risk: 0.1 } },
  CLASSROOMS: { label: "Classrooms", unit: "classrooms", weights: { classroomLoad: 0.45, enrolment: 0.2, remoteness: 0.15, facilitiesGap: 0.1, attendanceGap: 0.1 } },
  FUNDS: { label: "Funds (taka)", unit: "taka", weights: { remoteness: 0.2, facilitiesGap: 0.15, risk: 0.15, failRate: 0.15, attendanceGap: 0.1, teacherLoad: 0.1, classroomLoad: 0.1, computerLoad: 0.05 } },
};

const REMOTENESS: Record<string, number> = { URBAN: 0, SEMI_URBAN: 1 / 3, RURAL: 2 / 3, REMOTE: 1 };
const round = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const per = (students: number | null, count: number | null) => (students === null || count === null ? null : round(students / Math.max(count, 0.5)));

// One institution's indicators from its shared figures (dashboard figures are already share-limited).
const indicatorsOf = (i: any) => {
  const f = i.figures;
  const facilities = [f.hasElectricity, f.hasInternet, f.hasSafeWater, f.hasSeparateToilets].filter((v) => v !== null);
  return {
    enrolment: f.students,
    teacherLoad: f.teachers === null ? null : per(f.students, f.teachers),
    classroomLoad: f.classrooms === null ? null : per(f.students, f.classrooms),
    computerLoad: f.computers === null ? null : per(f.students, f.computers),
    remoteness: i.shares.includes("PROFILE") && REMOTENESS[i.area] !== undefined ? round(REMOTENESS[i.area]) : null,
    attendanceGap: f.attendanceRate === null ? null : round(100 - f.attendanceRate),
    failRate: f.passRate === null ? null : round(100 - f.passRate),
    risk: f.atRisk === null || !f.students ? null : round(((f.atRisk + (f.dropped12m || 0)) / f.students) * 100),
    facilitiesGap: facilities.length ? round((facilities.filter((v) => !v).length / facilities.length) * 100) : null,
  } as Record<string, number | null>;
};

const settingsOf = (body: any) => {
  const resource = String(body?.resource || "");
  if (!RESOURCES[resource]) fail(400, `Resource must be one of: ${Object.keys(RESOURCES).join(", ")}.`);
  const total = Number(body?.total);
  if (!Number.isInteger(total) || total < 1 || total > 10_000_000_000) fail(400, "Total must be a whole number of at least 1.");
  const method = body?.method === "TOPSIS" ? "TOPSIS" : "SAW";
  const distribute = body?.distribute === "NEED_ONLY" ? "NEED_ONLY" : "NEED_X_SIZE";
  const weights: Record<string, number> = {};
  const given = body?.weights && typeof body.weights === "object" ? body.weights : RESOURCES[resource].weights;
  for (const id of CRITERIA_IDS) {
    const w = Number(given[id] ?? 0);
    if (!Number.isFinite(w) || w < 0 || w > 100) fail(400, `The weight of ${CRITERIA[id].label} must be from 0 to 100.`);
    weights[id] = w;
  }
  if (!Object.values(weights).some((w) => w > 0)) fail(400, "Give at least one criterion a weight above zero.");
  const cap = body?.capPerInstitution === undefined || body?.capPerInstitution === null || body?.capPerInstitution === "" ? null : Number(body.capPerInstitution);
  if (cap !== null && (!Number.isInteger(cap) || cap < 1)) fail(400, "The most one institution may get must be a whole number of at least 1.");
  const minScore = Number(body?.minScore || 0);
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 1) fail(400, "The lowest need score must be from 0 to 1.");
  const filters = { district: String(body?.filters?.district || ""), area: String(body?.filters?.area || ""), type: String(body?.filters?.type || "") };
  const title = String(body?.title || "").trim().slice(0, 200) || `${RESOURCES[resource].label}: ${total.toLocaleString()}`;
  return { title, resource, total, method, distribute, weights, capPerInstitution: cap, minScore, filters };
};

const runFromRow = (row: any, full = true) => ({
  id: row.id, title: row.title, resource: row.resource, total: Number(row.total), method: row.method, distribute: row.distribute, status: row.status,
  createdBy: row.created_by, createdAt: toIso(row.created_at), approvedBy: row.approved_by, approvedAt: toIso(row.approved_at),
  institutions: row.input?.length ?? 0, given: row.result?.given ?? null,
  ...(full ? { settings: row.settings, input: row.input, result: row.result } : {}),
});

export const allocatorService = {
  setup: () => ({ criteria: CRITERIA, resources: RESOURCES }),

  // Work it out without saving: what the authority sees while it adjusts the weights.
  async compute(tenantId: string, body: any) {
    const settings = settingsOf(body);
    const view = await oversightDashboardService.get(tenantId, settings.filters);
    if (!view.institutions.length) fail(409, "No linked institution matches. The allocator works on institutions linked with you.");
    const input = view.institutions.map((i: any) => ({
      id: i.id, name: i.name, type: i.type, district: i.district, upazila: i.upazila, area: i.area, shares: i.shares,
      students: i.figures.students ?? 0, criteria: indicatorsOf(i),
    }));
    let result: any;
    try {
      result = await aiRequest("/allocator/run", {
        criteria: CRITERIA_IDS, weights: settings.weights, method: settings.method, distribute: settings.distribute, total: settings.total,
        capPerInstitution: settings.capPerInstitution, minScore: settings.minScore,
        institutions: input.map((i: any) => ({ id: i.id, students: i.students, criteria: i.criteria })),
      }, 60_000);
    } catch (err: any) {
      if (err instanceof AiUnavailable) fail(503, `The allocator could not run: ${err.message}`);
      fail(400, err.message);
    }
    // How much of each indicator the run rests on.
    const coverage = Object.fromEntries(CRITERIA_IDS.map((id) => [id, input.filter((i: any) => i.criteria[id] !== null).length]));
    return { settings, input, result: { ...result, coverage }, institutions: input.length };
  },

  async save(actor: Actor, body: any) {
    const { settings, input, result } = await this.compute(actor.institutionId, body);
    const id = newId();
    await postgresService.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO alloc_runs (id, authority_id, title, resource, total, method, distribute, settings, input, result, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, actor.institutionId, settings.title, settings.resource, settings.total, settings.method, settings.distribute,
          JSON.stringify(settings), JSON.stringify(input), JSON.stringify(result), actor.email]);
      await audit(tx, actor, "Created", "Allocation", id, `Allocation "${settings.title}": ${result.given} of ${settings.total} ${RESOURCES[settings.resource].unit} across ${input.length} institution(s) (${settings.method}).`);
    });
    return this.get(actor.institutionId, id);
  },

  async list(tenantId: string) {
    const { rows } = await postgresService.query("SELECT * FROM alloc_runs WHERE authority_id = $1 ORDER BY created_at DESC LIMIT 100", [tenantId]);
    return rows.map((row: any) => runFromRow(row, false));
  },

  async get(tenantId: string, id: string) {
    const { rows } = await postgresService.query("SELECT * FROM alloc_runs WHERE id = $1 AND authority_id = $2", [id, tenantId]);
    if (!rows[0]) fail(404, "Allocation not found.");
    return runFromRow(rows[0]);
  },

  // Approving makes a run final: it is the decision on record, and is never changed after.
  async approve(actor: Actor, id: string) {
    const run = await this.get(actor.institutionId, id);
    if (run.status === "APPROVED") fail(409, "This allocation is already approved.");
    await postgresService.transaction(async (tx) => {
      await tx.query("UPDATE alloc_runs SET status = 'APPROVED', approved_by = $2, approved_at = NOW() WHERE id = $1", [id, actor.email]);
      await audit(tx, actor, "Approved", "Allocation", id, `Approved allocation "${run.title}".`);
    });
    return this.get(actor.institutionId, id);
  },

  async remove(actor: Actor, id: string) {
    const run = await this.get(actor.institutionId, id);
    if (run.status === "APPROVED") fail(409, "An approved allocation is kept on record and cannot be deleted.");
    await postgresService.query("DELETE FROM alloc_runs WHERE id = $1", [id]);
    await audit(postgresService, actor, "Deleted", "Allocation", id, `Deleted draft allocation "${run.title}".`);
    return { removed: true };
  },
};
