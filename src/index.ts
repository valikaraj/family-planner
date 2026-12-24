// Family Planner: a Cloudflare Worker that serves the planner, keeps every family's planner in D1,
// signs people in with one-time email links, and every minute emails the reminders and morning plans that are due.
import {
  type Data, type Person, type Task, type Occurrence, type Repeat,
  addDays, agendaFor, alertPeople, dueReminders, missedTasks, whenFor, zoneName, emptyData, fmtDay, fmtTime, validTz, zoned,
} from "./schedule.ts";
import { applyListOp, cleanLists, starterLists } from "./lists.ts";
import { httpsRedirect, secure } from "./security.ts";
import { mergePeople } from "./people.ts";
import { applyLearn, cleanLearned } from "./learn.ts";
import { morningHello, parseText } from "./parse.ts";
import { okEndpoint, okKeys, sendPush, type PushSub } from "./push.ts";
import { layout, row, sendMail, esc } from "./email.ts";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  DEV_PUSH_ANY?: string;
  BREVO_API_KEY?: string;
  SENDER_EMAIL?: string;
  MAX_FAMILIES?: string;
  EMAIL_PER_DAY?: string;
  EMAIL_GLOBAL_PER_DAY?: string;
  DEV_PRINT_EMAILS?: string;
}

const DAY_MS = 86400000;
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const uid = () => crypto.randomUUID().replace(/-/g, "").slice(0, 10);
const secret = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, "0")).join("");
const today = () => new Date().toISOString().slice(0, 10);
const num = (v: string | undefined, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const normEmail = (s: unknown) => String(s || "").trim().toLowerCase().slice(0, 120);
const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("family-planner:" + s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

/* ---------- passwords (PBKDF2-SHA256, random salt per user) ---------- */
const PBKDF2_ITER = 100000;                                 // the most Workers allows
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string) => new Uint8Array((s.match(/../g) || []).map(h => parseInt(h, 16)));
async function pbkdf2(pw: string, salt: Uint8Array, iter: number) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, key, 256));
}
async function hashPassword(pw: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ITER}$${hex(salt)}$${await pbkdf2(pw, salt, PBKDF2_ITER)}`;
}
async function checkPassword(pw: string, stored: string | null) {
  const [kind, iter, salt, want] = (stored || "pbkdf2$100000$00$00").split("$");
  const got = await pbkdf2(pw, unhex(salt), Number(iter) || PBKDF2_ITER);   // always does the work, so timing doesn't reveal unknown emails
  let diff = got.length ^ want.length;
  for (let i = 0; i < Math.min(got.length, want.length); i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return kind === "pbkdf2" && !!stored && diff === 0;
}
const pwProblem = (pw: string) => pw.length < 8 ? "Use at least 8 characters for the password." : pw.length > 200 ? "That password is too long." : "";
const normHandle = (s: unknown) => String(s || "").trim().toLowerCase().replace(/\s+/g, "-").slice(0, 40);
const handleProblem = (h: string) => /^[a-z0-9][a-z0-9-]{2,29}$/.test(h) ? "" : "Family name: 3 to 30 letters, numbers or dashes, like raj-family.";
async function startSession(env: Env, familyId: string) {
  const sid = secret();
  await env.DB.prepare("INSERT INTO sessions (id_hash, email, family_id, expires_at) VALUES (?, ?, ?, ?)").bind(await sha(sid), familyId, familyId, Date.now() + 90 * DAY_MS).run();
  return json({ ok: true }, 200, { "set-cookie": `pps=${sid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${90 * 86400}` });
}

/* ---------- storage ---------- */
async function loadFamily(env: Env, fid: string): Promise<Data | null> {
  const r = await env.DB.prepare("SELECT data FROM families WHERE id = ?").bind(fid).first<{ data: string }>();
  return r ? { ...emptyData(), ...JSON.parse(r.data) } : null;
}
/**
 * Changes a family's planner. `change` edits the newest copy and may return an error message to stop.
 * It is saved only if nobody else saved meanwhile; otherwise `change` runs again on their version, so it must not send emails.
 */
async function updateFamily(env: Env, fid: string, change: (d: Data) => string | void): Promise<Data | string> {
  for (let i = 0; i < 12; i++) {
    if (i) await new Promise(r => setTimeout(r, Math.random() * 40 * i));
    const r = await env.DB.prepare("SELECT data FROM families WHERE id = ?").bind(fid).first<{ data: string }>();
    if (!r) return "This planner no longer exists.";
    const d: Data = { ...emptyData(), ...JSON.parse(r.data) };
    const problem = change(d); if (problem) return problem;
    const cutoff = addDays(today(), -45);               // keep 45 days of check marks
    for (const k of Object.keys(d.done)) if (k.split("|")[1] < cutoff) delete d.done[k];
    const u = await env.DB.prepare("UPDATE families SET data = ?, updated_at = ? WHERE id = ? AND data = ?").bind(JSON.stringify(d), Date.now(), fid, r.data).run();
    if (u.meta.changes) return d;
  }
  return "Someone else is saving right now. Please try again.";
}

/** Adds one to a daily counter and says whether it is still within `limit`. */
async function take(env: Env, scope: string, kind: string, limit: number): Promise<boolean> {
  const r = await env.DB.prepare(
    "INSERT INTO usage (scope, day, kind, count) VALUES (?, ?, ?, 1) ON CONFLICT (scope, day, kind) DO UPDATE SET count = count + 1 RETURNING count",
  ).bind(scope, today(), kind).first<{ count: number }>();
  return (r?.count ?? 1) <= limit;
}
async function used(env: Env, scope: string, kind: string) {
  return (await env.DB.prepare("SELECT count FROM usage WHERE scope = ? AND day = ? AND kind = ?").bind(scope, today(), kind).first<{ count: number }>())?.count ?? 0;
}
/** Records a send once; false if this key was already sent. */
async function once(env: Env, key: string) {
  const r = await env.DB.prepare("INSERT OR IGNORE INTO sent (key, at) VALUES (?, ?)").bind(key, Date.now()).run();
  return (r.meta.changes ?? 0) > 0;
}

/* ---------- sessions ---------- */
interface Session { familyId: string; handle: string; sid: string; }
async function session(req: Request, env: Env): Promise<Session | null> {
  const c = /(?:^|;\s*)pps=([a-f0-9]{48})/.exec(req.headers.get("cookie") || "");
  if (!c) return null;
  const sid = await sha(c[1]);
  const r = await env.DB.prepare("SELECT s.family_id, f.handle FROM sessions s JOIN families f ON f.id = s.family_id WHERE s.id_hash = ? AND s.expires_at > ?").bind(sid, Date.now())
    .first<{ family_id: string; handle: string }>();
  return r ? { familyId: r.family_id, handle: r.handle, sid } : null;
}

/* ---------- validation ---------- */
function cleanPerson(p: any, prev?: Person): Person | string {
  const name = String(p?.name || "").trim().slice(0, 40);
  const email = normEmail(p?.email);
  const tz = String(p?.tz || "").trim();
  const relation = ["me", "parent", "family"].includes(p?.relation) ? p.relation : "family";
  const summaryHour = Number.isInteger(p?.summaryHour) && p.summaryHour >= -1 && p.summaryHour <= 23 ? p.summaryHour : 7;
  if (!name) return "Name is required.";
  if (email && !isEmail(email)) return `${name}: please enter a valid email, or leave it empty.`;
  if (!validTz(tz)) return `${name}: unknown time zone "${tz}".`;
  const id = typeof p?.id === "string" && /^[a-z0-9-]{1,40}$/.test(p.id) ? p.id : uid();
  const sameEmail = prev && prev.email === email;
  return {
    id, name, email, tz, relation, summaryHour,
    confirmed: sameEmail ? !!prev!.confirmed : false,
    unsubscribed: sameEmail ? !!prev!.unsubscribed : false,
    token: prev?.token || secret(),
    invitedDay: sameEmail ? prev!.invitedDay : undefined,
  };
}
function cleanTask(t: any, people: Person[]): Task | string {
  const ids = new Set(people.map(p => p.id));
  const title = String(t?.title || "").trim().slice(0, 120);
  if (!title) return "Task title is required.";
  if (!ids.has(t?.forPerson)) return "Pick whose time the task is in.";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t?.time)) return "Time must look like 08:30.";
  let repeat: Repeat;
  const r = t?.repeat || { type: t?.repeatType, date: t?.date, days: t?.days };
  if (r.type === "once") { if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return "Pick a date."; repeat = { type: "once", date: r.date }; }
  else if (r.type === "weekly") { const days = [...new Set((r.days || []).filter((d: any) => Number.isInteger(d) && d >= 0 && d <= 6))] as number[]; if (!days.length) return "Pick at least one weekday."; repeat = { type: "weekly", days }; }
  else repeat = { type: "daily" };
  const cats = ["medicine", "doctor", "call", "bills", "errand", "health", "other"];
  return {
    id: typeof t?.id === "string" && /^[a-z0-9-]{1,40}$/.test(t.id) ? t.id : uid(),
    ...(t?.tz && validTz(String(t.tz)) ? { tz: String(t.tz) } : {}),
    title, notes: String(t?.notes || "").slice(0, 400), forPerson: t.forPerson, time: t.time, repeat,
    remindBefore: Math.max(0, Math.min(10080, Math.round(Number(t?.remindBefore) || 0))),
    notify: [...new Set((t?.notify || []).filter((id: string) => ids.has(id)))] as string[],
    category: cats.includes(t?.category) ? t.category : "other",
    active: t?.active !== false,
    alertAfter: [15, 30, 60, 120].includes(Number(t?.alertAfter)) ? Number(t.alertAfter) : 0,
  };
}
/** What the browser may see about a person (never the link token). */
const publicPerson = ({ token, invitedDay, ...p }: Person) => p;

/* ---------- agenda for the UI ---------- */
function agendaView(d: Data, now: Date, days = 7) {
  return d.people.map(p => {
    const todayLocal = zoned(now, p.tz).ymd;
    return {
      person: p.id, today: todayLocal, localTime: fmtTime(now, p.tz),
      days: Array.from({ length: days }, (_, i) => {
        const ymd = addDays(todayLocal, i);
        return {
          ymd, label: fmtDay(ymd),
          items: agendaFor(d, p, ymd).map(o => ({
            taskId: o.task.id, ymd: o.ymd, title: o.task.title, category: o.task.category, notes: o.task.notes,
            time: fmtTime(o.at, p.tz), at: o.at.toISOString(),
            otherTimes: [
              ...(o.task.tz && o.task.tz !== p.tz ? [{ name: `${zoneName(o.task.tz)} time`, time: fmtTime(o.at, o.task.tz), zone: true }] : []),
              ...d.people.filter(q => q.tz !== p.tz).map(q => ({ name: q.name, time: fmtTime(o.at, q.tz), zone: false })),
            ],
            done: !!d.done[`${o.task.id}|${o.ymd}`],
          })),
        };
      }),
    };
  });
}

/* ---------- emails ---------- */
const ICON: Record<string, string> = { medicine: "💊", doctor: "🩺", call: "📞", bills: "🧾", errand: "🛒", health: "🚶", other: "📝" };
const canEmail = (p: Person) => !!p.email && !!p.confirmed && !p.unsubscribed;
const linkFor = (origin: string, kind: "confirm" | "unsubscribe", fid: string, p: Person) => `${origin}/${kind}?t=${fid}.${p.id}.${p.token}`;

async function sendLimited(env: Env, fid: string, fn: () => Promise<void>) {
  if (!(await take(env, "all", "email", num(env.EMAIL_GLOBAL_PER_DAY, 280)))) throw new Error("The planner's daily email limit is reached. Try again tomorrow.");
  if (!(await take(env, fid, "email", num(env.EMAIL_PER_DAY, 40)))) throw new Error("Your family's daily email limit is reached. Try again tomorrow.");
  await fn();
}

async function sendReminder(env: Env, origin: string, fid: string, d: Data, o: Occurrence, to: Person) {
  const when = whenFor(o, to, d.people);
  const lead = o.task.remindBefore ? `in ${o.task.remindBefore >= 60 ? Math.round(o.task.remindBefore / 60) + " hour(s)" : o.task.remindBefore + " min"}` : "now";
  const subject = `${ICON[o.task.category] || ""} ${o.task.title} · ${lead === "now" ? "now" : fmtTime(o.at, to.tz)}`.trim();
  const body = `<p style="font-size:16px;margin:0 0 8px">${esc(o.task.title)} is ${lead === "now" ? "due <b>now</b>" : `coming up <b>${esc(lead)}</b>`}.</p>
<p style="margin:0;color:#5d5562">When: <b>${esc(when)}</b></p>${o.task.notes ? `<p style="margin:10px 0 0;color:#5d5562">${esc(o.task.notes)}</p>` : ""}`;
  await sendLimited(env, fid, () => sendMail(env, to, subject, layout(o.task.title, body, origin, linkFor(origin, "unsubscribe", fid, to)), `${o.task.title}: ${when}. ${o.task.notes}\n\nStop these emails: ${linkFor(origin, "unsubscribe", fid, to)}`));
}

async function sendMorning(env: Env, origin: string, fid: string, d: Data, p: Person, ymd: string) {
  const items = agendaFor(d, p, ymd);
  const lines = items.map(o => `${fmtTime(o.at, p.tz)} ${o.task.title}`);
  const note = morningHello(items.length, items[0] && fmtTime(items[0].at, p.tz), items[0]?.task.title);
  const body = `<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${esc(note)}</p>` +
    items.map(o => row(fmtTime(o.at, p.tz), `${ICON[o.task.category] || ""} ${o.task.title}`, o.task.notes)).join("");
  await sendLimited(env, fid, () => sendMail(env, p, `☀️ ${p.name}'s plan for ${fmtDay(ymd)}`, layout(`Good morning, ${p.name}!`, body, origin, linkFor(origin, "unsubscribe", fid, p)), [note, ...lines, "", "Stop these emails: " + linkFor(origin, "unsubscribe", fid, p)].join("\n")));
}

