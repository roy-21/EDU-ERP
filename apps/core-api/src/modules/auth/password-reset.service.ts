import { createHash, randomBytes } from "node:crypto";
import { postgresService } from "../../database/postgres";
import { isDeliverableEmail } from "../applications/applications-notify.service";
import { fail } from "../academics/academics.common";
import { isSmtpConfigured, renderEmailHtml, sendSmtpMail } from "../hostel/hostel-email.service";
import { appUrl } from "../hostel/hostel-payment-links";
import { recordError } from "../monitoring/recorder";
import { audit, checkNewPassword, Delivery, hashPassword, recordEmail } from "../identity/identity.service";

// "Forgot password?": a link to the person's own inbox, good once and for half an hour. The page
// never learns whether an account exists, so the answer is the same for everyone.

const MINUTES = 30;
const LINKS_PER_HOUR = 3;
// From one address. A whole school may share one, so this only stops a flood; each account has its own limit.
const ASKS_PER_WINDOW = 60;
const WINDOW_MS = 15 * 60_000;

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");

const asks = new Map<string, { count: number; until: number }>();
const stopTooMany = (ip: string) => {
  const now = Date.now();
  if (asks.size > 10_000) asks.forEach((entry, key) => entry.until <= now && asks.delete(key));
  const entry = asks.get(ip);
  if (!entry || entry.until <= now) asks.set(ip, { count: 1, until: now + WINDOW_MS });
  else if (++entry.count > ASKS_PER_WINDOW) fail(429, "Too many requests. Wait a few minutes and try again.");
};

// Someone who may sign in, at an institution that is open, with an address mail can reach.
const ACCOUNTS = `SELECT u.id, u.institution_id, u.username, u.email, u.full_name, t.name AS brand FROM erp_users u JOIN erp_tenants t ON t.id = u.institution_id
  WHERE u.status = 'ACTIVE' AND t.status = 'ACTIVE' AND u.password_hash LIKE '$2%' AND u.role <> 'NOT_SYSTEM_USER' AND u.email IS NOT NULL`;

const sendLink = async (user: any) => {
  const token = randomBytes(32).toString("base64url");
  // One at a time for each person, so asking many times at once does not send more links.
  const made = await postgresService.transaction(async (tx) => {
    await tx.query("SELECT 1 FROM erp_users WHERE id = $1 FOR UPDATE", [user.id]);
    const { rows } = await tx.query("SELECT COUNT(*)::int AS n FROM erp_password_links WHERE user_id = $1 AND created_at > NOW() - INTERVAL '1 hour'", [user.id]);
    if (rows[0].n >= LINKS_PER_HOUR) return false;
    await tx.query("INSERT INTO erp_password_links (token_hash, user_id, email, expires_at) VALUES ($1, $2, $3, NOW() + make_interval(mins => $4))", [hashOf(token), user.id, user.email, MINUTES]);
    return true;
  });
  if (!made) return;
  // After the #, so it never reaches a server's log or another site.
  const url = `${appUrl()}/reset-password#${token}`;
  const title = "Choose a new password";
  const body = `Hello ${user.full_name},\n\nSomeone asked for a new password for your account. If it was you, use the link below within ${MINUTES} minutes. It works once.`;
  const after = "If it was not you, do nothing. Your password stays the same.";
  let delivery: Delivery = { delivered: true };
  try {
    await sendSmtpMail({
      brand: user.brand, to: user.email, subject: `${user.brand}: ${title}`, text: `${body}\n\nUsername: ${user.username}\n${url}\n\n${after}`,
      html: renderEmailHtml({ brand: user.brand, title, body: `${body}\n\n${after}`, rows: [["Username", user.username]], actionUrl: url, actionLabel: title }),
    });
  } catch (err: any) {
    delivery = { delivered: false, reason: `The email could not be sent: ${err.message}` };
  }
  await recordEmail({ institutionId: user.institution_id, userId: user.id, kind: "PASSWORD_LINK", recipient: user.email, delivery, sentBy: "Forgot password" });
  await audit(postgresService, { institutionId: user.institution_id, userId: user.id, email: user.email }, "Reset Link", "User", user.id,
    delivery.delivered ? `A link to choose a new password was sent to ${user.username}.` : `A link to choose a new password could not be sent to ${user.username}.`);
};

