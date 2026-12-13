import QRCode from "qrcode";
import { postgresService } from "../../database/postgres";
import { fail } from "../academics/academics.common";
import { toIso } from "../hostel/hostel.common";
import { decryptSecret, encryptSecret, hasEncryptionKey } from "../hostel/hostel-secrets";
import { Actor, audit, proveSelf } from "../identity/identity.service";
import { appAddress, hashOfCode, newRecoveryCodes, newSecret, stepOf } from "../identity/totp";
import { signInsOf } from "./security.service";

// What everyone may do about their own sign-in: switch two-step sign-in on and off, get new
// recovery codes, end their other sessions, and see where the account was used.
const mine = async (userId: string) => {
  const { rows } = await postgresService.query(
    "SELECT username, two_step_on_at, two_step_waiting, CARDINALITY(two_step_codes) AS codes_left, password_changed_at FROM erp_users WHERE id = $1", [userId]);
  if (!rows[0]) fail(404, "Only a person's own account has sign-in security.");
  return rows[0];
};

const endOthers = (userId: string) => postgresService.query("UPDATE erp_users SET signed_out_at = DATE_TRUNC('second', NOW()) WHERE id = $1", [userId]);

export const mySecurityService = {
  async view(actor: Actor) {
    const row = await mine(actor.userId);
    return {
      username: row.username, twoStep: Boolean(row.two_step_on_at), twoStepSince: toIso(row.two_step_on_at), codesLeft: row.two_step_on_at ? row.codes_left : null,
      available: hasEncryptionKey(), passwordChangedAt: toIso(row.password_changed_at),
      signIns: (await signInsOf(actor.institutionId, { userId: actor.userId, limit: 15 })).items,
    };
  },

  // Nothing is switched on yet: the first code proves that the phone really has the secret.
  async start(actor: Actor, body: any) {
    if (!hasEncryptionKey()) fail(503, "Two-step sign-in is not available: the server has no encryption key.");
    const row = await mine(actor.userId);
    if (row.two_step_on_at) fail(409, "Two-step sign-in is on already.");
    await proveSelf(actor.userId, body?.password);
    const secret = newSecret();
    await postgresService.query("UPDATE erp_users SET two_step_waiting = $2 WHERE id = $1", [actor.userId, encryptSecret(secret)]);
    return { secret: secret.replace(/(.{4})(?=.)/g, "$1 "), picture: await QRCode.toDataURL(appAddress(secret, row.username), { margin: 1, width: 220 }) };
  },

  async confirm(actor: Actor, body: any) {
    const row = await mine(actor.userId);
    if (row.two_step_on_at) fail(409, "Two-step sign-in is on already.");
    if (!row.two_step_waiting) fail(409, "Start again: scan the picture first.");
    const step = stepOf(decryptSecret(row.two_step_waiting), String(body?.code || "").replace(/\s/g, ""));
    if (step === null) return fail(400, "That code is not right. Type the newest code your app shows, and check that the phone's clock is right.");
    const codes = newRecoveryCodes();
    // The secret is in the condition: a second window that started again must not be confirmed with this code.
    const { rowCount } = await postgresService.query(
      `UPDATE erp_users SET two_step_secret = two_step_waiting, two_step_waiting = '', two_step_on_at = NOW(), two_step_last = $2, two_step_codes = $3
       WHERE id = $1 AND two_step_on_at IS NULL AND two_step_waiting = $4`, [actor.userId, step, codes.map(hashOfCode), row.two_step_waiting]);
    if (!rowCount) fail(409, "Two-step sign-in was changed in another window. Open the page again.");
    // Whoever got in with the password alone is put out.
    await endOthers(actor.userId);
    await audit(postgresService, actor, "Two-step On", "User", actor.userId, "Switched on two-step sign-in.");
    return { codes };
  },

  async turnOff(actor: Actor, body: any) {
    if (!(await mine(actor.userId)).two_step_on_at) fail(409, "Two-step sign-in is off already.");
    await proveSelf(actor.userId, body?.password, body?.code);
    await postgresService.query("UPDATE erp_users SET two_step_on_at = NULL, two_step_secret = '', two_step_waiting = '', two_step_codes = '{}' WHERE id = $1", [actor.userId]);
    await audit(postgresService, actor, "Two-step Off", "User", actor.userId, "Switched off two-step sign-in.");
    return { twoStep: false };
  },

  async newCodes(actor: Actor, body: any) {
    if (!(await mine(actor.userId)).two_step_on_at) fail(409, "Two-step sign-in is off.");
    await proveSelf(actor.userId, body?.password, body?.code);
    const codes = newRecoveryCodes();
    await postgresService.query("UPDATE erp_users SET two_step_codes = $2 WHERE id = $1", [actor.userId, codes.map(hashOfCode)]);
    await audit(postgresService, actor, "Recovery Codes", "User", actor.userId, "Made new recovery codes; the old ones no longer work.");
    return { codes };
  },

  async signOutOthers(actor: Actor) {
    await mine(actor.userId);
    await endOthers(actor.userId);
    await audit(postgresService, actor, "Signed Out", "User", actor.userId, "Signed out of every other device.");
  },
};
