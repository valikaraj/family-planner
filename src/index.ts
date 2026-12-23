// Family Planner: a Cloudflare Worker that serves the planner, stores it in KV,
// and every minute emails the reminders and morning plans that are due.
import {
  type Data, type Person, type Task, type Occurrence, type Repeat,
  addDays, agendaFor, dueReminders, emptyData, fmtDay, fmtTime, tzOf, validTz, zoned,
} from "./schedule.ts";
import { parseTasks, morningNote } from "./ai.ts";
import { layout, row, sendMail, esc } from "./email.ts";

export interface Env {
  PLANNER: KVNamespace;
  ASSETS: Fetcher;
  APP_PASSCODE?: string;
  ANTHROPIC_API_KEY?: string;
  BREVO_API_KEY?: string;
  SENDER_EMAIL?: string;
  APP_URL?: string;
}

const DATA_KEY = "data";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const uid = () => crypto.randomUUID().slice(0, 8);

async function load(env: Env): Promise<Data> {
  const d = await env.PLANNER.get<Data>(DATA_KEY, "json");
  return d ? { ...emptyData(), ...d } : emptyData();
}
async function save(env: Env, d: Data) {
  // keep only the last 45 days of check marks
  const cutoff = addDays(new Date().toISOString().slice(0, 10), -45);
  for (const k of Object.keys(d.done)) if (k.split("|")[1] < cutoff) delete d.done[k];
  await env.PLANNER.put(DATA_KEY, JSON.stringify(d));
}

/* ---------- passcode login (cookie holds a hash of the passcode) ---------- */
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("family-planner:" + s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function safeEq(a: string, b: string) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
async function authed(req: Request, env: Env) {
  if (!env.APP_PASSCODE) return false;
  const c = /(?:^|;\s*)pp=([a-f0-9]{64})/.exec(req.headers.get("cookie") || "");
  return !!c && safeEq(c[1], await sha(env.APP_PASSCODE));
}

/* ---------- validation ---------- */
function cleanPerson(p: any): Person | string {
  const name = String(p?.name || "").trim().slice(0, 40);
  const email = String(p?.email || "").trim().slice(0, 120);
  const tz = String(p?.tz || "").trim();
  const relation = ["me", "parent", "family"].includes(p?.relation) ? p.relation : "family";
  const summaryHour = Number.isInteger(p?.summaryHour) && p.summaryHour >= -1 && p.summaryHour <= 23 ? p.summaryHour : 7;
  if (!name) return "Name is required.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return `${name}: please enter a valid email.`;
  if (!validTz(tz)) return `${name}: unknown time zone "${tz}".`;
  return { id: typeof p?.id === "string" && /^[a-z0-9-]{1,40}$/.test(p.id) ? p.id : uid(), name, email, tz, relation, summaryHour };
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
    title, notes: String(t?.notes || "").slice(0, 400), forPerson: t.forPerson, time: t.time, repeat,
    remindBefore: Math.max(0, Math.min(10080, Math.round(Number(t?.remindBefore) || 0))),
    notify: [...new Set((t?.notify || []).filter((id: string) => ids.has(id)))] as string[],
    category: cats.includes(t?.category) ? t.category : "other",
    active: t?.active !== false,
  };
}

/* ---------- agenda for the UI ---------- */
function agendaView(d: Data, now: Date, days = 7) {
  return d.people.map(p => {
    const today = zoned(now, p.tz).ymd;
    return {
      person: p.id, today, localTime: fmtTime(now, p.tz),
      days: Array.from({ length: days }, (_, i) => {
        const ymd = addDays(today, i);
        return {
          ymd, label: fmtDay(ymd),
          items: agendaFor(d, p, ymd).map(o => ({
            taskId: o.task.id, ymd: o.ymd, title: o.task.title, category: o.task.category, notes: o.task.notes,
            time: fmtTime(o.at, p.tz), at: o.at.toISOString(),
            otherTimes: d.people.filter(q => q.tz !== p.tz).map(q => ({ name: q.name, time: fmtTime(o.at, q.tz) })),
            done: !!d.done[`${o.task.id}|${o.ymd}`],
          })),
        };
      }),
    };
  });
}

/* ---------- emails ---------- */
const ICON: Record<string, string> = { medicine: "💊", doctor: "🩺", call: "📞", bills: "🧾", errand: "🛒", health: "🚶", other: "📝" };

