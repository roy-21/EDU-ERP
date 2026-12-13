import { postgresService } from "../../database/postgres";
import { isSmsConfigured } from "../applications/applications-notify.service";
import { backupService } from "../backup/backup.service";
import { HostelError } from "../hostel/hostel.common";
import { detectMimeType } from "../hostel/hostel-documents.repository";
import { isSmtpConfigured } from "../hostel/hostel-email.service";
import { Actor, audit } from "../identity/identity.service";
import { notificationService } from "../notifications/notifications.service";

const fail = (status: number, message: string): never => {
  throw new HostelError(status, message);
};

type FieldType = "text" | "email" | "textarea" | "bool" | "number" | "date" | "color" | "image" | "choice";
type Section = { fields: Record<string, { type: FieldType; max?: number; min?: number; choices?: string[] }>; notes: string[] };

const MAX_IMAGE_BYTES = 512 * 1024;

// Every settings page and the fields it may store. Anything else sent is refused.
export const SECTIONS: Record<string, Section> = {
  general: {
    fields: { supportEmail: { type: "email" }, supportPhone: { type: "text", max: 30 }, maintenanceMode: { type: "bool" } },
    notes: ["The support contact is shown at the foot of the portal and on the sign-in page of people who used it before.", "While maintenance mode is on, only admins can use CERIMS."],
  },
  // The name and contact are the institution's own record, so every paper, email and public page follows them.
  institution: {
    fields: { institutionName: { type: "text", max: 255 }, shortName: { type: "text", max: 50 }, institutionEmail: { type: "email" }, phone: { type: "text", max: 30 }, address: { type: "textarea", max: 500 }, website: { type: "text" } },
    notes: ["Used on printed papers, certificates, ID cards, emails and public pages. Papers printed before keep the old name.", "The people who run CERIMS are told when the name changes."],
  },
  timezone: {
    fields: { dateFormat: { type: "choice", choices: ["D MMM YYYY", "DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"] }, timeFormat: { type: "choice", choices: ["12", "24"] } },
    notes: ["How dates and times are written on the screen, for everyone in your institution.", "CERIMS works in Bangladesh time (GMT+6): class days, deadlines and daily jobs all follow it."],
  },
  language: {
    fields: { defaultLanguage: { type: "choice", choices: ["en", "bn"] }, allowLanguageSwitch: { type: "bool" } },
    notes: ["What CERIMS itself writes is shown in the chosen language: sign-in, the portal and the office pages. Each person can choose their own in the portal and under My Account.", "Names, notices and anything people typed stay as they were written."],
  },
  theme: {
    fields: { defaultTheme: { type: "choice", choices: ["light", "dark", "system"] }, allowThemeSwitch: { type: "bool" } },
    notes: ["“As the device” follows the phone or computer of each person. Printed papers are always light."],
  },
  branding: {
    fields: { brandName: { type: "text", max: 40 }, tagline: { type: "text", max: 80 }, primaryColor: { type: "color" }, secondaryColor: { type: "color" } },
    notes: ["The name and line at the top of the menu, the portal and the sign-in page, and the colours of buttons, links and the menu."],
  },
  logo: { fields: { logo: { type: "image" }, darkLogo: { type: "image" }, favicon: { type: "image" } }, notes: ["PNG or JPG, up to 512 KB each.", "The logo is also printed on certificates, ID cards and other papers."] },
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
      case "choice":
        if (!field.choices!.includes(value as string)) fail(400, `${key} must be one of: ${field.choices!.join(", ")}.`);
        result[key] = value;
        break;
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

export type AreaState = { key: string; state: "READY" | "PARTLY" | "EMPTY" | "ATTENTION"; detail: string };

const day = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));

// The session marked as current in Academic Setup is the calendar every other module works with.
const calendarState = async (tenantId: string): Promise<Omit<AreaState, "key">> => {
  const { rows } = await postgresService.query(
    `SELECT name, starts_on::text AS starts, ends_on::text AS ends, ends_on < (NOW() AT TIME ZONE 'Asia/Dhaka')::date AS over
     FROM acad_sessions WHERE institution_id = $1 AND is_current`, [tenantId]);
  const session = rows[0];
  if (!session) return { state: "EMPTY", detail: "No session is marked as the current one." };
  const text = `The current session is ${session.name}, ${day(session.starts)} to ${day(session.ends)}.`;
  return session.over ? { state: "ATTENTION", detail: `${text} It is over.` } : { state: "READY", detail: text };
};

