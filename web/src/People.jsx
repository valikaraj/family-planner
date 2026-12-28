import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { INSTALLED, IOS, PUSH_OK, pushOwner } from "./device.js";
import { myZone, nice, personName, zoneName } from "./format.js";
import { ActionButton, GetAppButton, Options, Privacy, ZoneOptions, usePlanner } from "./ui.jsx";

const HOURS = [[-1, "Off"], ...Array.from({ length: 24 }, (_, h) => [h, `${h % 12 || 12}:00 ${h < 12 ? "AM" : "PM"}`])];
const fields = p => ({ id: p.id, name: p.name, email: p.email || "", relation: p.relation, tz: p.tz, summaryHour: p.summaryHour });
const newParent = () => ({ name: "", email: "", relation: "parent", tz: "Asia/Kolkata", summaryHour: 7 });

export default function People({ addOne, onAdded, onDeleted }) {
  const { S } = usePlanner();
  return <>
    <Device /><Notifications /><Family addOne={addOne} onAdded={onAdded} /><Learned />
    {!S.demo && <Account onDeleted={onDeleted} />}
  </>;
}

function Device() {
  const { S, who, setOwner, refresh, toast } = usePlanner();
  if (S.people.length < 2) return null;
  const pick = async e => { try { await setOwner(e.target.value); toast("Saved ✓"); await refresh(); } catch (er) { toast(er.message); } };
  return <div className="card"><h2 className="s">👤 This device belongs to</h2>
    <p className="hint">“Today & week” shows this person's day, in their local time.</p>
    <select id="devwho" className="fld" aria-label="This device belongs to" value={who} onChange={pick}><Options of={S.people.map(p => [p.id, p.name])} /></select></div>;
}

function Notifications() {
  const { S, pushOn, turnOn, turnOff, getApp, toast } = usePlanner();
  if (S.demo || !S.features.pushKey || !S.people.length) return null;
  return <div className="card" id="pcard"><h2 className="s">🔔 Notifications on this device</h2>
    {IOS && !INSTALLED ? <><p className="hint">On iPhone, first add the planner to your Home Screen. Then open it from the tulip icon and turn notifications on here.</p><GetAppButton className="btn" label="Show me how" onClick={getApp} /></>
      : !PUSH_OK ? <p className="hint">This browser cannot show notifications. Try Chrome, Edge or Safari.</p>
      : pushOn ? <><p className="hint">On, for <b>{personName(S.people, pushOwner())}</b>.</p><div className="row"><ActionButton key="off" className="btn small ghost" id="poff" action={turnOff} toast={toast}>Turn off</ActionButton></div></>
      : <><p className="hint">Reminders pop up on this device, with a Done button on most phones.</p><ActionButton key="on" className="btn" id="pon" action={turnOn} toast={toast}>Turn on notifications</ActionButton></>}
  </div>;
}

function Family({ addOne, onAdded }) {
  const { S, setView, refresh, toast } = usePlanner();
  const fresh = () => (S.people.length ? S.people.map(fields) : [{ ...newParent(), relation: "me", tz: myZone() }, { ...newParent(), name: "Mom" }]).map((p, n) => ({ ...p, key: p.id || "new" + n }));
  const [list, setList] = useState(fresh), [base, setBase] = useState(S.people), [touched, setTouched] = useState(false);
  const form = useRef(null), n = useRef(100);
  const edit = next => { setTouched(true); setList(next); };
  const add = () => edit(l => [...l, { ...newParent(), key: "new" + n.current++ }]);
  // News from the server shows here only while nobody is typing changes.
  useEffect(() => { if (!touched) { setList(fresh()); setBase(S.people); } }, [S.people]);
  useEffect(() => { if (addOne) { add(); onAdded(); setTimeout(() => [...form.current?.querySelectorAll(".person") ?? []].at(-1)?.querySelector("input").focus()); } }, [addOne]);

  const save = async e => {
    e.preventDefault();
    try {
      const r = await api("/api/people", { people: list.map(({ key, ...p }) => ({ ...p, name: p.name.trim(), email: p.email.trim() })), base }, "PUT");
      toast(r.failed?.length ? "Saved, but: " + r.failed.join("; ") : r.invited?.length ? "Saved ✓ Invitation sent to " + r.invited.join(", ") : "Saved ✓");
      setTouched(false); await refresh(); setView("today");
    } catch (er) { toast(er.message); }
  };
  return <div className="card"><h2 className="s">People</h2>
    <p className="hint">Add yourself and your parents. Each person gets reminders in their own time zone.</p>
    <form id="pf" ref={form} onSubmit={save}>
      {list.map(p => <Person key={p.key} person={p} onChange={next => edit(l => l.map(x => (x.key === p.key ? next : x)))} onRemove={() => edit(l => l.filter(x => x.key !== p.key))} />)}
      <div className="row"><button type="button" className="btn ghost" id="addp" onClick={add}>+ Add person</button><button className="btn">Save people</button></div>
    </form>
    <p className="hint" style={{ marginTop: 14 }}>{!S.demo && "Email is optional. When you save, each new person with an email gets one email asking them to confirm. Nothing else is sent to them until they say yes. "}Tip: the first email may land in Spam or Promotions. Ask your parents to mark it “Not spam” so reminders reach the inbox.</p>
  </div>;
}

