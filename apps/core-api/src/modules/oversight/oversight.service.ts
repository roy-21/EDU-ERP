import { postgresService } from "../../database/postgres";
import { HostelError, newId, toIso } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { AuthorityLevel, kindOfType, levelOfType } from "../identity/tenant-types";
import { deliverMessage, recipientsByUserIds } from "../applications/applications-notify.service";

// Links between an education authority (a ministry, a board, a division/district/upazila office)
// and the institutions it looks after. The authority asks; the institution's admin decides, chooses
// what to share, and can end the link at any time. Only totals are ever shared, never a person:
// the national view built on these links counts, it does not list students.

const fail = (status: number, message: string): never => {
  throw new HostelError(status, message);
};

// What an authority may ask to see. All are totals for the institution.
export const SHARES: Record<string, string> = {
  PROFILE: "Location, buildings, labs and facilities (the institution profile)",
  ENROLMENT: "How many students, by level and class",
  ATTENDANCE: "Attendance rates",
  RESULTS: "Pass rates and grade totals",
  STAFF: "How many teachers and staff",
  DROPOUT: "How many students left, and how many are at risk (numbers only)",
};
const SHARE_IDS = Object.keys(SHARES);
const MAX_INVITES = 200;

const sharesOf = (value: unknown, label = "What to share") => {
  if (!Array.isArray(value) || value.length === 0) fail(400, `${label}: choose at least one.`);
  const list = [...new Set(value as unknown[])];
  if (list.some((item) => !SHARE_IDS.includes(item as string))) fail(400, `${label} must be from: ${SHARE_IDS.join(", ")}.`);
  return SHARE_IDS.filter((id) => list.includes(id));
};
const note = (value: unknown, label: string) => {
  if (value !== undefined && value !== null && typeof value !== "string") fail(400, `${label} must be text.`);
  const result = String(value || "").trim();
  if (result.length > 1000) fail(400, `${label} must be 1000 characters or fewer.`);
  return result;
};

type Authority = { id: string; name: string; type: string; level: AuthorityLevel; country: string; division: string; district: string; upazila: string };

// The authority and the area it covers, from its own profile.
const authorityOf = async (tenantId: string): Promise<Authority> => {
  const { rows } = await postgresService.query(
    `SELECT t.id, t.name, t.type, p.country, p.division, p.district, p.upazila FROM erp_tenants t
     LEFT JOIN erp_institution_profiles p ON p.tenant_id = t.id WHERE t.id = $1`, [tenantId]);
  const row = rows[0];
  if (!row || kindOfType(row.type) !== "AUTHORITY") fail(403, "Only an education authority (a ministry, board or education office) links with institutions.");
  return {
    id: row.id, name: row.name, type: row.type, level: levelOfType(row.type) as AuthorityLevel,
    country: row.country || "Bangladesh", division: row.division || "", district: row.district || "", upazila: row.upazila || "",
  };
};

// What the authority's area still needs before it can look for institutions.
const missingArea = (a: Authority) => {
  if (a.level === "NATIONAL") return [];
  const need: [string, string][] = [["division", "division"]];
  if (a.level === "DISTRICT" || a.level === "UPAZILA") need.push(["district", "district"]);
  if (a.level === "UPAZILA") need.push(["upazila", "upazila"]);
  return need.filter(([key]) => !a[key as keyof Authority]).map(([, label]) => label);
};
const areaLabel = (a: Authority) =>
  a.level === "NATIONAL" ? a.country : [a.level === "UPAZILA" ? a.upazila : "", a.level !== "DIVISION" ? a.district : "", a.division].filter(Boolean).join(", ");

