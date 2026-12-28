// Time-zone aware scheduling. Pure functions, no I/O, so they can be tested with plain Node.

import type { Learned } from "./learn.ts";
import type { FamilyList } from "./lists.ts";

export type Relation = "me" | "parent" | "family";

export interface Person {
  id: string;
  name: string;
  email: string;
  tz: string;            // IANA time zone, e.g. "Asia/Kolkata"
  relation: Relation;
  summaryHour: number;   // local hour for the morning plan email (0-23), -1 = off
  confirmed?: boolean;   // agreed (by email link) to receive emails; the account owner is confirmed at login
  unsubscribed?: boolean;
  token?: string;        // secret for this person's confirm / unsubscribe links
  invitedDay?: string;   // last day a confirmation email was sent (one per day at most)
}

export type Repeat =
  | { type: "once"; date: string }          // YYYY-MM-DD in the task's time zone
  | ({ type: "daily" } & Course)
  | ({ type: "weekly"; days: number[] } & Course);     // 0 = Sunday ... 6 = Saturday
/** First and last day of something that repeats only for a while. Missing = no limit. */
export interface Course { from?: string; until?: string; }

/** Extra details that make a task an appointment. */
export interface Appointment { with: string; place: string; phone: string; after: string; }   // after: what was said at the visit

export interface Task {
  id: string;
  title: string;
  notes: string;
  forPerson: string;     // whose day/time zone the time is in
  time: string;          // HH:MM in the task's time zone
  tz?: string;           // the task's own time zone; missing = forPerson's
  repeat: Repeat;
  remindBefore: number;  // minutes before the time to send the reminder
  notify: string[];      // person ids who get the reminder email
  category: Category;
  active: boolean;
  remindAlso?: number;   // minutes before the time for a second reminder (0 or missing = none)
  appt?: Appointment;
  alertAfter?: number;   // minutes after the time to alert the family if it is not checked off (0 or missing = off)
}

export type Category = "medicine" | "doctor" | "call" | "bills" | "errand" | "health" | "other";

export interface Data {
  people: Person[];
  tasks: Task[];
  done: Record<string, true>;   // `${taskId}|${YYYY-MM-DD}`
  learned?: Learned[];          // nicknames, usual times and lists this family taught the planner
  lists?: FamilyList[];         // shared lists; missing until the family first changes one
}

export interface Occurrence {
  task: Task;
  ymd: string;           // date in the task's own time zone
  at: Date;              // the task time, as an instant
  remindAt: Date;
  second?: true;         // this is the extra reminder (remindAlso)
}

const pad = (n: number) => String(n).padStart(2, "0");

