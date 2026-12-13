import bcrypt from "bcryptjs";
import { config } from "../../config/environment";
import { postgresService } from "../../database/postgres";
import { fail } from "../academics/academics.common";
import { backupService } from "../backup/backup.service";
import { toIso } from "../hostel/hostel.common";
import { hasEncryptionKey } from "../hostel/hostel-secrets";
import { SYSTEM_ROLES } from "../identity/identity.catalog";
import { DEMO_PASSWORD } from "../identity/identity.seed";
import { describeDevice, describeIp } from "../identity/user-agent";

// The Security Center: who signs in, whose account is at risk, and whether the server itself is
// set up safely. Everything is read from what is there now; nothing is guessed.

const MANY_FAILURES = 10;
const UNUSED_DAYS = 180;
const TEMPORARY_DAYS = 30;

const roleName = (role: string, custom: string | null) => SYSTEM_ROLES[role]?.name || custom || role;

// Every sign-in and every failed one, newest first. The moment and the id together mark the next page.
export const signInsOf = async (institutionId: string, filters: { userId?: string; failed?: boolean; search?: string; before?: string; limit?: number }) => {
  const limit = Math.min(Math.max(Number(filters.limit) || 50, 1), 100);
  const [at, id] = String(filters.before || "").split("|");
  if (filters.before && (Number.isNaN(Date.parse(at)) || !id)) fail(400, "That page of the list does not exist.");
  const search = (filters.search || "").trim().slice(0, 100);
  const { rows } = await postgresService.query(
    `SELECT a.id, a.action, a.summary, a.created_at, to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS exact,
       a.ip_address, a.user_agent, u.full_name, u.username, u.role, r.name AS role_name
     FROM erp_audit_log a LEFT JOIN erp_users u ON u.id = a.actor_id AND u.institution_id = a.institution_id
     LEFT JOIN erp_roles r ON r.id = u.role AND r.institution_id = u.institution_id
     WHERE a.institution_id = $1 AND a.entity_type = 'Session' AND ($2 = '' OR a.actor_id = $2) AND ($3 = FALSE OR a.action = 'Sign-in Failed')
       AND ($4 = '' OR u.full_name ILIKE '%' || $4 || '%' OR u.username ILIKE '%' || $4 || '%' OR a.ip_address = $4)
       AND ($5::timestamptz IS NULL OR (a.created_at, a.id) < ($5::timestamptz, $6))
     ORDER BY a.created_at DESC, a.id DESC LIMIT $7`,
    [institutionId, filters.userId || "", Boolean(filters.failed), search, filters.before ? at : null, id || "", limit + 1]);
  const shown = rows.slice(0, limit);
  const last = shown[shown.length - 1];
  return {
    items: shown.map((row: any) => ({
      id: row.id, at: toIso(row.created_at), action: row.action, ok: row.action !== "Sign-in Failed", note: row.action === "Signed In" ? "" : row.summary,
      name: row.full_name || "", username: row.username || "", roleName: row.role ? roleName(row.role, row.role_name) : "",
      device: describeDevice(row.user_agent)?.summary || "", ip: row.ip_address || "", network: describeIp(row.ip_address),
    })),
    nextBefore: rows.length > limit ? `${last.exact}|${last.id}` : null,
  };
};

// A seeded demo account whose password was never changed. bcrypt is slow on purpose, so each hash is compared once.
const demoHashes = new Map<string, boolean>();
const demoAccounts = async (institutionId: string): Promise<string[]> => {
  const { rows } = await postgresService.query("SELECT username, password_hash FROM erp_users WHERE institution_id = $1 AND created_by = 'seed' AND status = 'ACTIVE' ORDER BY username", [institutionId]);
  const found: string[] = [];
  for (const row of rows) {
    if (!demoHashes.has(row.password_hash)) demoHashes.set(row.password_hash, await bcrypt.compare(DEMO_PASSWORD, row.password_hash));
    if (demoHashes.get(row.password_hash)) found.push(row.username);
  }
  return found;
};

export type Check = { key: string; level: "BAD" | "WARN" | "OK"; title: string; detail: string; link?: string };

// These values are printed in the project's own files, so anyone who has the code knows them.
const PUBLIC_JWT = ["erp_dev_super_secret_jwt_key_32chars_min", "super_secret_jwt_access_key_change_in_production_32char"];
const PUBLIC_SERVICE = ["ai_service_internal_secret_key_9901", "voice_service_internal_secret_key_8802"];
const isLocalAddress = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(url);

