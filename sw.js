// Network first, cache as fallback, so the app opens offline but always
// picks up new versions when online. Firebase traffic is never cached here.
const CACHE = "leo-v16";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  const ok = e.request.method === "GET" &&
    (u.origin === location.origin || u.host === "www.gstatic.com" || u.host === "cdn.jsdelivr.net");
  if (!ok) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request))
  );
});