async function sendReminder(env: Env, d: Data, o: Occurrence, to: Person) {
  const forP = d.people.find(p => p.id === o.task.forPerson)!;
  const when = fmtTime(o.at, to.tz) + (forP.tz !== to.tz ? ` your time (${fmtTime(o.at, forP.tz)} for ${forP.name})` : "");
  const lead = o.task.remindBefore ? `in ${o.task.remindBefore >= 60 ? Math.round(o.task.remindBefore / 60) + " hour(s)" : o.task.remindBefore + " min"}` : "now";
  const subject = `${ICON[o.task.category] || ""} ${o.task.title} · ${lead === "now" ? "now" : fmtTime(o.at, to.tz)}`.trim();
  const body = `<p style="font-size:16px;margin:0 0 8px">${esc(o.task.title)} is ${lead === "now" ? "due <b>now</b>" : `coming up <b>${esc(lead)}</b>`}.</p>
<p style="margin:0;color:#5d5562">When: <b>${esc(when)}</b></p>${o.task.notes ? `<p style="margin:10px 0 0;color:#5d5562">${esc(o.task.notes)}</p>` : ""}`;
  await sendMail(env, to, subject, layout(o.task.title, body, env.APP_URL || ""), `${o.task.title} — ${when}. ${o.task.notes}`);
}

async function sendMorning(env: Env, d: Data, p: Person, ymd: string) {
  const items = agendaFor(d, p, ymd);
  const lines = items.map(o => `${fmtTime(o.at, p.tz)} ${o.task.title}`);
  let note = "";
  if (env.ANTHROPIC_API_KEY) { try { note = await morningNote(env.ANTHROPIC_API_KEY, p, lines); } catch (e) { console.warn("morning note failed", e); } }
  if (!note) note = items.length ? `You have ${items.length} thing${items.length > 1 ? "s" : ""} planned today.` : "Nothing is planned today. Enjoy the day!";
  const body = `<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${esc(note)}</p>` +
    (items.map(o => row(fmtTime(o.at, p.tz), `${ICON[o.task.category] || ""} ${o.task.title}`, o.task.notes)).join("") || "");
  await sendMail(env, p, `☀️ ${p.name}'s plan for ${fmtDay(ymd)}`, layout(`Good morning, ${p.name}!`, body, env.APP_URL || ""), [note, ...lines].join("\n"));
}

async function runSchedule(env: Env, now: Date) {
  const d = await load(env);
  const sent: string[] = [];
  // reminders (window of 3 minutes tolerates a skipped cron run; the sent log prevents duplicates)
  for (const o of dueReminders(d, now, 3 * 60000)) {
    if (d.done[`${o.task.id}|${o.ymd}`]) continue;
    for (const pid of o.task.notify) {
      const to = d.people.find(p => p.id === pid); if (!to) continue;
      const key = `sent:${o.task.id}:${o.ymd}:${pid}`;
      if (await env.PLANNER.get(key)) continue;
      await env.PLANNER.put(key, "1", { expirationTtl: 3 * 86400 });
      try { await sendReminder(env, d, o, to); sent.push(key); } catch (e) { console.error("reminder failed", key, e); await env.PLANNER.delete(key); }
    }
  }
  // morning plans
  for (const p of d.people) {
    if (p.summaryHour < 0) continue;
    const z = zoned(now, p.tz);
    if (z.h !== p.summaryHour || z.mi > 5) continue;
    const key = `morning:${p.id}:${z.ymd}`;
    if (await env.PLANNER.get(key)) continue;
    await env.PLANNER.put(key, "1", { expirationTtl: 3 * 86400 });
    try { await sendMorning(env, d, p, z.ymd); sent.push(key); } catch (e) { console.error("morning failed", key, e); await env.PLANNER.delete(key); }
  }
  return sent;
}

