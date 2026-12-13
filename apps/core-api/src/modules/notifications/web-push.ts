import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from "node:crypto";

// Browser push without a library: the message is sealed for one browser (RFC 8291, aes128gcm) and the
// request is signed with the institution's own key pair (VAPID, RFC 8292). The push service in the
// middle (Google, Mozilla, Apple, Microsoft) sees neither the words nor who they are for.

export type PushKeys = { publicKey: string; privateJwk: { x: string; y: string; d: string } };
export type Subscription = { endpoint: string; p256dh: string; auth: string };

const b64 = (data: Buffer) => data.toString("base64url");

export const newPushKeys = (): PushKeys => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const { x, y, d } = privateKey.export({ format: "jwk" }) as { x: string; y: string; d: string };
  return { publicKey: b64(Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")])), privateJwk: { x, y, d } };
};

// The address comes from a browser, so only the known push services are ever called.
const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];
export const isPushAddress = (endpoint: string): boolean => {
  try {
    const url = new URL(endpoint);
    if (process.env.PUSH_ALLOW_LOCAL === "true" && url.hostname === "127.0.0.1") return true;
    return url.protocol === "https:" && !url.port && HOSTS.some((host) => host.test(url.hostname));
  } catch { return false; }
};

const hkdf = (key: Buffer, salt: Buffer, info: Buffer, length: number) => Buffer.from(hkdfSync("sha256", key, salt, info, length));

export const sealPush = (message: string, to: Subscription): Buffer => {
  const theirs = Buffer.from(to.p256dh, "base64url"), ecdh = createECDH("prime256v1"), ours = ecdh.generateKeys(), salt = randomBytes(16);
  const key = hkdf(ecdh.computeSecret(theirs), Buffer.from(to.auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]), 32);
  const cipher = createCipheriv("aes-128-gcm", hkdf(key, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), hkdf(key, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096, 0);
  size[4] = ours.length;
  return Buffer.concat([salt, size, ours, cipher.update(Buffer.concat([Buffer.from(message, "utf8"), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
};

const vapid = (endpoint: string, keys: PushKeys): string => {
  const part = (value: object) => b64(Buffer.from(JSON.stringify(value)));
  const contact = process.env.PUSH_CONTACT || "mailto:push@example.com";
  const body = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
  const key = createPrivateKey({ key: { kty: "EC", crv: "P-256", ...keys.privateJwk }, format: "jwk" });
  return `vapid t=${body}.${b64(sign("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }))}, k=${keys.publicKey}`;
};

// "GONE": the browser gave up this address, so it can be forgotten.
export const sendPush = async (to: Subscription, keys: PushKeys, message: { title: string; body: string; url: string }): Promise<"SENT" | "GONE"> => {
  if (!isPushAddress(to.endpoint)) throw new Error("This push address is not allowed.");
  const text = JSON.stringify({ ...message, title: message.title.slice(0, 200), body: message.body.slice(0, 700) });
  const response = await fetch(to.endpoint, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000), body: new Uint8Array(sealPush(text, to)),
    headers: { TTL: "86400", Urgency: "normal", "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm", Authorization: vapid(to.endpoint, keys) },
  });
  if (response.status === 404 || response.status === 410) return "GONE";
  if (!response.ok) throw new Error(`The push service answered HTTP ${response.status}.`);
  return "SENT";
};
