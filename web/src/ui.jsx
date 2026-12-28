import { createContext, useContext, useEffect, useRef, useState } from "react";
import { TZ_COMMON, TZS, fixZone } from "./format.js";
import { ANDROID, INSTALLED, IOS } from "./device.js";

export const Planner = createContext(null);
export const usePlanner = () => useContext(Planner);

export function Dialog({ onClose, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return <dialog ref={ref} onClose={onClose}>{children}</dialog>;
}

export const Options = ({ of }) => of.map(([v, label]) => <option key={v} value={v}>{label}</option>);

export function ZoneOptions({ current }) {
  const cur = fixZone(current || ""), common = TZ_COMMON.map(c => c[0]);
  const rest = TZS.filter(z => !common.includes(z));
  if (cur && !common.includes(cur) && !rest.includes(cur)) rest.unshift(cur);
  return <>
    <optgroup label="Common"><Options of={TZ_COMMON} /></optgroup>
    <optgroup label="All time zones"><Options of={rest.map(z => [z, z.replace(/_/g, " ")])} /></optgroup>
  </>;
}

/** A button that waits for its action and shows problems as a message. */
export function ActionButton({ action, toast, ...props }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { await action(); } catch (e) { toast(e.message); }
    setBusy(false);
  };
  return <button type="button" disabled={busy} onClick={run} {...props} />;
}

export const GetAppButton = ({ onClick, label = "📱 Get the app", className = "btn small" }) => <button type="button" className={className} onClick={onClick}>{label}</button>;

const STEPS = {
  ios: ["iPhone or iPad", <>Open this page in <b>Safari</b>.</>, <>Tap <b>Share</b> (the square with an arrow pointing up). It may be behind <b>⋯</b>.</>, <>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</>],
  android: ["Android phone", <>Open this page in <b>Chrome</b>.</>, <>Tap <b>⋮</b> at the top right.</>, <>Tap <b>Add to Home screen</b> or <b>Install app</b>, then <b>Install</b>.</>],
  pc: ["Computer", <>Open this page in <b>Edge</b> or <b>Chrome</b>.</>, <>Edge: <b>⋯</b>, then <b>Apps</b> (or <b>More tools</b>), then <b>Install this site as an app</b>.</>, <>Chrome: <b>⋮</b>, then <b>Cast, save and share</b>, then <b>Install page as app</b>.</>],
};
export function GetAppDialog({ onClose, toast }) {
  const mine = IOS ? "ios" : ANDROID ? "android" : "pc";
  const copy = async () => {
    try { await navigator.clipboard.writeText(location.origin + "/"); toast("Link copied ✓"); } catch { toast(location.origin); }
  };
  return <Dialog onClose={onClose}>
    <h2 className="m">📱 Get the app</h2>
    <p className="hint" style={{ margin: "0 0 10px" }}>It's free, with no app store. Opened this from WhatsApp, Gmail or Instagram? Copy the link into your browser first.</p>
    {[mine, ...Object.keys(STEPS).filter(k => k !== mine)].map((k, i) => <details key={k} open={i === 0} style={{ margin: "8px 0" }}>
      <summary><b>{STEPS[k][0]}</b></summary>
      <ol style={{ margin: "8px 0", paddingLeft: 22 }}>{STEPS[k].slice(1).map((s, n) => <li key={n} style={{ margin: "6px 0" }}>{s}</li>)}</ol>
    </details>)}
    <div className="row" style={{ justifyContent: "space-between", marginTop: 14 }}>
      <button className="btn small ghost" onClick={copy}>Copy link</button><button className="btn small" onClick={onClose}>Close</button>
    </div>
  </Dialog>;
}

export function WhoDialog({ people, onPick, onClose }) {
  return <Dialog onClose={onClose}>
    <h2 className="m">👤 Whose phone is this?</h2>
    <p className="hint" style={{ margin: "0 0 12px" }}>You'll see this person's day, and their reminders will come here.</p>
    <div style={{ display: "grid", gap: 8 }}>{people.filter(p => p.id).map(p => <button key={p.id} className="btn ghost" data-who={p.id} onClick={() => onPick(p.id)}>{p.name}</button>)}</div>
    <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}><button className="btn small ghost" onClick={onClose}>Later</button></div>
  </Dialog>;
}

export const canGetApp = !INSTALLED;

export const Privacy = () => <details className="hint" style={{ marginTop: 14, textAlign: "left" }}><summary>Privacy</summary><p>Your planner (names, emails, time zones, tasks, lists and what the planner learned from your corrections) is stored on Cloudflare and is only visible to you after you log in. What you type in the planning box is read by the planner itself and is not sent to any AI company. If you turn on notifications, they travel encrypted through your browser's notification service (Google, Apple, Mozilla or Microsoft). Emails are sent through Brevo. People you add get nothing until they confirm by email, and every email has a link to stop them. You can delete your account and all its data at any time from the People tab.</p></details>;
