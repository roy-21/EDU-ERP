import { postgresService } from "../../database/postgres";
import { isSmsConfigured } from "../applications/applications-notify.service";
import { backupService } from "../backup/backup.service";
import { HostelError } from "../hostel/hostel.common";
import { detectMimeType } from "../hostel/hostel-documents.repository";
import { isSmtpConfigured } from "../hostel/hostel-email.service";
import { Actor, audit } from "../identity/identity.service";

const fail = (status: number, message: string): never => {
  throw new HostelError(status, message);
};

type FieldType = "text" | "email" | "textarea" | "bool" | "number" | "date" | "color" | "image";
type Section = { fields: Record<string, { type: FieldType; max?: number; min?: number }>; notes: string[] };

const MAX_IMAGE_BYTES = 512 * 1024;

// Said on every page whose values are kept but change nothing yet, so nobody waits for an effect.
const ONLY_SAVED = "These values are saved, but no part of CERIMS uses them yet.";

// Every settings page and the fields it may store. Anything else sent is refused.
export const SECTIONS: Record<string, Section> = {
  general: {
    fields: { systemName: { type: "text" }, supportEmail: { type: "email" }, supportPhone: { type: "text", max: 30 }, maintenanceMode: { type: "bool" }, registrationEnabled: { type: "bool" } },
    notes: ["Only maintenance mode changes how CERIMS works. The other values here are saved, but nothing uses them yet.", "Maintenance mode is enforced: while it is on, only admins can use the system.", "Public sign-up is controlled by the platform."],
  },
  institution: {
    fields: { institutionName: { type: "text" }, shortName: { type: "text", max: 50 }, institutionEmail: { type: "email" }, phone: { type: "text", max: 30 }, address: { type: "textarea" }, website: { type: "text" } },
    notes: [ONLY_SAVED, "Until you save your own, the name and contact are the ones your institution registered with."],
  },
  timezone: {
    fields: { timezone: { type: "text", max: 60 }, dateFormat: { type: "text", max: 20 }, timeFormat: { type: "text", max: 20 } },
    notes: [ONLY_SAVED, "CERIMS works in Bangladesh time. Hostel due dates and meal times use the time zone in Hostel Rent Settings."],
  },
  language: { fields: { defaultLanguage: { type: "text", max: 20 }, allowLanguageSwitch: { type: "bool" } }, notes: [ONLY_SAVED] },
  theme: { fields: { defaultTheme: { type: "text", max: 20 }, allowThemeSwitch: { type: "bool" }, primaryColor: { type: "color" } }, notes: [ONLY_SAVED] },
  branding: { fields: { brandName: { type: "text" }, tagline: { type: "text" }, primaryColor: { type: "color" }, secondaryColor: { type: "color" } }, notes: [ONLY_SAVED] },
  logo: { fields: { logo: { type: "image" }, darkLogo: { type: "image" }, favicon: { type: "image" } }, notes: [ONLY_SAVED, "Images must be PNG or JPG, up to 512 KB each."] },
};

// Credentials are never stored through settings. Email uses the server's SMTP settings,
// and payment gateways are set up, encrypted, on the API & Integration page.
export const SECRET_SECTIONS: Record<string, string> = {
  smtp: "Email is sent with the server's SMTP settings (EMAIL_USER, EMAIL_PASS and related environment variables). Passwords are not stored here.",
  sms: "SMS gateway keys are not stored here.",
  payment: "Payment gateway credentials are set on Admin → API & Integration → Payment Gateway, where they are stored encrypted.",
};