// Building a formatter is slow (the server only gets about 10 ms per request), so each one is made once and kept.
const kept = new Map<string, Intl.DateTimeFormat>();
function formatter(kind: string, tz: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${kind}|${tz}`; let f = kept.get(key);
  if (!f) { if (kept.size > 200) kept.clear(); kept.set(key, f = new Intl.DateTimeFormat("en-US", { timeZone: tz, ...options })); }
  return f;
}

/** Calendar parts of an instant as seen in a time zone. */
export function zoned(at: Date, tz: string) {
  const f = formatter("parts", tz, {
    hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short",
  });
  const p: Record<string, string> = {};
  for (const part of f.formatToParts(at)) p[part.type] = part.value;
  const y = +p.year, m = +p.month, d = +p.day;
  return {
    y, m, d, h: +p.hour, mi: +p.minute,
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday),
    ymd: `${y}-${pad(m)}-${pad(d)}`,
  };
}

/** The instant when the wall clock in `tz` shows y-m-d h:mi. */
export function localToUtc(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const want = Date.UTC(y, m - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {            // converges in 1-2 steps, also across DST changes
    const z = zoned(new Date(guess), tz);
    const seen = Date.UTC(z.y, z.m - 1, z.d, z.h, z.mi);
    if (seen === want) break;
    guess += want - seen;
  }
  return new Date(guess);
}

export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

/** The last day of a course of `n` days, weeks or months that starts on `from`. */
export function courseEnd(from: string, n: number, unit: "day" | "week" | "month"): string {
  if (unit !== "month") return addDays(from, n * (unit === "week" ? 7 : 1) - 1);
  const [y, m, d] = from.split("-").map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0));   // last day of the month it ends in
  if (d > last.getUTCDate()) return last.toISOString().slice(0, 10);
  return addDays(`${last.toISOString().slice(0, 8)}${pad(d)}`, -1);
}
export const realDate = (s: unknown): s is string => typeof s === "string" && /^20\d\d-\d\d-\d\d$/.test(s) && addDays(s, 0) === s;

export const isAppointment = (t: Task) => !!t.appt || (t.category === "doctor" && t.repeat.type === "once");
/** "with Dr Rao · 📍 City Hospital · 📞 98480 12345" */
export const apptLine = (t: Task) => t.appt ? [t.appt.with && `with ${t.appt.with}`, t.appt.place && `📍 ${t.appt.place}`, t.appt.phone && `📞 ${t.appt.phone}`].filter(Boolean).join(" · ") : "";

const weekdayOf = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

export function occursOn(task: Task, ymd: string): boolean {
  if (!task.active) return false;
  const r = task.repeat;
  if (r.type === "once") return r.date === ymd;
  if ((r.from && ymd < r.from) || (r.until && ymd > r.until)) return false;
  if (r.type === "daily") return true;
  return r.days.includes(weekdayOf(ymd));
}

export function tzOf(task: Task, people: Person[]): string {
  return task.tz || (people.find(p => p.id === task.forPerson)?.tz ?? "UTC");
}
/** "India", "New York", "London" ... */
export const zoneName = (tz: string) => /^Asia\/(Kolkata|Calcutta)$/.test(tz) ? "India" : tz.split("/").pop()!.replace(/_/g, " ");
/** The time as `to` sees it, plus the task's own time when that is different. With `now`, also the day if it is not today. */
export function whenFor(o: Occurrence, to: Person, people: Person[], now?: Date): string {
  let day = "";
  if (now) { const on = zoned(o.at, to.tz).ymd, today = zoned(now, to.tz).ymd; if (on !== today) day = on === addDays(today, 1) ? "Tomorrow, " : `${fmtDay(on)}, `; }
  const tz = tzOf(o.task, people), mine = day + fmtTime(o.at, to.tz);
  if (tz === to.tz) return mine;
  return `${mine} your time (${fmtTime(o.at, tz)} ${o.task.tz ? `${zoneName(tz)} time` : `for ${people.find(p => p.id === o.task.forPerson)?.name ?? "them"}`})`;
}

/** Every occurrence whose task time falls between `from` and `to`. */
export function occurrencesBetween(data: Data, from: Date, to: Date): Occurrence[] {
  const out: Occurrence[] = [];
  for (const task of data.tasks) {
    const tz = tzOf(task, data.people);
    const [h, mi] = task.time.split(":").map(Number);
    let ymd = addDays(zoned(from, tz).ymd, -1);
    const last = addDays(zoned(to, tz).ymd, 1);
    for (let guard = 0; ymd <= last && guard < 400; guard++, ymd = addDays(ymd, 1)) {
      if (!occursOn(task, ymd)) continue;
      const [y, m, d] = ymd.split("-").map(Number);
      const at = localToUtc(y, m, d, h, mi, tz);
      if (at < from || at >= to) continue;
      out.push({ task, ymd, at, remindAt: new Date(at.getTime() - task.remindBefore * 60000) });
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Reminders whose send time is in (now - windowMs, now]. The caller removes ones already sent. */
export function dueReminders(data: Data, now: Date, windowMs: number): Occurrence[] {
  const maxBefore = Math.max(0, ...data.tasks.map(t => Math.max(t.remindBefore, t.remindAlso || 0))) * 60000;
  return occurrencesBetween(data, new Date(now.getTime() - windowMs), new Date(now.getTime() + maxBefore + 60000))
    .flatMap(o => { const also = o.task.remindAlso; return also && also !== o.task.remindBefore ? [o, { ...o, remindAt: new Date(o.at.getTime() - also * 60000), second: true as const }] : [o]; })
    .filter(o => o.remindAt.getTime() <= now.getTime() && o.remindAt.getTime() > now.getTime() - windowMs);
}

/** Tasks whose alert time is in (now - windowMs, now] and that nobody checked off. */
export function missedTasks(data: Data, now: Date, windowMs: number): Occurrence[] {
  const max = Math.max(0, ...data.tasks.map(t => t.alertAfter || 0)) * 60000;
  if (!max) return [];
  return occurrencesBetween(data, new Date(now.getTime() - max - windowMs), now).filter(o => {
    const due = o.at.getTime() + (o.task.alertAfter || 0) * 60000;
    return !!o.task.alertAfter && due <= now.getTime() && due > now.getTime() - windowMs && !data.done[`${o.task.id}|${o.ymd}`];
  });
}
/** Who hears about a missed task: the others on its reminder list, or else the "me" person. */
export function alertPeople(data: Data, task: Task): string[] {
  const others = task.notify.filter(id => id !== task.forPerson);
  return others.length ? others : data.people.filter(p => p.relation === "me").map(p => p.id);
}

/** A person's day (in their own time zone): tasks they are notified about or that are for them. */
export function agendaFor(data: Data, person: Person, ymd: string): Occurrence[] {
  const [y, m, d] = ymd.split("-").map(Number);
  const start = localToUtc(y, m, d, 0, 0, person.tz);
  const end = localToUtc(...(addDays(ymd, 1).split("-").map(Number) as [number, number, number]), 0, 0, person.tz);
  return occurrencesBetween(data, start, end)
    .filter(o => o.task.forPerson === person.id || o.task.notify.includes(person.id));
}

/** Several days for everyone at once: person id -> date (in their time zone) -> tasks. Same result as agendaFor for each day, but worked out once. */
export function agendaForAll(data: Data, now: Date, days: number): Map<string, Map<string, Occurrence[]>> {
  const DAY = 86400000, all = occurrencesBetween(data, new Date(now.getTime() - 2 * DAY), new Date(now.getTime() + (days + 1) * DAY));
  const dates = new Map<string, string[]>();                // time zone -> the date of each task there
  return new Map(data.people.map(p => {
    let ymds = dates.get(p.tz);
    if (!ymds) dates.set(p.tz, ymds = all.map(o => zoned(o.at, p.tz).ymd));
    const mine = new Map<string, Occurrence[]>();
    all.forEach((o, i) => {
      if (o.task.forPerson !== p.id && !o.task.notify.includes(p.id)) return;
      const list = mine.get(ymds![i]); if (list) list.push(o); else mine.set(ymds![i], [o]);
    });
    return [p.id, mine];
  }));
}

/** One line of someone's day, as the page shows it. */
export function agendaItem(d: Data, p: Person, o: Occurrence) {
  return {
    taskId: o.task.id, ymd: o.ymd, title: o.task.title, category: o.task.category, notes: o.task.notes, appt: !!o.task.appt, details: apptLine(o.task),
    time: fmtTime(o.at, p.tz), at: o.at.toISOString(),
    otherTimes: [
      ...(o.task.tz && o.task.tz !== p.tz ? [{ name: `${zoneName(o.task.tz)} time`, time: fmtTime(o.at, o.task.tz), zone: true }] : []),
      ...d.people.filter(q => q.tz !== p.tz).map(q => ({ name: q.name, time: fmtTime(o.at, q.tz), zone: false })),
    ],
    done: !!d.done[`${o.task.id}|${o.ymd}`],
  };
}

export function fmtTime(at: Date, tz: string): string {
  return formatter("time", tz, { hour: "numeric", minute: "2-digit" }).format(at);
}

export function fmtDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return formatter("day", "UTC", { weekday: "long", month: "long", day: "numeric" }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function validTz(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

export function emptyData(): Data { return { people: [], tasks: [], done: {} }; }
