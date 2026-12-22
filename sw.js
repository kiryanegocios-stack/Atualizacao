/* The Order · service worker do site e do aplicativo do cliente.
   Páginas: sempre busca a versão nova na internet; sem internet, abre a última guardada.
   Ícones e letras: guardados no aparelho. Agenda, pagamentos e login nunca passam pelo cache. */
const VERSAO = "the-order-v1";
const PAGINAS = ["/app/", "/agendamento/", "/"];
const ESSENCIAIS = ["/app/", "/manifest.webmanifest", "/assets/marca/icone-192.png", "/assets/marca/selo.webp", "/assets/fontes/caslon-order.woff2", "/assets/fontes/public-order.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ESSENCIAIS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const nomes = await caches.keys();   // "pulse-cliente-" era o nome na versão antiga
    await Promise.all(nomes.filter((n) => /^(pulse-cliente-|the-order-v)/.test(n) && n !== VERSAO).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

const comTempo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("tempo")), ms))]);

async function paginaPrimeiroRede(req, caminho) {
  const cache = await caches.open(VERSAO);
  try {
    const r = await comTempo(fetch(req), 6000);
    if (r && r.ok && PAGINAS.includes(caminho)) cache.put(caminho, r.clone());
    return r;
  } catch (e) {
    return (await cache.match(caminho)) || (await cache.match("/app/")) || new Response("<!DOCTYPE html><meta charset=utf-8><h1>Sem internet</h1><p>Abra de novo quando a conexão voltar.</p>", { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }
}

async function guardadoPrimeiro(req) {
  const cache = await caches.open(VERSAO);
  const salvo = await cache.match(req);
  const novo = fetch(req).then((r) => { if (r && r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
  return salvo || (await novo) || Response.error();
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/admin")) return;
  if (req.mode === "navigate") { e.respondWith(paginaPrimeiroRede(req, url.pathname)); return; }
  if (url.pathname.startsWith("/assets/") || url.pathname === "/manifest.webmanifest") e.respondWith(guardadoPrimeiro(req));
});

/* avisos (quando o app do cliente passar a receber notificações) */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { texto: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.titulo || "The Order", {
    body: d.texto || "", icon: "/assets/marca/icone-192.png", badge: "/assets/marca/icone-32.png", tag: d.tag || "the-order", data: { link: d.link || "/app/" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  let alvo;
  try { alvo = new URL((e.notification.data && e.notification.data.link) || "/app/", self.location.origin); } catch (err) { alvo = new URL("/app/", self.location.origin); }
  if (alvo.pathname === "/") alvo.pathname = "/app/";   // o servidor ainda manda /#/app
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abertas) if (new URL(c.url).pathname === alvo.pathname && "focus" in c) { await c.focus(); return c.navigate ? c.navigate(alvo.href) : null; }
    return self.clients.openWindow(alvo.href);
  })());
});
