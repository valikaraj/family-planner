// Spelling help for the planning box. It only repairs words the planner needs to understand (days, times, "tablet",
// "groceries", people's names). Medicine names, doses and everything else stay exactly as typed.

export interface SpellFix { from: string; to: string; }
export interface Spelled { text: string; fixes: SpellFix[]; unsure: { word: string; options: string[] }[]; }

const VOCAB = ("tomorrow today tonight every everyday daily weekly weekdays weekday weekends weekend morning afternoon evening night midnight "
  + "sunday monday tuesday wednesday thursday friday saturday sundays mondays tuesdays wednesdays thursdays fridays saturdays "
  + "january february march april august september october november december "
  + "grocery groceries shopping remind reminder doctor hospital appointment dentist tablet tablets medicine medicines capsule india before").split(" ");
/** Short or chat spellings that are too far from the real word to measure. */
const KNOWN: Record<string, string> = {
  tmrw: "tomorrow", tmr: "tomorrow", tmw: "tomorrow", tomoro: "tomorrow", tomo: "tomorrow", "2moro": "tomorrow", "2mrw": "tomorrow", tdy: "today", "2day": "today", tonite: "tonight", "2nite": "tonight", nite: "night",
  evry: "every", evey: "every", evrey: "every", evryday: "every day", evreyday: "every day", everday: "every day", evday: "every day", mrng: "morning", mng: "morning", evng: "evening", evng_: "evening",
  tblt: "tablet", tabs: "tablets", appt: "appointment", hosp: "hospital", rmnd: "remind", grocries: "groceries", grocry: "grocery",
};
/** Real words that sit close to a planner word and must be left alone. */
const REAL = new Set(("ever even event events emery dairy diary dally table tables tabled match marsh starch mourning sundry sunny money monkey rewind remand remainder shipping stopping chopping "
  + "weakly toady toddy indie indian indiana doctors doctoral hospitals hospice nigh before befor weekend evenings mornings nights afternoons reminders reminds reminded appointments dentists capsules "
  + "medical medicinal medication meds grocer grocers augusta marched marches aprils tableted tabletop").split(" ").filter(w => w !== "befor"));
const MED = /^(?:tablets?|pills?|medicines?|medication|capsules?|syrup|insulin|drops?|dose|injection|ointment|inhaler|mg|ml|mcg)$/i;

/** Edits needed to turn a into b; swapping two neighbours counts as one. */
export function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

/** `names`: people, nicknames and list names of this family. */
export function fixSpelling(text: string, names: string[]): Spelled {
  names = names.filter((n, i) => names.findIndex(m => m.toLowerCase() === n.toLowerCase()) === i);   // "Amma" and "amma" are one name
  const fixes: SpellFix[] = [], unsure: Spelled["unsure"] = [];
  const family = new Set(names.flatMap(n => n.toLowerCase().split(/\s+/)));
  const sentences = text.split(/([.;\n]+(?=\s|$))/);
  const out = sentences.map(sentence => {
    const words = [...sentence.matchAll(/[\p{L}\p{N}_]+/gu)];
    const medical = words.some(w => MED.test(w[0]) || (w[0].length > 4 && ["tablet", "tablets", "medicine", "capsule"].some(v => distance(w[0].toLowerCase(), v) <= 1)));
    const shopping = /^\s*(?:please\s+)?(?:buy|get|add|put|we need|i need|pick up)\b/i.test(sentence);
    let done = "", at = 0;
    words.forEach((w, i) => {
      const raw = w[0], low = raw.toLowerCase(); let to = "";
      const next = words[i + 1]?.[0] ?? "", prev = words[i - 1]?.[0] ?? "";
      if (KNOWN[low]) to = KNOWN[low];
      else if (/^\p{L}{3,}$/u.test(raw) && !family.has(low) && !VOCAB.includes(low) && !REAL.has(low)) {
        // In a medicine sentence a capitalised word, or the word beside "tablet", may be the medicine's name.
        const maybeMedicine = medical && ((i > 0 && raw !== low) || MED.test(next) || MED.test(words[i + 2]?.[0] ?? "") || MED.test(prev));
        if (!maybeMedicine) {
          const near = VOCAB.map(v => ({ v, d: low[0] === v[0] ? distance(low, v) : 9 })).filter(x => x.d <= (x.v.length >= 8 ? 2 : x.v.length >= 5 ? 1 : 0)).sort((a, b) => a.d - b.d);
          const best = near.filter(x => x.d === near[0].d).map(x => x.v);
          if (best.length === 1) to = best[0];
          else if (best.length > 1) { const root = new Set(best.map(b => b.replace(/s$/, ""))); if (root.size === 1) to = low.endsWith("s") ? best.find(b => b.endsWith("s"))! : best.find(b => !b.endsWith("s"))!; else unsure.push({ word: raw, options: best }); }
        }
      }
      // Names: only a missing, doubled or swapped letter for short names, so "rava" never becomes "Ravi".
      if (!to && !shopping && /^\p{L}{3,}$/u.test(raw) && !family.has(low) && !VOCAB.includes(low) && !REAL.has(low) && !unsure.some(u => u.word === raw)) {
        const hit = names.filter(n => !/\s/.test(n) && n.length >= 4 && n[0].toLowerCase() === low[0]).filter(n => {
          const v = n.toLowerCase(); return distance(low, v) === 1 && (v.length >= 6 || low.length !== v.length || [...low].sort().join("") === [...v].sort().join(""));
        });
        if (hit.length === 1) to = hit[0];
        else if (hit.length > 1) unsure.push({ word: raw, options: hit });
      }
      done += sentence.slice(at, w.index) + (to || raw); at = w.index! + raw.length;
      if (to && to.toLowerCase() !== low && !fixes.some(f => f.from === raw)) fixes.push({ from: raw, to });
    });
    return done + sentence.slice(at);
  });
  return { text: out.join(""), fixes, unsure };
}
