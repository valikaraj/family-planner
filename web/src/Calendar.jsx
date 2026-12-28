import { useMemo, useState } from "react";
import { addDays, agendaItem, fmtDay, isAppointment, localToUtc, occurrencesBetween, zoned } from "../../src/schedule.ts";
import { DAYN, clockIn, iconOf } from "./format.js";
import { usePlanner } from "./ui.jsx";

const split = ymd => ymd.split("-").map(Number);
const monthOf = ymd => ymd.slice(0, 7);
const move = (month, n) => { const [y, m] = split(month); return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); };

/** A whole month of one person's plan, worked out on this device with the server's own rules. */
export default function Calendar({ onEdit }) {
  const { S, who } = usePlanner();
  const me = S.people.find(p => p.id === who), today = clockIn(me?.tz || "UTC").day;
  const [month, setMonth] = useState(monthOf(today)), [picked, setPicked] = useState(today);
  const days = useMemo(() => {
    const out = new Map();
    if (!me) return out;
    const from = localToUtc(...split(month + "-01"), 0, 0, me.tz), to = localToUtc(...split(move(month, 1) + "-01"), 0, 0, me.tz);
    for (const o of occurrencesBetween({ people: S.people, tasks: S.tasks, done: {} }, from, to)) {
      if (o.task.forPerson !== me.id && !o.task.notify.includes(me.id)) continue;
      const { ymd } = zoned(o.at, me.tz);
      out.set(ymd, [...(out.get(ymd) || []), { task: o.task, ...agendaItem({ people: S.people, tasks: [], done: {} }, me, o) }]);
    }
    return out;
  }, [S.people, S.tasks, month, me]);
  if (!me) return null;

  const first = month + "-01", blanks = new Date(first + "T12:00:00Z").getUTCDay(), count = new Date(Date.UTC(...split(move(month, 1)), 0)).getUTCDate();
  const title = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(first + "T12:00:00Z"));
  const go = n => { const next = n ? move(month, n) : monthOf(today); setMonth(next); setPicked(next === monthOf(today) ? today : next + "-01"); };
  const items = days.get(picked) || [];
  return <>
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <h2 className="s">{title}</h2>
        <div className="row"><button className="btn small ghost" aria-label="Previous month" onClick={() => go(-1)}>‹</button><button className="btn small ghost" onClick={() => go(0)}>Today</button><button className="btn small ghost" aria-label="Next month" onClick={() => go(1)}>›</button></div>
      </div>
      <div className="cal">
        {DAYN.map(d => <div className="wd" key={d}>{d}</div>)}
        {Array.from({ length: blanks }, (_, i) => <div key={"b" + i} />)}
        {Array.from({ length: count }, (_, i) => {
          const ymd = addDays(first, i), list = days.get(ymd) || [], visit = list.some(x => isAppointment(x.task));
          return <button key={ymd} data-day={ymd} aria-pressed={ymd === picked} aria-label={`${fmtDay(ymd)}, ${list.length || "nothing"} planned${visit ? ", appointment" : ""}`} className={`${ymd === today ? "today" : ""} ${visit ? "has-appt" : ""}`} onClick={() => setPicked(ymd)}>
            <span className="n">{i + 1}</span>
          </button>;
        })}
      </div>
      <p className="hint" style={{ margin: "12px 0 0" }}><span className="key" /> Appointment. Tap any day to see everything planned.</p>
    </div>
    <div className="card" id="picked"><div className="day"><h3>{picked === today ? "Today · " : ""}{fmtDay(picked)}</h3>
      {items.map(it => <div className="item" key={it.taskId + it.ymd}><div className="t">{it.time}</div>
        <div style={{ flex: 1 }}><div className="ti">{iconOf(it)} {it.title}</div><div className="sub">{[...it.otherTimes.map(o => `${o.time} ${o.zone ? "" : "for "}${o.name}`), it.details, it.notes].filter(Boolean).join(" · ")}</div></div>
        <button className="btn small ghost" onClick={() => onEdit(it.task)}>Edit</button></div>)}
      {!items.length && <div className="empty">Nothing planned.</div>}
    </div></div>
  </>;
}
