// Web Push: phone and computer notifications, with no outside service or library.
// Messages are encrypted for the one device they go to (RFC 8291) and signed with our own key (VAPID, RFC 8292).

export interface PushSub { endpoint: string; p256dh: string; auth: string; }
export interface VapidKeys { publicKey: string; privateKey: string; subject: string; }

export const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
export const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const utf8 = (s: string) => new TextEncoder().encode(s);
const join = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

/** Only the real push services of the browsers, so the planner can't be made to call other addresses. */
export function okEndpoint(s: unknown): s is string {
  if (typeof s !== "string" || s.length > 1000) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.port && /^(?:fcm\.googleapis\.com|jmt17\.google\.com|(?:.+\.)?push\.services\.mozilla\.com|(?:.+\.)?push\.apple\.com|(?:.+\.)?notify\.windows\.com)$/.test(u.hostname);
  } catch { return false; }
}
export function okKeys(p256dh: unknown, auth: unknown): boolean {
  try { const p = unb64(String(p256dh)); return p.length === 65 && p[0] === 4 && unb64(String(auth)).length === 16; } catch { return false; }
}

const jwk = (pub: Uint8Array, d?: string): JsonWebKey => ({ kty: "EC", crv: "P-256", x: b64(pub.slice(1, 33)), y: b64(pub.slice(33, 65)), ...(d ? { d } : {}) });
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}

/** `fixed` is only for checking against the example in the standard. */
export async function encrypt(sub: Pick<PushSub, "p256dh" | "auth">, text: string, fixed?: { salt: Uint8Array; publicKey: string; privateKey: string }): Promise<Uint8Array> {
  const EC = { name: "ECDH", namedCurve: "P-256" };
  let priv: CryptoKey, pub: Uint8Array;
  if (fixed) { pub = unb64(fixed.publicKey); priv = await crypto.subtle.importKey("jwk", jwk(pub, fixed.privateKey), EC, false, ["deriveBits"]); }
  else { const k = await crypto.subtle.generateKey(EC, true, ["deriveBits"]) as CryptoKeyPair; priv = k.privateKey; pub = new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey) as ArrayBuffer); }
  const theirs = unb64(sub.p256dh), salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, EC, false, []) } as any, priv, 256));
  const ikm = await hkdf(unb64(sub.auth), shared, join(utf8("WebPush: info\0"), theirs, pub), 32);
  const key = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16), nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, join(utf8(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, 65]), pub, body);
}

export async function vapidHeader(endpoint: string, v: VapidKeys, now = Date.now()): Promise<string> {
  const part = (o: object) => b64(utf8(JSON.stringify(o)));
  const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject })}`;
  const key = await crypto.subtle.importKey("jwk", jwk(unb64(v.publicKey), v.privateKey), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return `vapid t=${head}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(head)))}, k=${v.publicKey}`;
}

/** "sent", or "gone" when that device turned notifications off. Throws on other problems. */
export async function sendPush(sub: PushSub, message: object, v: VapidKeys): Promise<"sent" | "gone"> {
  const r = await fetch(sub.endpoint, {
    method: "POST", redirect: "manual",
    headers: { authorization: await vapidHeader(sub.endpoint, v), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "3600", urgency: "high" },
    body: await encrypt(sub, JSON.stringify(message)),
  });
  if (r.status === 404 || r.status === 410) return "gone";
  if (!r.ok) throw new Error(`push service answered ${r.status}`);
  return "sent";
}
