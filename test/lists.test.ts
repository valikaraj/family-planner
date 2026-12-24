import assert from "node:assert/strict";
import { applyListOp, cleanLists, starterLists, MAX_ITEMS, type FamilyList } from "../src/lists.ts";

let n = 0, passed = 0;
const id = () => `i${++n}`;
const ok = (l: FamilyList[] | string) => { assert.notEqual(typeof l, "string", String(l)); return l as FamilyList[]; };
const test = (name: string, fn: () => void) => { fn(); passed++; console.log("ok - " + name); };

test("groceries split on commas, to-dos do not", () => {
  let l = ok(applyListOp(starterLists(), { type: "add", listId: "groceries", text: "milk, eggs,, rice " }, id));
  l = ok(applyListOp(l, { type: "add", listId: "todo", text: "Call bank, ask about card" }, id));
  assert.deepEqual(l[0].items.map(i => i.text), ["milk", "eggs", "rice"]);
  assert.deepEqual(l[1].items.map(i => i.text), ["Call bank, ask about card"]);
});
test("check, clear checked and remove touch only the right items", () => {
  const a = ok(applyListOp(starterLists(), { type: "add", listId: "groceries", text: "milk, eggs, rice" }, id));
  const [milk, eggs] = a[0].items;
  const b = ok(applyListOp(a, { type: "check", listId: "groceries", itemId: milk.id, done: true }, id));
  assert.equal(a[0].items[0].done, false);                 // input not changed
  const c = ok(applyListOp(b, { type: "clearDone", listId: "groceries" }, id));
  assert.deepEqual(c[0].items.map(i => i.text), ["eggs", "rice"]);
  assert.deepEqual(ok(applyListOp(c, { type: "remove", listId: "groceries", itemId: eggs.id }, id))[0].items.map(i => i.text), ["rice"]);
});
test("add and delete a list", () => {
  const a = ok(applyListOp(starterLists(), { type: "addList", name: "Pharmacy", kind: "grocery" }, id));
  assert.equal(a.length, 3);
  assert.deepEqual(ok(applyListOp(a, { type: "removeList", listId: "todo" }, id)).map(l => l.name), ["Groceries", "Pharmacy"]);
});
test("addItems uses the list, or makes it", () => {
  assert.deepEqual(ok(applyListOp(starterLists(), { type: "addItems", listId: "groceries", items: ["Milk", " ", "Eggs"] }, id))[0].items.map(i => i.text), ["Milk", "Eggs"]);
  const l = ok(applyListOp([], { type: "addItems", listId: "", name: "Pharmacy", kind: "todo", items: ["Soap"] }, id));
  assert.deepEqual([l.length, l[0].name, l[0].items[0].text], [1, "Pharmacy", "Soap"]);
  assert.equal(typeof applyListOp(starterLists(), { type: "addItems", listId: "groceries", items: [] }, id), "string");
});
test("bad input gives a message", () => {
  for (const op of [null, { type: "add", listId: "nope", text: "x" }, { type: "add", listId: "todo", text: " " }, { type: "addList", name: "" }, { type: "zap", listId: "todo" },
    { type: "add", listId: "groceries", text: "x,".repeat(MAX_ITEMS + 1) }]) assert.equal(typeof applyListOp(starterLists(), op, id), "string");
  assert.deepEqual(cleanLists("junk"), []);
});
console.log(`\n${passed} tests passed`);