async function sendInvite(env: Env, origin: string, fid: string, owner: string, p: Person) {
  const body = `<p style="font-size:15px;line-height:1.55;margin:0">${esc(owner)} added you to their Family Planner, so you can get reminders and a short morning plan by email.</p>
<p style="font-size:15px;line-height:1.55">Nothing is sent until you agree. If you don't know this person, just ignore this email.</p>`;
  await sendLimited(env, fid, () => sendMail(env, p, `${owner} added you to their Family Planner`, layout(`Hi ${p.name}!`, body, linkFor(origin, "confirm", fid, p), undefined, "Yes, send me reminders"), `${owner} added you to their Family Planner. Confirm: ${linkFor(origin, "confirm", fid, p)}`));
}

/* ---------- notifications ---------- */
interface PushMessage { title: string; body: string; tag: string; done?: { taskId: string; ymd: string }; }
/** Sends to every device of one person. Returns how many got it; `failed` if a push service had a problem. */
async function pushTo(env: Env, fid: string, pid: string, msg: PushMessage): Promise<{ sent: number; failed: boolean }> {
  const out = { sent: 0, failed: false };
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return out;
  const subs = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs WHERE family_id = ? AND person_id = ?").bind(fid, pid).all<PushSub>();
  await Promise.all(subs.results.map(async sub => {
    try {
      if (await sendPush(sub, msg, { publicKey: env.VAPID_PUBLIC_KEY!, privateKey: env.VAPID_PRIVATE_KEY!, subject: ORIGIN }) === "sent") out.sent++;
      else await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?").bind(sub.endpoint).run();
    } catch (e) { out.failed = true; console.warn("push failed", (e as Error).message); }
  }));
  return out;
}
const forget = (env: Env, key: string) => env.DB.prepare("DELETE FROM sent WHERE key = ?").bind(key).run();