const clean = (section: Section, input: any) => {
  if (!input || typeof input !== "object") fail(400, "Send the settings to save.");
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    const field = section.fields[key];
    if (!field) fail(400, `Unknown setting: ${key}.`);
    if (value === null || value === undefined || value === "") {
      result[key] = field.type === "bool" ? false : null;
      continue;
    }
    switch (field.type) {
      case "bool":
        if (typeof value !== "boolean") fail(400, `${key} must be on or off.`);
        result[key] = value;
        break;
      case "number": {
        const number = Number(value);
        if (!Number.isInteger(number) || number < (field.min ?? 0) || number > (field.max ?? 1_000_000)) fail(400, `${key} must be a whole number from ${field.min ?? 0} to ${field.max}.`);
        result[key] = number;
        break;
      }
      case "date":
        if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, `${key} must be a date.`);
        result[key] = value;
        break;
      case "color":
        if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) fail(400, `${key} must be a colour like #1d4ed8.`);
        result[key] = value;
        break;
      case "email":
        if (typeof value !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) fail(400, `${key} must be an email address.`);
        result[key] = (value as string).trim().toLowerCase();
        break;
      case "image": {
        const file = value as any;
        if (typeof file?.contentBase64 !== "string") fail(400, `${key} must be an image file.`);
        const content = Buffer.from(file.contentBase64, "base64");
        if (content.length === 0 || content.length > MAX_IMAGE_BYTES) fail(400, `${key} must be an image of 512 KB or less.`);
        const mimeType = detectMimeType(content);
        if (mimeType !== "image/png" && mimeType !== "image/jpeg") fail(400, `${key} must be a PNG or JPG image.`);
        result[key] = { fileName: String(file.fileName || key).slice(0, 200), mimeType, contentBase64: file.contentBase64 };
        break;
      }
      default: {
        if (typeof value !== "string") fail(400, `${key} must be text.`);
        const max = field.max ?? (field.type === "textarea" ? 1000 : 200);
        if ((value as string).length > max) fail(400, `${key} must be ${max} characters or fewer.`);
        result[key] = (value as string).trim();
      }
    }
  }
  return result;
};

export type AreaState = { key: string; state: "READY" | "PARTLY" | "EMPTY" | "ATTENTION"; detail: string; inUse: boolean };

const day = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

// The session marked as current in Academic Setup is the calendar every other module works with.
const calendarState = async (tenantId: string): Promise<Omit<AreaState, "key">> => {
  const { rows } = await postgresService.query(
    `SELECT name, starts_on::text AS starts, ends_on::text AS ends, ends_on < (NOW() AT TIME ZONE 'Asia/Dhaka')::date AS over
     FROM acad_sessions WHERE institution_id = $1 AND is_current`, [tenantId]);
  const session = rows[0];
  if (!session) return { state: "EMPTY", detail: "No session is marked as the current one.", inUse: true };
  const text = `The current session is ${session.name}, ${day(session.starts)} to ${day(session.ends)}.`;
  return session.over ? { state: "ATTENTION", detail: `${text} It is over.`, inUse: true } : { state: "READY", detail: text, inUse: true };
};

export const paymentState = async (tenantId: string): Promise<Omit<AreaState, "key">> => {
  const { rows } = await postgresService.query(
    "SELECT environment, enabled, last_test_ok FROM hostel_gateway_config WHERE institution_id = $1 AND provider = 'bKash' AND credentials_encrypted <> ''", [tenantId]);
  const bkash = rows[0];
  if (!bkash) return { state: "EMPTY", detail: "bKash is not set up, so nobody can pay online.", inUse: true };
  if (!bkash.enabled) return { state: "PARTLY", detail: "bKash details are saved, but online payment is switched off.", inUse: true };
  if (bkash.last_test_ok === false) return { state: "ATTENTION", detail: "bKash is switched on, but the last connection check failed.", inUse: true };
  if (bkash.environment === "sandbox") return { state: "PARTLY", detail: "bKash is switched on in test mode (sandbox). No real money moves.", inUse: true };
  return bkash.last_test_ok ? { state: "READY", detail: "bKash is switched on, and the last connection check passed.", inUse: true }
    : { state: "PARTLY", detail: "bKash is switched on, but the connection has not been checked.", inUse: true };
};

const backupState = async (): Promise<Omit<AreaState, "key">> => {
  const { enabled, lastGoodAt, inTrouble } = await backupService.state(false);
  if (!enabled) return { state: "EMPTY", detail: "Daily backups are switched off on the server.", inUse: true };
  if (inTrouble) return { state: "ATTENTION", detail: "The daily backup has a problem. The people who run the platform are told.", inUse: true };
  return lastGoodAt ? { state: "READY", detail: "The whole database is backed up every day.", inUse: true } : { state: "PARTLY", detail: "The first backup has not been made yet.", inUse: true };
};

