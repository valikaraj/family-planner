export const ICON = { medicine: "💊", doctor: "🩺", call: "📞", bills: "🧾", errand: "🛒", health: "🚶", other: "📝" };
export const DAYN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** An appointment that is not medical gets a calendar. */
export const iconOf = t => (t.appt && t.category === "other" ? "📅" : ICON[t.category]);
export const listIcon = kind => (kind === "grocery" ? "🛒" : "✅");
export const myZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export const TZ_COMMON = [["Asia/Kolkata", "India"], ["America/New_York", "US Eastern (New York)"], ["America/Chicago", "US Central (Chicago)"], ["America/Denver", "US Mountain (Denver)"], ["America/Phoenix", "Arizona (Phoenix)"], ["America/Los_Angeles", "US Pacific (Los Angeles)"], ["America/Toronto", "Canada Eastern (Toronto)"], ["Europe/London", "UK (London)"], ["Asia/Dubai", "UAE (Dubai)"], ["Asia/Singapore", "Singapore"], ["Australia/Sydney", "Australia (Sydney)"]];
// Some browsers list India under its old name, Asia/Calcutta.
export const fixZone = z => (z === "Asia/Calcutta" ? "Asia/Kolkata" : z);
export const TZS = [...new Set((Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : []).map(fixZone).concat("UTC"))].sort();
export const zoneName = z => (fixZone(z) === "Asia/Kolkata" ? "India" : z.split("/").pop().replace(/_/g, " "));

export const nice = t => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };
export const personName = (people, id) => people.find(p => p.id === id)?.name || "?";
export const timeOf = (t, people) => `${t.time} ${t.tz ? zoneName(t.tz) + " time" : personName(people, t.forPerson) + "'s time"}`;
// "Today" is a different date in different places, so it is always worked out in the task's own time zone.
export function clockIn(tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
export const taskZone = (t, people) => t.tz || (people.find(p => p.id === t.forPerson) || people[0]).tz;
const nextDay = d => new Date(Date.parse(d + "T12:00:00Z") + 864e5).toISOString().slice(0, 10);
/** Says when a one-time task is, or refuses a time that is already over. */
export function onceNote(t, people, who) {
  if (t.repeat.type !== "once") return t.repeat.until ? `Saved ✓ until ${shortDay(t.repeat.until)}` : "Saved ✓";
  const zone = taskZone(t, people), now = clockIn(zone), { date } = t.repeat;
  if (date + t.time < now.day + now.time) throw new Error("That time has already passed. Pick a later time or date.");
  const day = date === now.day ? "today" : date === nextDay(now.day) ? "tomorrow" : shortDay(date);
  const whose = t.tz ? ` ${zoneName(t.tz)} time` : zone !== people.find(p => p.id === who)?.tz ? `, ${personName(people, t.forPerson)}'s time` : "";
  return `Saved ✓ for ${day} at ${nice(t.time)}${whose}`;
}
export const span = min => (min >= 60 ? min / 60 + "h" : min + "m");
/** "Jan 8", with the year when it is not this year. */
export const shortDay = ymd => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(ymd.slice(0, 4) !== String(new Date().getFullYear()) ? { year: "numeric" } : {}) }).format(new Date(ymd + "T12:00:00Z"));
export function repeatText({ repeat: r }) {
  if (r.type === "once") return `On ${shortDay(r.date)}`;
  const today = clockIn(myZone()).day;
  return (r.type === "daily" ? "Every day" : "Every " + [...r.days].sort().map(d => DAYN[d]).join(", "))
    + (r.from && r.from > today ? ` from ${shortDay(r.from)}` : "") + (r.until ? ` until ${shortDay(r.until)}` : "");
}
/** True when a task will not come up again. */
export const isOver = (t, people) => { const last = t.repeat.type === "once" ? t.repeat.date : t.repeat.until; return !!last && last < clockIn(taskZone(t, people)).day; };