export const paymentState = async (tenantId: string): Promise<Omit<AreaState, "key">> => {
  const { rows } = await postgresService.query(
    "SELECT environment, enabled, last_test_ok FROM hostel_gateway_config WHERE institution_id = $1 AND provider = 'bKash' AND credentials_encrypted <> ''", [tenantId]);
  const bkash = rows[0];
  if (!bkash) return { state: "EMPTY", detail: "bKash is not set up, so nobody can pay online." };
  if (!bkash.enabled) return { state: "PARTLY", detail: "bKash details are saved, but online payment is switched off." };
  if (bkash.last_test_ok === false) return { state: "ATTENTION", detail: "bKash is switched on, but the last connection check failed." };
  if (bkash.environment === "sandbox") return { state: "PARTLY", detail: "bKash is switched on in test mode (sandbox). No real money moves." };
  return bkash.last_test_ok ? { state: "READY", detail: "bKash is switched on, and the last connection check passed." }
    : { state: "PARTLY", detail: "bKash is switched on, but the connection has not been checked." };
};

const backupState = async (): Promise<Omit<AreaState, "key">> => {
  const { enabled, lastGoodAt, inTrouble } = await backupService.state(false);
  if (!enabled) return { state: "EMPTY", detail: "Daily backups are switched off on the server." };
  if (inTrouble) return { state: "ATTENTION", detail: "The daily backup has a problem. The people who run the platform are told." };
  return lastGoodAt ? { state: "READY", detail: "The whole database is backed up every day." } : { state: "PARTLY", detail: "The first backup has not been made yet." };
};

// ---- How CERIMS looks for an institution ----

const bright = (colour: string) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const againstWhite = (colour: string) => 1.05 / (bright(colour) + 0.05);

// White words stand on both colours, and the main colour is also the colour of links on white.
const checkColours = (values: Record<string, unknown>) => {
  if (values.primaryColor && againstWhite(values.primaryColor as string) < 4.5) fail(400, "The main colour is too light: white words on it would be hard to read. Choose a darker one.");
  if (values.secondaryColor && againstWhite(values.secondaryColor as string) < 7) fail(400, "The menu colour is too light: the words of the menu would be hard to read. Choose a darker one.");
};

const IMAGES = ["logo", "darkLogo", "favicon"];
const LOOK = ["general", "institution", "timezone", "language", "theme", "branding"];

// The institution's own record, in the words of the settings page.
const PROFILE_COLUMNS: Record<string, string> = { institutionName: "name", institutionEmail: "contact_email", phone: "contact_phone", address: "address" };
const registeredProfile = async (tenantId: string) => {
  const { rows } = await postgresService.query("SELECT name, contact_email, contact_phone, address FROM erp_tenants WHERE id = $1", [tenantId]);
  const found = { institutionName: rows[0]?.name, institutionEmail: rows[0]?.contact_email, phone: rows[0]?.contact_phone, address: rows[0]?.address };
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value));
};