// What the institution registered with stands in for a profile it has not saved.
const registeredProfile = async (tenantId: string) => {
  const { rows } = await postgresService.query("SELECT name, contact_email, contact_phone, address FROM erp_tenants WHERE id = $1", [tenantId]);
  const found = { institutionName: rows[0]?.name, institutionEmail: rows[0]?.contact_email, phone: rows[0]?.contact_phone, address: rows[0]?.address };
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value));
};

const sectionOf = (name: string) => {
  if (SECRET_SECTIONS[name]) fail(409, SECRET_SECTIONS[name]);
  const section = SECTIONS[name];
  if (!section) fail(404, "Unknown settings page.");
  return section;
};

export const settingsService = {
  // The real state of every area on the Settings front page.
  async overview(tenantId: string): Promise<{ areas: AreaState[]; maintenance: boolean }> {
    const [{ rows }, registered, calendar, payment, backup] = await Promise.all([
      // The names of the filled fields only; logos are large.
      postgresService.query(
        `SELECT section, data->'maintenanceMode' = 'true' AS maintenance, ARRAY(SELECT key FROM jsonb_each(data) WHERE value NOT IN ('null', '""')) AS filled
         FROM erp_settings WHERE tenant_id = $1 AND section = ANY($2)`, [tenantId, Object.keys(SECTIONS)]),
      registeredProfile(tenantId), calendarState(tenantId), paymentState(tenantId), backupState(),
    ]);
    const maintenance = rows.some((row: any) => row.section === "general" && row.maintenance);
    const areas: AreaState[] = Object.entries(SECTIONS).map(([key, section]) => {
      const filled = new Set<string>([...(rows.find((row: any) => row.section === key)?.filled || []), ...(key === "institution" ? Object.keys(registered) : [])]);
      const fields = Object.entries(section.fields).filter(([, field]) => field.type !== "bool").map(([name]) => name);
      const count = fields.filter((name) => filled.has(name)).length;
      const state = count === 0 ? "EMPTY" : count < fields.length ? "PARTLY" : "READY";
      const detail = count === 0 ? "Nothing is saved yet." : `${count} of ${fields.length} filled in.`;
      return key === "general" && maintenance ? { key, state: "ATTENTION", detail: "Maintenance mode is on: only admins can use CERIMS.", inUse: true } : { key, state, detail, inUse: key === "general" };
    });
    const email = isSmtpConfigured();
    const sms = isSmsConfigured();
    areas.push(
      { key: "calendar", ...calendar },
      { key: "smtp", state: email ? "READY" : "EMPTY", detail: email ? "The server has an email account to send from." : "The server has no email account, so no email is sent.", inUse: true },
      { key: "sms", state: sms ? "READY" : "EMPTY", detail: sms ? "The server has an SMS provider." : "The server has no SMS provider, so no SMS is sent.", inUse: true },
      { key: "payment", ...payment }, { key: "backup", ...backup });
    return { areas, maintenance };
  },

  async get(tenantId: string, name: string) {
    if (SECRET_SECTIONS[name]) return { section: name, data: {}, notes: [SECRET_SECTIONS[name]], managedElsewhere: true, updatedAt: null };
    const section = sectionOf(name);
    const { rows } = await postgresService.query("SELECT data, updated_by, updated_at FROM erp_settings WHERE tenant_id = $1 AND section = $2", [tenantId, name]);
    const data = name === "institution" ? { ...(await registeredProfile(tenantId)), ...rows[0]?.data } : rows[0]?.data || {};
    return { section: name, data, notes: section.notes, managedElsewhere: false, updatedBy: rows[0]?.updated_by || null, updatedAt: rows[0]?.updated_at || null };
  },

  // Saves only the fields sent; others on the page keep their stored value.
  async save(actor: Actor, name: string, input: any) {
    const section = sectionOf(name);
    const values = clean(section, input);
    await postgresService.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO erp_settings (tenant_id, section, data, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, section) DO UPDATE SET data = erp_settings.data || EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [actor.institutionId, name, JSON.stringify(values), actor.email]
      );
      await audit(tx, actor, "Updated", "Settings", name, `Saved ${name} settings: ${Object.keys(values).join(", ")}.`);
    });
    return this.get(actor.institutionId, name);
  },
};