export const serverChecks = async (
  env: NodeJS.ProcessEnv = process.env, keys = { jwt: config.jwtSecret, ai: config.serviceSecretAi, voice: config.serviceSecretVoice }
): Promise<Check[]> => {
  const { enabled, inTrouble, lastGoodAt } = await backupService.state(false);
  const site = env.APP_PUBLIC_URL || "http://localhost:3000";
  const publicJwt = PUBLIC_JWT.includes(keys.jwt);
  const publicService = PUBLIC_SERVICE.includes(keys.ai) || PUBLIC_SERVICE.includes(keys.voice);
  return [
    publicJwt || keys.jwt.length < 32
      ? {
        key: "jwt", level: "BAD", title: "The key that signs sessions is not secret",
        detail: `JWT_SECRET is ${publicJwt ? "the example value from the project's files" : "shorter than 32 characters"}. Someone who knows it can sign in as anyone. Set a long random value on the server; everyone then signs in again.`,
      }
      : { key: "jwt", level: "OK", title: "The key that signs sessions is the server's own", detail: "" },
    publicService
      ? {
        key: "services", level: "BAD", title: "The key between CERIMS and its AI services is not secret",
        detail: "SERVICE_SECRET_AI or SERVICE_SECRET_VOICE is the example value from the project's files. A caller who knows it may read and change everything. Set long random values, the same in core-api and in that service.",
      }
      : { key: "services", level: "OK", title: "The key between CERIMS and its AI services is the server's own", detail: "" },
    hasEncryptionKey()
      ? { key: "encryption", level: "OK", title: "bKash details and two-step secrets are kept encrypted", detail: "" }
      : { key: "encryption", level: "WARN", title: "The server has no encryption key", detail: "HOSTEL_SECRET_KEY is missing, so bKash details cannot be saved and two-step sign-in cannot be used." },
    isLocalAddress(site)
      ? { key: "https", level: "WARN", title: "CERIMS runs on this computer only", detail: "Before other people use it over a network, put it behind HTTPS. Without that, passwords can be read on the way." }
      : site.startsWith("https://")
        ? { key: "https", level: "OK", title: "CERIMS is opened over HTTPS", detail: "" }
        : { key: "https", level: "BAD", title: "CERIMS is opened without HTTPS", detail: "Passwords can be read on the way. Put the site behind HTTPS and set APP_PUBLIC_URL to its https address." },
    !enabled || inTrouble || !lastGoodAt
      ? { key: "backup", level: "BAD", title: "Database backups need a look", detail: enabled ? "The last backup failed, is old or was never made." : "Daily backups are switched off.", link: "/admin/monitoring/backups" }
      : { key: "backup", level: "OK", title: "The database is backed up every day", detail: "", link: "/admin/monitoring/backups" },
  ];
};

