import { useState } from "react";
import { api } from "./api.js";
import { iconOf, isOver, listIcon, personName, repeatText, span, timeOf } from "./format.js";
import { usePlanner } from "./ui.jsx";

export function Today() {
  const { S, setS, who, toast } = usePlanner();
  const mine = S.agenda.find(a => a.person === who);
  if (!mine) return null;
  const mark = async (it, done) => {
    const show = v => setS(s => ({ ...s, agenda: s.agenda.map(a => ({ ...a, days: a.days.map(d => ({ ...d, items: d.items.map(x => (x.taskId === it.taskId && x.ymd === it.ymd ? { ...x, done: v } : x)) })) })) }));
    show(done);
    try { await api("/api/done", { taskId: it.taskId, ymd: it.ymd, done }); toast(done ? "Nice, marked done ✓" : "Unmarked"); } catch (e) { show(!done); toast(e.message); }
  };
  return <div className="card">{mine.days.map((d, i) => <div className="day" key={d.label}>
    <h3>{["Today · ", "Tomorrow · "][i]}{d.label}</h3>
    {d.items.map(it => <div key={it.taskId + it.ymd} className={`item ${it.done ? "done" : ""} ${new Date(it.at) < Date.now() ? "past" : ""}`}>
      <input type="checkbox" checked={!!it.done} onChange={e => mark(it, e.target.checked)} aria-label={`Mark ${it.title} done`} />
      <div className="t">{it.time}</div>
      <div><div className="ti">{iconOf(it)} {it.title}</div>
        <div className="sub">{[...it.otherTimes.map(o => `${o.time} ${o.zone ? "" : "for "}${o.name}`), it.details, it.notes].filter(Boolean).join(" · ")}</div></div>
    </div>)}
    {!d.items.length && <div className="empty">Nothing planned.</div>}
  </div>)}</div>;
}

export function Lists() {
  const { S, setS, toast } = usePlanner();
  const change = async op => {
    try { const { lists } = await api("/api/lists", { op }); setS(s => ({ ...s, lists })); return true; } catch (e) { toast(e.message); return false; }
  };
  const addList = async e => {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    if (await change({ type: "addList", name: f.get("name"), kind: f.get("kind") })) form.reset();
  };
  return <>
    <p className="hint" style={{ margin: "0 0 12px" }}>Everyone in the family sees the same lists. No times and no reminder emails.</p>
    <div className="lists">{S.lists.map(l => <List key={l.id} list={l} change={change} />)}</div>
    <form className="card row" id="nl" onSubmit={addList}>
      <input name="name" maxLength={40} required autoComplete="off" aria-label="New list name" placeholder="New list, e.g. Pharmacy" />
      <select name="kind" aria-label="Kind of list"><option value="grocery">🛒 Shopping</option><option value="todo">✅ To do</option></select>
      <button className="btn ghost">+ New list</button>
    </form>
  </>;
}

function List({ list: l, change }) {
  const [text, setText] = useState("");
  const left = l.items.filter(i => !i.done), done = l.items.filter(i => i.done);
  const add = async e => { e.preventDefault(); if (text.trim() && await change({ type: "add", listId: l.id, text: text.trim() })) setText(""); };
  return <section className="card list" aria-label={l.name}>
    <div className="row" style={{ justifyContent: "space-between" }}>
      <h2 className="s">{listIcon(l.kind)} {l.name} <span className="hint">{left.length ? `${left.length} left` : ""}</span></h2>
      <button className="btn small ghost" aria-label={`Delete list ${l.name}`} onClick={() => confirm(`Delete the list “${l.name}” and everything in it?`) && change({ type: "removeList", listId: l.id })}>🗑</button>
    </div>
    <form className="row ladd" onSubmit={add}><input value={text} onChange={e => setText(e.target.value)} maxLength={1000} autoComplete="off" aria-label={`Add to ${l.name}`} placeholder={l.kind === "grocery" ? "milk, eggs, rice" : "Add something to do"} /><button className="btn">Add</button></form>
    {[...left, ...done].map(i => <div key={i.id} className={`item ${i.done ? "done" : ""}`}>
      <label><input type="checkbox" checked={i.done} onChange={e => change({ type: "check", listId: l.id, itemId: i.id, done: e.target.checked })} /><span className="ti">{i.text}</span></label>
      <button className="x" aria-label={`Remove ${i.text}`} onClick={() => change({ type: "remove", listId: l.id, itemId: i.id })}>✕</button>
    </div>)}
    {!l.items.length && <div className="empty">Nothing here yet.</div>}
    {done.length > 0 && <button className="btn small ghost" style={{ marginTop: 8 }} onClick={() => change({ type: "clearDone", listId: l.id })}>Clear checked</button>}
  </section>;
}

export function Tasks({ onEdit }) {
  const { S, refresh, toast } = usePlanner();
  const remove = async t => {
    if (!confirm("Delete this task?")) return;
    try { await api("/api/tasks/delete", { id: t.id }); toast("Deleted"); await refresh(); } catch (e) { toast(e.message); }
  };
  if (!S.tasks.length) return <div className="card"><div className="empty">No tasks yet. Type a sentence above or press “+ Add task”.</div></div>;
  const over = t => isOver(t, S.people);
  return <div className="card"><table className="tasks"><tbody>{[...S.tasks].sort((a, b) => over(a) - over(b) || a.time.localeCompare(b.time)).map(t => <tr key={t.id} className={t.active && !over(t) ? "" : "off"}>
    <td style={{ fontSize: 22 }}>{iconOf(t)}</td>
    <td><b>{t.title}</b>
      <div className="hint">{over(t) && <b>Finished · </b>}{timeOf(t, S.people)} · {repeatText(t)}{t.remindBefore ? ` · remind ${span(t.remindBefore)} before` : ""}{t.alertAfter ? ` · ⚠️ alert after ${span(t.alertAfter)}` : ""}</div>
      <div className="hint">Reminds: {t.notify.map(id => personName(S.people, id)).join(", ") || "nobody"}</div></td>
    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}><button className="btn small ghost" onClick={() => onEdit(t)}>Edit</button> <button className="btn small ghost" aria-label={`Delete ${t.title}`} onClick={() => remove(t)}>🗑</button></td>
  </tr>)}</tbody></table></div>;
}
