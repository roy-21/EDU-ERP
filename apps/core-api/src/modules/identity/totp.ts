import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

// The six digits of an authenticator app (RFC 6238: SHA-1, 30 seconds), and one-time recovery codes.

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;

export const newSecret = () => {
  const bytes = randomBytes(20);
  let bits = "";
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0");
  return (bits.match(/.{5}/g) as string[]).map((five) => ALPHABET[parseInt(five, 2)]).join("");
};

const bytesOf = (secret: string) => {
  const bits = [...secret].map((letter) => ALPHABET.indexOf(letter).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) || []).map((eight) => parseInt(eight, 2)));
};

export const codeAt = (secret: string, step: number) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", bytesOf(secret)).update(counter).digest();
  const from = hash[hash.length - 1] & 15;
  return String((hash.readUInt32BE(from) & 0x7fffffff) % 1_000_000).padStart(6, "0");
};

// The half minute a code belongs to, or null. One before and one after are taken too, for a phone
// whose clock is a little off.
export const stepOf = (secret: string, code: string, now = Date.now()): number | null => {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  return [current, current - 1, current + 1].find((step) => timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))) ?? null;
};

// What the authenticator app reads from the picture.
export const appAddress = (secret: string, username: string) =>
  `otpauth://totp/CERIMS:${encodeURIComponent(username)}?secret=${secret}&issuer=CERIMS`;

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789"; // no i, l, o, 0, 1: they are read wrongly from paper
export const newRecoveryCodes = () =>
  Array.from({ length: 8 }, () => Array.from({ length: 10 }, (_, index) => (index === 5 ? "-" : "") + LETTERS[randomInt(LETTERS.length)]).join(""));
export const hashOfCode = (code: string) => createHash("sha256").update(code.toLowerCase().replace(/[^a-z0-9]/g, "")).digest("hex");