// The platform approved the institution under its first name, so its people hear about a new one.
const tellPlatform = async (actor: Actor, { from, to }: { from: string; to: string }) => {
  if (actor.institutionId.startsWith("test-")) return;
  const { rows } = await postgresService.query("SELECT id, institution_id FROM erp_users WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE' AND id <> $1", [actor.userId]);
  await notificationService.send(rows.map((person: any) => ({
    institutionId: person.institution_id, userId: person.id, kind: "SYSTEM", link: "/admin/platform", refKey: `renamed:${actor.institutionId}`,
    title: "An institution changed its name", body: `${from} is now called ${to}.`,
  })));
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
    const saved = new Set(rows.map((row: any) => row.section));
    const areas: AreaState[] = Object.entries(SECTIONS).map(([key, section]) => {
      const filled = new Set<string>([...(rows.find((row: any) => row.section === key)?.filled || []), ...(key === "institution" ? Object.keys(registered) : [])]);
      const fields = Object.entries(section.fields).filter(([, field]) => field.type !== "bool").map(([name]) => name);
      const count = fields.filter((name) => filled.has(name)).length;
      const state = count === 0 ? "EMPTY" : count < fields.length ? "PARTLY" : "READY";
      const detail = count === 0 ? "Nothing is saved yet." : `${count} of ${fields.length} filled in.`;
      if (key === "general" && maintenance) return { key, state: "ATTENTION", detail: "Maintenance mode is on: only admins can use CERIMS." };
      // These work from the first day, with a usual choice until another is saved.
      if (["timezone", "language", "theme"].includes(key)) return { key, state: "READY", detail: saved.has(key) ? "Your own choice is in use." : "The usual choice is in use." };
      return { key, state, detail };
    });
    const email = isSmtpConfigured();
    const sms = isSmsConfigured();
    areas.push(
      { key: "calendar", ...calendar },
      { key: "smtp", state: email ? "READY" : "EMPTY", detail: email ? "The server has an email account to send from." : "The server has no email account, so no email is sent." },
      { key: "sms", state: sms ? "READY" : "EMPTY", detail: sms ? "The server has an SMS provider." : "The server has no SMS provider, so no SMS is sent." },
      { key: "payment", ...payment }, { key: "backup", ...backup });
    return { areas, maintenance };
  },

  // Everything the screens need to look and read as the institution chose.
  async look(tenantId: string) {
    const [{ rows }, { rows: pictures }, profile] = await Promise.all([
      postgresService.query("SELECT section, data FROM erp_settings WHERE tenant_id = $1 AND section = ANY($2)", [tenantId, LOOK]),
      postgresService.query(
        `SELECT key, EXTRACT(EPOCH FROM s.updated_at)::bigint AS at FROM erp_settings s, jsonb_each(s.data) WHERE s.tenant_id = $1 AND s.section = 'logo' AND jsonb_typeof(value) = 'object'`, [tenantId]),
      registeredProfile(tenantId),
    ]);
    const of = (section: string) => rows.find((row: any) => row.section === section)?.data || {};
    const picture = (key: string) => { const found = pictures.find((row: any) => row.key === key); return found ? `/public/look/${encodeURIComponent(tenantId)}/${key}?v=${found.at}` : null; };
    const { maintenanceMode: _, ...support } = of("general");
    const branding = of("branding"), time = of("timezone"), language = of("language"), theme = of("theme"), institution = of("institution");
    return {
      institutionId: tenantId, ...profile, shortName: institution.shortName || "", website: institution.website || "",
      supportEmail: support.supportEmail || "", supportPhone: support.supportPhone || "",
      brandName: branding.brandName || "", tagline: branding.tagline || "", primaryColor: branding.primaryColor || null, secondaryColor: branding.secondaryColor || null,
      logo: picture("logo"), darkLogo: picture("darkLogo"), favicon: picture("favicon"),
      theme: theme.defaultTheme || "light", allowTheme: theme.allowThemeSwitch !== false,
      language: language.defaultLanguage || "en", allowLanguage: language.allowLanguageSwitch !== false,
      dateFormat: time.dateFormat || "D MMM YYYY", timeFormat: time.timeFormat || "24",
    };
  },

  // A logo is shown to anyone, for example before signing in.
  async picture(tenantId: string, name: string) {
    const { rows: [row] } = IMAGES.includes(name) ? await postgresService.query("SELECT data->$2 AS picture FROM erp_settings WHERE tenant_id = $1 AND section = 'logo'", [tenantId, name]) : { rows: [] as any[] };
    if (!row?.picture?.contentBase64) return fail(404, "There is no such picture.");
    return { type: row.picture.mimeType as string, content: Buffer.from(row.picture.contentBase64, "base64") };
  },

  async get(tenantId: string, name: string) {
    if (SECRET_SECTIONS[name]) return { section: name, data: {}, notes: [SECRET_SECTIONS[name]], managedElsewhere: true, updatedAt: null };
    const section = sectionOf(name);
    const { rows } = await postgresService.query("SELECT data, updated_by, updated_at FROM erp_settings WHERE tenant_id = $1 AND section = $2", [tenantId, name]);
    const data = name === "institution" ? { ...rows[0]?.data, ...(await registeredProfile(tenantId)) } : rows[0]?.data || {};
    return { section: name, data, notes: section.notes, managedElsewhere: false, updatedBy: rows[0]?.updated_by || null, updatedAt: rows[0]?.updated_at || null };
  },

  // Saves only the fields sent; others on the page keep their stored value.
  async save(actor: Actor, name: string, input: any) {
    const section = sectionOf(name);
    const values = clean(section, input);
    checkColours(values);
    if (name === "institution" && "institutionName" in values && !values.institutionName) fail(400, "The institution needs a name.");
    let renamed: { from: string; to: string } | null = null;
    await postgresService.transaction(async (tx) => {
      if (name === "institution") {
        const { rows: [tenant] } = await tx.query("SELECT name FROM erp_tenants WHERE id = $1 FOR UPDATE", [actor.institutionId]);
        const own = Object.keys(PROFILE_COLUMNS).filter((key) => key in values);
        if (own.length) {
          await tx.query(`UPDATE erp_tenants SET ${own.map((key, index) => `${PROFILE_COLUMNS[key]} = $${index + 2}`).join(", ")}, updated_at = NOW() WHERE id = $1`, [actor.institutionId, ...own.map((key) => values[key] ?? "")]);
        }
        if (values.institutionName && values.institutionName !== tenant.name) renamed = { from: tenant.name, to: values.institutionName as string };
        for (const key of own) delete values[key];
      }
      await tx.query(
        `INSERT INTO erp_settings (tenant_id, section, data, updated_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (tenant_id, section) DO UPDATE SET data = erp_settings.data || EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [actor.institutionId, name, JSON.stringify(values), actor.email]
      );
      await audit(tx, actor, "Updated", "Settings", name, renamed ? `Renamed the institution from ${(renamed as { from: string }).from} to ${(renamed as { to: string }).to}.` : `Saved ${name} settings: ${Object.keys(clean(section, input)).join(", ")}.`);
    });
    if (renamed) await tellPlatform(actor, renamed);
    return this.get(actor.institutionId, name);
  },
};