async function sendMissed(env: Env, origin: string, fid: string, d: Data, o: Occurrence, to: Person): Promise<boolean> {
  const forP = d.people.find(p => p.id === o.task.forPerson)!, late = `${o.task.alertAfter} min`;
  const when = whenFor(o, to, d.people);
  const text = `Not checked off ${late} after ${when}. You may want to check with ${forP.id === to.id ? "your family" : forP.name}.`;
  const r = await pushTo(env, fid, to.id, { title: `⚠️ Not done yet: ${o.task.title}`, body: text, tag: `x:${o.task.id}:${o.ymd}`, done: { taskId: o.task.id, ymd: o.ymd } });
  if (r.sent) return true;
  if (!canEmail(to)) { if (r.failed) throw new Error("no device could be reached"); return false; }
  await sendLimited(env, fid, () => sendMail(env, to, `⚠️ Not done yet: ${o.task.title}`, layout("Not done yet: " + o.task.title, `<p style="font-size:16px;margin:0">${esc(text)}</p>`, origin, linkFor(origin, "unsubscribe", fid, to)), `${o.task.title}: ${text}\n\nStop these emails: ${linkFor(origin, "unsubscribe", fid, to)}`));
  return true;
}

const ORIGIN = "https://parent-planner.parent-planner.workers.dev";

