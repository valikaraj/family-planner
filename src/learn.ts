// What one family has taught its planner. Pure functions, no I/O.

export type Learned =
  | { id: string; kind: "name"; key: string; personId: string }        // "ammamma" means this person
  | { id: string; kind: "time"; key: string; time: string; tz: string } // "amma: bp tablet" is usually at 08:30
  | { id: string; kind: "list"; key: string; listId: string };          // "shampoo" goes on this list

export const MAX_LEARNED = 200;
export const learnKey = (s: unknown) => String(s ?? "").toLowerCase().replace(/[“”"]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);

/** Adds or replaces what was learned, or forgets one thing or all of it. Returns an error message if it can't. */
export function applyLearn(have: Learned[], op: any, ok: { people: string[]; lists: string[] }, newId: () => string): Learned[] | string {
  if (op?.forget === "all") return [];
  if (op?.forget) return have.filter(l => l.id !== op.forget);
  let out = [...have];
  for (const a of (Array.isArray(op?.add) ? op.add : []).slice(0, 50)) {
    const key = learnKey(a?.key); if (!key) return "Nothing to learn.";
    let item: Learned;
    if (a.kind === "name" && ok.people.includes(a.personId) && key.length <= 40) item = { id: newId(), kind: "name", key, personId: a.personId };
    else if (a.kind === "time" && /^([01]\d|2[0-3]):[0-5]\d$/.test(a.time)) item = { id: newId(), kind: "time", key, time: a.time, tz: /^[A-Za-z0-9_+\/-]{0,60}$/.test(a.tz ?? "") ? a.tz ?? "" : "" };
    else if (a.kind === "list" && ok.lists.includes(a.listId)) item = { id: newId(), kind: "list", key, listId: a.listId };
    else return "I can't learn that.";
    out = [...out.filter(l => !(l.kind === item.kind && l.key === key)), item];
  }
  return out.slice(-MAX_LEARNED);                          // the oldest go first
}

/** Checks what a browser sends (the public demo). */
export function cleanLearned(raw: any, ok: { people: string[]; lists: string[] }): Learned[] {
  let n = 0, out: Learned[] = [];
  for (const l of (Array.isArray(raw) ? raw : []).slice(0, MAX_LEARNED)) { const r = applyLearn(out, { add: [l] }, ok, () => (typeof l?.id === "string" && /^[a-z0-9-]{1,40}$/.test(l.id) ? l.id : `l${++n}`)); if (typeof r !== "string") out = r; }
  return out;
}
