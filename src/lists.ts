// Shared family lists (groceries, to-dos). Pure functions, no I/O, so they can be tested with plain Node.

export type ListKind = "grocery" | "todo";
export interface ListItem { id: string; text: string; done: boolean; }
export interface FamilyList { id: string; name: string; kind: ListKind; items: ListItem[]; }

export const MAX_LISTS = 20;
export const MAX_ITEMS = 200;

/** What a family sees before it has changed any list. */
export const starterLists = (): FamilyList[] => [
  { id: "groceries", name: "Groceries", kind: "grocery", items: [] },
  { id: "todo", name: "To do", kind: "todo", items: [] },
];

/** Applies one change and returns the new lists, or an error message. Never changes its input. */
export function applyListOp(lists: FamilyList[], op: any, newId: () => string): FamilyList[] | string {
  if (op?.type === "addList") {
    const name = String(op.name || "").trim().slice(0, 40);
    if (!name) return "Give the list a name.";
    if (lists.length >= MAX_LISTS) return `Up to ${MAX_LISTS} lists per family.`;
    return [...lists, { id: newId(), name, kind: op.kind === "grocery" ? "grocery" : "todo", items: [] }];
  }
  if (op?.type === "addItems") {                           // from the planning box; makes the list if there is none
    const texts = (Array.isArray(op.items) ? op.items : []).map((t: any) => String(t || "").trim().slice(0, 120)).filter(Boolean) as string[];
    if (!texts.length) return "Nothing to add.";
    let to = lists.find(l => l.id === op.listId), all = lists;
    if (!to) {
      const made = applyListOp(lists, { type: "addList", name: op.name, kind: op.kind }, newId);
      if (typeof made === "string") return made;
      all = made; to = made[made.length - 1];
    }
    if (to.items.length + texts.length > MAX_ITEMS) return `Up to ${MAX_ITEMS} items per list. Clear the checked ones first.`;
    return all.map(l => (l === to ? { ...l, items: [...l.items, ...texts.map(text => ({ id: newId(), text, done: false }))] } : l));
  }
  const list = lists.find(l => l.id === op?.listId);
  if (!list) return "That list no longer exists.";
  const withItems = (items: ListItem[]) => lists.map(l => (l === list ? { ...l, items } : l));
  switch (op.type) {
    case "add": {
      // "milk, eggs, rice" is three groceries, but a comma in a to-do is just a comma.
      const parts = String(op.text || "").split(list.kind === "grocery" ? /[,\n]/ : /\n/).map(t => t.trim().slice(0, 120)).filter(Boolean);
      if (!parts.length) return "Type something to add.";
      if (list.items.length + parts.length > MAX_ITEMS) return `Up to ${MAX_ITEMS} items per list. Clear the checked ones first.`;
      return withItems([...list.items, ...parts.map(text => ({ id: newId(), text, done: false }))]);
    }
    case "check": return withItems(list.items.map(i => (i.id === op.itemId ? { ...i, done: !!op.done } : i)));
    case "remove": return withItems(list.items.filter(i => i.id !== op.itemId));
    case "clearDone": return withItems(list.items.filter(i => !i.done));
    case "removeList": return lists.filter(l => l !== list);
  }
  return "Unknown change.";
}

/** Cleans lists that come from a browser (the public demo). */
export function cleanLists(raw: any): FamilyList[] {
  const id = (v: any, d: string) => (typeof v === "string" && /^[a-z0-9-]{1,40}$/.test(v) ? v : d);
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_LISTS).map((l: any, n: number) => ({
    id: id(l?.id, `list-${n}`), name: String(l?.name || "List").slice(0, 40), kind: l?.kind === "grocery" ? "grocery" as const : "todo" as const,
    items: (Array.isArray(l?.items) ? l.items : []).slice(0, MAX_ITEMS).map((i: any, m: number) => ({ id: id(i?.id, `item-${n}-${m}`), text: String(i?.text || "").slice(0, 120), done: !!i?.done })),
  }));
}