// Staff who can sign in. Students and guardians are too many, and can do too little, for this list.
const PEOPLE = "u.status = 'ACTIVE' AND u.role NOT IN ('STUDENT', 'GUARDIAN') AND u.password_hash LIKE '$2%'";
const OLD_TEMPORARY = `u.must_change_password AND u.password_changed_at < NOW() - INTERVAL '${TEMPORARY_DAYS} days'`;
const UNUSED = `COALESCE(u.last_login_at, u.created_at) < NOW() - INTERVAL '${UNUSED_DAYS} days'`;
const FILTERS: Record<string, string> = {
  locked: "u.locked_until > NOW()",
  "no-two-step": `${PEOPLE} AND u.two_step_on_at IS NULL`,
  "two-step": "u.two_step_on_at IS NOT NULL",
  temporary: `${PEOPLE} AND ${OLD_TEMPORARY}`,
  unused: `${PEOPLE} AND ${UNUSED}`,
};
const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const securityService = {
  async overview(institutionId: string, whole: boolean) {
    const read = async (sql: string) => (await postgresService.query(sql, [institutionId])).rows;
    const [[week], [people], sources, demo, server] = await Promise.all([
      read(`SELECT COUNT(*) FILTER (WHERE action = 'Signed In')::int AS ok, COUNT(*) FILTER (WHERE action = 'Sign-in Failed')::int AS failed,
              COUNT(DISTINCT actor_id) FILTER (WHERE action = 'Signed In')::int AS people
            FROM erp_audit_log WHERE institution_id = $1 AND entity_type = 'Session' AND created_at > NOW() - INTERVAL '7 days'`),
      read(`SELECT (SELECT COUNT(*)::int FROM erp_users x WHERE x.institution_id = $1 AND x.locked_until > NOW()) AS locked, COUNT(*)::int AS staff,
              COUNT(*) FILTER (WHERE u.two_step_on_at IS NOT NULL)::int AS two_step,
              COUNT(*) FILTER (WHERE u.role IN ('ADMIN', 'SUPER_ADMIN') AND u.two_step_on_at IS NULL)::int AS open_admins,
              COUNT(*) FILTER (WHERE ${OLD_TEMPORARY})::int AS temporary, COUNT(*) FILTER (WHERE ${UNUSED})::int AS unused
            FROM erp_users u WHERE u.institution_id = $1 AND ${PEOPLE}`),
      read(`SELECT ip_address AS ip, COUNT(*)::int AS tries, COUNT(DISTINCT actor_id)::int AS accounts FROM erp_audit_log
            WHERE institution_id = $1 AND entity_type = 'Session' AND action = 'Sign-in Failed' AND ip_address <> '' AND created_at > NOW() - INTERVAL '24 hours'
            GROUP BY 1 HAVING COUNT(*) >= ${MANY_FAILURES} ORDER BY 2 DESC LIMIT 5`),
      demoAccounts(institutionId),
      whole ? serverChecks() : Promise.resolve([] as Check[]),
    ]);
    const list = (filter: string) => `/admin/settings/security?tab=people&filter=${filter}`;
    const accounts: Check[] = [
      demo.length
        ? {
          key: "demo", level: "BAD", title: `${counted(demo.length, "demo account still has", "demo accounts still have")} the well-known demo password`,
          detail: `${demo.join(", ")}. The password is written in the project's files. Change it, or switch off the accounts nobody uses.`, link: "/admin/system/users",
        }
        : { key: "demo", level: "OK", title: "No account uses the demo password", detail: "" },
      people.open_admins
        ? { key: "admins", level: "WARN", title: `${counted(people.open_admins, "admin")} without two-step sign-in`, detail: "An admin's password alone opens everything. Each admin switches it on for themselves under My sign-in security.", link: list("no-two-step") }
        : { key: "admins", level: "OK", title: "Every admin uses two-step sign-in", detail: "" },
      sources.length
        ? {
          key: "guessing", level: "WARN", title: "Someone may be guessing passwords",
          detail: `${sources.map((s: any) => `${s.ip}: ${s.tries} failed tries on ${counted(s.accounts, "account")} in 24 hours`).join("; ")}.`, link: "/admin/settings/security?tab=sign-ins",
        }
        : { key: "guessing", level: "OK", title: "No address has many failed sign-ins today", detail: "" },
      people.temporary
        ? { key: "temporary", level: "WARN", title: `${counted(people.temporary, "person", "people")} never replaced a temporary password`, detail: `It was sent more than ${TEMPORARY_DAYS} days ago and still works.`, link: list("temporary") }
        : { key: "temporary", level: "OK", title: "No old temporary password still works", detail: "" },
      people.unused
        ? { key: "unused", level: "WARN", title: `${counted(people.unused, "staff account")} not used for half a year`, detail: "Switch off the accounts of people who left.", link: list("unused") }
        : { key: "unused", level: "OK", title: "Every staff account was used in the last half year", detail: "" },
    ];
    return { whole, week: { signIns: week.ok, failed: week.failed, people: week.people }, locked: people.locked, staff: people.staff, twoStep: people.two_step, accounts, server };
  },

  signIns: signInsOf,

  // Staff and their sign-in state, locked-out people of any kind first.
  async people(institutionId: string, filter?: string) {
    if (filter && !FILTERS[filter]) fail(400, "Unknown filter.");
    const { rows } = await postgresService.query(
      `SELECT u.id, u.full_name, u.username, u.role, r.name AS role_name, u.last_login_at, u.two_step_on_at, u.must_change_password, u.locked_until > NOW() AS locked, COUNT(*) OVER ()::int AS total
       FROM erp_users u LEFT JOIN erp_roles r ON r.id = u.role AND r.institution_id = u.institution_id
       WHERE u.institution_id = $1 AND (${filter ? FILTERS[filter] : `(${PEOPLE}) OR u.locked_until > NOW() OR u.two_step_on_at IS NOT NULL`})
       ORDER BY (u.locked_until > NOW()) DESC NULLS LAST, (u.role IN ('ADMIN', 'SUPER_ADMIN')) DESC, u.full_name, u.id LIMIT 200`, [institutionId]);
    return {
      total: rows[0]?.total || 0,
      items: rows.map((row: any) => ({
        id: row.id, name: row.full_name, username: row.username, roleName: roleName(row.role, row.role_name), lastLoginAt: toIso(row.last_login_at),
        twoStep: Boolean(row.two_step_on_at), temporaryPassword: row.must_change_password, locked: Boolean(row.locked),
      })),
    };
  },
};