const READY = `FROM erp_password_links l JOIN erp_users u ON u.id = l.user_id JOIN erp_tenants t ON t.id = u.institution_id
  WHERE l.token_hash = $1 AND l.used_at IS NULL AND l.expires_at > NOW() AND l.created_at >= COALESCE(u.password_changed_at, l.created_at)
    AND LOWER(u.email) = LOWER(l.email) AND u.status = 'ACTIVE' AND t.status = 'ACTIVE'`;
const tokenOf = (value: unknown): string => (typeof value === "string" && /^[\w-]{43}$/.test(value) ? value : "");
const gone = () => fail(410, "This link was used already or is too old. Ask for a new one.");

export const passwordResetService = {
  // Answers before it looks anything up, so the time it takes tells nothing either.
  ask(identifier: unknown, ip: string) {
    stopTooMany(ip);
    const value = typeof identifier === "string" ? identifier.trim().toLowerCase() : "";
    if (!value || value.length > 255) fail(400, "Type your username or email.");
    if (!isSmtpConfigured()) fail(503, "CERIMS cannot send email now, so no link can be sent. Tell your institution's administrator.");
    const work = async () => {
      await postgresService.query("DELETE FROM erp_password_links WHERE created_at < NOW() - INTERVAL '2 days'");
      const { rows } = await postgresService.query(`${ACCOUNTS} AND (LOWER(u.username) = $1 OR LOWER(u.email) = $1) ORDER BY u.created_at LIMIT 10`, [value]);
      const named = rows.filter((row: any) => row.username.toLowerCase() === value);
      // One email address may have an account at several institutions. Each gets its own link and names its username.
      for (const user of named.length ? named : rows) if (isDeliverableEmail(user.email)) await sendLink(user);
    };
    work().catch((err) => {
      console.error("[Forgot password]", err.message);
      recordError({ source: "API", place: "POST /auth/forgot-password", err });
    });
    return { minutes: MINUTES };
  },

  async look(token: unknown) {
    const { rows } = await postgresService.query(`SELECT u.username, t.name ${READY}`, [hashOf(tokenOf(token))]);
    if (!rows[0]) return gone();
    return { username: rows[0].username, institutionName: rows[0].name };
  },

  // Nobody is signed in here: the new password, and the code if two-step sign-in is on, are asked as always.
  async choose(token: unknown, newPassword: unknown, ip: string) {
    stopTooMany(ip);
    await this.look(token);
    const hash = await hashPassword(checkNewPassword(newPassword));
    const user = await postgresService.transaction(async (tx) => {
      const { rows } = await tx.query(`SELECT u.id, u.institution_id, u.username, u.email ${READY} FOR UPDATE OF l, u`, [hashOf(tokenOf(token))]);
      if (!rows[0]) return gone();
      await tx.query("UPDATE erp_password_links SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL", [rows[0].id]);
      // A lock goes away with the old password, but not where a code is asked too: an inbox must not buy more guesses at the code.
      await tx.query(
        `UPDATE erp_users SET password_hash = $2, must_change_password = FALSE, password_changed_at = DATE_TRUNC('second', NOW()), updated_at = NOW(),
           failed_logins = CASE WHEN two_step_on_at IS NULL THEN 0 ELSE failed_logins END, locked_until = CASE WHEN two_step_on_at IS NULL THEN NULL ELSE locked_until END
         WHERE id = $1`, [rows[0].id, hash]);
      await audit(tx, { institutionId: rows[0].institution_id, userId: rows[0].id, email: rows[0].email }, "Password Changed", "User", rows[0].id, `${rows[0].username} chose a new password with a link sent by email.`);
      return rows[0];
    });
    return { username: user.username };
  },
};
