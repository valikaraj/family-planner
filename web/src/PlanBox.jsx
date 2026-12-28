import { useState } from "react";
import { api } from "./api.js";
import { ICON, listIcon, nice, personName, repeatText, timeOf } from "./format.js";
import { TaskFields, fromDraft, toDraft } from "./TaskForm.jsx";
import { Options, usePlanner } from "./ui.jsx";

const sameList = (a, b) => (a.listId ? a.listId === b.listId : !b.listId && a.name === b.name);
const plural = (n, word) => n > 0 && `${n} ${word}${n > 1 ? "s" : ""}`;

/** What the server understood, as something the family can check and change. */
function toPlan(r, S) {
  const places = S.lists.map(l => ({ listId: l.id, name: l.name, kind: l.kind }));
  for (const l of r.lists) if (!places.some(p => sameList(p, l))) places.push({ listId: "", name: l.name, kind: l.kind });
  return {
    note: r.note, question: r.question, unclear: r.unclear || "", learn: r.learn, places,
    tasks: r.tasks.map(t => ({ was: t, confirm: !!t.confirm, sure: false, draft: toDraft({ ...t, repeat: { type: t.repeatType, date: t.date, days: t.days, from: t.from, until: t.until } }, S.people) })),
    lists: r.lists.map(l => { const home = places.findIndex(p => sameList(p, l)); return { ...l, items: l.items.map(text => ({ text, keep: true, home, to: home })) }; }),
  };
}

export default function PlanBox({ plan, setPlan }) {
  const { S, setS, view, setView, refresh, toast } = usePlanner();
  const [text, setText] = useState(""), [busy, setBusy] = useState(false);

  const read = async () => {
    if (!text.trim()) return toast("Type what to plan first");
    setBusy(true);
    try {
      const r = await api("/api/parse", { text: text.trim() });
      setPlan(toPlan(r, S));
      if (!r.tasks.length && !r.lists.length && !r.learn.length && !r.question) toast("I could not find a task in that.");
    } catch (e) { toast(e.message); }
    setBusy(false);
  };

  const add = async () => {
    if (plan.tasks.some(t => t.confirm && !t.sure)) return toast("Tick the medicine time if it is right, or tap the task to change it.");
    setBusy(true);
    try {
      const tasks = plan.tasks.map(t => fromDraft(t.draft, S.people)), learn = [...plan.learn];
      plan.tasks.forEach(({ was, draft }) => {   // a corrected time is remembered for next time
        if (draft.time !== was.time && draft.title === was.title && tasks.filter(t => t.title === was.title).length === 1) learn.push({ kind: "time", key: draft.title, time: draft.time, tz: draft.tz });
      });
      const items = plan.lists.flatMap(l => l.items).filter(i => i.keep);
      if (tasks.length) { await api("/api/tasks", { tasks }); setPlan(p => ({ ...p, tasks: [] })); }
      let lists = S.lists;
      for (const [n, place] of plan.places.entries()) {
        const mine = items.filter(i => i.to === n);
        if (!mine.length) continue;
        ({ lists } = await api("/api/lists", { op: { type: "addItems", ...place, items: mine.map(i => i.text) } }));
        // Saved ones leave the preview, so trying again after a problem adds nothing twice.
        setPlan(p => ({ ...p, lists: p.lists.map(l => ({ ...l, items: l.items.filter(i => i.to !== n) })).filter(l => l.items.length) }));
        const id = place.listId || lists.find(l => l.name === place.name)?.id;
        for (const i of mine) if (i.to !== i.home && id) learn.push({ kind: "list", key: i.text, listId: id });
      }
      if (lists !== S.lists) setS(s => ({ ...s, lists }));
      if (learn.length) await api("/api/learn", { op: { add: learn } });
      if (items.length && !tasks.length) setView("lists"); else if (tasks.length && view === "lists") setView("today");
      setText(plan.unclear); setPlan(null);
      toast(learn.length ? "Saved ✓ I will remember that" : "Added ✓");
      await refresh();
    } catch (e) { toast(e.message); }
    setBusy(false);
  };

  return <section className="card ai" aria-label="Plan in your own words">
    <h2 className="s" style={{ marginBottom: 8 }}>What should I plan? ✨</h2>
    <textarea id="aiq" aria-label="What should I plan?" value={text} onChange={e => setText(e.target.value)} placeholder="e.g. Mom's BP tablet every day 8am her time. Call Mom Wed and Sun 7pm my time. Add milk and eggs to groceries." />
    <div className="row" style={{ marginTop: 10 }}>
      <button className="btn" id="aib" disabled={busy} onClick={read}>{busy && !plan ? "Planning…" : "Plan it"}</button>
      <span className="hint">Reminders in the right time zones, or things for your lists. Check before saving.</span>
    </div>
    {plan && <Preview plan={plan} setPlan={setPlan} add={add} busy={busy} />}
  </section>;
}

