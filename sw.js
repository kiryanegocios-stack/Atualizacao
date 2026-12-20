/* Pulse Barber Rio · service worker do app do cliente.
   Página: sempre busca a versão nova na internet; sem internet, abre a última guardada.
   Ícones e fontes: guardados no aparelho. Agenda, pagamentos e login nunca passam pelo cache. */
const VERSAO = "pulse-cliente-v6";
const ESSENCIAIS = ["/", "/manifest.webmanifest", "/assets/icone-192.png", "/assets/icone-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ESSENCIAIS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const nomes = await caches.keys();
    await Promise.all(nomes.filter((n) => n.startsWith("pulse-cliente-") && n !== VERSAO).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

const comTempo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("tempo")), ms))]);

async function paginaPrimeiroRede(req) {
  const cache = await caches.open(VERSAO);
  try {
    const r = await comTempo(fetch(req), 6000);
    if (r && r.ok) cache.put("/", r.clone());
    return r;
  } catch (e) {
    return (await cache.match("/")) || new Response("<h1>Sem internet</h1><p>Abra de novo quando a conexão voltar.</p>", { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}

async function guardadoPrimeiro(req) {
  const cache = await caches.open(VERSAO);
  const salvo = await cache.match(req);
  const novo = fetch(req).then((r) => { if (r && (r.ok || r.type === "opaque")) cache.put(req, r.clone()); return r; }).catch(() => null);
  return salvo || (await novo) || Response.error();
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith("/admin")) return;           // app do barbeiro tem o próprio service worker
    if (req.mode === "navigate") { e.respondWith(paginaPrimeiroRede(req)); return; }
    if (url.pathname.startsWith("/assets/") || url.pathname === "/manifest.webmanifest") { e.respondWith(guardadoPrimeiro(req)); return; }
    return;
  }
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") e.respondWith(guardadoPrimeiro(req));
});

/* avisos (quando o app do cliente passar a receber notificações) */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { texto: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.titulo || "Pulse Barber Rio", {
    body: d.texto || "", icon: "/assets/icone-192.png", badge: "/assets/favicon-32.png", tag: d.tag || "pulse", data: { link: d.link || "/?origem=app#/app" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const alvo = new URL((e.notification.data && e.notification.data.link) || "/", self.location.origin).href;
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abertas) if (new URL(c.url).pathname === new URL(alvo).pathname && "focus" in c) { await c.focus(); return c.navigate ? c.navigate(alvo) : null; }
    return self.clients.openWindow(alvo);
  })());
});
