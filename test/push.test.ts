import assert from "node:assert/strict";
import { b64, encrypt, okEndpoint, okKeys, unb64, vapidHeader } from "../src/push.ts";
import { alertPeople, missedTasks, type Data } from "../src/schedule.ts";
// The worked example from RFC 8291, section 5
const out = await encrypt({ p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }, "When I grow up, I want to be a watermelon",
  { salt: unb64("DGv6ra1nlYgDCS1FRnbzlw"), publicKey: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8", privateKey: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" });
assert.equal(b64(out), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
console.log("ok - encryption matches the official example");
const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
const pub = b64(await crypto.subtle.exportKey("raw", k.publicKey) as ArrayBuffer), d = (await crypto.subtle.exportKey("jwk", k.privateKey) as JsonWebKey).d!;
const h = await vapidHeader("https://fcm.googleapis.com/fcm/send/x", { publicKey: pub, privateKey: d, subject: "https://example.com" });
const [a, b, sig] = /t=([^,]+)/.exec(h)![1].split(".");
assert(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, k.publicKey, unb64(sig), new TextEncoder().encode(`${a}.${b}`)));
assert.equal(JSON.parse(new TextDecoder().decode(unb64(b))).aud, "https://fcm.googleapis.com");
for (const e of ["https://fcm.googleapis.com/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/x", "https://db5p.notify.windows.com/x"]) assert(okEndpoint(e), e);
for (const e of ["http://fcm.googleapis.com/x", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/", "https://127.0.0.1/", "x", null]) assert(!okEndpoint(e), String(e));
assert(okKeys(pub, "BTBZMqHH6r4Tts7J_aSIgg")); assert(!okKeys("abc", "x"));
console.log("ok - signature is valid, and only real push services are allowed");
const at = (m: number) => new Date(Date.parse("2026-12-24T02:30:00Z") + m * 60000);   // 8:00 AM in India, plus m minutes
const data: Data = { done: {}, people: [{ id: "me", name: "V", email: "", tz: "America/Chicago", relation: "me", summaryHour: 7 }, { id: "a", name: "A", email: "", tz: "Asia/Kolkata", relation: "parent", summaryHour: 7 }],
  tasks: [{ id: "bp", title: "BP", notes: "", forPerson: "a", time: "08:00", repeat: { type: "daily" }, remindBefore: 0, notify: ["a", "me"], category: "medicine", active: true, alertAfter: 30 }] };
const n = (m: number, x = data) => missedTasks(x, at(m), 3 * 60000).length;
assert.deepEqual([n(0), n(29), n(30), n(32), n(33)], [0, 0, 1, 1, 0]);
assert.equal(n(30, { ...data, done: { "bp|2026-12-24": true } }), 0);
assert.equal(n(30, { ...data, tasks: [{ ...data.tasks[0], alertAfter: undefined }] }), 0);
assert.deepEqual(alertPeople(data, data.tasks[0]), ["me"]); assert.deepEqual(alertPeople(data, { ...data.tasks[0], notify: ["a"] }), ["me"]);
console.log("ok - alert comes once, 30 minutes late, only if not checked off\n\n3 tests passed");
