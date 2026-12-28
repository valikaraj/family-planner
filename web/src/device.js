// What this phone or computer can do, whose it is, and its notifications.
import { api } from "./api.js";
import { DEMO } from "./demo.js";

export const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const ANDROID = /Android/.test(navigator.userAgent);
export const INSTALLED = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
export const PUSH_OK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

let installEvt = null;
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; });
/** Shows the browser's own install question if it offers one. */
export async function installNow() {
  if (!installEvt) return false;
  const e = installEvt; installEvt = null;
  await e.prompt();
  return true;
}

export const savedOwner = () => localStorage.getItem("pp-me");
export const saveOwner = id => localStorage.setItem("pp-me", id);
export const firstOwner = () => savedOwner() || localStorage.getItem("pp-push") || "";
export const pushOwner = () => localStorage.getItem("pp-push") || "";
/** True when nobody has said yet whose device this is. */
export const ownerUnknown = people => !DEMO && people.filter(p => p.id).length > 1 && !people.some(p => p.id === savedOwner());

const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const manager = async () => (await navigator.serviceWorker.ready).pushManager;

async function save(sub, personId) {
  const { keys } = sub.toJSON();
  await api("/api/push", { endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth, personId });
  localStorage.setItem("pp-push", personId);
}
/** Must run from a tap, or phones refuse to ask. */
export async function pushStart(personId, pushKey) {
  if (await Notification.requestPermission() !== "granted") throw new Error("Notifications are blocked. Allow them for this site in your phone or browser settings.");
  const pm = await manager(), old = await pm.getSubscription();
  if (old) await old.unsubscribe();
  await save(await pm.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) }), personId);
}
export async function pushStop() {
  if (PUSH_OK && !DEMO) {
    const sub = await (await manager()).getSubscription();
    if (sub) { await api("/api/push/off", { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
  }
  localStorage.removeItem("pp-push");
}
/** Tells the server again whose device this is. Returns whether notifications are on here. */
export async function pushSync(personId) {
  if (DEMO || !PUSH_OK || Notification.permission !== "granted") return false;
  const sub = await (await manager()).getSubscription();
  if (!sub) return false;
  await save(sub, personId);
  return true;
}
