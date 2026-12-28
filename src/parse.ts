// Our own sentence reader: turns "Mom's BP tablet every day 8am her time" into planner tasks.
// Plain rules, no outside AI, so it is free, instant and private. When it is not sure it asks instead of guessing.
import { learnKey, type Learned } from "./learn.ts";
import { fixSpelling } from "./spell.ts";
import { starterLists, type FamilyList, type ListKind } from "./lists.ts";
import { addDays, courseEnd, localToUtc, realDate, zoned, type Category, type Person } from "./schedule.ts";

export interface ParsedTask {
  title: string; notes: string; forPerson: string; time: string; tz: string;
  repeatType: "once" | "daily" | "weekly"; date: string; days: number[];
  from: string; until: string;   // first and last day when it repeats only for a while
  remindBefore: number; remindAlso: number; alertAfter: number; notify: string[]; category: Category;
  confirm: boolean;      // the time comes from memory and it is a medicine: a person must say yes
}
/** Things to put on a shared list. An empty listId means the list has to be made first. */
export interface ParsedList { listId: string; name: string; kind: ListKind; items: string[]; }
export interface Parsed { tasks: ParsedTask[]; lists: ParsedList[]; learn: { kind: "name"; key: string; personId: string }[]; question: string; note: string; unclear: string; }

export const REMIND_CHOICES = [0, 5, 10, 15, 30, 60, 120, 1440];
const L = "(?<![\\p{L}\\p{N}])", R = "(?![\\p{L}\\p{N}])";                 // word edges that also work outside English
const word = (s: string, f = "iu") => new RegExp(`${L}(?:${s})${R}`, f);
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pad = (n: number) => String(n).padStart(2, "0");

const MOTHER = "mom|mum|mommy|mummy|mother|amma|maa|ammi", FATHER = "dad|daddy|father|nanna|nana|papa|appa|abba";
const DAYS = ["sun(?:day)?s?", "mon(?:day)?s?", "tue(?:s|sday)?s?", "wed(?:s|nesday)?s?", "thu(?:r|rs|rsday)?s?", "fri(?:day)?s?", "sat(?:urday)?s?"];
const ANYDAY = DAYS.join("|");
const MONTHS = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?", "sept?(?:ember)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
const ANYMONTH = MONTHS.join("|");
const ZONES: [string, string[]][] = [
  ["ist|india|indian", ["Asia/Kolkata", "Asia/Calcutta"]], ["est|edt|eastern", ["America/New_York", "America/Toronto"]],
  ["cst|cdt|central", ["America/Chicago"]], ["mst|mdt|mountain", ["America/Denver"]], ["pst|pdt|pacific", ["America/Los_Angeles"]],
  ["uk|gmt|bst|london", ["Europe/London"]], ["dubai|uae", ["Asia/Dubai"]],
];
const VERBS = "call|phone|ring|video|buy|order|pay|book|send|visit|take|give|check|clean|pick|renew|remind|get|water|go|meet|wish|drop|collect|submit|refill|recharge";

const TIME = new RegExp(`${L}(?:at\\s+|by\\s+|@\\s*)?(?:(\\d{1,2})[:.](\\d{2})\\s*(am|pm)?|(\\d{1,2})\\s*(am|pm|o'?clock)|(noon|midday|midnight))${R}`, "giu");
const BARE = new RegExp(`${L}(?:at|by|@)\\s*(\\d{1,2})(?!\\s*(?:mg|ml|tablets?|pills?|drops?|units?|min|hours?|days?|%|/|-))${R}`, "iu");
const PART = new RegExp(`${L}(?:in\\s+the\\s+|at\\s+|every\\s+|each\\s+|this\\s+)?(morning|afternoon|evening|night|tonight)s?${R}`, "iu");
const PART_TIME: Record<string, string> = { morning: "08:00", afternoon: "14:00", evening: "19:00", night: "21:00", tonight: "21:00" };
const hasTime = (s: string) => s.search(TIME) >= 0 || BARE.test(s) || PART.test(s);