function Preview({ plan, setPlan, add, busy }) {
  const { S } = usePlanner();
  const setTask = (n, change) => setPlan(p => ({ ...p, tasks: p.tasks.map((t, i) => (i === n ? { ...t, ...change } : t)) }));
  const setItem = (n, m, change) => setPlan(p => ({ ...p, lists: p.lists.map((l, i) => (i === n ? { ...l, items: l.items.map((x, j) => (j === m ? { ...x, ...change } : x)) } : l)) }));
  const count = plan.lists.reduce((n, l) => n + l.items.filter(i => i.keep).length, 0);
  const what = [plural(plan.tasks.length, "task"), plural(count, "list item")].filter(Boolean).join(" and ");
  return <div id="pv" className="preview">
    {plan.note && <div className="banner">💡 {plan.note}</div>}
    {plan.question && <div className="banner">🤔 {plan.question}</div>}
    {plan.tasks.map(({ draft, confirm, sure }, n) => <div className="pt" key={n}>
      {confirm && <label className="days" style={{ gap: 8, fontWeight: 800 }}><input type="checkbox" data-sure checked={sure} onChange={e => setTask(n, { sure: e.target.checked })} /> Yes, {nice(draft.time)} is the right time</label>}
      <details>
        <summary><b>{ICON[draft.category]} {draft.title}</b> <span className="hint">· {timeOf(draft, S.people)} · {repeatText(fromDraft(draft, S.people))} · reminds {draft.notify.map(id => personName(S.people, id)).join(", ")}</span></summary>
        <div style={{ marginTop: 10 }}><TaskFields value={draft} onChange={next => setTask(n, { draft: next, ...(next.time !== draft.time ? { sure: true } : {}) })} /></div>
      </details>
    </div>)}
    {plan.lists.map((l, n) => <div className="pt pl" key={n}>
      <b>{listIcon(l.kind)} {l.name}{!l.listId && <span className="hint"> (new list)</span>}</b>
      {l.items.map((i, m) => <div className="row" key={m} style={{ gap: 8, flexWrap: "nowrap" }}>
        <label className="days" style={{ gap: 8, flex: 1, minWidth: 0, flexWrap: "nowrap", overflowWrap: "anywhere" }}><input type="checkbox" checked={i.keep} onChange={e => setItem(n, m, { keep: e.target.checked })} />{i.text}</label>
        <select className="fld" aria-label={`List for ${i.text}`} style={{ minHeight: 0, padding: "4px 6px", fontSize: 14, maxWidth: "45%" }} value={i.to} onChange={e => setItem(n, m, { to: +e.target.value })}><Options of={plan.places.map((p, k) => [k, p.name])} /></select>
      </div>)}
    </div>)}
    {plan.learn.map((x, n) => <div className="pt pl" key={n}><span>🧠 Remember: “{x.key}” means <b>{personName(S.people, x.personId)}</b></span></div>)}
    {(plan.tasks.length > 0 || plan.lists.length > 0 || plan.learn.length > 0) && <div className="row" style={{ marginTop: 8 }}>
      <button className="btn" id="pvok" disabled={busy || (!what && !plan.learn.length)} onClick={add}>{what ? `Add ${what}` : plan.learn.length ? "Remember" : "Nothing chosen"}</button>
      <button className="btn ghost" onClick={() => setPlan(null)}>Discard</button>
      {plan.tasks.length > 0 && <span className="hint">Tap a task to change it.</span>}
    </div>}
  </div>;
}
