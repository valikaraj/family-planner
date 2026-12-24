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
