import { useCallback, useEffect, useRef, useState } from "react";
import { NewPassword, PersonLink, Welcome } from "./Auth.jsx";
import { AppointmentDialog, Appointments } from "./Appointments.jsx";
import Calendar from "./Calendar.jsx";
import People from "./People.jsx";
import PlanBox from "./PlanBox.jsx";
import { Lists, Tasks, Today } from "./Tabs.jsx";
import { TaskDialog } from "./TaskForm.jsx";
import { isAppointment } from "../../src/schedule.ts";
import { api, onLoggedOut } from "./api.js";
import { DEMO, demoReset } from "./demo.js";
import { IOS, PUSH_OK, firstOwner, installNow, ownerUnknown, pushStart, pushStop, pushSync, saveOwner } from "./device.js";
import { GetAppButton, GetAppDialog, Planner, WhoDialog, canGetApp } from "./ui.jsx";

const PATH = location.pathname.replace(/\/$/, "");
const TABS = [["today", "Today & week"], ["calendar", "Calendar"], ["appointments", "Appointments"], ["lists", "Lists"], ["tasks", "All tasks"], ["people", "People"]];

export default function App() {
  // page: "loading", "app", "login", "offline", or one opened from an email link
  const [page, setPage] = useState({ "/signin": "signin", "/confirm": "confirm", "/unsubscribe": "unsubscribe" }[PATH] || "loading");
  const [S, setS] = useState(null), [view, setView] = useState("today"), [who, setWho] = useState(firstOwner);
  const [plan, setPlan] = useState(null), [dialog, setDialog] = useState(null), [message, setMessage] = useState("");
  const [pushOn, setPushOn] = useState(false), [hidePush, setHidePush] = useState(() => !!localStorage.getItem("pp-nopush")), [addOne, setAddOne] = useState(false);
  const [note, setNote] = useState({ text: "", on: false }), timer = useRef(0), asked = useRef(false);

  const toast = useCallback(text => {
    if (text === "login") return;
    setNote({ text, on: true }); clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(n => ({ ...n, on: false })), 2600);
  }, []);
  const toLogin = useCallback((text = "") => { history.replaceState(null, "", "/"); setS(null); setPlan(null); setDialog(null); setMessage(text); setPage("login"); }, []);

  const refresh = useCallback(async () => {
    const s = await api("/api/state");
    setS(s); setPage("app");
    setWho(w => (s.people.some(p => p.id === w) ? w : (s.people.find(p => p.relation === "me") || s.people[0])?.id || ""));
    if (!s.people.length) setView("people");
    if (ownerUnknown(s.people) && !asked.current) { asked.current = true; setDialog(d => d || { kind: "who" }); }
    return s;
  }, []);

  const sync = async s => {   // after a login, tell the server again whose device this is
    const id = firstOwner();
    if (s.features?.pushKey && s.people.some(p => p.id === id) && await pushSync(id).catch(() => false)) { setPushOn(true); await refresh(); }
  };
  const enter = async first => { history.replaceState(null, "", "/"); setView(first || "today"); await sync(await refresh()); };

  useEffect(() => {
    onLoggedOut(() => toLogin());
    if (page !== "loading") return;
    refresh().then(sync).catch(e => {
      if (e.message === "login") return;
      toast(e.message);
      if (!navigator.onLine) { setPage("offline"); addEventListener("online", () => location.reload()); }
    });
  }, []);

  // Keeps up with the rest of the family, but never while someone is busy here.
  const idle = useRef(false);
  idle.current = page === "app" && !dialog && !plan;
  useEffect(() => {
    const typing = () => ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    const every = setInterval(() => { if (idle.current && !typing()) refresh().catch(() => {}); }, 60000);
    const told = e => { if (e.data === "refresh" && idle.current) refresh().catch(() => {}); };
    const installed = () => toast("Installed ✓ Look for the tulip icon");
    navigator.serviceWorker?.addEventListener("message", told); addEventListener("appinstalled", installed);
    return () => { clearInterval(every); navigator.serviceWorker?.removeEventListener("message", told); removeEventListener("appinstalled", installed); };
  }, []);

  const getApp = async () => { if (!await installNow()) setDialog({ kind: "app" }); };
  const setOwner = async id => { setWho(id); saveOwner(id); if (await pushSync(id)) setPushOn(true); };
  const startPush = async id => { await pushStart(id, S.features.pushKey); setPushOn(true); toast("Notifications are on ✓"); await refresh(); };
  const turnOn = async () => (ownerUnknown(S.people) ? setDialog({ kind: "who", push: true }) : startPush(who));
  const turnOff = async () => { await pushStop(); setPushOn(false); await refresh(); };
  const pickOwner = async id => {   // the notification question must follow the tap directly
    const { push } = dialog; setDialog(null);
    try { if (push) { setWho(id); saveOwner(id); await startPush(id); } else { await setOwner(id); toast("Saved ✓"); await refresh(); } } catch (e) { toast(e.message); }
  };
  const logout = async () => { await pushStop().catch(() => {}); setPushOn(false); await fetch("/api/logout", { method: "POST" }).catch(() => {}); toLogin(); };
  const close = () => setDialog(null);

  const edit = task => setDialog({ kind: isAppointment(task) ? "appt" : "task", task });

  const main = () => {
    const alone = S.people.length === 1 && view !== "people" && !S.demo;
    const offerPush = view !== "people" && !S.demo && S.features.pushKey && !pushOn && (PUSH_OK || IOS) && !hidePush;
    return <Planner.Provider value={{ S, setS, who, setOwner, view, setView, refresh, toast, pushOn, turnOn, turnOff, getApp }}>
      <header className="top"><h1><span>🌷</span>Family Planner</h1>{canGetApp && <GetAppButton onClick={getApp} />}{!S.demo && <button className="btn small ghost" id="logout" onClick={logout}>Log out</button>}</header>
      {S.demo && <div className="banner demo"><b>Demo with a sample family.</b> Your changes stay in this browser only. No emails or notifications are sent. <button className="btn small ghost" onClick={() => { demoReset(); setPlan(null); refresh().catch(e => toast(e.message)); }}>Reset demo</button> <a href="https://github.com/valikaraj/family-planner">View the code</a></div>}
      {offerPush && <div className="banner row"><span style={{ flex: 1 }}>🔔 Get reminders as notifications on this device.</span><button className="btn small" onClick={() => setView("people")}>Set up</button><button className="btn small ghost" onClick={() => { localStorage.setItem("pp-nopush", "1"); setHidePush(true); }}>Not now</button></div>}
      {alone && <div className="banner row"><span style={{ flex: 1 }}>🌍 Family in another country? Add them, and everyone sees their own local time.</span><button className="btn small" onClick={() => { setAddOne(true); setView("people"); }}>Add family</button></div>}
      {!S.demo && !S.features.email && <div className="banner">Email is not connected yet, so reminders will not be sent.</div>}
      {S.people.length > 0 && <PlanBox plan={plan} setPlan={setPlan} />}
      <div className="tabs" role="tablist">{TABS.map(([k, label]) => <button key={k} className="tab" role="tab" aria-selected={view === k} onClick={() => setView(k)}>{label}</button>)}</div>
      <section id="main">
        {view === "today" && <Today />}{view === "lists" && <Lists />}
        {view === "tasks" && <Tasks onEdit={edit} />}
        {view === "calendar" && <Calendar onEdit={edit} />}
        {view === "appointments" && <Appointments onEdit={edit} onFollowUp={from => setDialog({ kind: "appt", from })} />}
        {view === "people" && <People addOne={addOne} onAdded={() => setAddOne(false)} onDeleted={() => toLogin("Your account and all its data were deleted.")} />}
      </section>
      {S.people.length > 0 && view !== "lists" && <button className="btn fab" id="add" onClick={() => setDialog({ kind: view === "appointments" ? "appt" : "task" })}>{view === "appointments" ? "+ Add appointment" : "+ Add task"}</button>}
      {dialog?.kind === "appt" && <AppointmentDialog task={dialog.task} from={dialog.from} onClose={close} />}
      {dialog?.kind === "task" && <TaskDialog task={dialog.task} onClose={close} />}
      {dialog?.kind === "who" && <WhoDialog people={S.people} onPick={pickOwner} onClose={close} />}
    </Planner.Provider>;
  };

  return <>
    <div id="app" className="wrap">
      {page === "app" && S && main()}
      {page === "login" && <Welcome message={message} toast={toast} getApp={getApp} onIn={enter} />}
      {page === "signin" && <NewPassword toast={toast} onIn={enter} onExpired={toLogin} />}
      {(page === "confirm" || page === "unsubscribe") && <PersonLink action={page} toast={toast} />}
      {page === "offline" && <div className="login card"><h1>🌷 Family Planner</h1><p className="hint">You are offline. Your plan will show when you are back online.</p></div>}
      {dialog?.kind === "app" && <GetAppDialog onClose={close} toast={toast} />}
    </div>
    <div className={`toast ${note.on ? "on" : ""}`} id="toast" role="status" aria-live="polite">{note.text}</div>
  </>;
}
