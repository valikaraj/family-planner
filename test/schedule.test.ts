import { addDays as plus, agendaFor as day, agendaForAll as week, zoned as zon } from "../src/schedule.ts";
import { occurrencesBetween as occ, whenFor as wf, zoneName as zn } from "../src/schedule.ts";
import assert from "node:assert/strict";
import { localToUtc, zoned, dueReminders, agendaFor, occurrencesBetween, addDays, type Data } from "../src/schedule.ts";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("ok -", name); };

t("localToUtc India (no DST)", () => {
  assert.equal(localToUtc(2026, 12, 24, 8, 0, "Asia/Kolkata").toISOString(), "2026-12-24T02:30:00.000Z");
});
t("localToUtc US Central in winter and summer (DST)", () => {
  assert.equal(localToUtc(2026, 12, 24, 19, 0, "America/Chicago").toISOString(), "2026-12-25T01:00:00.000Z");
  assert.equal(localToUtc(2026, 7, 1, 19, 0, "America/Chicago").toISOString(), "2026-07-02T00:00:00.000Z");
});
t("zoned round trip", () => {
  const z = zoned(new Date("2026-12-24T02:30:00Z"), "Asia/Kolkata");
  assert.equal(z.ymd, "2026-12-24"); assert.equal(z.h, 8); assert.equal(z.mi, 0); assert.equal(z.weekday, 4);
});
t("addDays across month/year", () => { assert.equal(addDays("2026-12-31", 1), "2027-01-01"); assert.equal(addDays("2027-03-01", -1), "2027-02-28"); });

const data: Data = {
  people: [
    { id: "me", name: "Valika", email: "me@example.com", tz: "America/Chicago", relation: "me", summaryHour: 7 },
    { id: "mom", name: "Mom", email: "mom@example.com", tz: "Asia/Kolkata", relation: "parent", summaryHour: 7 },
  ],
  tasks: [
    { id: "bp", title: "Mom: BP tablet", notes: "", forPerson: "mom", time: "08:00", repeat: { type: "daily" }, remindBefore: 0, notify: ["mom", "me"], category: "medicine", active: true },
    { id: "call", title: "Call Mom", notes: "", forPerson: "me", time: "19:00", repeat: { type: "weekly", days: [0, 3] }, remindBefore: 10, notify: ["me"], category: "call", active: true },
    { id: "doc", title: "Mom: doctor", notes: "", forPerson: "mom", time: "15:00", repeat: { type: "once", date: "2026-12-26" }, remindBefore: 60, notify: ["mom", "me"], category: "doctor", active: true },
    { id: "off", title: "paused", notes: "", forPerson: "mom", time: "09:00", repeat: { type: "daily" }, remindBefore: 0, notify: ["mom"], category: "other", active: false },
  ],
  done: {},
};

t("BP reminder fires at 08:00 IST and not a minute early", () => {
  const at = new Date("2026-12-24T02:30:00Z");
  assert.deepEqual(dueReminders(data, at, 3 * 60000).map(o => o.task.id), ["bp"]);
  assert.deepEqual(dueReminders(data, new Date(at.getTime() - 60000), 3 * 60000).map(o => o.task.id), []);
  assert.deepEqual(dueReminders(data, new Date(at.getTime() + 4 * 60000), 3 * 60000).map(o => o.task.id), []);
});
t("call reminder 10 minutes early, only on Wed/Sun (Chicago)", () => {
  // 2026-12-23 is a Wednesday; 18:50 Chicago = 00:50Z next day
  assert.deepEqual(dueReminders(data, new Date("2026-12-24T00:50:00Z"), 60000).map(o => o.task.id), ["call"]);
  // Thursday: nothing
  assert.deepEqual(dueReminders(data, new Date("2026-12-25T00:50:00Z"), 60000).map(o => o.task.id), []);
});
t("one-time doctor reminder 1 hour before", () => {
  // 15:00 IST on 26th = 09:30Z, minus 60 min = 08:30Z
  assert.deepEqual(dueReminders(data, new Date("2026-12-26T08:30:00Z"), 60000).map(o => o.task.id), ["doc"]);
});
t("paused task never appears", () => {
  assert.ok(!occurrencesBetween(data, new Date("2026-12-20T00:00:00Z"), new Date("2026-12-30T00:00:00Z")).some(o => o.task.id === "off"));
});
t("my agenda shows Mom's 08:00 IST tablet on the previous evening in Chicago", () => {
  // 08:00 IST Dec 24 = 20:30 Chicago Dec 23
  const a = agendaFor(data, data.people[0], "2026-12-23").map(o => o.task.id);
  assert.ok(a.includes("bp") && a.includes("call"), a.join(","));
});
console.log(`\n${n} tests passed`);

