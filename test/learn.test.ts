import assert from "node:assert/strict";
import { applyLearn, cleanLearned, type Learned } from "../src/learn.ts";
import { parseText } from "../src/parse.ts";
import { fixSpelling } from "../src/spell.ts";
import { starterLists } from "../src/lists.ts";
import type { Person } from "../src/schedule.ts";
const P = (id: string, name: string, tz: string, relation: any): Person => ({ id, name, email: "", tz, relation, summaryHour: 7 });
const fam = [P("me", "Valika", "America/Chicago", "me"), P("amma", "Amma", "Asia/Kolkata", "parent"), P("lak", "Lakshmi", "Asia/Kolkata", "family")];
const now = new Date("2026-12-24T20:00:00Z"), names = ["Valika", "Amma", "Lakshmi", "Ravi", "Groceries"];
const fixed = (t: string) => fixSpelling(t, names).text;

const good: [string, string][] = [
  ["Call Mom tomorow 7pm", "Call Mom tomorrow 7pm"], ["tommorow tommorrow tomorrw tmrw", "tomorrow tomorrow tomorrow tomorrow"], ["evry day", "every day"], ["evryday", "every day"], ["wensday", "wednesday"], ["Wednsday", "wednesday"],
  ["thrusday", "thursday"], ["saterday", "saturday"], ["frieday", "friday"], ["tusday", "tuesday"], ["add milk to grocries", "add milk to groceries"], ["add milk to grocceries", "add milk to groceries"], ["Ama BP tablet", "Amma BP tablet"], ["Laksmi walk", "Lakshmi walk"],
  ["in the mornng", "in the morning"], ["docter apointment", "doctor appointment"], ["8am indai time", "8am india time"], ["remaind me", "remind me"], ["BP tabelt", "BP tablet"], ["on 5 januray", "on 5 january"],
];
for (const [a, b] of good) assert.equal(fixed(a), b, a);
console.log(`ok - ${good.length} misspellings repaired`);

const keep = ["buy rava and dairy milk", "even the table", "light bill", "sundry items", "buy lime", "match at 5pm", "shipping label", "Ammamma tablet", "call friend", "pay money", "diary entry", "Indian store", "weakly", "mourning",
  "Dolo 650 tablet", "Januvia tablet 100 mg", "Amma Thyronorm 50 mcg tablet 8am", "Evion capsule", "Telma tablet", "Aprill tablet", "give Decemb syrup", "take Augmentin", "tablet Mondayl daily", "Eliquis 5 mg", "పాలు కొను"];
for (const t of keep) assert.equal(fixed(t), t, t);
assert.deepEqual(fixSpelling("tursday", names).unsure[0].options.sort(), ["thursday", "tuesday"]);
console.log(`ok - ${keep.length} phrases left alone, medicine names included`);

const run = (t: string, l: Learned[] = [], lists = starterLists()) => parseText(t, fam, now, lists, l);
let r = run("Call Lakshmi tomorow 7pm"); assert.equal(r.tasks[0].date, "2026-12-25"); assert.match(r.note, /“tomorow” as tomorrow/);
r = run("Call bank tursday 7pm"); assert.equal(r.tasks.length, 0); assert.match(r.question, /Did you mean/);
assert.equal(run("Ama BP tablet evry day 8am").tasks[0].title, "Amma: BP tablet");
console.log("ok - the planner says what it changed, and asks when a word could be two days");

let n = 0; const id = () => `l${++n}`, okIds = { people: ["me", "amma", "lak"], lists: ["groceries", "todo", "ph"] };
const teach = (h: Learned[], ...add: any[]) => { const x = applyLearn(h, { add }, okIds, id); assert.notEqual(typeof x, "string", String(x)); return x as Learned[]; };
r = run("Ammamma means Lakshmi"); assert.deepEqual(r.learn, [{ kind: "name", key: "ammamma", personId: "lak" }]); assert.equal(r.tasks.length + r.lists.length, 0);
assert.match(run("Ammamma means Sita").question, /don't know “Sita”/);
assert.equal(run("Dentist is tomorrow 5pm").tasks.length, 1);
let mem = teach([], ...r.learn);
let t = run("Ammamma's sugar tablet every day 8am", mem).tasks[0]; assert.deepEqual([t.forPerson, t.title, t.confirm], ["lak", "Lakshmi: Sugar tablet", false]);
console.log("ok - learns nicknames");

mem = teach(mem, { kind: "time", key: "Amma: BP tablet", time: "08:30", tz: "" }, { kind: "time", key: "Water plants", time: "18:15", tz: "" });
r = run("Amma BP tablet every day", mem); assert.deepEqual([r.tasks[0].time, r.tasks[0].confirm], ["08:30", true]); assert.match(r.note, /8:30 AM.*Tick it/);
assert.equal(run("Lakshmi BP tablet every day", mem).tasks.length, 0);            // never someone else's time
assert.equal(run("Amma BP tablet every day 9am", mem).tasks[0].time, "09:00");
r = run("water plants every day", mem); assert.deepEqual([r.tasks[0].time, r.tasks[0].confirm], ["18:15", false]);
console.log("ok - remembers usual times, and medicine needs a yes");

const lists = [...starterLists(), { id: "ph", name: "Pharmacy", kind: "grocery" as const, items: [] }];
mem = teach(mem, { kind: "list", key: "Shampoo", listId: "ph" });
assert.deepEqual(run("buy milk and shampoo", mem, lists).lists.map(l => `${l.name}:${l.items}`), ["Groceries:Milk", "Pharmacy:Shampoo"]);
assert.deepEqual(run("add shampoo to groceries", mem, lists).lists.map(l => l.name), ["Groceries"]);
assert.deepEqual(run("buy shampoo", mem).lists.map(l => l.name), ["Groceries"]);  // that list was deleted
console.log("ok - remembers which list, unless you name one");

const m2 = teach(mem, { kind: "time", key: "amma: bp tablet", time: "09:00", tz: "" }); assert.equal(m2.length, mem.length);
assert.equal((applyLearn(m2, { forget: m2[0].id }, okIds, id) as Learned[]).length, m2.length - 1); assert.deepEqual(applyLearn(m2, { forget: "all" }, okIds, id), []);
for (const bad of [{ kind: "name", key: "x", personId: "nope" }, { kind: "time", key: "x", time: "25:00" }, { kind: "zap", key: "x" }, { kind: "list", key: "", listId: "ph" }]) assert.equal(typeof applyLearn([], { add: [bad] }, okIds, id), "string");
assert.equal(cleanLearned([{ kind: "zap" }, ...mem], okIds).length, mem.length);
console.log("ok - can replace, forget one, forget all, and refuses bad input\n\n7 tests passed");
