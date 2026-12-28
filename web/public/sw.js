// Lets the planner be installed and open without internet. Always prefers the newest page from the network.
// Family data (/api/) is never stored here.
const CACHE = "planner-v1";
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(["/", "/icon-192.png"]))); });
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  if (e.request.mode !== "navigate") return;
  const path = new URL(e.request.url).pathname;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok && path === "/") { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put("/", copy))); }
    return r;
  }).catch(() => caches.match("/")));
});

/* ---------- notifications ---------- */
self.addEventListener("push", e => {
  let m = {}; try { m = e.data.json(); } catch { /* show a plain one */ }
  e.waitUntil(self.registration.showNotification(m.title || "Family Planner", {
    body: m.body || "", icon: "/icon-192.png", badge: "/icon-192.png", tag: m.tag, data: m.done || null,
    actions: m.done ? [{ action: "done", title: "✓ Done" }] : [],
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const d = e.notification.data;
    if (e.action === "done" && d) {
      const r = await fetch("/api/done", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...d, done: true }) }).catch(() => null);
      if (r && r.ok) { for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage("refresh"); return; }
    }
    const open = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).find(c => new URL(c.url).pathname === "/");
    if (open) { open.postMessage("refresh"); return open.focus(); }
    return self.clients.openWindow("/");
  })());
});
