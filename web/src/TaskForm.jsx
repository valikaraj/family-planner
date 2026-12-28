import { useState } from "react";
import { addDays, courseEnd } from "../../src/schedule.ts";
import { api } from "./api.js";
import { DAYN, ICON, clockIn, onceNote, taskZone } from "./format.js";
import { Dialog, Options, ZoneOptions, usePlanner } from "./ui.jsx";

/** A task as the form holds it: every field filled in. */
export const toDraft = (t, people) => ({
  id: t.id, title: t.title || "", forPerson: t.forPerson || people[0]?.id, time: t.time || "08:00", tz: t.tz || "",
  type: t.repeat?.type || "daily", date: t.repeat?.date || "",   // empty means today, wherever the task is
  days: t.repeat?.days || [],
  from: t.repeat?.from || "", until: t.repeat?.until || "", length: t.repeat?.until ? "date" : "",   // length: how "Ends" was chosen
  remindBefore: t.remindBefore || 0, remindAlso: t.remindAlso || 0, appt: t.appt, alertAfter: t.alertAfter || 0, category: t.category || "other",
  notify: people.map(p => p.id).filter(id => !t.notify || t.notify.includes(id)), notes: t.notes || "", active: t.active !== false,
});
/** Back to what the server stores. */
export const fromDraft = ({ type, date, days, from, until, length, id, ...t }, people) => ({
  ...t, ...(id ? { id } : {}),
  repeat: type === "once" ? { type, date: date || clockIn(taskZone(t, people)).day } : { type, ...(type === "weekly" ? { days: [...days].sort() } : {}), ...(from ? { from } : {}), ...(until ? { until } : {}) },
});

const LENGTHS = [["", "Never"], ["1 week", "After 1 week"], ["2 week", "After 2 weeks"], ["3 week", "After 3 weeks"], ["1 month", "After 1 month"], ["2 month", "After 2 months"], ["3 month", "After 3 months"], ["date", "On a date I pick"]];
/** The first day: today, or tomorrow when today's time is already over. */
function firstDay(t, people) { const now = clockIn(taskZone(t, people)); return t.time < now.time ? addDays(now.day, 1) : now.day; }
/** Keeps the start and end dates matching the chosen length. */
function withCourse(t, people) {
  if (!t.length) return { ...t, until: "" };
  const from = t.from || firstDay(t, people), [n, unit] = t.length.split(" ");
  return { ...t, from, until: t.length === "date" ? t.until || courseEnd(from, 1, "month") : courseEnd(from, +n, unit) };
}

const flip = (list, x) => (list.includes(x) ? list.filter(y => y !== x) : [...list, x]);
const WIDE = { gridColumn: "1/-1" };

export function TaskFields({ value: t, onChange }) {
  const { S } = usePlanner();
  const put = change => onChange({ ...t, ...change });
  const bind = (name, number) => ({ name, value: t[name], onChange: e => put({ [name]: number ? +e.target.value : e.target.value }) });
  return <div className="grid">
    <label className="f" style={WIDE}>What<input {...bind("title")} required /></label>
    <label className="f">For whom<select {...bind("forPerson")}><Options of={S.people.map(p => [p.id, `${p.name} (${p.tz})`])} /></select></label>
    <label className="f">Time<input type="time" {...bind("time")} required /></label>
    <label className="f">Time zone<select {...bind("tz")}><option value="">Same as the person</option><ZoneOptions current={t.tz} /></select></label>
    <label className="f">Repeat<select {...bind("type")}><Options of={[["daily", "Every day"], ["weekly", "Some weekdays"], ["once", "One time"]]} /></select></label>
    {t.type === "once" && <label className="f">Date<input type="date" {...bind("date")} value={t.date || clockIn(taskZone(t, S.people)).day} required /></label>}
    {t.type !== "once" && <>
      <label className="f">Starts<input type="date" name="from" value={t.from || firstDay(t, S.people)} onChange={e => onChange(withCourse({ ...t, from: e.target.value }, S.people))} required /></label>
      <label className="f">Ends<select name="length" value={t.length} onChange={e => onChange(withCourse({ ...t, length: e.target.value }, S.people))}><Options of={LENGTHS} /></select></label>
      {t.until && <label className="f">Last day<input type="date" name="until" min={t.from} value={t.until} onChange={e => put({ until: e.target.value, length: "date" })} required /></label>}
    </>}
    {t.type === "weekly" && <div className="f" style={WIDE}><span className="hint">Weekdays</span><div className="days">
      {DAYN.map((d, i) => <label key={d}><input type="checkbox" checked={t.days.includes(i)} onChange={() => put({ days: flip(t.days, i) })} />{d}</label>)}
    </div></div>}
    <label className="f">Remind<select {...bind("remindBefore", true)}><Options of={[[0, "At the time"], [5, "5 min before"], [10, "10 min before"], [15, "15 min before"], [30, "30 min before"], [60, "1 hour before"], [120, "2 hours before"], [1440, "1 day before"]]} /></select></label>
    <label className="f">Alert family if not done<select {...bind("alertAfter", true)}><Options of={[[0, "Off"], [15, "After 15 min"], [30, "After 30 min"], [60, "After 1 hour"], [120, "After 2 hours"]]} /></select></label>
    <label className="f">Type<select {...bind("category")}><Options of={Object.entries(ICON).map(([c, icon]) => [c, `${icon} ${c}`])} /></select></label>
    <div className="f" style={WIDE}><span className="hint">Send the reminder to</span><div className="days">
      {S.people.map(p => <label key={p.id}><input type="checkbox" checked={t.notify.includes(p.id)} onChange={() => put({ notify: flip(t.notify, p.id) })} />{p.name}</label>)}
    </div></div>
    <label className="f" style={WIDE}>Notes<input {...bind("notes")} /></label>
    <label className="days" style={WIDE}><input type="checkbox" checked={t.active} onChange={e => put({ active: e.target.checked })} /> Active (uncheck to pause)</label>
  </div>;
}

export function TaskDialog({ task, onClose }) {
  const { S, who, refresh, toast } = usePlanner();
  const [t, setT] = useState(() => toDraft(task || { forPerson: who }, S.people));
  const change = next => {   // a new medicine starts with the family alert on
    if (!task && next.category === "medicine" && t.category !== "medicine" && !next.alertAfter) next = { ...next, alertAfter: 30 };
    setT(next);
  };
  const save = async e => {
    e.preventDefault();
    try {
      const next = fromDraft(t, S.people), note = task && !next.active ? "Saved ✓" : onceNote(next, S.people, who);
      await api("/api/tasks", { task: next }); onClose(); toast(note); await refresh(); } catch (er) { toast(er.message); }
  };
  return <Dialog onClose={onClose}><form onSubmit={save}>
    <h2 className="m" style={{ marginBottom: 12 }}>{task ? "Edit task" : "New task"}</h2>
    <TaskFields value={t} onChange={change} />
    <div className="row" style={{ marginTop: 16, justifyContent: "flex-end" }}><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn">Save</button></div>
  </form></Dialog>;
}