function category(s: string): Category {
  const t = s.replace(/^\s*(?:(?:please|to)\s+)*/i, "");
  if (/^(?:video[- ]?call|call|phone|ring|facetime)\b/i.test(t)) return "call";
  if (/^(?:buy|order|pick up|shop|get)\b/i.test(t)) return "errand";
  if (/^(?:pay|recharge)\b/i.test(t)) return "bills";
  if (word("(?:bp|sugar|pressure|weight)\\s+check|check\\s+(?:\\S+\\s+)?(?:bp|sugar|pressure|weight)").test(s)) return "health";
  if (word("tablets?|pills?|medicines?|medication|meds?|capsules?|syrup|insulin|bp|drops?|dose|thyroid|injection|vitamins?|ointment|inhaler").test(s)) return "medicine";
  if (word("doctor|dr|hospital|appointment|dentist|check-?up|scan|blood test|clinic|lab|physio(?:therapy)?").test(s)) return "doctor";
  if (word("call|phone|facetime").test(s)) return "call";
  if (word("bills?|rent|insurance|emi|fees?|premium|tax").test(s)) return "bills";
  if (word("grocer(?:y|ies)|shopping|deliver(?:y)?|courier").test(s)) return "errand";
  if (word("walk(?:ing)?|exercise|yoga|water|meditation|stretch(?:es|ing)?|gym").test(s)) return "health";
  return "other";
}

/** People named in the text, in the order they appear. `ask` is a family word that matches nobody. */
function mentioned(s: string, people: Person[], learned: Learned[]): { ids: string[]; ask: string; words: Map<string, string> } {
  const found: { at: number; id: string; w: string }[] = []; let ask = "";
  const add = (re: string, id: string) => { const m = word(re).exec(s); if (m && !found.some(f => f.id === id)) found.push({ at: m.index, id, w: m[0] }); };
  for (const p of people) if (p.relation !== "me" || !/^(me|i|my)$/i.test(p.name)) add(escRe(p.name), p.id);
  for (const l of learned) if (l.kind === "name" && people.some(p => p.id === l.personId)) add(escRe(l.key), l.personId);
  const parents = people.filter(p => p.relation === "parent");
  for (const group of [MOTHER, FATHER]) {
    const m = word(group).exec(s); if (!m || found.some(f => f.at <= m.index && m.index < f.at + f.w.length)) continue;
    const same = people.find(p => word(group).test(p.name));
    const other = group === MOTHER ? FATHER : MOTHER;
    const free = parents.filter(p => !word(other).test(p.name));
    const hit = same ?? (free.length === 1 ? free[0] : undefined);
    if (hit) { if (!found.some(f => f.id === hit.id)) found.push({ at: m.index, id: hit.id, w: m[0] }); } else ask = m[0];
  }
  if (word("(?:my\\s+)?parents").test(s)) for (const p of parents) if (!found.some(f => f.id === p.id)) found.push({ at: s.length, id: p.id, w: "parents" });
  found.sort((a, b) => a.at - b.at);
  return { ids: found.map(f => f.id), ask, words: new Map(found.map(f => [f.id, f.w])) };
}

const SHOP = /^\s*(?:please\s+)?(?:remind\s+(?:me|us)\s+to\s+)?(?:buy|get|add|put|(?:we|i)\s+need(?:\s+to\s+(?:buy|get))?|need\s+to\s+(?:buy|get)|pick\s+up|shop\s+for)\s+/i;
const DAYISH = word(`${ANYDAY}|every|each|daily|weekly|monthly|tomorrow|tonight|weekdays?|weekends?|\\d{1,2}(?:st|nd|rd|th)|\\d{1,2}\\s+(?:${ANYMONTH})|(?:${ANYMONTH})\\s+\\d{1,2}|in\\s+\\d+\\s+days?|20\\d\\d-\\d\\d-\\d\\d`);

