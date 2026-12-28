import { useMemo, useState } from "react";
import { addDays, agendaItem, fmtDay, isAppointment, localToUtc, occurrencesBetween, zoned } from "../../src/schedule.ts";
import { api } from "./api.js";
import { DAYN, clockIn, iconOf, personName } from "./format.js";
import { usePlanner } from "./ui.jsx";

const split = ymd => ymd.split("-").map(Number);
const weekday = ymd => new Date(ymd + "T12:00:00Z").getUTCDay();
const moveMonth = (ymd, n) => { const [y, m] = split(ymd); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10); };

/** A calendar on top and the chosen day's tasks below, worked out on this device with the server's own rules. */
export default function Calendar({ onEdit }) {
  const { S, setS, who, toast } = usePlanner();
  const me = S.people.find(p => p.id === who), today = clockIn(me?.tz || "UTC").day;
  const [chosen, setChosen] = useState(null);              // null follows today, also past midnight
  const [small, setSmall] = useState(() => localStorage.getItem("pp-cal") === "week");
  const [saved, setSaved] = useState(() => localStorage.getItem("pp-show") || "");   // whose tasks: a person, "all", or "" for this device's person
  const show = saved === "all" || S.people.some(p => p.id === saved) ? saved : who;
  const pickPerson = id => { const v = id === who ? "" : id; localStorage.setItem("pp-show", v); setSaved(v); };
  const picked = chosen || today, done = S.done || {};
  const first = small ? addDays(picked, -weekday(picked)) : picked.slice(0, 8) + "01", after = small ? addDays(first, 7) : moveMonth(first, 1);

  const days = useMemo(() => {
    const out = new Map();
    if (!me) return out;
    const d = { people: S.people, tasks: S.tasks, done };
    for (const o of occurrencesBetween(d, localToUtc(...split(first), 0, 0, me.tz), localToUtc(...split(after), 0, 0, me.tz))) {
      if (show !== "all" && o.task.forPerson !== show) continue;
      const { ymd } = zoned(o.at, me.tz);
      out.set(ymd, [...(out.get(ymd) || []), { task: o.task, ...agendaItem(d, me, o) }]);
    }
    return out;
  }, [S.people, S.tasks, S.done, first, after, me, show]);
  if (!me) return null;

  const shown = []; for (let d = first; d < after; d = addDays(d, 1)) shown.push(d);
  const title = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(picked + "T12:00:00Z"));
  const pick = ymd => setChosen(ymd === today ? null : ymd);
  const go = n => { const next = small ? addDays(picked, 7 * n) : moveMonth(picked, n); pick(!small && next.slice(0, 7) === today.slice(0, 7) ? today : next); };
  const resize = () => { localStorage.setItem("pp-cal", small ? "month" : "week"); setSmall(!small); };
  const mark = async (it, on) => {
    const key = `${it.taskId}|${it.ymd}`, put = v => setS(s => { const next = { ...s.done }; if (v) next[key] = true; else delete next[key]; return { ...s, done: next }; });
    put(on);
    try { await api("/api/done", { taskId: it.taskId, ymd: it.ymd, done: on }); toast(on ? "Nice, marked done ✓" : "Unmarked"); } catch (e) { put(!on); toast(e.message); }
  };
  const items = days.get(picked) || [], unit = small ? "week" : "month";
  const near = picked === today ? "Today · " : picked === addDays(today, 1) ? "Tomorrow · " : picked === addDays(today, -1) ? "Yesterday · " : "";
  return <>
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
        <h2 className="s">{title}</h2>
        <div className="row"><button className="btn small ghost" aria-label={`Previous ${unit}`} onClick={() => go(-1)}>‹</button><button className="btn small ghost" onClick={() => pick(today)}>Today</button><button className="btn small ghost" aria-label={`Next ${unit}`} onClick={() => go(1)}>›</button></div>
      </div>
      <div className="cal">
        {DAYN.map(d => <div className="wd" key={d}>{d}</div>)}
        {Array.from({ length: weekday(first) }, (_, i) => <div key={"b" + i} />)}
        {shown.map(ymd => {
          const list = days.get(ymd) || [], visit = list.some(x => isAppointment(x.task));
          return <button key={ymd} data-day={ymd} aria-pressed={ymd === picked} aria-label={`${fmtDay(ymd)}, ${list.length || "nothing"} planned${visit ? ", appointment" : ""}`} className={`${ymd === today ? "today" : ""} ${visit ? "has-appt" : ""}`} onClick={() => pick(ymd)}><span className="n">{+ymd.slice(8)}</span></button>;
        })}
      </div>
      <div className="row" style={{ justifyContent: "space-between", marginTop: 10 }}>
        <span className="hint"><span className="key" /> Appointment</span>
        <button className="btn small ghost" id="calsize" onClick={resize}>{small ? "Show month" : "Show one week"}</button>
      </div>
    </div>
    {S.people.length > 1 && <div className="names" role="group" aria-label="Whose tasks">
      {[...S.people.map(p => [p.id, p.name]), ["all", "Everyone"]].map(([id, name]) => <button key={id} aria-pressed={id === show} onClick={() => pickPerson(id)}>{name}</button>)}
    </div>}
    <div className="card" id="picked"><div className="day"><h3>{near}{fmtDay(picked)}</h3>
      {items.map(it => <div key={it.taskId + it.ymd} className={`item ${it.done ? "done" : ""} ${new Date(it.at) < Date.now() ? "past" : ""}`}>
        <input type="checkbox" checked={it.done} onChange={e => mark(it, e.target.checked)} aria-label={`Mark ${it.title} done`} />
        <div className="t">{it.time}</div>
        <div style={{ flex: 1, minWidth: 0 }}><div className="ti">{iconOf(it)} {it.title}</div>
          <div className="sub">{[show === "all" && `👤 ${personName(S.people, it.task.forPerson)}`, ...it.otherTimes.map(o => `${o.time} ${o.zone ? "" : "for "}${o.name}`), it.details, it.notes].filter(Boolean).join(" · ")}</div></div>
        <button className="btn small ghost" aria-label={`Edit ${it.title}`} onClick={() => onEdit(it.task)}>Edit</button>
      </div>)}
      {!items.length && <div className="empty">Nothing planned{show === "all" || S.people.length < 2 ? "" : ` for ${personName(S.people, show)}`}.</div>}
    </div></div>
  </>;
}