// The SQL condition for "in this authority's area", on a profile aliased p ($2.. are used).
const inArea = (a: Authority, params: unknown[]) => {
  params.push(a.country);
  let sql = `COALESCE(p.country, 'Bangladesh') = $${params.length}`;
  if (a.level === "DIVISION" || a.level === "DISTRICT" || a.level === "UPAZILA") {
    params.push(a.division);
    sql += ` AND p.division = $${params.length}`;
  }
  if (a.level === "DISTRICT" || a.level === "UPAZILA") {
    params.push(a.district);
    sql += ` AND p.district = $${params.length}`;
  }
  if (a.level === "UPAZILA") {
    params.push(a.upazila);
    sql += ` AND LOWER(p.upazila) = LOWER($${params.length})`;
  }
  return sql;
};

const EDUCATION_TYPES = ["University", "College", "School", "Madrasa", "Training Center", "Coaching Center"];

const linkFromRow = (row: any) => ({
  id: row.id, status: row.status, shares: row.shares, requestedShares: row.requested_shares, note: row.note,
  requestedBy: row.requested_by, requestedAt: toIso(row.requested_at), decidedBy: row.decided_by, decidedAt: toIso(row.decided_at), decisionNote: row.decision_note,
  endedBy: row.ended_by, endedAt: toIso(row.ended_at), endReason: row.end_reason,
});

const admins = async (tenantId: string) => {
  const { rows } = await postgresService.query("SELECT id FROM erp_users WHERE institution_id = $1 AND role = 'ADMIN' AND status = 'ACTIVE'", [tenantId]);
  return recipientsByUserIds(tenantId, rows.map((row: any) => row.id));
};
const tell = async (tenantId: string, subject: string, body: string, path: string) => {
  const { rows } = await postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [tenantId]);
  for (const person of await admins(tenantId)) {
    await deliverMessage(tenantId, person, { kind: "AUTHORITY_LINK", sentBy: "Authority links", brand: rows[0]?.name || "CERIMS", subject, title: subject, body, path });
  }
};

// ---- The authority's side ----------------------------------------------------------------------

