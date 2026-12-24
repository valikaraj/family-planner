import assert from "node:assert/strict";
import { parseText } from "../src/parse.ts";
import type { Person } from "../src/schedule.ts";
const P = (id: string, name: string, tz: string, relation: any): Person => ({ id, name, email: "", tz, relation, summaryHour: 7 });
const fam = [P("me", "Valika", "America/Chicago", "me"), P("amma", "Amma", "Asia/Kolkata", "parent"), P("nanna", "Nanna", "Asia/Kolkata", "parent")];
const now = new Date("2026-12-24T20:00:00Z");            // Thu 2:00 PM Chicago, Fri 1:30 AM India
const run = (t: string, people = fam) => parseText(t, people, now);
const brief = (t: string, people = fam) => run(t, people).tasks.map(x => [x.title, x.forPerson, x.time, x.repeatType === "once" ? x.date : x.repeatType === "weekly" ? x.days.join("") : "daily", x.category].join(" | "));
const cases: [string, string[]][] = [
  ["Mom's BP tablet every day 8am her time, call Mom Wed and Sun 7pm my time", ["Amma: BP tablet | amma | 08:00 | daily | medicine", "Call Mom | me | 19:00 | 03 | call"]],
  ["Mom's BP tablet every day 8am her time. Call Mom Wed and Sun 7pm my time. Dad's eye doctor Friday 3pm.", ["Amma: BP tablet | amma | 08:00 | daily | medicine", "Call Mom | me | 19:00 | 03 | call", "Nanna: Eye doctor | nanna | 15:00 | 2027-01-01 | doctor"]],
  ["Remind Amma to take thyroid tablet at 7:00 a.m. daily", ["Amma: Take thyroid tablet | amma | 07:00 | daily | medicine"]],
  ["Nanna sugar tablet 5 mg at 8am and 8pm every day", ["Nanna: Sugar tablet 5 mg | nanna | 08:00 | daily | medicine", "Nanna: Sugar tablet 5 mg | nanna | 20:00 | daily | medicine"]],
  ["pay electricity bill tomorrow 9am", ["Pay electricity bill | me | 09:00 | 2026-12-25 | bills"]],
  ["Buy vegetables and milk every Saturday at 10 in the morning", ["Buy vegetables and milk | me | 10:00 | 6 | errand"]],
  ["Amma and Nanna morning walk 6:30am every day", ["Amma and Nanna walk | amma | 06:30 | daily | health"]],
  ["Call Nanna at 8pm India time on weekdays", ["Call Nanna | nanna | 20:00 | 12345 | call"]],
  ["Dentist 5 Jan 4pm", ["Dentist | me | 16:00 | 2027-01-05 | doctor"]],
  ["Renew passport on March 3rd 2027 at 11:30 am", ["Renew passport | me | 11:30 | 2027-03-03 | other"]],
  ["call bank at 3pm", ["Call bank | me | 15:00 | 2026-12-24 | call"]],
  ["call bank at 1pm", ["Call bank | me | 13:00 | 2026-12-25 | call"]],
  ["Amma eye drops 14:00 daily", ["Amma: Eye drops | amma | 14:00 | daily | medicine"]],
  ["Amma BP tablet every night at 9", ["Amma: BP tablet | amma | 21:00 | daily | medicine"]],
  ["wish Amma happy birthday tomorrow 7am her time", ["Wish Amma happy birthday | amma | 07:00 | 2026-12-26 | other"]],
  ["pay rent on 1st at 9am", ["Pay rent | me | 09:00 | 2027-01-01 | bills"]],
  ["dentist on the 24th at 5pm", ["Dentist | me | 17:00 | 2027-01-24 | doctor"]],
  ["meeting from 3pm to 4pm tomorrow", ["Meeting (until 4pm) | me | 15:00 | 2026-12-25 | other"]],
  ["Call bank tomorrow 3-4pm", ["Call bank (until 4pm) | me | 15:00 | 2026-12-25 | call"]],
  ["remind me to call amma at 8:30 pm every day", ["Call amma | me | 20:30 | daily | call"]],
  ["Give Amma her insulin at 7.30 am and 7.30 pm every day", ["Give Amma her insulin | amma | 07:30 | daily | medicine", "Give Amma her insulin | amma | 19:30 | daily | medicine"]],
  ["Amma vitamin D tablet every Sunday 9am, 1 tablet after food", ["Amma: Vitamin D tablet, 1 tablet after food | amma | 09:00 | 0 | medicine"]],
];
let bad = 0;
for (const [t, want] of cases) { const got = brief(t); try { assert.deepEqual(got, want); } catch { bad++; console.log("NOT OK -", t, "\n   got ", got, run(t).question, "\n   want", want); } }
if (bad) { console.log(`${bad} sentence(s) wrong`); process.exit(1); }
console.log(`ok - ${cases.length} everyday sentences`);

const asks: [string, RegExp][] = [
  ["Amma BP tablet every day at 8", /am or pm/], ["Amma BP tablet every day", /What time/], ["water plants every other day at 8am", /every other day/],
  ["dentist 1/5 at 4pm", /month's name/], ["Dentist 31 Feb 4pm", /does not exist/], ["call bank today 9am", /already passed/], ["hello there", /What time|could not/], ["8am every day", /What should I/],
  ["Amma tablet every week at 8am", /Which day/], ["Don't call Amma today", /only add/], ["Amma tablet at 25:00 daily", /can't read the time/], ["pay rent on 1st of every month 9am", /every month/],
];
for (const [t, q] of asks) { const r = run(t); assert.match(r.question, q, t); assert.equal(r.tasks.length, 0, t); }
assert.match(run("Dad's tablet 8am daily", [fam[0], P("a", "Lakshmi", "Asia/Kolkata", "parent"), P("b", "Ravi", "Asia/Kolkata", "parent")]).question, /Who is “Dad”/);
console.log(`ok - asks instead of guessing (${asks.length + 1} cases)`);

const m = run("Amma BP tablet daily 8am").tasks[0];
assert.deepEqual([m.notify, m.remindBefore, m.alertAfter], [["amma", "me"], 0, 30]);
assert.equal(run("Nanna eye doctor tomorrow 11am, remind me 2 hours before").tasks[0].remindBefore, 120);
assert.deepEqual(run("Call Amma every Sunday 7pm").tasks[0].notify, ["me"]);
const mix = run("Call Amma every Sunday 7pm. Pay rent.");
assert.equal(mix.tasks.length, 1); assert.equal(mix.unclear, "Pay rent");
assert.match(run("Amma BP tablet every morning").note, /8:00 AM/);
assert.match(run("Amma's tablet at 8am for 5 days").note, /not stop by itself after 5 days/);
const two = run("call Amma every day 7am and Nanna every day 8am"); assert.equal(two.tasks.length, 1); assert.match(two.question, /What should I/);
assert.equal(brief("లక్ష్మి BP tablet 8am daily", [fam[0], P("l", "లక్ష్మి", "Asia/Kolkata", "parent")])[0].split(" | ")[1], "l");
console.log("ok - who is told, early reminders, half-clear notes, Telugu names\n\n3 tests passed");