async function runSchedule(env: Env, now: Date) {
  const sent: string[] = [];
  const fams = await env.DB.prepare("SELECT id, data FROM families").all<{ id: string; data: string }>();
  for (const f of fams.results) {
    const d: Data = { ...emptyData(), ...JSON.parse(f.data) };
    for (const o of dueReminders(d, now, 3 * 60000)) {      // 3-minute window tolerates a skipped run
      if (d.done[`${o.task.id}|${o.ymd}`]) continue;
      for (const pid of o.task.notify) {
        const to = d.people.find(p => p.id === pid); if (!to) continue;
        const pkey = `p:${f.id}:${o.task.id}:${o.ymd}:${pid}`;
        if (await once(env, pkey)) {
          const when = whenFor(o, to, d.people);
          const r = await pushTo(env, f.id, pid, { title: `${ICON[o.task.category] || ""} ${o.task.title}`.trim(), body: [when, o.task.notes].filter(Boolean).join(" · "), tag: `r:${o.task.id}:${o.ymd}`, done: { taskId: o.task.id, ymd: o.ymd } });
          if (r.sent) sent.push(pkey); else if (r.failed) await forget(env, pkey);      // try again next minute
        }
        if (!canEmail(to)) continue;
        const key = `r:${f.id}:${o.task.id}:${o.ymd}:${pid}`;
        if (!(await once(env, key))) continue;
        try { await sendReminder(env, ORIGIN, f.id, d, o, to); sent.push(key); }
        catch (e) { console.error("reminder failed", key, e); await env.DB.prepare("DELETE FROM sent WHERE key = ?").bind(key).run(); }
      }
    }
    for (const o of missedTasks(d, now, 3 * 60000)) {
      for (const pid of alertPeople(d, o.task)) {
        const to = d.people.find(p => p.id === pid); if (!to) continue;
        const key = `x:${f.id}:${o.task.id}:${o.ymd}:${pid}`;
        if (!(await once(env, key))) continue;
        try { if (await sendMissed(env, ORIGIN, f.id, d, o, to)) sent.push(key); }
        catch (e) { console.error("missed alert failed", key, (e as Error).message); await forget(env, key); }
      }
    }
    for (const p of d.people) {
      if (p.summaryHour < 0 || !canEmail(p)) continue;
      const z = zoned(now, p.tz);
      if (z.h !== p.summaryHour || z.mi > 5) continue;
      const key = `m:${f.id}:${p.id}:${z.ymd}`;
      if (!(await once(env, key))) continue;
      try { await sendMorning(env, ORIGIN, f.id, d, p, z.ymd); sent.push(key); }
      catch (e) { console.error("morning failed", key, e); await env.DB.prepare("DELETE FROM sent WHERE key = ?").bind(key).run(); }
    }
  }
  if (now.getUTCMinutes() === 0) {                           // hourly clean-up
    const t = Date.now();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sent WHERE at < ?").bind(t - 4 * DAY_MS),
      env.DB.prepare("DELETE FROM login_tokens WHERE expires_at < ?").bind(t),
      env.DB.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(t),
      env.DB.prepare("DELETE FROM push_subs WHERE sid_hash NOT IN (SELECT id_hash FROM sessions)"),
      env.DB.prepare("DELETE FROM usage WHERE day < ?").bind(addDays(today(), -3)),
    ]);
  }
  return sent;
}