export const oversightService = {
  shares: () => SHARES,

  async summary(tenantId: string) {
    const a = await authorityOf(tenantId);
    const { rows } = await postgresService.query("SELECT status, COUNT(*) AS n FROM erp_authority_links WHERE authority_id = $1 GROUP BY status", [tenantId]);
    const counts = Object.fromEntries(rows.map((row: any) => [row.status, Number(row.n)]));
    return {
      authority: { name: a.name, type: a.type, level: a.level, area: areaLabel(a), missing: missingArea(a) },
      linked: counts.ACTIVE || 0, waiting: counts.PENDING || 0, declined: counts.DECLINED || 0, shares: SHARES,
    };
  },

  // The authority's institutions: linked, waiting, and past requests.
  async links(tenantId: string, status = "") {
    await authorityOf(tenantId);
    const { rows } = await postgresService.query(
      `SELECT l.*, t.name, t.type, t.code, p.division, p.district, p.upazila, p.area, p.eiin FROM erp_authority_links l
       JOIN erp_tenants t ON t.id = l.institution_id LEFT JOIN erp_institution_profiles p ON p.tenant_id = t.id
       WHERE l.authority_id = $1 AND ($2 = '' OR l.status = $2) ORDER BY (l.status = 'ACTIVE') DESC, (l.status = 'PENDING') DESC, t.name`, [tenantId, status]);
    return rows.map((row: any) => ({
      ...linkFromRow(row),
      institution: { id: row.institution_id, name: row.name, type: row.type, code: row.code, eiin: row.eiin || "", division: row.division || "", district: row.district || "", upazila: row.upazila || "", area: row.area || "" },
    }));
  },

  // Institutions in the authority's area, to invite. Only what identifies a school publicly.
  async directory(tenantId: string, filters: { q?: string; district?: string }) {
    const a = await authorityOf(tenantId);
    const missing = missingArea(a);
    if (missing.length) fail(409, `Set your ${missing.join(", ")} in your profile first: it decides which institutions are in your area.`);
    const params: unknown[] = [tenantId, EDUCATION_TYPES];
    const area = inArea(a, params);
    params.push(String(filters.q || "").trim());
    const q = `$${params.length}`;
    params.push(String(filters.district || "").trim());
    const district = `$${params.length}`;
    const { rows } = await postgresService.query(
      `SELECT t.id, t.name, t.type, t.code, p.division, p.district, p.upazila, p.area, p.eiin,
         (SELECT l.status FROM erp_authority_links l WHERE l.authority_id = $1 AND l.institution_id = t.id ORDER BY l.requested_at DESC LIMIT 1) AS link_status
       FROM erp_tenants t LEFT JOIN erp_institution_profiles p ON p.tenant_id = t.id
       WHERE t.id <> $1 AND t.status = 'ACTIVE' AND t.type = ANY($2) AND ${area}
         AND (${q} = '' OR t.name ILIKE '%' || ${q} || '%' OR t.code ILIKE ${q} OR p.eiin = ${q})
         AND (${district} = '' OR p.district = ${district})
       ORDER BY p.district, p.upazila, t.name LIMIT 100`, params);
    return {
      area: areaLabel(a),
      institutions: rows.map((row: any) => ({
        id: row.id, name: row.name, type: row.type, code: row.code, eiin: row.eiin || "", division: row.division || "", district: row.district || "",
        upazila: row.upazila || "", area: row.area || "", linkStatus: row.link_status || null,
      })),
    };
  },

  // Ask one or many institutions to link. Each answers for itself.
  async request(actor: Actor, body: any) {
    const a = await authorityOf(actor.institutionId);
    const missing = missingArea(a);
    if (missing.length) fail(409, `Set your ${missing.join(", ")} in your profile first.`);
    const ids = Array.isArray(body?.institutionIds) ? [...new Set(body.institutionIds as unknown[])].map(String) : [];
    if (!ids.length) fail(400, "Choose the institutions to ask.");
    if (ids.length > MAX_INVITES) fail(400, `Ask at most ${MAX_INVITES} institutions at a time.`);
    const shares = sharesOf(body?.shares);
    const message = note(body?.note, "Message");
    const params: unknown[] = [actor.institutionId, EDUCATION_TYPES];
    const area = inArea(a, params);
    params.push(ids);
    const { rows: eligible } = await postgresService.query(
      `SELECT t.id, t.name FROM erp_tenants t LEFT JOIN erp_institution_profiles p ON p.tenant_id = t.id
       WHERE t.id <> $1 AND t.status = 'ACTIVE' AND t.type = ANY($2) AND ${area} AND t.id = ANY($${params.length})`, params);
    const results: { institutionId: string; result: "SENT" | "ALREADY_LINKED" | "ALREADY_ASKED" | "NOT_IN_AREA" }[] = [];
    for (const id of ids) {
      const target = eligible.find((row: any) => row.id === id);
      if (!target) {
        results.push({ institutionId: id, result: "NOT_IN_AREA" });
        continue;
      }
      const open = (await postgresService.query("SELECT status FROM erp_authority_links WHERE authority_id = $1 AND institution_id = $2 AND status IN ('PENDING', 'ACTIVE')", [a.id, id])).rows[0];
      if (open) {
        results.push({ institutionId: id, result: open.status === "ACTIVE" ? "ALREADY_LINKED" : "ALREADY_ASKED" });
        continue;
      }
      const linkId = newId();
      await postgresService.transaction(async (tx) => {
        await tx.query(
          "INSERT INTO erp_authority_links (id, authority_id, institution_id, requested_shares, note, requested_by) VALUES ($1, $2, $3, $4, $5, $6)",
          [linkId, a.id, id, shares, message, actor.email]);
        await audit(tx, actor, "Requested", "Authority Link", linkId, `Asked ${target.name} to share: ${shares.join(", ")}.`);
        await audit(tx, { ...actor, institutionId: id }, "Received", "Authority Link", linkId, `${a.name} asked to link and see: ${shares.join(", ")}.`);
      });
      await tell(id, `${a.name} asks to link with your institution`,
        `${a.name} (${a.type}) would like to see totals for your institution: ${shares.map((s) => SHARES[s].toLowerCase()).join("; ")}. Nothing is shared until you accept, and you can choose what to share.`,
        "/admin/institution/authorities");
      results.push({ institutionId: id, result: "SENT" });
    }
    return { results, sent: results.filter((r) => r.result === "SENT").length };
  },

  // Withdraw a request not yet answered, or end a live link.
  async close(actor: Actor, linkId: string, body: any) {
    const a = await authorityOf(actor.institutionId);
    const { rows } = await postgresService.query("SELECT l.*, t.name FROM erp_authority_links l JOIN erp_tenants t ON t.id = l.institution_id WHERE l.id = $1 AND l.authority_id = $2", [linkId, a.id]);
    const link = rows[0];
    if (!link) fail(404, "Link not found.");
    if (!["PENDING", "ACTIVE"].includes(link.status)) fail(409, "This link is already closed.");
    const status = link.status === "PENDING" ? "WITHDRAWN" : "ENDED";
    const reason = note(body?.reason, "Reason");
    await postgresService.transaction(async (tx) => {
      await tx.query("UPDATE erp_authority_links SET status = $2, ended_by = $3, ended_at = NOW(), end_reason = $4 WHERE id = $1", [linkId, status, actor.email, reason]);
      await audit(tx, actor, status === "ENDED" ? "Ended" : "Withdrawn", "Authority Link", linkId, `${status === "ENDED" ? "Ended the link with" : "Withdrew the request to"} ${link.name}.`);
      await audit(tx, { ...actor, institutionId: link.institution_id }, status === "ENDED" ? "Ended" : "Withdrawn", "Authority Link", linkId,
        `${a.name} ${status === "ENDED" ? "ended its link" : "withdrew its request"}${reason ? `: ${reason}` : "."}`);
    });
    return (await this.links(a.id)).find((item: any) => item.id === linkId);
  },
};