function Person({ person: p, onChange, onRemove }) {
  const { S } = usePlanner();
  const bind = (name, number) => ({ name, value: p[name], onChange: e => onChange({ ...p, [name]: number ? +e.target.value : e.target.value }) });
  const saved = !S.demo && S.people.find(x => x.id === p.id), devices = S.devices?.[p.id] || 0;
  return <div className="person">
    <div className="grid">
      <label className="f">Name<input {...bind("name")} required /></label>
      <label className="f">Email (for reminders)<input type="email" placeholder="optional" {...bind("email")} /></label>
      <label className="f">Who<select {...bind("relation")}><Options of={[["me", "Me"], ["parent", "Parent"], ["family", "Other family"]]} /></select></label>
      <label className="f">Time zone<select {...bind("tz")} required><ZoneOptions current={p.tz} /></select></label>
      <label className="f">Morning plan email<select {...bind("summaryHour", true)}><Options of={HOURS} /></select></label>
    </div>
    {saved && S.features.pushKey && <p className="hint" style={{ margin: "8px 0 0" }}>{devices ? `🔔 Notifications on (${devices} device${devices > 1 ? "s" : ""})` : "🔕 No phone notifications yet. Turn them on from their own phone."}</p>}
    {saved && <p className="hint" style={{ margin: "8px 0 0" }}>{!saved.email ? "📭 No email. Reminders only on devices with notifications on" : saved.unsubscribed ? "🔕 Turned emails off" : saved.confirmed ? "✅ Confirmed, gets emails" : "⏳ Invitation sent, waiting for them to confirm"}</p>}
    <div className="row" style={{ marginTop: 10 }}><button type="button" className="btn small ghost" onClick={onRemove}>Remove</button></div>
  </div>;
}

function Learned() {
  const { S, setS, toast } = usePlanner();
  const L = S.learned || [];
  const forget = async id => {
    if (id === "all" && !confirm("Forget everything the planner learned?")) return;
    try { const { learned } = await api("/api/learn", { op: { forget: id } }); setS(s => ({ ...s, learned })); } catch (e) { toast(e.message); }
  };
  const says = l => l.kind === "name" ? <>“{l.key}” means <b>{personName(S.people, l.personId)}</b></>
    : l.kind === "time" ? <>“{l.key}” is at <b>{nice(l.time)}</b>{l.tz ? ` ${zoneName(l.tz)} time` : ""}</>
    : <>“{l.key}” goes on <b>{S.lists.find(x => x.id === l.listId)?.name || "a deleted list"}</b></>;
  return <div className="card" id="lcard"><h2 className="s">🧠 What the planner learned</h2>
    <p className="hint">It remembers your corrections, only for your family. To teach a nickname, type “Ammamma means Lakshmi” in the planning box.</p>
    {L.map(l => <div className="item" key={l.id}><div style={{ flex: 1, overflowWrap: "anywhere" }}>{says(l)}</div><button className="x" aria-label="Forget this" onClick={() => forget(l.id)}>✕</button></div>)}
    {L.length ? <button className="btn small ghost" style={{ marginTop: 8 }} onClick={() => forget("all")}>Forget everything</button> : <div className="empty">Nothing yet.</div>}
  </div>;
}

function Account({ onDeleted }) {
  const { S, toast } = usePlanner();
  const password = async e => {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    try { await api("/api/family/password", { current: f.get("current"), password: f.get("password") }); form.reset(); toast("Password changed ✓ Other devices were logged out. Tell your family the new one."); } catch (er) { toast(er.message); }
  };
  const remove = async e => {
    e.preventDefault();
    const typed = new FormData(e.currentTarget).get("family").trim().toLowerCase();
    if (!confirm("Delete your planner and all its data?")) return;
    try { await api("/api/account/delete", { confirm: typed }); onDeleted(); } catch (er) { toast(er.message); }
  };
  return <div className="card"><h2 className="s">Your account</h2><p className="hint">Family name: <b>{S.account.family}</b></p>
    <details style={{ marginTop: 10 }}><summary className="hint">Change family password</summary>
      <form className="grid" style={{ marginTop: 8 }} onSubmit={password}>
        <label className="f">Current password<input name="current" type="password" autoComplete="current-password" required /></label>
        <label className="f">New password<input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
        <div className="row" style={{ alignItems: "end" }}><button className="btn">Change password</button></div>
      </form></details>
    <Privacy />
    <details style={{ marginTop: 10 }}><summary className="hint">Delete my account</summary>
      <p className="hint">This deletes your planner, everyone in it and all tasks. It can't be undone. Type your family name to confirm.</p>
      <form className="row" onSubmit={remove}><input name="family" className="fld" aria-label="Family name" style={{ flex: 1 }} /><button className="btn">Delete everything</button></form></details>
  </div>;
}