/* ---------- HTTP ---------- */
export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/demo" || url.pathname === "/demo/") return env.ASSETS.fetch(new Request(new URL("/", url), req));
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    if (!env.APP_URL) env.APP_URL = url.origin;

    if (url.pathname === "/api/login" && req.method === "POST") {
      const { passcode } = await req.json<any>().catch(() => ({}));
      if (!env.APP_PASSCODE) return json({ error: "The planner has no passcode set yet (APP_PASSCODE)." }, 500);
      if (typeof passcode !== "string" || !safeEq(await sha(passcode), await sha(env.APP_PASSCODE))) {
        await new Promise(r => setTimeout(r, 800));
        return json({ error: "Wrong passcode." }, 401);
      }
      return new Response(JSON.stringify({ ok: true }), { headers: {
        "content-type": "application/json",
        "set-cookie": `pp=${await sha(env.APP_PASSCODE)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${90 * 86400}`,
      } });
    }
    if (url.pathname === "/api/logout") return new Response("{}", { headers: { "set-cookie": "pp=; Path=/; Max-Age=0" } });

    // Public demo: the browser keeps a sample family in localStorage and sends it here only to have the
    // agenda computed. Nothing is stored, no email is sent and no AI is called.
    if (url.pathname === "/api/demo/agenda" && req.method === "POST") {
      const raw = await req.text();
      if (raw.length > 60000) return json({ error: "Demo data too large." }, 413);
      let b: any; try { b = JSON.parse(raw); } catch { return json({ error: "Bad demo data." }, 400); }
      const people = (Array.isArray(b?.people) ? b.people : []).slice(0, 8).map(cleanPerson);
      const badP = people.find((x: any) => typeof x === "string"); if (badP) return json({ error: badP }, 400);
      const tasks = (Array.isArray(b?.tasks) ? b.tasks : []).slice(0, 60).map((t: any) => cleanTask(t, people as Person[]));
      const badT = tasks.find((x: any) => typeof x === "string"); if (badT) return json({ error: badT }, 400);
      const done: Record<string, true> = {};
      for (const k of Object.keys(b?.done || {}).slice(0, 500)) if (/^[a-z0-9-]{1,40}\|\d{4}-\d{2}-\d{2}$/.test(k)) done[k] = true;
      const dd: Data = { people: people as Person[], tasks: tasks as Task[], done };
      return json({ people: dd.people, tasks: dd.tasks, done, agenda: agendaView(dd, new Date()), features: { ai: true, email: false }, demo: true });
    }

    if (!(await authed(req, env))) return json({ error: "login" }, 401);

    const now = new Date();
    const d = await load(env);
    const body = req.method === "GET" ? null : await req.json<any>().catch(() => ({}));

    switch (`${req.method} ${url.pathname}`) {
      case "GET /api/state":
        return json({ people: d.people, tasks: d.tasks, agenda: agendaView(d, now),
          features: { ai: !!env.ANTHROPIC_API_KEY, email: !!(env.BREVO_API_KEY && env.SENDER_EMAIL) } });

      case "PUT /api/people": {
        const list = (body?.people || []).map(cleanPerson);
        const bad = list.find((x: any) => typeof x === "string"); if (bad) return json({ error: bad }, 400);
        if (list.length > 12) return json({ error: "Up to 12 people." }, 400);
        d.people = list as Person[];
        const ids = new Set(d.people.map(p => p.id));
        d.tasks = d.tasks.filter(t => ids.has(t.forPerson)).map(t => ({ ...t, notify: t.notify.filter(i => ids.has(i)) }));
        await save(env, d); return json({ ok: true });
      }
      case "POST /api/tasks": {
        const items = Array.isArray(body?.tasks) ? body.tasks : [body?.task];
        const clean = items.map((t: any) => cleanTask(t, d.people));
        const bad = clean.find((x: any) => typeof x === "string"); if (bad) return json({ error: bad }, 400);
        for (const t of clean as Task[]) { const i = d.tasks.findIndex(x => x.id === t.id); if (i >= 0) d.tasks[i] = t; else d.tasks.push(t); }
        if (d.tasks.length > 300) return json({ error: "Too many tasks (300 max)." }, 400);
        await save(env, d); return json({ ok: true });
      }
      case "POST /api/tasks/delete":
        d.tasks = d.tasks.filter(t => t.id !== body?.id); await save(env, d); return json({ ok: true });
      case "POST /api/done": {
        const k = `${body?.taskId}|${body?.ymd}`;
        if (!d.tasks.some(t => t.id === body?.taskId) || !/^\d{4}-\d{2}-\d{2}$/.test(body?.ymd)) return json({ error: "Unknown task." }, 400);
        if (body.done) d.done[k] = true; else delete d.done[k];
        await save(env, d); return json({ ok: true });
      }
      case "POST /api/parse": {
        if (!env.ANTHROPIC_API_KEY) return json({ error: "AI is not set up yet (ANTHROPIC_API_KEY)." }, 400);
        if (!d.people.length) return json({ error: "Add the people first (Settings)." }, 400);
        const text = String(body?.text || "").trim().slice(0, 1500); if (!text) return json({ error: "Type what to plan." }, 400);
        try { return json(await parseTasks(env.ANTHROPIC_API_KEY, text, d.people, now)); }
        catch (e: any) { console.error(e); return json({ error: "The AI could not read that. " + (e?.message || "") }, 502); }
      }
      case "POST /api/test-email": {
        const p = d.people.find(x => x.id === body?.personId); if (!p) return json({ error: "Unknown person." }, 400);
        try {
          if (body?.kind === "morning") await sendMorning(env, d, p, zoned(now, p.tz).ymd);
          else await sendMail(env, p, "✅ Family Planner test", layout(`Hi ${p.name}!`, `<p>This is a test. Reminders from your family planner will look like this.</p>`, env.APP_URL || ""), "Test from Family Planner");
          return json({ ok: true });
        } catch (e: any) { return json({ error: e?.message || "Email failed." }, 502); }
      }
    }
    return json({ error: "Not found" }, 404);
  },

  async scheduled(_ev: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(runSchedule(env, new Date()).then(s => { if (s.length) console.log("sent", s); }));
  },
} satisfies ExportedHandler<Env>;

export { runSchedule, tzOf };
