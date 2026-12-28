import { useEffect, useState } from "react";
import { api } from "./api.js";
import { myZone } from "./format.js";
import { GetAppButton, Privacy, canGetApp } from "./ui.jsx";

const token = () => new URLSearchParams(location.search).get("t") || "";

function Page({ title = "Family Planner", children }) {
  return <div className="login card"><h1>🌷 {title}</h1>{children}</div>;
}
function Field({ label, ...props }) {
  return <input aria-label={label} placeholder={label} required {...props} />;
}
const Password = props => <Field type="password" autoComplete="new-password" minLength={8} {...props} />;

/** Sends a form's fields to `send`; the button waits, and problems show as a message. */
function Form({ button, send, toast, children }) {
  const [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if ("again" in f && f.again !== f.password) return toast("The two passwords are different.");
    setBusy(true);
    try { await send(f); } catch (er) { toast(er.message); setBusy(false); }
  };
  return <form onSubmit={submit}>{children}<button className="btn" disabled={busy}>{button}</button></form>;
}

export function Welcome({ message, toast, getApp, onIn }) {
  const [page, setPage] = useState("login"), [family, setFamily] = useState(""), [sent, setSent] = useState("");
  const familyField = extra => <Field label="Family name" name="family" autoComplete="username" autoFocus value={family} onChange={e => setFamily(e.target.value)} {...extra} />;
  const back = <a href="/" onClick={e => { e.preventDefault(); setSent(""); setPage("login"); }}>Back to log in</a>;

  if (page === "create") return <Page title="New family planner">
    <p className="hint">Pick a family name and a family password. Everyone in your family can log in with these two.</p>
    <Form button="Create planner" toast={toast} send={async f => {
      await api("/api/family/create", { family: f.family, name: f.name, password: f.password, tz: myZone() });
      await onIn("people"); toast("Planner created ✓ Add your family and their emails here.");
    }}>
      {familyField({ placeholder: "Family name, e.g. raj-family" })}
      <Field label="Your name" name="name" autoComplete="given-name" />
      <Password label="Family password" name="password" placeholder="Family password (8+ characters)" />
      <Password label="Type it again" name="again" />
    </Form>
    <p className="hint">{back}</p><Privacy />
  </Page>;

  if (page === "forgot") return <Page title="Forgot password">
    <p className="hint">Enter your family name. We'll email a reset link to the people in that planner who confirmed their email.</p>
    {sent ? <><p style={{ fontSize: 16 }}>📬 {sent}</p><p className="hint">Check Spam or Promotions too.</p></>
      : <Form button="Email a reset link" toast={toast} send={async f => setSent((await api("/api/family/forgot", { family: f.family })).note)}>{familyField()}</Form>}
    <p className="hint">{back}</p>
  </Page>;

  return <Page>
    <p className="hint">{message || "Plan reminders for your family across time zones."}</p>
    <Form button="Log in" toast={toast} send={async f => { await api("/api/family/login", f); await onIn(); }}>
      {familyField()}
      <Password label="Family password" name="password" autoComplete="current-password" minLength={undefined} />
    </Form>
    <div className="row" style={{ justifyContent: "space-between", marginTop: 12 }}>
      <button className="btn small ghost" onClick={() => setPage("forgot")}>Forgot password?</button>
      <button className="btn small ghost" onClick={() => setPage("create")}>New? Create a family planner</button>
    </div>
    {canGetApp && <p style={{ margin: "14px 0 0" }}><GetAppButton onClick={getApp} /></p>}
    <p className="hint">Just looking? <a href="/demo">Try the demo</a></p><Privacy />
  </Page>;
}

export function NewPassword({ toast, onIn, onExpired }) {
  return <Page title="New family password">
    <p className="hint">Choose a new family password (at least 8 characters). Tell your family the new one.</p>
    <Form button="Save and log in" toast={toast} send={async f => {
      try { await api("/api/family/reset", { token: token(), password: f.password }); }
      catch (e) { if (/expired|not valid|no longer/.test(e.message)) return onExpired(e.message); throw e; }
      toast("New password saved ✓"); await onIn();
    }}>
      <Password label="New family password" name="password" autoFocus /><Password label="Type it again" name="again" />
    </Form>
  </Page>;
}

/** Opened from an email: say yes to reminders, or stop them. */
export function PersonLink({ action, toast }) {
  const [person, setPerson] = useState(null), [problem, setProblem] = useState(""), [done, setDone] = useState(false);
  const t = token(), confirm = action === "confirm";
  useEffect(() => { api("/api/person-link", { t }).then(setPerson, e => setProblem(e.message)); }, []);
  const go = async () => { try { await api("/api/person-link", { t, action }); setDone(true); } catch (e) { toast(e.message); } };
  if (problem) return <Page><p>{problem}</p></Page>;
  if (!person) return <Page />;
  if (done) return <Page><p style={{ fontSize: 17 }}>{confirm ? `✅ Thanks, ${person.name}! Reminders are on.` : "You won't get any more emails from this planner."}</p></Page>;
  return <Page>
    <p>{confirm ? `Hi ${person.name}! Do you want to get reminders and a morning plan from this Family Planner by email?` : `${person.name}, stop all emails from this Family Planner?`}</p>
    <button className="btn" style={{ width: "100%" }} onClick={go}>{confirm ? "Yes, send me reminders" : "Stop emails"}</button>
    {confirm && <p className="hint">You can stop them anytime with the link at the bottom of every email.</p>}
  </Page>;
}