/** Reads "add milk and eggs to groceries", "groceries: milk, eggs" or "buy milk, eggs". Null if it is not about a list. */
function forList(raw: string, lists: FamilyList[]): ParsedList | null {
  const norm = (s: string) => s.toLowerCase().replace(/^(?:the|my|our)\s+/, "").replace(/\s+list$/, "").replace(/[\s-]+/g, "").replace(/(?:ies|y|s)$/, "");
  const find = (said: string): ParsedList | null => {
    const n = norm(said), hit = lists.find(l => norm(l.name) === n);
    if (hit) return { listId: hit.id, name: hit.name, kind: hit.kind, items: [] };
    const kind: ListKind | "" = /^(?:grocer|shopping|shop)$/.test(n) ? "grocery" : /^(?:todo|task)$/.test(n) ? "todo" : "";
    if (kind) { const l = lists.find(x => x.kind === kind); return { listId: l?.id ?? "", name: l?.name ?? (kind === "grocery" ? "Groceries" : "To do"), kind, items: [] }; }
    const name = said.replace(/^(?:the|my|our)\s+/i, "").replace(/\s+list$/i, "").trim();
    return /\slist$/i.test(said) && name ? { listId: "", name: (name[0].toUpperCase() + name.slice(1)).slice(0, 40), kind: "todo", items: [] } : null;   // "pharmacy list": a new one
  };
  const split = (s: string, kind: ListKind) => (kind === "grocery" ? s.split(/\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+/i) : [s]).map(t => t.replace(/^(?:some|the)\s+/i, "").trim()).filter(Boolean).map(t => t[0].toUpperCase() + t.slice(1));
  const s = raw.trim();
  let m = /^(?:please\s+)?(?:add|put|write|include)\s+(.+)\s+(?:to|on|in|into)\s+((?:(?:the|my|our)\s+)?[\p{L}\p{N} -]+?)$/iu.exec(s), to = m && find(m[2]);
  if (m && to) return { ...to, items: split(m[1], to.kind) };
  m = /^((?:(?:the|my|our)\s+)?[\p{L}\p{N} -]+?)\s*:\s*(.+)$/iu.exec(s); to = m && find(m[1]);
  if (m && to) return { ...to, items: split(m[2], to.kind) };
  if (SHOP.test(s) && !/^(?:please\s+)?(?:add|put)\b/i.test(s) && !hasTime(s) && !DAYISH.test(s)) {
    to = find("groceries")!;
    return { ...to, items: split(s.replace(SHOP, "").replace(word("(?:for\\s+)?today"), "").replace(/\s+(?:please)$/i, ""), "grocery") };
  }
  return null;
}

/** Splits a note into one piece per task: a new task starts after a time, when more words follow. */
function clauses(text: string): string[] {
  const clean = text.replace(/[’‘]/g, "'").replace(/\b([ap])\.\s?m\b\.?/gi, "$1m").replace(/\bdr\./gi, "Dr").replace(/\s*\n\s*/g, "; ");
  const out: string[] = [];
  for (const sentence of clean.split(/;|[.!?](?=\s|$)/)) {
    let cur = "";
    for (const part of sentence.split(/(,\s*(?:and\s+|then\s+)?|\s+(?:and|then|&)\s+)/i)) {
      const isJoin = /^(?:,\s*(?:and\s+|then\s+)?|\s+(?:and|then|&)\s+)$/i.test(part);
      const early = /^\s*(?:remind|alert|notify|tell)\s+(?:\S+\s+)?(?:\d+|an?|one|half an)\s*(?:min|hour|hr|day)/i.test(part);   // "…, remind me 2 hours before"
      const afterShopping = SHOP.test(cur) && /^\s*(?:call|phone|pay|remind|take|book|give|visit|send|meet|video)\b/i.test(part);   // "buy milk and call mom at 7pm"
      if (!isJoin && afterShopping) { out.push(cur); cur = part; }
      else if (!isJoin && !early && cur && hasTime(cur) && (new RegExp(`^\\s*(?:${VERBS})\\b`, "i").test(part) || (hasTime(part) && content(part)))) { out.push(cur); cur = part; }
      else cur += part;
    }
    out.push(cur);
  }
  return out.map(s => s.replace(/^[\s,]+|[\s,]+$/g, "").replace(/\s+(?:and|then|&)$/i, "")).filter(Boolean);
}
/** True if words are left once times, days and small words are taken away. */
const content = (s: string) => /\p{L}{2,}/u.test(s.replace(new RegExp(TIME.source, "giu"), " ").replace(new RegExp(PART.source, "giu"), " ")
  .replace(word(`${ANYDAY}|every|each|day|daily|on|at|in|the|my|her|his|their|time|today|tomorrow|and|again|also|am|pm`, "giu"), " "));

function to24(h: number, mi: number, ap: string | undefined, part: string | undefined): string | null {
  if (mi > 59) return null;
  if (ap === "am" || ap === "pm") { if (h < 1 || h > 12) return null; return `${pad(h % 12 + (ap === "pm" ? 12 : 0))}:${pad(mi)}`; }
  if (h > 23) return null;
  if (h >= 13 || h === 0) return `${pad(h)}:${pad(mi)}`;
  if (part === "morning") return h === 12 ? null : `${pad(h)}:${pad(mi)}`;
  if (part === "afternoon" || part === "evening") return `${pad(h % 12 + 12)}:${pad(mi)}`;
  if (part === "night" || part === "tonight") return h === 12 ? `00:${pad(mi)}` : h < 5 ? null : `${pad(h + 12)}:${pad(mi)}`;
  return null;                                            // morning or evening? ask
}

const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

