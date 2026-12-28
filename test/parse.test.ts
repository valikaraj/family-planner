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
  ["dentist 1/5 at 4pm", /month's name/], ["Dentist 31 Feb 4pm", /does not exist/], ["call bank today 9am", /already passed/], ["8am every day", /What should I/],
  ["Amma tablet every week at 8am", /Which day/], ["Don't call Amma today", /only add/], ["Amma tablet at 25:00 daily", /can't read the time/], ["pay rent on 1st of every month 9am", /every month/],
];
for (const [t, q] of asks) { const r = run(t); assert.match(r.question, q, t); assert.equal(r.tasks.length, 0, t); }
assert.match(run("Dad's tablet 8am daily", [fam[0], P("a", "Lakshmi", "Asia/Kolkata", "parent"), P("b", "Ravi", "Asia/Kolkata", "parent")]).question, /Who is “Dad”/);
console.log(`ok - asks instead of guessing (${asks.length + 1} cases)`);

const m = run("Amma BP tablet daily 8am").tasks[0];
assert.deepEqual([m.notify, m.remindBefore, m.alertAfter], [["amma", "me"], 0, 30]);
assert.equal(run("Nanna eye doctor tomorrow 11am, remind me 2 hours before").tasks[0].remindBefore, 120);
assert.deepEqual(run("Call Amma every Sunday 7pm").tasks[0].notify, ["me"]);
const solo = run("Call Mom's doctor every day 8am India time", [fam[0]]).tasks[0];
assert.deepEqual([solo.time, solo.tz, solo.forPerson], ["08:00", "Asia/Kolkata", "me"]);
assert.equal(run("Call bank at 9am London time", [fam[0]]).tasks[0].date, "2026-12-25");
assert.equal(solo.title, "Call Mom's doctor");
const alone = run("Mom's BP tablet every day 8am", [fam[0]]); assert.equal(alone.tasks[0].title, "Mom's BP tablet"); assert.match(alone.note, /not in your planner yet/);
assert.match(run("Mom's BP tablet every day 8am her time", [fam[0]]).question, /Which country/);
const mix = run("Call Amma every Sunday 7pm. Amma BP tablet.");
assert.equal(mix.tasks.length, 1); assert.equal(mix.unclear, "Amma BP tablet");
assert.match(run("Amma BP tablet every morning").note, /8:00 AM/);
{ // things that repeat only for a while. It is Fri 1:30 AM in India, Thu 2 PM in Chicago
  const span = (t: string) => run(t).tasks.map(x => [x.title, x.repeatType, x.date, x.days.join(""), x.from, x.until].join("|"));
  const c: [string, string][] = [
    ["Amma's tablet at 8am for 5 days", "Amma: Tablet|daily|||2026-12-25|2026-12-29"],
    ["Amma antibiotic tablet 8am her time for a week", "Amma: Antibiotic tablet|daily|||2026-12-25|2026-12-31"],
    ["water plants 6pm for 2 weeks", "Water plants|daily|||2026-12-24|2027-01-06"],
    ["water plants 1pm for 2 weeks", "Water plants|daily|||2026-12-25|2027-01-07"],              // 1 PM is over today
    ["yoga every Monday 7am only for a month", "Yoga|weekly||1|2026-12-25|2027-01-24"],
    ["water plants 6pm until 15 Jan", "Water plants|daily|||2026-12-24|2027-01-15"],
    ["water plants 6pm every day till January 3rd", "Water plants|daily|||2026-12-24|2027-01-03"],
    ["water plants 6pm for this month", "Water plants|daily|||2026-12-24|2026-12-31"],
    ["Amma eye drops 9am her time from tomorrow for 3 days", "Amma: Eye drops|daily|||2026-12-26|2026-12-28"],
    ["book hotel for 3 days tomorrow 5pm", "Book hotel for 3 days|once|2026-12-25|||"],
    ["water plants 6pm every day", "Water plants|daily||||"],
  ];
  for (const [t, want] of c) assert.deepEqual(span(t), [want], t + " -> " + JSON.stringify([span(t), run(t).question]));
  assert.match(run("water plants 6pm for a few weeks").question, /How many weeks/);
  assert.match(run("water plants 6pm until 31 Feb").question, /does not exist/);
  assert.deepEqual(run("Dentist 5 Jan 4pm").tasks.map(x => [x.remindBefore, x.remindAlso]), [[60, 1440]]);
  console.log("ok - for 2 weeks, for a month, until a date");
}
const two = run("call Amma every day 7am and Nanna every day 8am"); assert.equal(two.tasks.length, 1); assert.match(two.question, /What should I/);
assert.equal(brief("లక్ష్మి BP tablet 8am daily", [fam[0], P("l", "లక్ష్మి", "Asia/Kolkata", "parent")])[0].split(" | ")[1], "l");
console.log("ok - who is told, early reminders, half-clear notes, Telugu names");

const L = (t: string, lists?: any) => { const r = parseText(t, fam, now, lists); return [r.tasks.length, ...r.lists.map(l => `${l.listId || "new"}/${l.name}: ${l.items.join(" | ")}`)]; };
const G = "groceries/Groceries: ", D = "todo/To do: ";
const listCases: [string, any[]][] = [
  ["add milk and eggs to groceries", [0, G + "Milk | Eggs"]], ["Add 2 kg rice, tomatoes and curd to the grocery list", [0, G + "2 kg rice | Tomatoes | Curd"]],
  ["buy milk, eggs, rice", [0, G + "Milk | Eggs | Rice"]], ["we need onions and coriander", [0, G + "Onions | Coriander"]], ["remind me to buy milk", [0, G + "Milk"]], ["buy milk today", [0, G + "Milk"]],
  ["Groceries: milk, eggs", [0, G + "Milk | Eggs"]], ["shopping list: soap", [0, G + "Soap"]], ["put salt on my shopping list", [0, G + "Salt"]],
  ["add renew passport and visa to to-do", [0, D + "Renew passport and visa"]], ["to do: call plumber, ask price", [0, D + "Call plumber, ask price"]], ["Renew passport", [0, D + "Renew passport"]], ["pay rent", [0, D + "Pay rent"]],
  ["add shampoo to pharmacy list", [0, "new/Pharmacy: Shampoo"]],
  ["buy milk and call mom at 7pm", [1, G + "Milk"]], ["Buy milk, eggs. Call Mom every Sunday 7pm. Renew passport.", [1, G + "Milk | Eggs", D + "Renew passport"]],
  ["buy vegetables tomorrow 6pm", [1]], ["order rice every Friday at 8pm", [1]],
];
for (const [t, want] of listCases) assert.deepEqual(L(t), want, t);
assert.deepEqual(L("add milk to groceries", []), [0, "new/Groceries: Milk"]);
assert.deepEqual(L("add tape to hardware", [{ id: "h", name: "Hardware", kind: "grocery", items: [] }]), [0, "h/Hardware: Tape"]);
assert.match(run("Amma BP tablet").question, /What time/); assert.match(run("buy milk tomorrow").question, /What time/);
console.log(`ok - ${listCases.length + 4} list sentences\n\n4 tests passed`);
