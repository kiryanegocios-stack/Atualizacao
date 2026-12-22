/* The Order · service worker do app do barbeiro (endereço próprio) */
const VERSAO = "the-order-barbeiro-v1";
const CASCA = ["/", "/manifest.webmanifest", "/icone-192.png", "/icone-512.png", "/favicon-32.png", "/badge-96.png", "/assets/marca/selo.webp", "/assets/fontes/caslon-order.woff2", "/assets/fontes/public-order.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("the-order-barbeiro-") && k !== VERSAO).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const comPrazo = (p, ms) => Promise.race([p, new Promise((_, n) => setTimeout(() => n(new Error("prazo")), ms))]);
async function redePrimeiro(req) {
  const cache = await caches.open(VERSAO);
  try {
    const r = await comPrazo(fetch(req), 6000);
    if (r.ok) cache.put("/", r.clone());
    return r;
  } catch {
    return (await cache.match("/")) || new Response("<h1>Sem internet</h1><p>Abra de novo quando a conexão voltar.</p>", { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}
async function guardadoPrimeiro(req) {
  const cache = await caches.open(VERSAO);
  const guardado = await cache.match(req);
  const novo = fetch(req).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => guardado);
  return guardado || novo;
}
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin !== location.origin) {
    if (u.hostname === "fonts.googleapis.com" || u.hostname === "fonts.gstatic.com") e.respondWith(guardadoPrimeiro(req));
    return;
  }
  if (u.pathname === "/sw.js") return;
  if (req.mode === "navigate") { e.respondWith(redePrimeiro(req)); return; }
  e.respondWith(guardadoPrimeiro(req));
});

/* avisos com o app fechado */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { texto: e.data ? e.data.text() : "" }; }
  const titulo = d.titulo || "The Order";
  e.waitUntil((async () => {
    await self.registration.showNotification(titulo, {
      body: d.texto || "",
      tag: d.tag || "the-order",
      renotify: true,
      icon: "/icone-192.png",
      badge: "/badge-96.png",
      vibrate: [180, 90, 180],
      timestamp: Date.now(),
      data: { link: d.link || "/" },
    });
    const abertos = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abertos) c.postMessage({ tipo: "push", titulo });
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  // o servidor manda o link do endereço antigo (/admin/...): aqui o app fica na raiz, só o que vem depois do # interessa
  let alvo = new URL("/", location.origin);
  try { const l = new URL((e.notification.data && e.notification.data.link) || "/", location.origin); if (l.hash.startsWith("#/")) alvo.hash = l.hash; } catch { /* fica na agenda */ }
  e.waitUntil((async () => {
    const abertos = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abertos) {
      await c.focus(); c.postMessage({ tipo: "abrir" }); return;
    }
    await self.clients.openWindow(alvo.href);
  })());
});