export function parseText(text: string, people: Person[], now: Date, lists: FamilyList[] = starterLists(), learned: Learned[] = []): Parsed {
  const nick = learned.filter(l => l.kind === "name");
  const spelled = fixSpelling(text, [...people.map(p => p.name), ...nick.map(l => l.key), ...lists.map(l => l.name), "mom", "amma", "father", "mother", "daddy"]);
  const learn: Parsed["learn"] = [];
  const me = people.find(p => p.relation === "me") ?? people[0];
  const forLists: ParsedList[] = [];
  const putOn = (p: ParsedList) => { const same = forLists.find(x => x.listId === p.listId && x.name === p.name); if (same) same.items.push(...p.items); else forLists.push(p); };
  const tasks: ParsedTask[] = [], questions: string[] = [], notes: string[] = spelled.fixes.map(f => `I read “${f.from}” as ${f.to}.`), unclear: string[] = [];
  const allowed = (n: number) => REMIND_CHOICES.reduce((a, b) => (Math.abs(b - n) < Math.abs(a - n) ? b : a));

  for (const raw of clauses(spelled.text)) {
    const ask = (q: string) => { questions.push(q); unclear.push(raw); };
    let s = ` ${raw} `, until = "";
    if (/^\s*(?:please\s+)?(?:don't(?!\s+forget)|do not(?!\s+forget)|cancel|delete|stop|remove)\b/i.test(raw)) { ask(`I can only add tasks here. To change or delete one, open “All tasks” (“${raw}”).`); continue; }
    const odd2 = spelled.unsure.find(u => word(escRe(u.word)).test(raw));
    if (odd2) { ask(`Did you mean ${odd2.options.join(" or ")} by “${odd2.word}”?`); continue; }
    // "Ammamma means Lakshmi"
    const means = /^["“]?([\p{L}][\p{L} ]{1,30}?)["”]?\s+(means|is|=)\s+["“]?([\p{L}][\p{L} ]*?)["”]?$/iu.exec(raw);
    if (means && !hasTime(raw)) {
      const p = people.find(x => learnKey(x.name) === learnKey(means[3])) ?? (means[2] !== "is" ? people.find(x => x.id === mentioned(means[3], people, learned).ids[0]) : undefined);
      if (p && !people.some(x => learnKey(x.name) === learnKey(means[1])) && !new RegExp(`^(?:${VERBS}|${ANYDAY}|time|today|tomorrow)$`, "i").test(means[1])) { learn.push({ kind: "name", key: learnKey(means[1]), personId: p.id }); continue; }
      if (/means/i.test(means[2])) { ask(`I don't know “${means[3]}”. Add them under People first.`); continue; }
    }
    const onList = forList(raw, lists);
    if (onList?.items.length) {
      const chosen = /\b(?:to|on|in|into)\s+[^,]+$|:/i.test(raw) && !/^\s*(?:please\s+)?(?:buy|get|we|i|need|pick|shop|remind)\b/i.test(raw);
      for (const item of onList.items) {                 // unless the person named the list, use the one they moved it to before
        const l = chosen ? undefined : learned.find(x => x.kind === "list" && x.key === learnKey(item)), to = l?.kind === "list" ? lists.find(x => x.id === l.listId) : undefined;
        putOn(to ? { listId: to.id, name: to.name, kind: to.kind, items: [item] } : { ...onList, items: [item] });
      }
      continue;
    }
    // "from 3pm to 4pm": one task at the start time
    s = s.replace(/(?:\bfrom\s+)?\b(\d{1,2}(?:[:.]\d{2})?)\s*(am|pm)?\s*(?:-|–|to|until|till)\s*(\d{1,2}(?:[:.]\d{2})?)\s*(am|pm)\b/i, (all, a, ap, b, bp) => {
      if (!ap && (parseFloat(a) >= 12 || parseFloat(a) > parseFloat(b))) return all;
      until = ` (until ${b}${bp.toLowerCase()})`; return `at ${a}${ap || bp}`;
    });
    const cut = (re: RegExp) => { const m = re.exec(s); if (m) s = s.slice(0, m.index) + " " + s.slice(m.index + m[0].length); return m; };

    // "remind me 30 minutes before"
    let before: number | null = null;
    const b = cut(/[,(]?\s*(?:and\s+)?(?:remind|alert|notify|tell)(?:\s+(?:me|us|her|him|them|everyone))?\s+(\d+|an?|one|half an)\s*(min(?:ute)?|hour|hr|day)s?\s+(?:before(?:hand)?|early|earlier|ahead)\)?/i)
      ?? cut(/[,(]?\s*(\d+|an?|one)\s*(min(?:ute)?|hour|hr|day)s?\s+(?:early|ahead|beforehand)\)?/i);
    if (b) { const n = /^half/i.test(b[1]) ? 0.5 : /^\d/.test(b[1]) ? +b[1] : 1; before = n * (/^min/i.test(b[2]) ? 1 : /^day/i.test(b[2]) ? 1440 : 60); }

    // whose time
    const who = mentioned(s.replace(word("[\\p{L}]+'s\\s+time"), " "), people, learned);
    let zone: string | undefined, ownTz = "";            // ownTz: a zone nobody in the family is in
    if (cut(word("(?:in\\s+)?(?:my|our)\\s+(?:own\\s+)?time(?:\\s*zone)?"))) zone = me.id;
    else if (cut(word("(?:in\\s+)?(?:her|his|their)\\s+(?:own\\s+)?time(?:\\s*zone)?"))) {
      const parents = people.filter(p => p.relation === "parent");
      zone = who.ids.find(id => id !== me.id) ?? (parents.length && parents.every(p => p.tz === parents[0].tz) ? parents[0].id : undefined);
      if (!zone) { ask(people.length > 1 ? `Whose time do you mean in “${raw}”? Please use their name.` : `Which country's time in “${raw}”? Write it like “8am India time”, or add your family under People.`); continue; }
    } else {
      const m = /([\p{L}]+)'s\s+time/iu.exec(s);
      if (m) { const x = mentioned(m[1], people, learned); if (!x.ids.length) { ask(`I don't know who “${m[1]}” is. Add them under People first.`); continue; } zone = x.ids[0]; cut(/(?:in\s+)?[\p{L}]+'s\s+time/iu); }
      else {
        const z = ZONES.map(([w, tz]) => ({ tz, m: word(`(?:in\\s+)?(?:${w})(?:\\s+(?:standard\\s+)?time)`).exec(s) ?? new RegExp(`(?<=\\d\\s*(?:am|pm)?\\s*)${L}(?:${w})${R}`, "iu").exec(s) })).find(x => x.m);
        if (z) {
          const p = [...who.ids.map(id => people.find(q => q.id === id)!), me, ...people].find(q => z.tz.includes(q.tz));
          if (p) zone = p.id; else ownTz = z.tz[0];
          s = s.slice(0, z.m!.index) + " " + s.slice(z.m!.index + z.m![0].length);
        }
      }
    }
    const known = people.some(p => p.relation === "parent");
    if (who.ask && !who.ids.length && known) { ask(`Who is “${who.ask}”? Use the name you saved under People.`); continue; }

    // patterns the planner cannot repeat
    const odd = word("every\\s+(?:other|second|alternate|\\d+)\\s+\\S+|(?:every|each)\\s+(?:month|year|hour)|monthly|yearly|hourly|alternate\\s+days?|(?:three|four|3|4)\\s+times\\s+(?:a|per)\\s+day|thrice").exec(s);
    if (odd) { ask(`I can only repeat daily or on weekdays, not “${odd[0]}”. For several times a day, write each time, like “8am, 2pm and 8pm”.`); continue; }

    // "for 2 weeks", "for this month", "until 15 Jan"
    const some = word("for\\s+(?:the\\s+next\\s+)?(?:a\\s+)?(?:few|couple(?:\\s+of)?|some|several)\\s+(days|weeks|months)").exec(s);
    if (some) { ask(`How many ${some[1].toLowerCase()} for “${raw}”? Write a number, like “for 3 ${some[1].toLowerCase()}”.`); continue; }
    const course = cut(word("(?:(?:only|just)\\s+)?for\\s+(?:the\\s+)?(?:next\\s+)?(\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten)\\s+(day|week|month)s?(?:\\s+only)?"));
    const thisMonth = cut(word("(?:(?:only|just)\\s+)?for\\s+(?:the\\s+rest\\s+of\\s+)?this\\s+month(?:\\s+only)?"));
    const lastDay = cut(word(`(?:until|till|upto|up\\s+to)\\s+(?:the\\s+)?(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${ANYMONTH})|(${ANYMONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?)(?:,?\\s+(20\\d\\d))?`));
    // times
    const partM = PART.exec(s), part = partM?.[1].toLowerCase();
    const times: string[] = []; let vague = "";
    s = s.replace(TIME, (all, h1, m1, ap1, h2, ap2, wordT) => {
      const t = wordT ? (/midnight/i.test(wordT) ? "00:00" : "12:00") : h1 !== undefined ? (ap1 || !/^0\d$/.test(h1) ? to24(+h1, +m1, ap1?.toLowerCase(), part) : `${h1}:${m1}`) : to24(+h2, 0, /^o/i.test(ap2) ? undefined : ap2.toLowerCase(), part);
      if (t) times.push(t); else vague = all.trim(); return " ";
    });
    if (!times.length && !vague) { const m = cut(BARE); if (m) { const t = to24(+m[1], 0, undefined, part); if (t) times.push(t); else vague = m[0].trim(); } }
    if (/\d/.test(vague) && (+vague.replace(/^\D+/, "").split(/\D/)[0] > 23 || /[:.][6-9]\d/.test(vague))) { ask(`I can't read the time “${vague}” in “${raw}”.`); continue; }
    if (vague) { ask(`Is “${vague}” morning or evening in “${raw}”? Please add am or pm.`); continue; }
    const cat = category(s.replace(/^\s*(?:please\s+)?remind\s+\S+\s+to\s+/i, "").replace(new RegExp(`^\\s*(?:${[...who.words.values()].map(escRe).join("|") || "$^"})(?:'s)?\\s+`, "iu"), ""));
    const twice = cut(word("(?:twice|two\\s+times|2\\s+times)\\s+(?:a|per|every)?\\s*(?:day|daily)|twice\\s+daily"));
    if (!times.length && twice) { times.push("08:00", "20:00"); notes.push(`I used 8:00 AM and 8:00 PM for “twice a day”.`); }
    if (!times.length && part) { times.push(PART_TIME[part]); notes.push(`I used ${{ morning: "8:00 AM", afternoon: "2:00 PM", evening: "7:00 PM", night: "9:00 PM", tonight: "9:00 PM" }[part]} for “${part}”.`); }
    const nightly = !!(partM && /every|each/i.test(partM[0])) || !!twice || word(`nightly|(?:mornings|evenings|nights|afternoons)`).test(s);
    const isTonight = part === "tonight" || !!(partM && /this/i.test(partM[0]));
    while (cut(PART)) { /* remove every part-of-day word */ }

    // which days
    let repeatType: ParsedTask["repeatType"] | "" = "", days: number[] = [], date = "";
    const forGuess = zone ?? (["medicine", "doctor", "health"].includes(cat) || (cat === "other" && who.ids[0] && new RegExp(`^\\s*(?:remind\\s+)?${escRe(who.words.get(who.ids[0])!)}`, "iu").test(s)) ? who.ids[0] ?? me.id : me.id);
    const tz = ownTz || people.find(p => p.id === forGuess)!.tz, local = zoned(now, tz);
    if (cut(word("every\\s*day|daily|each\\s+day|all\\s+days|nightly"))) repeatType = "daily";
    if (cut(word("(?:every\\s+|on\\s+)?weekdays?"))) { repeatType = "weekly"; days = [1, 2, 3, 4, 5]; }
    if (cut(word("(?:every\\s+|on\\s+)?weekends?"))) { repeatType = "weekly"; days = [0, 6]; }
    const names = [...s.matchAll(word(`(?:(every|each|next|this|on|coming)\\s+)?(${ANYDAY})`, "giu"))];
    if (names.length) {
      const list = [...new Set(names.map(m => DAYS.findIndex(d => new RegExp(`^(?:${d})$`, "i").test(m[2]))))].sort();
      const every = names.some(m => /every|each/i.test(m[1] || "") || /days$/i.test(m[2])) || !!cut(word("(?:every|each)\\s+week|weekly"));
      if (every || list.length > 1) { repeatType = "weekly"; days = [...new Set([...days, ...list])].sort(); }
      else { repeatType = "once"; date = addDays(local.ymd, ((list[0] - local.weekday + 7) % 7) || 7); }
      s = s.replace(word(`(?:(?:every|each|next|this|on|coming)\\s+)?(?:${ANYDAY})(?:\\s*(?:,|and|&)\\s*(?=(?:${ANYDAY})${R}))?`, "giu"), " ");
    }
    if (!repeatType) {
      let m: RegExpExecArray | null;
      if (cut(word("(?:the\\s+)?day\\s+after\\s+tomorrow"))) date = addDays(local.ymd, 2);
      else if (cut(word("tomorrow"))) date = addDays(local.ymd, 1);
      else if (cut(word("today")) || isTonight) date = local.ymd;
      else if ((m = cut(word("in\\s+(\\d{1,3})\\s+days?")))) date = addDays(local.ymd, +m[1]);
      else if ((m = cut(/\b(20\d\d-\d\d-\d\d)\b/))) date = m[1];
      else if (/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/.test(s)) { ask(`Please write the date in “${raw}” with the month's name, like “5 Jan”, because 1/5 means different days in India and the US.`); continue; }
      else {
        const a = cut(word(`(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${ANYMONTH})(?:,?\\s+(20\\d\\d))?`)), c = a ? null : cut(word(`(?:on\\s+)?(${ANYMONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?`));
        const dd = a ? +a[1] : c ? +c[2] : 0, mm = MONTHS.findIndex(x => new RegExp(`^(?:${x})$`, "i").test(a ? a[2] : c ? c[1] : "")) + 1, yy = (a ?? c)?.[3];
        const nth = a || c ? null : cut(word("(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)"));
        if (nth) {                                        // "on the 1st": the next one, in a month that has that day
          for (let k = 0; k < 12 && !date; k++) { const t = new Date(Date.UTC(local.y, local.m - 1 + k, +nth[1])), ymd = t.toISOString().slice(0, 10); if (t.getUTCDate() === +nth[1] && ymd > local.ymd) date = ymd; }
        }
        if (dd && mm) {
          let y = yy ? +yy : local.y; date = `${y}-${pad(mm)}-${pad(dd)}`;
          if (!yy && date < local.ymd) date = `${++y}-${pad(mm)}-${pad(dd)}`;
        }
      }
      if (date) {
        const [y, m2, d] = date.split("-").map(Number), real = new Date(Date.UTC(y, m2 - 1, d));
        if (real.getUTCMonth() !== m2 - 1 || real.getUTCDate() !== d) { ask(`The date in “${raw}” does not exist. Please check it.`); continue; }
        repeatType = "once";
      }
    }
    if (!repeatType && nightly) repeatType = "daily";
    let from = "", end = "";
    const limited = !!(course || thisMonth || lastDay);
    if (limited && !repeatType) repeatType = "daily";
    else if (limited && repeatType === "once" && (lastDay || thisMonth || ["medicine", "health"].includes(cat))) { repeatType = "daily"; from = date; date = ""; }   // "from tomorrow for 5 days"
    else if (course && repeatType === "once") s += course[0];                       // "book a hotel for 3 days": part of the task
    if (thisMonth) end = courseEnd(`${local.ymd.slice(0, 8)}01`, 1, "month");
    if (lastDay) {
      const m = MONTHS.findIndex(x => new RegExp(`^(?:${x})$`, "i").test(lastDay[2] || lastDay[3])) + 1, md = `${pad(m)}-${pad(+(lastDay[1] || lastDay[4]))}`;
      end = `${lastDay[5] || local.y}-${md}`; if (!lastDay[5] && end < local.ymd) end = `${local.y + 1}-${md}`;
      if (!realDate(end)) { ask(`The date in “${raw}” does not exist. Please check it.`); continue; }
      if (end < (from || local.ymd)) { ask(`The end date in “${raw}” has already passed.`); continue; }
    }
    if (!repeatType && cut(word("(?:every|each)\\s+week|weekly"))) { ask(`Which day of the week for “${raw}”?`); continue; }

    // title: what is left, in the person's own words
    let title = s.replace(/^\s*(?:please\s+|can you\s+|also\s+|and\s+)*/i, "").replace(/^(?:set\s+(?:a\s+)?)?(?:remind(?:er)?)\s+(?:(?:me|us)\s+)?(?:to|for|about|that)?\s*/i, "")
      .replace(/^(?:i\s+(?:need|have|want)\s+to|remember\s+to|don't\s+forget\s+to|add)\s+/i, "");
    const first = who.ids[0], firstWord = first && who.words.get(first);
    if (firstWord) title = title.replace(new RegExp(`^${escRe(firstWord)}(?:'s\\s+|\\s+(?:to|has to|needs to|should|has|needs)\\s+|\\s*:\\s*|\\s+)(?=\\S)(?!and\\b|&)`, "iu"), "\u0001");
    title = title.replace(/\s+/g, " ").replace(/\s+([,.)])/g, "$1").replace(/(?:^|\s)(?:,|and|&)\s*(?=$|,)/gi, " ").replace(/[\s,]+(?:at|on|by|in|from|for|every|each|and|the|@|-)?\s*$/i, "").replace(/^[\s,:-]+/, "").replace(/\s+/g, " ").trim();
    const led = title.startsWith("\u0001"); title = title.replace("\u0001", "").trim();
    if (!/\p{L}/u.test(title)) { ask(`What should I remind about in “${raw}”?`); continue; }
    title = title[0].toUpperCase() + title.slice(1);
    if (led && first !== me.id) title = `${people.find(p => p.id === first)!.name}: ${title}`;
    if (people.some(p => p.name.toLowerCase() === title.toLowerCase())) { ask(`What should I remind about in “${raw}”?`); continue; }
    title = (title + until).slice(0, 120);
    if (who.ask && !who.ids.length && !zone && !ownTz) notes.push(`“${who.ask}” is not in your planner yet, so I used your time. Add them under People, or write “India time”.`);
    let confirm = false;
    if (!times.length) {                                   // no time given: did this family set one for it before?
      const known2 = learned.find(l => l.kind === "time" && l.key === learnKey(title));
      if (known2?.kind === "time" && known2.tz === ownTz) {
        times.push(known2.time); confirm = cat === "medicine" || cat === "doctor";
        const [h, mi] = known2.time.split(":").map(Number);
        notes.push(`Last time you chose ${h % 12 || 12}:${pad(mi)} ${h < 12 ? "AM" : "PM"} for “${title}”.${confirm ? " Tick it if that is right." : ""}`);
      }
    }
    if (!times.length && !repeatType && before === null && !course && !["medicine", "doctor"].includes(cat)) {   // no day, no time: a to-do
      const l = lists.find(x => x.kind === "todo");
      const mem = learned.find(x => x.kind === "list" && x.key === learnKey(title)), to = mem?.kind === "list" ? lists.find(x => x.id === mem.listId) : undefined;
      putOn({ listId: (to ?? l)?.id ?? "", name: (to ?? l)?.name ?? "To do", kind: (to ?? l)?.kind ?? "todo", items: [title] });
      notes.push(`“${title}” has no day or time, so it goes on a list. Add a time to get a reminder.`); continue;
    }
    if (!times.length) { ask(`What time for “${title}”?`); continue; }

    if (!repeatType && cat === "medicine") { repeatType = "daily"; notes.push(`I set “${title}” for every day.`); }
    const self = ["medicine", "doctor", "health", "other"].includes(cat);
    const notify = [...new Set([...(self ? who.ids : []), ...(self && forGuess !== me.id ? [forGuess] : []), me.id])];
    for (const time of [...new Set(times)]) {
      const [h, mi] = time.split(":").map(Number), passed = (ymd: string) => { const [y, m, d] = ymd.split("-").map(Number); return localToUtc(y, m, d, h, mi, tz) <= now; };
      let on = date;
      if (!repeatType) on = passed(local.ymd) ? addDays(local.ymd, 1) : local.ymd;
      else if (repeatType === "once" && passed(on)) { ask(`That time has already passed for “${title}”. Which day do you want?`); continue; }
      // a course of 5 days gives 5 days, so it starts tomorrow if today's time is over
      const start = !limited || repeatType === "once" ? "" : from || (passed(local.ymd) ? addDays(local.ymd, 1) : local.ymd);
      const until = !start ? "" : end || courseEnd(start, /^\d/.test(course![1]) ? Math.max(1, +course![1]) : COUNT[course![1].toLowerCase()], course![2].toLowerCase() as "day");
      if (start && until < start) { ask(`Nothing is left to plan before the end date in “${raw}”.`); continue; }
      tasks.push({ from: start, until, remindAlso: cat === "doctor" && (repeatType || "once") === "once" && before === null ? 1440 : 0, title, notes: "", forPerson: forGuess, time, tz: ownTz, repeatType: repeatType || "once", date: repeatType === "once" || !repeatType ? on : "", days: repeatType === "weekly" ? days : [],
        remindBefore: allowed(before ?? ({ medicine: 0, health: 0, doctor: 60, call: 10, bills: 1440 } as Record<string, number>)[cat] ?? 15), alertAfter: cat === "medicine" ? 30 : 0, notify, category: cat, confirm });
    }
  }
  if (!tasks.length && !forLists.length && !learn.length && !questions.length) questions.push("I could not find a task in that. Try “Call Mom every Sunday at 7pm”.");
  return { tasks, lists: forLists, learn, question: questions.join(" "), note: [...new Set(notes)].join(" "), unclear: unclear.join(". ") };
}

/** The short hello at the top of the morning plan. */
export function morningHello(count: number, firstTime?: string, firstTitle?: string): string {
  if (!count) return "Nothing is planned today. Enjoy the day!";
  return `You have ${count} thing${count > 1 ? "s" : ""} planned today. First up: ${firstTitle} at ${firstTime}. Have a lovely day!`;
}