// ---- The institution's side ----------------------------------------------------------------------

const institutionLink = async (institutionId: string, linkId: string) => {
  const { rows } = await postgresService.query(
    "SELECT l.*, t.name AS authority_name FROM erp_authority_links l JOIN erp_tenants t ON t.id = l.authority_id WHERE l.id = $1 AND l.institution_id = $2", [linkId, institutionId]);
  if (!rows[0]) fail(404, "Request not found.");
  return rows[0];
};

export const authorityLinksService = {
  async list(institutionId: string) {
    const { rows } = await postgresService.query(
      `SELECT l.*, t.name, t.type, p.division, p.district, p.upazila FROM erp_authority_links l
       JOIN erp_tenants t ON t.id = l.authority_id LEFT JOIN erp_institution_profiles p ON p.tenant_id = t.id
       WHERE l.institution_id = $1 ORDER BY (l.status = 'PENDING') DESC, (l.status = 'ACTIVE') DESC, l.requested_at DESC`, [institutionId]);
    return {
      shares: SHARES,
      links: rows.map((row: any) => {
        const a = { level: levelOfType(row.type) as AuthorityLevel, country: "Bangladesh", division: row.division || "", district: row.district || "", upazila: row.upazila || "" } as Authority;
        return { ...linkFromRow(row), authority: { id: row.authority_id, name: row.name, type: row.type, area: areaLabel(a) } };
      }),
    };
  },

  // Accept, sharing all or part of what was asked.
  async accept(actor: Actor, linkId: string, body: any) {
    const link = await institutionLink(actor.institutionId, linkId);
    if (link.status !== "PENDING") fail(409, "This request has already been answered.");
    const shares = sharesOf(body?.shares ?? link.requested_shares);
    const extra = shares.filter((s) => !link.requested_shares.includes(s));
    if (extra.length) fail(400, `Share only what was asked for. Not asked: ${extra.join(", ")}.`);
    await postgresService.transaction(async (tx) => {
      await tx.query("UPDATE erp_authority_links SET status = 'ACTIVE', shares = $2, decided_by = $3, decided_at = NOW(), decision_note = $4 WHERE id = $1",
        [linkId, shares, actor.email, note(body?.note, "Note")]);
      await audit(tx, actor, "Accepted", "Authority Link", linkId, `Linked with ${link.authority_name}, sharing: ${shares.join(", ")}.`);
      await audit(tx, { ...actor, institutionId: link.authority_id }, "Accepted", "Authority Link", linkId, `An institution accepted the link, sharing: ${shares.join(", ")}.`);
    });
    await tell(link.authority_id, "An institution accepted your link request", `It shares: ${shares.map((s) => SHARES[s].toLowerCase()).join("; ")}.`, "/admin/oversight");
    return this.list(actor.institutionId);
  },

  async decline(actor: Actor, linkId: string, body: any) {
    const link = await institutionLink(actor.institutionId, linkId);
    if (link.status !== "PENDING") fail(409, "This request has already been answered.");
    const reason = note(body?.reason, "Reason");
    await postgresService.transaction(async (tx) => {
      await tx.query("UPDATE erp_authority_links SET status = 'DECLINED', decided_by = $2, decided_at = NOW(), decision_note = $3 WHERE id = $1", [linkId, actor.email, reason]);
      await audit(tx, actor, "Declined", "Authority Link", linkId, `Declined ${link.authority_name}'s request.`);
      await audit(tx, { ...actor, institutionId: link.authority_id }, "Declined", "Authority Link", linkId, `An institution declined the link request${reason ? `: ${reason}` : "."}`);
    });
    return this.list(actor.institutionId);
  },

  // Change what a live link shares: less at any time; more only within what was asked.
  async setShares(actor: Actor, linkId: string, body: any) {
    const link = await institutionLink(actor.institutionId, linkId);
    if (link.status !== "ACTIVE") fail(409, "Only a live link can be changed.");
    const shares = sharesOf(body?.shares);
    const extra = shares.filter((s) => !link.requested_shares.includes(s));
    if (extra.length) fail(400, `Share only what was asked for. Not asked: ${extra.join(", ")}.`);
    await postgresService.transaction(async (tx) => {
      await tx.query("UPDATE erp_authority_links SET shares = $2 WHERE id = $1", [linkId, shares]);
      await audit(tx, actor, "Updated", "Authority Link", linkId, `Now sharing with ${link.authority_name}: ${shares.join(", ")}.`);
      await audit(tx, { ...actor, institutionId: link.authority_id }, "Updated", "Authority Link", linkId, `An institution changed what it shares: ${shares.join(", ")}.`);
    });
    return this.list(actor.institutionId);
  },

  async end(actor: Actor, linkId: string, body: any) {
    const link = await institutionLink(actor.institutionId, linkId);
    if (link.status !== "ACTIVE") fail(409, "Only a live link can be ended.");
    const reason = note(body?.reason, "Reason");
    await postgresService.transaction(async (tx) => {
      await tx.query("UPDATE erp_authority_links SET status = 'ENDED', ended_by = $2, ended_at = NOW(), end_reason = $3 WHERE id = $1", [linkId, actor.email, reason]);
      await audit(tx, actor, "Ended", "Authority Link", linkId, `Ended the link with ${link.authority_name}.`);
      await audit(tx, { ...actor, institutionId: link.authority_id }, "Ended", "Authority Link", linkId, `An institution ended its link${reason ? `: ${reason}` : "."}`);
    });
    return this.list(actor.institutionId);
  },

  async pendingCount(institutionId: string) {
    return Number((await postgresService.query("SELECT COUNT(*) AS n FROM erp_authority_links WHERE institution_id = $1 AND status = 'PENDING'", [institutionId])).rows[0].n);
  },
};
