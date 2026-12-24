import assert from "node:assert/strict";
import { mergePeople } from "../src/people.ts";

const P = (id: string, name: string, tz = "UTC") => ({ id, name, email: "", tz, relation: "family", summaryHour: 7 });
const base = [P("a", "Asha"), P("m", "Mom")];
let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log("ok - " + name); };

test("keeps a person someone else added", () =>
  assert.deepEqual(mergePeople([...base, P("d", "Dad")], [P("a", "Asha R"), base[1]], base).map(p => p.name), ["Asha R", "Mom", "Dad"]));
test("edits to different fields of one person are both kept", () =>
  assert.deepEqual(mergePeople([base[0], P("m", "Amma")], [base[0], P("m", "Mom", "Asia/Kolkata")], base)[1], P("m", "Amma", "Asia/Kolkata")));
test("removing works, and an old page does not bring someone back", () => {
  assert.deepEqual(mergePeople(base, [base[0]], base).map(p => p.id), ["a"]);
  assert.deepEqual(mergePeople([base[0]], base, base).map(p => p.id), ["a"]);
});
test("new people without an id are added", () =>
  assert.equal(mergePeople(base, [...base, { ...P("", "Dad"), id: undefined }], base).length, 3));
console.log(`\n${passed} tests passed`);