/* ---------- HTTP ---------- */
const PAGE_ROUTES = new Set(["/demo", "/demo/", "/signin", "/confirm", "/unsubscribe"]);

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const https = httpsRedirect(new URL(req.url));
    if (https) return new Response(null, { status: 308, headers: { location: https } });
    return secure(await this.handle(req, env));
  },

  async handle(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (PAGE_ROUTES.has(url.pathname)) return env.ASSETS.fetch(new Request(new URL("/", url), req));
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const origin = url.origin;
    const body = req.method === "GET" ? null : await req.json<any>().catch(() => ({}));
    const route = `${req.method} ${url.pathname}`;

    /* --- public routes --- */
    if (route === "POST /api/demo/agenda") {
      const people = (Array.isArray(body?.people) ? body.people : []).slice(0, 8).map((p: any) => cleanPerson(p));
      const badP = people.find((x: any) => typeof x === "string"); if (badP) return json({ error: badP }, 400);
      const tasks = (Array.isArray(body?.tasks) ? body.tasks : []).slice(0, 60).map((t: any) => cleanTask(t, people as Person[]));
      const badT = tasks.find((x: any) => typeof x === "string"); if (badT) return json({ error: badT }, 400);
      const done: Record<string, true> = {};
      for (const k of Object.keys(body?.done || {}).slice(0, 500)) if (/^[a-z0-9-]{1,40}\|\d{4}-\d{2}-\d{2}$/.test(k)) done[k] = true;
      const dd: Data = { people: people as Person[], tasks: tasks as Task[], done };
      return json({ people: dd.people.map(publicPerson), tasks: dd.tasks, done, agenda: agendaView(dd, new Date()), features: { email: false, pushKey: "" }, demo: true });
    }
    if (route === "POST /api/demo/parse") {
      const people = (Array.isArray(body?.people) ? body.people : []).slice(0, 8).map((p: any) => cleanPerson(p)).filter((p: any) => typeof p !== "string") as Person[];
      if (!people.length) return json({ error: "Add a person first." }, 400);
      return json(parseText(String(body?.text || "").slice(0, 1500), people, new Date(), cleanLists(body?.lists), cleanLearned(body?.learned, { people: people.map(p => p.id), lists: cleanLists(body?.lists).map(l => l.id) })));
    }

    if (route === "POST /api/demo/learn") {
      const ids = (v: any) => (Array.isArray(v) ? v : []).slice(0, 50).map((x: any) => String(x?.id ?? "")).filter(Boolean), ok = { people: ids(body?.people), lists: ids(body?.lists) };
      const learned = applyLearn(cleanLearned(body?.learned, ok), body?.op, ok, uid);
      return typeof learned === "string" ? json({ error: learned }, 400) : json({ learned });
    }
    if (route === "POST /api/demo/lists") {
      const lists = applyListOp(cleanLists(body?.lists), body?.op, uid);
      return typeof lists === "string" ? json({ error: lists }, 400) : json({ lists });
    }

    const ip = req.headers.get("cf-connecting-ip") || "unknown";

    if (route === "POST /api/family/create") {              // new family: family name + password, no email needed
      const handle = normHandle(body?.family), pw = String(body?.password || ""), name = String(body?.name || "").trim().slice(0, 40);
      const badH = handleProblem(handle); if (badH) return json({ error: badH }, 400);
      const badP = pwProblem(pw); if (badP) return json({ error: badP }, 400);
      if (!name) return json({ error: "Please enter your name." }, 400);
      if (await env.DB.prepare("SELECT 1 FROM families WHERE handle = ?").bind(handle).first()) return json({ error: `The family name “${handle}” is taken. Try another one.` }, 409);
      const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM families").first<{ n: number }>())?.n ?? 0;
      if (n >= num(env.MAX_FAMILIES, 50)) return json({ error: "Sign-ups are full right now. Please try again later." }, 503);
      if (!(await take(env, "ip:" + ip, "signup", 5))) return json({ error: "Too many new planners from this network today. Try again tomorrow." }, 429);
      const fid = uid(), now = Date.now();
      const tz = validTz(String(body?.tz || "")) ? String(body.tz) : "UTC";
      const me: Person = { id: uid(), name, email: "", tz, relation: "me", summaryHour: 7, token: secret() };
      const d: Data = { ...emptyData(), people: [me] };
      try {
        await env.DB.prepare("INSERT INTO families (id, owner_email, data, created_at, updated_at, handle, password_hash) VALUES (?, '', ?, ?, ?, ?, ?)")
          .bind(fid, JSON.stringify(d), now, now, handle, await hashPassword(pw)).run();
      } catch { return json({ error: `The family name “${handle}” is taken. Try another one.` }, 409); }
      return startSession(env, fid);
    }

    if (route === "POST /api/family/login") {               // family name + family password
      const handle = normHandle(body?.family), pw = String(body?.password || "");
      if ((await used(env, "fam:" + handle, "fail")) >= 10 || (await used(env, "ip:" + ip, "fail")) >= 30)
        return json({ error: "Too many wrong passwords. Use “Forgot password?” or try again tomorrow." }, 429);
      const f = await env.DB.prepare("SELECT id, password_hash FROM families WHERE handle = ?").bind(handle).first<{ id: string; password_hash: string | null }>();
      if (!f || !(await checkPassword(pw, f.password_hash))) {
        await take(env, "fam:" + handle, "fail", 1e9); await take(env, "ip:" + ip, "fail", 1e9);
        return json({ error: "Wrong family name or password." }, 401);
      }
      return startSession(env, f.id);
    }

    if (route === "POST /api/family/forgot") {              // email a reset link to the family's confirmed people
      const handle = normHandle(body?.family);
      const generic = json({ ok: true, note: "If that family has someone with a confirmed email, we sent them a link to set a new password." });
      if (!(await take(env, "fam:" + handle, "forgot", 3)) || !(await take(env, "ip:" + ip, "forgot", 10))) return json({ error: "Too many reset emails today. Try again tomorrow." }, 429);
      const f = await env.DB.prepare("SELECT id FROM families WHERE handle = ?").bind(handle).first<{ id: string }>();
      const d = f && (await loadFamily(env, f.id));
      const to = d ? d.people.filter(canEmail) : [];
      if (!f || !to.length) return generic;
      const token = secret();
      await env.DB.prepare("INSERT INTO login_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)").bind(await sha(token), f.id, Date.now() + 30 * 60000).run();
      const link = `${origin}/signin?t=${token}`;
      for (const p of to) {
        try {
          await sendLimited(env, f.id, () => sendMail(env, p, "Reset your Family Planner password",
            layout(`Hi ${p.name}!`, `<p style="font-size:15px;line-height:1.55;margin:0">Someone asked to reset the password for the family planner <b>${esc(handle)}</b>. Tap the button to choose a new family password. The link works once and expires in 30 minutes.</p><p style="font-size:14px;color:#8a7f8f">If nobody in your family asked for this, ignore this email. The password stays the same.</p>`, link, linkFor(origin, "unsubscribe", f.id, p), "Set a new password"),
            `Reset the password for family planner ${handle}: ${link} (expires in 30 minutes)`));
        } catch (e) { console.warn("reset email failed", e); }
      }
      return generic;
    }

    if (route === "POST /api/family/reset") {               // the set-new-password page opened from that email
      const token = String(body?.token || ""), pw = String(body?.password || "");
      if (!/^[a-f0-9]{48}$/.test(token)) return json({ error: "This link is not valid." }, 400);
      const bad = pwProblem(pw); if (bad) return json({ error: bad }, 400);
      const row = await env.DB.prepare("DELETE FROM login_tokens WHERE token_hash = ? AND expires_at > ? RETURNING email AS fid").bind(await sha(token), Date.now()).first<{ fid: string }>();
      if (!row) return json({ error: "This link has expired or was already used. Please ask for a new one." }, 400);
      const f = await env.DB.prepare("SELECT handle FROM families WHERE id = ?").bind(row.fid).first<{ handle: string }>();
      if (!f) return json({ error: "This planner no longer exists." }, 400);
      await env.DB.batch([
        env.DB.prepare("UPDATE families SET password_hash = ? WHERE id = ?").bind(await hashPassword(pw), row.fid),
        env.DB.prepare("DELETE FROM push_subs WHERE family_id = ?").bind(row.fid),
        env.DB.prepare("DELETE FROM sessions WHERE family_id = ?").bind(row.fid),          // log out every device
        env.DB.prepare("DELETE FROM usage WHERE scope = ? AND kind = 'fail'").bind("fam:" + f.handle),
      ]);
      return startSession(env, row.fid);
    }

    if (route === "POST /api/person-link") {                // confirm or unsubscribe from an email link
      const [fid, pid, tok] = String(body?.t || "").split(".");
      const d = fid && (await loadFamily(env, fid));
      const p = d && d.people.find(x => x.id === pid);
      if (!d || !p || !p.token || tok !== p.token) return json({ error: "This link is not valid any more." }, 400);
      if (body?.action !== "confirm" && body?.action !== "unsubscribe") return json({ name: p.name, confirmed: !!p.confirmed, unsubscribed: !!p.unsubscribed });
      const saved = await updateFamily(env, fid, d => {
        const q = d.people.find(x => x.id === pid && x.token === tok); if (!q) return "This link is not valid any more.";
        if (body.action === "confirm") { q.confirmed = true; q.unsubscribed = false; } else q.unsubscribed = true;
      });
      if (typeof saved === "string") return json({ error: saved }, 400);
      return json({ ok: true, name: p.name });
    }

    if (route === "POST /api/logout") {
      const c = /(?:^|;\s*)pps=([a-f0-9]{48})/.exec(req.headers.get("cookie") || "");
      if (c) { const sid = await sha(c[1]); await env.DB.batch([env.DB.prepare("DELETE FROM push_subs WHERE sid_hash = ?").bind(sid), env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(sid)]); }
      return json({ ok: true }, 200, { "set-cookie": "pps=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
    }

    /* --- signed-in routes --- */
    const s = await session(req, env);
    if (!s) return json({ error: "login" }, 401);
    const d = await loadFamily(env, s.familyId);
    if (!d) return json({ error: "login" }, 401);
    const now = new Date();
    const save = async (change: (d: Data) => string | void) => {
      const r = await updateFamily(env, s.familyId, change);
      return typeof r === "string" ? json({ error: r }, 400) : json({ ok: true });
    };

    switch (route) {
      case "GET /api/state":
        return json({
          people: d.people.map(publicPerson), tasks: d.tasks, agenda: agendaView(d, now), lists: d.lists ?? starterLists(), learned: d.learned ?? [],
          account: { family: s.handle },
          features: { email: !!(env.BREVO_API_KEY && env.SENDER_EMAIL), pushKey: env.VAPID_PRIVATE_KEY ? env.VAPID_PUBLIC_KEY ?? "" : "" },
        });

      case "PUT /api/people": {
        const incoming = Array.isArray(body?.people) ? body.people : [];
        if (incoming.length > 10) return json({ error: "Up to 10 people per family." }, 400);
        let toInvite: Person[] = [];
        const saved = await updateFamily(env, s.familyId, d => {
          const list = mergePeople(d.people, incoming, body?.base).map((p: any) => cleanPerson(p, d.people.find(x => x.id === p?.id)));
          const bad = list.find(x => typeof x === "string"); if (bad) return bad as string;
          const people = list as Person[];
          if (!people.length) return "Keep at least one person.";
          if (people.length > 10) return "Up to 10 people per family.";
          d.people = people;
          const ids = new Set(people.map(p => p.id));
          d.tasks = d.tasks.filter(t => ids.has(t.forPerson)).map(t => ({ ...t, notify: t.notify.filter(i => ids.has(i)) }));
          toInvite = people.filter(p => p.email && !p.confirmed && !p.unsubscribed && p.invitedDay !== today());
          for (const p of toInvite) p.invitedDay = today();   // claimed here, so two saves never invite twice
        });
        if (typeof saved === "string") return json({ error: saved }, 400);
        const owner = (saved.people.find(p => p.relation === "me") || saved.people[0]).name;
        const invited: string[] = [], failed: string[] = [], failedIds = new Set<string>();
        for (const p of toInvite) {
          try { await sendInvite(env, origin, s.familyId, owner, p); invited.push(p.name); }
          catch (e: any) { failed.push(`${p.name}: ${e?.message || "email failed"}`); failedIds.add(p.id); }
        }
        if (failedIds.size) await updateFamily(env, s.familyId, d => { for (const p of d.people) if (failedIds.has(p.id)) p.invitedDay = undefined; });
        return json({ ok: true, invited, failed });
      }
      case "POST /api/tasks": {
        const items = Array.isArray(body?.tasks) ? body.tasks : [body?.task];
        return save(d => {
          const clean = items.map((t: any) => cleanTask(t, d.people));
          const bad = clean.find((x: any) => typeof x === "string"); if (bad) return bad;
          for (const t of clean as Task[]) { const i = d.tasks.findIndex(x => x.id === t.id); if (i >= 0) d.tasks[i] = t; else d.tasks.push(t); }
          if (d.tasks.length > 200) return "Too many tasks (200 max).";
        });
      }
      case "POST /api/tasks/delete":
        return save(d => { d.tasks = d.tasks.filter(t => t.id !== body?.id); });
      case "POST /api/lists": {
        const saved = await updateFamily(env, s.familyId, d => {
          const next = applyListOp(d.lists ?? starterLists(), body?.op, uid);
          if (typeof next === "string") return next;
          d.lists = next;
        });
        return typeof saved === "string" ? json({ error: saved }, 400) : json({ lists: saved.lists });
      }
      case "POST /api/learn": {                             // what this family teaches its planner, or wants it to forget
        const saved = await updateFamily(env, s.familyId, d => {
          const next = applyLearn(d.learned ?? [], body?.op, { people: d.people.map(p => p.id), lists: (d.lists ?? starterLists()).map(l => l.id) }, uid);
          if (typeof next === "string") return next;
          d.learned = next;
        });
        return typeof saved === "string" ? json({ error: saved }, 400) : json({ learned: saved.learned });
      }
      case "POST /api/done": {
        const k = `${body?.taskId}|${body?.ymd}`;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(body?.ymd)) return json({ error: "Unknown task." }, 400);
        return save(d => {
          if (!d.tasks.some(t => t.id === body?.taskId)) return "Unknown task.";
          if (body.done) d.done[k] = true; else delete d.done[k];
        });
      }
      case "POST /api/parse": {
        const text = String(body?.text || "").trim().slice(0, 1500); if (!text) return json({ error: "Type what to plan." }, 400);
        return json(parseText(text, d.people, now, d.lists ?? starterLists(), d.learned ?? []));
      }
      case "POST /api/push": {                              // this device wants notifications for one person
        const { endpoint, p256dh, auth, personId } = body ?? {};
        if (!okKeys(p256dh, auth) || !(okEndpoint(endpoint) || (env.DEV_PUSH_ANY === "1" && /^http:\/\/127\.0\.0\.1:/.test(endpoint)))) return json({ error: "This browser's notifications are not supported." }, 400);
        if (!d.people.some(p => p.id === personId)) return json({ error: "Pick whose device this is." }, 400);
        const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE family_id = ? AND endpoint <> ?").bind(s.familyId, endpoint).first<{ n: number }>())?.n ?? 0;
        if (n >= 20) return json({ error: "Up to 20 devices per family." }, 400);
        await env.DB.prepare(`INSERT INTO push_subs (endpoint, family_id, person_id, p256dh, auth, sid_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (endpoint) DO UPDATE SET family_id = excluded.family_id, person_id = excluded.person_id, p256dh = excluded.p256dh, auth = excluded.auth, sid_hash = excluded.sid_hash`)
          .bind(endpoint, s.familyId, personId, p256dh, auth, s.sid, Date.now()).run();
        return json({ ok: true });
      }
      case "POST /api/push/off":
        await env.DB.prepare("DELETE FROM push_subs WHERE family_id = ? AND endpoint = ?").bind(s.familyId, String(body?.endpoint || "")).run();
        return json({ ok: true });
      case "POST /api/push/test": {
        const p = d.people.find(x => x.id === body?.personId); if (!p) return json({ error: "Unknown person." }, 400);
        if (!(await take(env, s.familyId, "pushtest", 30))) return json({ error: "Enough tests for today." }, 429);
        const r = await pushTo(env, s.familyId, p.id, { title: "🔔 It works!", body: `Reminders for ${p.name} will look like this.`, tag: "test" });
        return r.sent ? json({ ok: true }) : json({ error: r.failed ? "The notification service had a problem. Try again." : "No device is set up for this person." }, 502);
      }
      case "POST /api/test-email": {
        const p = d.people.find(x => x.id === body?.personId); if (!p) return json({ error: "Unknown person." }, 400);
        if (!canEmail(p)) return json({ error: p.unsubscribed ? `${p.name} turned emails off.` : `${p.name} hasn't confirmed yet. They need to tap the link in the invitation email.` }, 400);
        try {
          if (body?.kind === "morning") await sendMorning(env, origin, s.familyId, d, p, zoned(now, p.tz).ymd);
          else await sendLimited(env, s.familyId, () => sendMail(env, p, "✅ Family Planner test", layout(`Hi ${p.name}!`, `<p>This is a test. Reminders from your family planner will look like this.</p>`, origin, linkFor(origin, "unsubscribe", s.familyId, p)), "Test from Family Planner\n\nStop these emails: " + linkFor(origin, "unsubscribe", s.familyId, p)));
          return json({ ok: true });
        } catch (e: any) { return json({ error: e?.message || "Email failed." }, 502); }
      }
      case "POST /api/family/password": {
        const f = await env.DB.prepare("SELECT password_hash FROM families WHERE id = ?").bind(s.familyId).first<{ password_hash: string | null }>();
        if (!(await checkPassword(String(body?.current || ""), f?.password_hash ?? null))) return json({ error: "The current password is wrong." }, 400);
        const bad = pwProblem(String(body?.password || "")); if (bad) return json({ error: bad }, 400);
        await env.DB.batch([
          env.DB.prepare("UPDATE families SET password_hash = ? WHERE id = ?").bind(await hashPassword(String(body.password)), s.familyId),
          env.DB.prepare("DELETE FROM sessions WHERE family_id = ? AND id_hash <> ?").bind(s.familyId, s.sid),   // log out every other device
          env.DB.prepare("DELETE FROM push_subs WHERE family_id = ? AND sid_hash <> ?").bind(s.familyId, s.sid),
          env.DB.prepare("DELETE FROM login_tokens WHERE email = ?").bind(s.familyId),                                     // cancel unused reset links
        ]);
        return json({ ok: true });
      }
      case "POST /api/account/delete": {
        if (normHandle(body?.confirm) !== s.handle) return json({ error: "Type your family name to confirm." }, 400);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM families WHERE id = ?").bind(s.familyId),
          env.DB.prepare("DELETE FROM push_subs WHERE family_id = ?").bind(s.familyId),
          env.DB.prepare("DELETE FROM users WHERE family_id = ?").bind(s.familyId),
          env.DB.prepare("DELETE FROM sessions WHERE family_id = ?").bind(s.familyId),
          env.DB.prepare("DELETE FROM sent WHERE key LIKE ?").bind(`%:${s.familyId}:%`),
        ]);
        return json({ ok: true }, 200, { "set-cookie": "pps=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" });
      }
    }
    return json({ error: "Not found" }, 404);
  },

  async scheduled(_ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runSchedule(env, new Date()).then(s => { if (s.length) console.log("sent", s.length); }));
  },
};
