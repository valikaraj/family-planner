// Merging edits to the People page. Pure functions, no I/O, so they can be tested with plain Node.

const FIELDS = ["name", "email", "tz", "relation", "summaryHour"] as const;

/**
 * The People page sends the whole list. `base` is the list that page was opened with, so what this person
 * really changed can be applied on top of `current`, keeping what someone else saved in the meantime.
 */
export function mergePeople(current: any[], incoming: any[], base: unknown): any[] {
  if (!Array.isArray(base)) return incoming;               // a page opened before this was added
  const cur = new Map(current.map(p => [p.id, p])), old = new Map(base.map((p: any) => [p?.id, p]));
  const out: any[] = [];
  for (const p of incoming) {
    const b = p?.id && old.get(p.id), c = p?.id && cur.get(p.id);
    if (!b) { out.push(p); continue; }                     // newly added here
    const changed = FIELDS.filter(f => p[f] !== b[f]);
    if (!c) { if (changed.length) out.push(p); continue; } // removed by someone else; keep only if edited here
    out.push({ ...c, ...Object.fromEntries(changed.map(f => [f, p[f]])) });
  }
  const seen = new Set(out.map(p => p?.id));
  for (const c of current) if (!old.has(c.id) && !seen.has(c.id)) out.push(c);   // added by someone else
  return out;
}