{ // a task can have its own time zone, with only one person in the family
  const me = { id: "me", name: "V", email: "", tz: "America/Chicago", relation: "me" as const, summaryHour: 7 };
  const task = { id: "t", title: "T", notes: "", forPerson: "me", time: "08:00", tz: "Asia/Kolkata", repeat: { type: "daily" as const }, remindBefore: 0, notify: ["me"], category: "other" as const, active: true };
  const [o] = occ({ people: [me], tasks: [task], done: {} }, new Date("2026-12-24T00:00:00Z"), new Date("2026-12-24T12:00:00Z"));
  assert.equal(o.at.toISOString(), "2026-12-24T02:30:00.000Z");
  assert.equal(wf(o, me, [me]).replace(/\u202f/g, " "), "8:30 PM your time (8:00 AM India time)");
  assert.equal(zn("America/New_York"), "New York");
  console.log("ok - a task can use its own time zone");
}

{ // the fast whole-week agenda gives exactly what agendaFor gives, also when clocks change
  const zones = ["America/Chicago", "Asia/Kolkata", "Pacific/Auckland", "Pacific/Honolulu"];
  const people = zones.map((tz, i) => ({ id: "p" + i, name: "P" + i, email: "", tz, relation: "family" as const, summaryHour: 7 }));
  const tasks = Array.from({ length: 16 }, (_, i) => ({ id: "t" + i, title: "T", notes: "", forPerson: "p" + (i % 4), time: `${String((i * 5) % 24).padStart(2, "0")}:${i % 2 ? "30" : "00"}`, repeat: i % 3 ? { type: "daily" as const } : { type: "weekly" as const, days: [0, 6] },
    remindBefore: 0, notify: ["p" + ((i + 1) % 4)], category: "other" as const, active: true, ...(i % 5 ? {} : { tz: "Europe/London" }) }));
  const d = { people, tasks, done: {} }; let n = 0;
  for (const when of ["2026-12-24T20:00:00Z", "2027-03-11T05:59:00Z", "2027-03-26T12:00:00Z", "2027-10-30T23:59:00Z"]) {
    const now = new Date(when), all = week(d, now, 7);
    for (const p of people) for (let i = 0; i < 7; i++) { const ymd = plus(zon(now, p.tz).ymd, i); assert.deepEqual(all.get(p.id)!.get(ymd) ?? [], day(d, p, ymd)); n++; }
  }
  console.log(`ok - fast agenda matches the simple one (${n} days checked)`);
}

{ // courses, second reminders and appointments
  const { courseEnd, occursOn, realDate, isAppointment, agendaItem } = await import("../src/schedule.ts");
  for (const [a, n, u, want] of [["2026-12-28", 2, "week", "2027-01-10"], ["2026-12-28", 1, "month", "2027-01-27"], ["2027-01-31", 1, "month", "2027-02-28"], ["2027-01-30", 1, "month", "2027-02-28"], ["2027-01-01", 1, "month", "2027-01-31"], ["2028-01-31", 1, "month", "2028-02-29"], ["2027-03-15", 3, "month", "2027-06-14"], ["2026-12-28", 1, "day", "2026-12-28"]] as const) assert.equal(courseEnd(a, n, u), want, a + n + u);
  assert.ok(realDate("2028-02-29") && !realDate("2027-02-29") && !realDate("x"));
  const me = { id: "me", name: "Me", email: "", tz: "America/Chicago", relation: "me" as const, summaryHour: 7 };
  const task = (x: object) => ({ id: "t", title: "T", notes: "", forPerson: "me", time: "15:00", repeat: { type: "daily" as const }, remindBefore: 60, notify: ["me"], category: "doctor" as const, active: true, ...x }) as any;
  const c = task({ repeat: { type: "weekly", days: [1, 2, 3, 4, 5], from: "2026-12-29", until: "2027-01-04" } });
  assert.deepEqual(Array.from({ length: 12 }, (_, i) => addDays("2026-12-26", i)).filter(d => occursOn(c, d)), ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-04"]);
  const visit = task({ repeat: { type: "once", date: "2026-12-30" }, remindAlso: 1440, appt: { with: "Dr Rao", place: "City Hospital", phone: "", after: "" } });
  const d = { people: [me], tasks: [visit], done: {} }, at = (iso: string) => dueReminders(d, new Date(iso), 180000).map(o => [!!o.second, wf(o, me, [me], new Date(iso))]);
  assert.deepEqual(at("2026-12-29T21:00:30Z"), [[true, "Tomorrow, 3:00 PM"]]); assert.deepEqual(at("2026-12-30T20:00:30Z"), [[false, "3:00 PM"]]); assert.deepEqual(at("2026-12-30T10:00:00Z"), []);
  assert.ok(isAppointment(visit) && isAppointment(task({ repeat: { type: "once", date: "2026-12-30" } })) && !isAppointment(task({})));
  assert.equal(agendaItem(d, me, occ(d, new Date("2026-12-30T00:00:00Z"), new Date("2026-12-31T00:00:00Z"))[0]).details, "with Dr Rao · 📍 City Hospital");
  console.log("ok - courses, second reminders and appointments");
}
