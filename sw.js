// 圏外でも開けるようにする。通信できるときは必ず新しいものを使う。main.js の ?v= を上げたら、ここの番号もそろえる
const NAME = "uriage-3.3.2";
const FILES = ["./", "main.js?v=3.3.2"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  const page = e.request.mode === "navigate";
  if (!page && !u.pathname.endsWith("/main.js")) return;
  e.respondWith((async () => {
    const c = await caches.open(NAME), key = page ? "./" : e.request, saved = await c.match(key);
    const net = fetch(e.request).then((r) => { if (r.ok && !r.redirected) { const k = r.clone(); e.waitUntil(c.put(key, k)); } return r; });
    if (!saved) return net;
    // 電波が弱いときは4秒で切り上げて、保存してあるものを使う
    const r = await Promise.race([net.catch(() => null), new Promise((ok) => setTimeout(ok, 4000))]);
    net.catch(() => {});
    return r && r.status < 500 ? r : saved;
  })());
});
