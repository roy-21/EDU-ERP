import { createHash, randomInt } from "node:crypto";
import { postgresService } from "../../database/postgres";
import { fail, inTx, text } from "../academics/academics.common";
import { isDeliverableEmail, isSmsConfigured, postSms } from "../applications/applications-notify.service";
import { newId, toIso } from "../hostel/hostel.common";
import { isSmtpConfigured, renderEmailHtml, sendSmtpMail } from "../hostel/hostel-email.service";
import { decryptSecret, encryptSecret } from "../hostel/hostel-secrets";
import { Actor, audit } from "../identity/identity.service";
import { notificationService } from "./notifications.service";
import { isPushAddress, newPushKeys, PushKeys, sendPush } from "./web-push";

// The ways a message can leave: the bell in the app, email and SMS (set up on the server), and for
// each institution its own Telegram bot, WhatsApp Business number and browser push key.

export const CHANNELS = ["APP", "EMAIL", "SMS", "PUSH", "TELEGRAM", "WHATSAPP"] as const;
export type Channel = (typeof CHANNELS)[number];
export type Person = { userId: string | null; name: string; email: string; phone: string };
export type Outgoing = { id: string; title: string; body: string; link: string; brand: string };
// An error that trying again would not mend.
export class FinalError extends Error {}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const appUrl = () => (process.env.APP_PUBLIC_URL || "").replace(/\/$/, "");
export const phoneOf = (raw: string) => {
  const digits = String(raw || "").replace(/[^\d+]/g, "");
  return /^\+?\d{10,15}$/.test(digits) ? digits : "";
};
// WhatsApp wants the number with its country code; a number such as 017… is from Bangladesh.
const abroad = (phone: string) => phone.replace(/^\+/, "").replace(/^0(?=1\d{9}$)/, "880");

const load = async (institutionId: string, channel: string) => (await postgresService.query("SELECT * FROM ntf_channels WHERE institution_id = $1 AND channel = $2", [institutionId, channel])).rows[0];
const store = (institutionId: string, channel: string, settings: object, secret: string) => postgresService.query(
  `INSERT INTO ntf_channels (institution_id, channel, settings, secret) VALUES ($1, $2, $3, $4)
   ON CONFLICT (institution_id, channel) DO UPDATE SET settings = EXCLUDED.settings, secret = EXCLUDED.secret, updated_at = NOW()`, [institutionId, channel, JSON.stringify(settings), encryptSecret(secret)]);

