import { useState } from "react";
import { fmtTime, isAppointment, localToUtc, tzOf, zoned } from "../../src/schedule.ts";
import { api } from "./api.js";
import { clockIn, iconOf, onceNote, personName, shortDay, taskZone } from "./format.js";
import { Dialog, Options, ZoneOptions, usePlanner } from "./ui.jsx";

const EMPTY = { with: "", place: "", phone: "", after: "" };
const REMIND = [[0, "At the time"], [30, "30 min before"], [60, "1 hour before"], [120, "2 hours before"], [180, "3 hours before"], [1440, "1 day before"]];
const ALSO = [[0, "No second reminder"], [60, "1 hour before"], [120, "2 hours before"], [1440, "1 day before"], [2880, "2 days before"], [10080, "1 week before"]];
/** Keeps a time that was set somewhere else and is not one of the choices. */
const withValue = (list, v) => (list.some(([x]) => x === v) ? list : [...list, [v, `${v} min before`]]);

export function Appointments({ onEdit, onFollowUp }) {
  const { S, who, refresh, toast } = usePlanner();
  const [past, setPast] = useState(false);
  const me = S.people.find(p => p.id === who) || S.people[0];
  const all = S.tasks.filter(t => isAppointment(t) && t.repeat.type === "once").map(t => {
    const zone = tzOf(t, S.people);
    return { t, zone, at: localToUtc(...t.repeat.date.split("-").map(Number), ...t.time.split(":").map(Number), zone) };
  }).sort((a, b) => a.at - b.at);
  const hourAgo = Date.now() - 3600000, coming = all.filter(a => a.at >= hourAgo), over = all.filter(a => a.at < hourAgo).reverse();
  const remove = async t => {
    if (!confirm(`Delete “${t.title}”?`)) return;
    try { await api("/api/tasks/delete", { id: t.id }); toast("Deleted"); await refresh(); } catch (e) { toast(e.message); }
  };
  const today = clockIn(me.tz).day;
  const away = ymd => { const n = Math.round((Date.parse(ymd) - Date.parse(today)) / 864e5); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n > 1 ? `In ${n} days` : ""; };

  const card = ({ t, at, zone }, i, isPast) => {
    const a = t.appt || EMPTY, mine = zoned(at, me.tz).ymd, date = new Intl.DateTimeFormat("en-US", { timeZone: me.tz, weekday: "short" }).format(at) + ", " + shortDay(mine);
    return <article key={t.id} className={`appt ${!isPast && i === 0 ? "next" : ""}`} style={t.active ? undefined : { opacity: .5 }}>
      <div className="head"><span className="whose">{personName(S.people, t.forPerson)}</span><span className="when">{!isPast && away(mine) && `${away(mine)} · `}{date} · {fmtTime(at, me.tz)}</span></div>
      {zone !== me.tz && <div className="hint">{shortDay(t.repeat.date)}, {fmtTime(at, zone)} {t.tz ? "there" : `for ${personName(S.people, t.forPerson)}`}</div>}
      <div className="ti"><b>{iconOf(t)} {t.title}</b></div>
      {a.with && <div>With {a.with}</div>}
      {a.place && <div>📍 {a.place} · <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(a.place)}`} target="_blank" rel="noreferrer">Map</a></div>}
      {a.phone && <div>📞 <a href={`tel:${a.phone.replace(/[^\d+]/g, "")}`}>{a.phone}</a></div>}
      {t.notes && <div className="hint">📝 {t.notes}</div>}
      {a.after && <div className="said"><b>From the visit:</b> {a.after}</div>}
      {!t.active && <div className="hint">Paused: no reminders</div>}
      <div className="row">
        <button className="btn small ghost" onClick={() => onEdit(t)}>{isPast && !a.after ? "Add visit notes" : "Edit"}</button>
        {isPast && <button className="btn small ghost" onClick={() => onFollowUp(t)}>Book follow-up</button>}
        <button className="btn small ghost" aria-label={`Delete ${t.title}`} onClick={() => remove(t)}>🗑</button>
      </div>
    </article>;
  };
  return <>
    <div className="card" id="coming"><h2 className="s">📅 Coming up</h2>
      {coming.map((a, i) => card(a, i, false))}
      {!coming.length && <div className="empty">No appointments yet. Press “+ Add appointment”, or type “Mom eye doctor Friday 3pm” above.</div>}
    </div>
    {over.length > 0 && <div className="card" id="past"><div className="row" style={{ justifyContent: "space-between" }}><h2 className="s">Past visits <span className="hint">{over.length}</span></h2><button className="btn small ghost" aria-expanded={past} onClick={() => setPast(!past)}>{past ? "Hide" : "Show"}</button></div>
      {past && over.map((a, i) => card(a, i, true))}</div>}
  </>;
}

export function AppointmentDialog({ task, from, onClose }) {
  const { S, who, refresh, toast } = usePlanner();
  const [t, setT] = useState(() => {
    const s = task || from, person = s?.forPerson || S.people.find(p => p.relation === "parent")?.id || who;
    return {
      title: s?.title || "", forPerson: person, tz: s?.tz || "", date: task?.repeat.date || "", time: s?.time || "10:00", category: s?.category || "doctor",
      remindBefore: s?.remindBefore ?? 60, remindAlso: s ? s.remindAlso || 0 : 1440, notify: s?.notify || S.people.map(p => p.id), notes: task?.notes || "", active: task ? task.active : true,
      appt: { ...EMPTY, ...s?.appt, after: task?.appt?.after || "" },
    };
  });
  const put = change => setT(x => ({ ...x, ...change })), detail = change => setT(x => ({ ...x, appt: { ...x.appt, ...change } }));
  const bind = (name, number) => ({ name, value: t[name], onChange: e => put({ [name]: number ? +e.target.value : e.target.value }) });
  const info = name => ({ name, value: t.appt[name], onChange: e => detail({ [name]: e.target.value }) });
  const now = clockIn(taskZone(t, S.people)), isPast = !!task && t.date + t.time < now.day + now.time;
  const WIDE = { gridColumn: "1/-1" };
  const save = async e => {
    e.preventDefault();
    try {
      const { date, ...rest } = t, next = { ...(task ? { id: task.id, alertAfter: task.alertAfter } : {}), ...rest, repeat: { type: "once", date } };
      const moved = !task || task.repeat.date !== date || task.time !== t.time, note = moved && next.active ? onceNote(next, S.people, who) : "Saved ✓";
      await api("/api/tasks", { task: next }); onClose(); toast(note); await refresh();
    } catch (er) { toast(er.message); }
  };
  return <Dialog onClose={onClose}><form onSubmit={save}>
    <h2 className="m" style={{ marginBottom: 12 }}>{task ? "Edit appointment" : from ? "Book follow-up" : "New appointment"}</h2>
    <div className="grid">
      {isPast && <label className="f" style={WIDE}>Notes from the visit<textarea rows={3} maxLength={600} placeholder="What the doctor said, new medicines, next steps" {...info("after")} /></label>}
      <label className="f" style={WIDE}>What<input {...bind("title")} maxLength={120} placeholder="e.g. Eye check-up" required /></label>
      <label className="f">For whom<select {...bind("forPerson")}><Options of={S.people.map(p => [p.id, p.name])} /></select></label>
      <label className="f">Kind<select {...bind("category")}><Options of={[["doctor", "🩺 Medical"], ["other", "📅 Other"], ...(["doctor", "other"].includes(t.category) ? [] : [[t.category, t.category]])]} /></select></label>
      <label className="f">Date<input type="date" {...bind("date")} required /></label>
      <label className="f">Time<input type="time" {...bind("time")} required /></label>
      <label className="f">Time zone<select {...bind("tz")}><option value="">Same as the person</option><ZoneOptions current={t.tz} /></select></label>
      <label className="f">With<input maxLength={80} placeholder="e.g. Dr. Rao" {...info("with")} /></label>
      <label className="f">Place<input maxLength={160} placeholder="Hospital or address" {...info("place")} /></label>
      <label className="f">Phone<input type="tel" maxLength={30} placeholder="Clinic's number" {...info("phone")} /></label>
      <label className="f">First reminder<select {...bind("remindAlso", true)}><Options of={withValue(ALSO, t.remindAlso)} /></select></label>
      <label className="f">Last reminder<select {...bind("remindBefore", true)}><Options of={withValue(REMIND, t.remindBefore)} /></select></label>
      <div className="f" style={WIDE}><span className="hint">Send reminders to</span><div className="days">
        {S.people.map(p => <label key={p.id}><input type="checkbox" checked={t.notify.includes(p.id)} onChange={() => put({ notify: t.notify.includes(p.id) ? t.notify.filter(x => x !== p.id) : [...t.notify, p.id] })} />{p.name}</label>)}
      </div></div>
      <label className="f" style={WIDE}>What to bring or ask<input {...bind("notes")} maxLength={400} placeholder="e.g. old reports, list of medicines" /></label>
    </div>
    <div className="row" style={{ marginTop: 16, justifyContent: "flex-end" }}><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn">Save</button></div>
  </form></Dialog>;
}