const telegram = async (token: string, method: string, body: object) => {
  let res: Response;
  try {
    res = await fetch(`${process.env.TELEGRAM_API_URL || "https://api.telegram.org"}/bot${token}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(15_000) });
  } catch { throw new Error("Telegram could not be reached."); }
  const json: any = await res.json().catch(() => ({}));
  if (json.ok) return json.result;
  const reason = `Telegram answered: ${String(json.description || `HTTP ${res.status}`).slice(0, 200)}`;
  throw res.status === 429 || res.status >= 500 ? new Error(reason) : new FinalError(reason);
};

// The push key of an institution is made the first time it is needed.
const pushKeys = async (institutionId: string): Promise<PushKeys> => {
  const row = await load(institutionId, "PUSH");
  if (row) { try { return { publicKey: row.settings.publicKey, privateJwk: JSON.parse(decryptSecret(row.secret)) }; } catch { /* the server's secret changed: make a new key */ } }
  const keys = newPushKeys();
  await store(institutionId, "PUSH", { publicKey: keys.publicKey }, JSON.stringify(keys.privateJwk));
  if (row) await postgresService.query("DELETE FROM ntf_links WHERE institution_id = $1 AND channel = 'PUSH'", [institutionId]);
  return keys;
};

// Sends one message one way. Throws when it did not go; a FinalError is not tried again.
export const deliver = async (institutionId: string, channel: Channel, address: string, person: { userId: string | null }, message: Outgoing): Promise<void> => {
  const path = message.link || "", link = path && appUrl() ? `${appUrl()}${path}` : "";
  if (channel === "APP") {
    await notificationService.send([{ institutionId, userId: person.userId as string, kind: "SCHOOL_MESSAGE", title: message.title, body: message.body, link: path || null, refKey: `message:${message.id}` }]);
  } else if (channel === "EMAIL") {
    if (!isSmtpConfigured()) throw new FinalError("Email is not set up on the server.");
    await sendSmtpMail({ brand: message.brand, to: address, subject: message.title, text: `${message.body}${link ? `\n\n${link}` : ""}`, html: renderEmailHtml({ brand: message.brand, title: message.title, body: message.body, rows: [], actionUrl: link || undefined, actionLabel: "Open" }) });
  } else if (channel === "SMS") {
    await postSms(address, `${message.title}: ${message.body}${link ? ` ${link}` : ""}`, message.id);
  } else if (channel === "PUSH") {
    const { rows: [row] } = await postgresService.query("SELECT * FROM ntf_links WHERE institution_id = $1 AND channel = 'PUSH' AND address = $2", [institutionId, address]);
    if (!row) throw new FinalError("This browser no longer takes messages.");
    if ((await sendPush({ endpoint: row.address, ...row.keys }, await pushKeys(institutionId), { title: message.title, body: message.body, url: path || "/" })) === "GONE") {
      await postgresService.query("DELETE FROM ntf_links WHERE id = $1", [row.id]);
      throw new FinalError("This browser no longer takes messages.");
    }
  } else if (channel === "TELEGRAM") {
    const row = await load(institutionId, "TELEGRAM");
    if (!row) throw new FinalError("Telegram is not set up.");
    await telegram(decryptSecret(row.secret), "sendMessage", { chat_id: address, text: `${message.title}\n\n${message.body}${link ? `\n\n${link}` : ""}`.slice(0, 4000) });
  } else {
    const row = await load(institutionId, "WHATSAPP");
    if (!row) throw new FinalError("WhatsApp is not set up.");
    // A business may start a conversation only with a template Meta has approved, with the title and the text as its two parts.
    const flat = (value: string, most: number) => ({ type: "text", text: value.replace(/\s+/g, " ").trim().slice(0, most) || "-" });
    let res: Response;
    try {
      res = await fetch(`${process.env.WHATSAPP_API_URL || "https://graph.facebook.com/v21.0"}/${row.settings.phoneNumberId}/messages`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { "Content-Type": "application/json", Authorization: `Bearer ${decryptSecret(row.secret)}` },
        body: JSON.stringify({ messaging_product: "whatsapp", to: abroad(address), type: "template", template: { name: row.settings.template, language: { code: row.settings.language }, components: [{ type: "body", parameters: [flat(message.title, 200), flat(`${message.body} ${link}`, 900)] }] } }),
      });
    } catch { throw new Error("WhatsApp could not be reached."); }
    if (!res.ok) {
      const reason = `WhatsApp answered: ${String(((await res.json().catch(() => ({}))) as any)?.error?.message || `HTTP ${res.status}`).slice(0, 200)}`;
      throw res.status === 429 || res.status >= 500 ? new Error(reason) : new FinalError(reason);
    }
  }
};

// Where each person can be reached this way; none gives a reason instead.
export const addressesFor = async (institutionId: string, channel: Channel, people: Person[]): Promise<{ person: Person; address: string; problem: string }[]> => {
  if (channel === "PUSH" || channel === "TELEGRAM") {
    const { rows } = await postgresService.query("SELECT user_id, address FROM ntf_links WHERE institution_id = $1 AND channel = $2 AND user_id = ANY($3)", [institutionId, channel, people.map((person) => person.userId).filter(Boolean)]);
    return people.flatMap((person) => {
      const mine = rows.filter((row: any) => row.user_id === person.userId);
      return mine.length ? mine.map((row: any) => ({ person, address: row.address, problem: "" })) : [{ person, address: "", problem: channel === "PUSH" ? "Has not switched on messages in a browser." : "Has not connected Telegram." }];
    });
  }
  return people.map((person) => {
    if (channel === "APP") return { person, address: person.userId || "", problem: person.userId ? "" : "Has no account." };
    if (channel === "EMAIL") return isDeliverableEmail(person.email) ? { person, address: person.email, problem: "" } : { person, address: "", problem: "Has no email address that can receive mail." };
    const phone = phoneOf(person.phone);
    return { person, address: phone, problem: phone ? "" : "Has no phone number." };
  });
};

export const isReady = async (institutionId: string, channel: Channel): Promise<boolean> =>
  channel === "APP" || channel === "PUSH" ? true : channel === "EMAIL" ? isSmtpConfigured() : channel === "SMS" ? isSmsConfigured() : Boolean(await load(institutionId, channel));

export const channelsService = {
  async list(institutionId: string) {
    const { rows: links } = await postgresService.query("SELECT channel, COUNT(DISTINCT user_id)::int AS n FROM ntf_links WHERE institution_id = $1 GROUP BY channel", [institutionId]);
    const { rows: counts } = await postgresService.query("SELECT d.channel, d.status, COUNT(*)::int AS n FROM ntf_deliveries d WHERE d.institution_id = $1 AND d.created_at > NOW() - INTERVAL '30 days' GROUP BY 1, 2", [institutionId]);
    return Promise.all(CHANNELS.map(async (channel) => {
      const row = ["TELEGRAM", "WHATSAPP"].includes(channel) ? await load(institutionId, channel) : null;
      const count = (status: string) => counts.find((item: any) => item.channel === channel && item.status === status)?.n || 0;
      return { channel, isReady: await isReady(institutionId, channel), settings: row?.settings || null, connected: links.find((item: any) => item.channel === channel)?.n || 0, sent: count("SENT"), failed: count("FAILED"), skipped: count("SKIPPED"), waiting: count("PENDING") + count("SENDING") };
    }));
  },

  async save(actor: Actor, channel: string, body: any) {
    if (channel === "TELEGRAM") {
      const token = text(body?.token, "Bot token", 100, true);
      if (!/^\d{5,15}:[\w-]{30,60}$/.test(token)) fail(400, "A bot token looks like 123456789:AA… Copy it from BotFather.");
      let bot: any;
      try { bot = await telegram(token, "getMe", {}); } catch (err: any) { fail(400, err.message); }
      const old = await load(actor.institutionId, channel);
      await store(actor.institutionId, channel, { botName: bot.username, offset: old?.settings.botName === bot.username ? old.settings.offset || 0 : 0 }, token);
      // People talk to a bot, so another bot cannot reach them.
      if (old && old.settings.botName !== bot.username) await postgresService.query("DELETE FROM ntf_links WHERE institution_id = $1 AND channel = 'TELEGRAM'", [actor.institutionId]);
    } else if (channel === "WHATSAPP") {
      const phoneNumberId = text(body?.phoneNumberId, "Phone number ID", 30, true), template = text(body?.template, "Template name", 100, true), language = text(body?.language, "Template language", 10, true);
      if (!/^\d{6,30}$/.test(phoneNumberId)) fail(400, "The phone number ID is a long number from Meta, not the phone number itself.");
      if (!/^[a-z0-9_]+$/.test(template)) fail(400, "A template name has only small letters, digits and _.");
      if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(language)) fail(400, "Write the language as en, en_US or bn.");
      const old = await load(actor.institutionId, channel), token = text(body?.token, "Access token", 600);
      if (!token && !old) fail(400, "Access token is required.");
      await store(actor.institutionId, channel, { phoneNumberId, template, language }, token || decryptSecret(old.secret));
    } else fail(400, "This channel is set up on the server.");
    await audit(postgresService, actor, "notify.channel", "notify", channel, `Set up ${channel === "TELEGRAM" ? "Telegram" : "WhatsApp"} for messages.`);
    return this.list(actor.institutionId);
  },
  async remove(actor: Actor, channel: string) {
    if (!["TELEGRAM", "WHATSAPP"].includes(channel)) fail(400, "This channel is set up on the server.");
    await postgresService.query("DELETE FROM ntf_channels WHERE institution_id = $1 AND channel = $2", [actor.institutionId, channel]);
    await audit(postgresService, actor, "notify.channel", "notify", channel, `Took away ${channel === "TELEGRAM" ? "Telegram" : "WhatsApp"}.`);
    return this.list(actor.institutionId);
  },

  // ---- What one person has switched on for themselves -----------------------------------
  async mine(institutionId: string, userId: string) {
    const { rows } = await postgresService.query("SELECT id, channel, label, created_at FROM ntf_links WHERE institution_id = $1 AND user_id = $2 ORDER BY created_at", [institutionId, userId]);
    const bot = await load(institutionId, "TELEGRAM");
    return { pushKey: (await pushKeys(institutionId)).publicKey, telegramBot: bot?.settings.botName || null, links: rows.map((row: any) => ({ id: row.id, channel: row.channel, label: row.label, since: toIso(row.created_at) })) };
  },
  async addBrowser(institutionId: string, userId: string, body: any) {
    const endpoint = text(body?.endpoint, "Browser address", 1000, true), p256dh = text(body?.keys?.p256dh, "Browser key", 120, true), auth = text(body?.keys?.auth, "Browser key", 60, true);
    if (!isPushAddress(endpoint) || Buffer.from(p256dh, "base64url").length !== 65 || Buffer.from(auth, "base64url").length !== 16) fail(400, "This browser's address for messages is not known.");
    await postgresService.query(
      `INSERT INTO ntf_links (id, institution_id, user_id, channel, address, keys, label) VALUES ($1, $2, $3, 'PUSH', $4, $5, $6)
       ON CONFLICT (channel, address) DO UPDATE SET institution_id = EXCLUDED.institution_id, user_id = EXCLUDED.user_id, keys = EXCLUDED.keys, label = EXCLUDED.label`,
      [newId(), institutionId, userId, endpoint, JSON.stringify({ p256dh, auth }), text(body?.label, "Browser", 100) || "Browser"]);
    return this.mine(institutionId, userId);
  },
  async removeLink(institutionId: string, userId: string, id: string) {
    await postgresService.query("DELETE FROM ntf_links WHERE id = $1 AND user_id = $2", [id, userId]);
    return this.mine(institutionId, userId);
  },
  // The person sends this code to the bot; checking reads what the bot received.
  async telegramCode(institutionId: string, userId: string) {
    const bot = await load(institutionId, "TELEGRAM");
    if (!bot) return fail(409, "Your institution has not set up Telegram.");
    const code = Array.from({ length: 12 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[randomInt(32)]).join("");
    await postgresService.query("INSERT INTO ntf_codes (user_id, institution_id, code_hash, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '30 minutes') ON CONFLICT (user_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at", [userId, institutionId, hash(code)]);
    return { bot: bot.settings.botName, code, url: `https://t.me/${bot.settings.botName}?start=${code}` };
  },
  async telegramCheck(institutionId: string, userId: string) {
    await inTx(async (tx) => {
      const { rows: [bot] } = await tx.query("SELECT * FROM ntf_channels WHERE institution_id = $1 AND channel = 'TELEGRAM' FOR UPDATE", [institutionId]);
      if (!bot) return fail(409, "Your institution has not set up Telegram.");
      let updates: any[];
      try { updates = await telegram(decryptSecret(bot.secret), "getUpdates", { offset: bot.settings.offset || 0, limit: 100, timeout: 0, allowed_updates: ["message"] }); } catch (err: any) { return fail(502, err.message); }
      for (const update of updates) {
        const code = /^\/start\s+([A-Z2-9]{12})$/.exec(String(update.message?.text || "").trim())?.[1], chat = update.message?.chat;
        if (!code || chat?.type !== "private") continue;
        const { rows: [found] } = await tx.query("DELETE FROM ntf_codes WHERE institution_id = $1 AND code_hash = $2 AND expires_at > NOW() RETURNING user_id", [institutionId, hash(code)]);
        if (!found) continue;
        await tx.query(
          `INSERT INTO ntf_links (id, institution_id, user_id, channel, address, label) VALUES ($1, $2, $3, 'TELEGRAM', $4, $5)
           ON CONFLICT (channel, address) DO UPDATE SET institution_id = EXCLUDED.institution_id, user_id = EXCLUDED.user_id, label = EXCLUDED.label`,
          [newId(), institutionId, found.user_id, String(chat.id), String(chat.username ? `@${chat.username}` : chat.first_name || "Telegram").slice(0, 100)]);
      }
      if (updates.length) await tx.query("UPDATE ntf_channels SET settings = settings || $2 WHERE institution_id = $1 AND channel = 'TELEGRAM'", [institutionId, JSON.stringify({ offset: updates.at(-1).update_id + 1 })]);
    });
    return this.mine(institutionId, userId);
  },
};
