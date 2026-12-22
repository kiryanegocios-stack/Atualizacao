/* The Order · porteiro das páginas no Cloudflare Pages.
   Este é o modelo. cloudflare/montar.mjs gera os dois arquivos que vão para o ar:
     cloudflare/_worker.js            projetos theorderbarberpub e pulsebarberrio (beacons, agendamento e aplicativo)
     cloudflare/barbeiro/_worker.js   projeto theorderbarbeiro (só o app do barbeiro)
   Cada arquivo do site fica no KV "SITE" com o nome "arq-<sha256 do conteúdo>".
   Se faltar no KV, o worker busca no GitHub (commit fixo abaixo), confere o sha256 e guarda no KV. */
const TIPO = "casa";            // "casa" ou "barbeiro"
const COMMIT = "db4409743a540341dd30956ea2fc81691c092ce2";
const ORIGEM = "https://raw.githubusercontent.com/kiryanegocios-stack/Atualizacao/" + COMMIT + "/";
const ARQUIVOS = {
 "/agendamento/index.html": "248b923e0ecd411b8ff3e65b39e7a8dab1aae8f95ec37c2a77a0863f19a25524",
 "/app/index.html": "4d4faa9bf62ead180a20b9774a762a9b220c5ffa22bd6343cbdc59fb61dd9962",
 "/assets/fontes/caslon-order.woff2": "79883af217af194638ad67c0dc78cd44bb959bf44e86bf88bb9ad1085b3dcdd6",
 "/assets/fontes/public-order.woff2": "1720f3a56700e0cbfbf3deb00b9b6ff88f8ea1ebd523351eecaa999a09a0a37b",
 "/assets/marca/brasao.svg": "d105407ab0bbddfad393dfcfe9be7ac9249bc4a6005d0f54b2ae41e850b19127",
 "/assets/marca/icone-180.png": "929d53be3f2c0b39e8aeacb37ad561f6a27f6c79773257e68cec11672f14a550",
 "/assets/marca/icone-192.png": "503e96792783220217305540bd2de38cf133ee5fe0f33e0649028a595ebc884a",
 "/assets/marca/icone-32.png": "5b96433886e4d0c887ddeaa1fdacb35c248f55eab2e85bdee333781e3c76309f",
 "/assets/marca/icone-512.png": "aee2c6950386eeccc1bbba6e74114a34f1ea477e3978eb51fee852ce4f53739a",
 "/assets/marca/icone-maskable-192.png": "8204e20db616907a48a0468d65175b6b0509b2c52f2cd1b06db953427fc0a6f9",
 "/assets/marca/icone-maskable-512.png": "923d3aca1824059430a09b94e542683637f678236216e55b82e80a2c86a5ca43",
 "/assets/marca/qr-app.svg": "01b5ccb00c5c8bb7a9381ee107431570de5d840f08a2965289b23e2cda708c0f",
 "/assets/marca/selo.webp": "51b1458ed7717f166542defc263e37fb6b3f4e847c272614ed4ba498b0026449",
 "/assets/marca/social.jpg": "275ea6b1104fd49009ef2b54db49a22d8c17b216cc44aa6c0172ad1de71c9c6c",
 "/index.html": "d01ad95248e317bf23ec20c4675232cd3e91132fb67cf251d299e0830e598dfb",
 "/manifest.webmanifest": "e19b1a4b351594f2a2442c7d9a199e838a073c61c6f0b656304dd64ef52e1384",
 "/robots.txt": "b729dc9bc31e0d18e17fece70189b3388b3f785287efb65b77968acbefc14be0",
 "/sitemap.xml": "dba6b8f74e48a5a8ae22b0b2745d462a4575cfc1ec6d3465bab52e241535b369",
 "/sw.js": "3e82c2e9104fb9c352c48e007d8c32295f7acf33b5ddba02993f55e23a848be8"
};

// O servidor da agenda (Supabase) só aceita o aplicativo neste endereço. Nos outros, /app/ encaminha para cá.
const CASA_DO_APP = "https://pulsebarberrio.pages.dev";
const APP_DO_BARBEIRO = "https://theorderbarbeiro.pages.dev";
const SERVIDOR = "https://thofnolvcgugosrqkqyc.supabase.co";

const PAGINAS = TIPO === "barbeiro"
  ? { "/": "/barbeiro/index.html", "/favicon.ico": "/barbeiro/favicon-32.png", "/apple-touch-icon.png": "/barbeiro/icone-180.png", "/apple-touch-icon-precomposed.png": "/barbeiro/icone-180.png" }
  : { "/": "/index.html", "/agendamento/": "/agendamento/index.html", "/app/": "/app/index.html",
      "/favicon.ico": "/assets/marca/icone-32.png", "/apple-touch-icon.png": "/assets/marca/icone-180.png", "/apple-touch-icon-precomposed.png": "/assets/marca/icone-180.png" };

const REDIRECIONA = TIPO === "barbeiro"
  ? { "/index.html": ["/", 301], "/admin": ["/", 302], "/admin/": ["/", 302] }
  : {
      "/index.html": ["/", 301], "/bio": ["/", 302], "/bio/": ["/", 302], "/links": ["/", 302], "/links/": ["/", 302],
      "/agendamento": ["/agendamento/", 301], "/agendamento/index.html": ["/agendamento/", 301], "/site": ["/agendamento/", 302], "/site/": ["/agendamento/", 302],
      "/agendar": ["/app/?agendar=1", 302], "/agendar/": ["/app/?agendar=1", 302],
      "/app": ["/app/", 301], "/app/index.html": ["/app/", 301], "/entrar": ["/app/", 302], "/entrar/": ["/app/", 302],
      // volta do pagamento da InfinitePay (o servidor manda para /retorno.html?order_nsu=...): o aplicativo confere
      "/retorno.html": ["/app/", 302], "/retorno": ["/app/", 302], "/retorno/": ["/app/", 302],
      // o app do barbeiro mudou para um endereço só dele (o que vem depois do # segue junto: link de senha nova)
      "/admin": [APP_DO_BARBEIRO + "/", 302], "/admin/": [APP_DO_BARBEIRO + "/", 302], "/admin/index.html": [APP_DO_BARBEIRO + "/", 302],
      "/barbeiro": [APP_DO_BARBEIRO + "/", 302], "/barbeiro/": [APP_DO_BARBEIRO + "/", 302]
    };

const TIPOS = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", webmanifest: "application/manifest+json; charset=utf-8",
  png: "image/png", jpg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", woff2: "font/woff2", txt: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8"
};
function cacheDe(caminho) {
  if (caminho.endsWith(".html")) return "public, max-age=0, must-revalidate";        // página: sempre confere se há versão nova
  if (caminho.endsWith("sw.js")) return "no-cache";                                  // service worker: idem
  if (caminho.startsWith("/assets/fontes/")) return "public, max-age=31536000, immutable";
  if (/\.(png|jpg|webp|svg)$/.test(caminho)) return "public, max-age=604800, stale-while-revalidate=86400";
  return "public, max-age=3600";
}

const memoria = new Map();
async function sha256(buf) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function conteudo(sha, caminho, env, ctx) {
  const pronto = memoria.get(sha);
  if (pronto) return pronto;
  const chave = "arq-" + sha;
  let dados = null;
  if (env.SITE) { try { dados = await env.SITE.get(chave, { type: "arrayBuffer", cacheTtl: 86400 }); } catch (e) { dados = null; } }
  if (!dados) {
    const r = await fetch(ORIGEM + caminho.slice(1), { cf: { cacheEverything: true, cacheTtl: 86400 } });
    if (!r.ok) throw new Error("GitHub " + r.status + " em " + caminho);
    dados = await r.arrayBuffer();
    if (await sha256(dados) !== sha) throw new Error("conteúdo diferente do esperado em " + caminho);
    if (env.SITE) ctx.waitUntil(env.SITE.put(chave, dados).catch(() => {}));
  }
  memoria.set(sha, dados);
  return dados;
}

function seguranca(h, html) {
  h.set("X-Content-Type-Options", "nosniff");
  if (html) { h.set("X-Frame-Options", TIPO === "barbeiro" ? "DENY" : "SAMEORIGIN"); h.set("Referrer-Policy", TIPO === "barbeiro" ? "no-referrer" : "strict-origin-when-cross-origin"); }
  if (TIPO === "barbeiro") h.set("X-Robots-Tag", "noindex, nofollow");
  return h;
}
function entregar(dados, caminho, sha, pedido) {
  const ext = caminho.slice(caminho.lastIndexOf(".") + 1);
  const etag = '"' + sha.slice(0, 32) + '"';
  const h = seguranca(new Headers({ "Content-Type": TIPOS[ext] || "application/octet-stream", "Cache-Control": cacheDe(caminho), "ETag": etag }), ext === "html");
  if (ext === "woff2") h.set("Access-Control-Allow-Origin", "*");
  const inm = pedido.headers.get("If-None-Match");
  if (inm && inm.split(",").some(t => t.trim().replace(/^W\//, "") === etag)) return new Response(null, { status: 304, headers: h });
  return new Response(pedido.method === "HEAD" ? null : dados.slice(0), { headers: h });
}

const NOME = TIPO === "barbeiro" ? "The Order · Barbeiro" : "The Order";
const ESTILO = '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0B0C10;color:#F3F0E8;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center;padding:24px;box-sizing:border-box}h1{font:500 32px/1.1 Georgia,serif;margin:0 0 10px}p{color:#AAA69C;margin:0 0 24px}a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:4px;background:#C79B4F;color:#14110A;font-weight:600;text-decoration:none;margin:6px}a.s{background:none;color:#F3F0E8;box-shadow:inset 0 0 0 1px #6F6B63}</style>';
const PAGINA_404 = '<!DOCTYPE html><html lang="pt-BR"><head>' + ESTILO + '<title>Página não encontrada · ' + NOME + '</title></head><body><main><h1>Página não encontrada</h1><p>Esse endereço não existe mais ou foi digitado errado.</p>'
  + (TIPO === "barbeiro" ? '<a href="/">Abrir a agenda</a>' : '<a href="/agendamento/">Agendar horário</a><a class="s" href="/">Ir para o início</a>') + '</main></body></html>';
const PAGINA_503 = '<!DOCTYPE html><html lang="pt-BR"><head>' + ESTILO + '<title>Um instante · ' + NOME + '</title></head><body><main><h1>Um instante</h1><p>O site está carregando uma atualização. Tente de novo em alguns segundos.</p><a href="">Tentar de novo</a></main></body></html>';
const pagina = (html, status, pedido, extras = {}) => new Response(pedido.method === "HEAD" ? null : html, { status, headers: seguranca(new Headers(Object.assign({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }, extras)), true) });
const irPara = (destino, status) => new Response(null, { status, headers: { Location: destino, "Cache-Control": status === 301 ? "public, max-age=3600" : "no-store" } });

// Quem instalou o app do barbeiro no endereço antigo (/admin/) tem um service worker lá: este se apaga sozinho.
const SW_APAGAR = 'self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith("pulse-barbeiro-"))await caches.delete(k);await self.registration.unregister();for(const c of await self.clients.matchAll({type:"window"}))c.navigate(c.url).catch(()=>{})})()));';

// "Esqueci a senha" do app do barbeiro: o servidor de e-mails só responde ao endereço antigo do site,
// então o pedido passa por aqui. Vai só o e-mail e sempre como app do barbeiro.
async function pedirSenha(pedido) {
  const json = (d, status) => new Response(JSON.stringify(d), { status, headers: seguranca(new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" })) });
  const origem = pedido.headers.get("Origin");
  if (origem && origem !== new URL(pedido.url).origin) return json({ erro: "ORIGEM" }, 403);
  let email = "";
  try { const t = await pedido.text(); if (t.length < 2000) email = String(JSON.parse(t).email || "").trim().toLowerCase().slice(0, 254); } catch (e) { /* corpo inválido */ }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ erro: "EMAIL_INVALIDO" }, 400);
  try {
    const r = await fetch(SERVIDOR + "/functions/v1/senha", { method: "POST", headers: { "Content-Type": "application/json", apikey: pedido.headers.get("apikey") || "" }, body: JSON.stringify({ email, app: "barbeiro" }) });
    return json(await r.json(), r.status);
  } catch (e) { console.error("[senha]", e && e.message); return json({ ok: false, motivo: "FALHA_ENVIO" }, 200); }
}

export default {
  async fetch(pedido, env, ctx) {
    const url = new URL(pedido.url), p = url.pathname;
    if (TIPO === "barbeiro" && p === "/senha" && pedido.method === "POST") return pedirSenha(pedido);
    if (pedido.method !== "GET" && pedido.method !== "HEAD") return new Response("Método não permitido", { status: 405, headers: { Allow: "GET, HEAD" } });

    if (TIPO === "casa") {
      // links antigos do site e do aplicativo instalado, que abriam na página inicial
      const q = url.searchParams;
      if (p === "/" && (q.has("agendar") || q.has("order_nsu") || q.has("origem") || q.has("atalho"))) return irPara(new URL("/app/" + url.search, url).toString(), 302);
      if (p === "/admin/sw.js") return new Response(SW_APAGAR, { headers: { "Content-Type": TIPOS.js, "Cache-Control": "no-cache" } });
    }
    const ir = REDIRECIONA[p];
    if (ir) { const u = new URL(ir[0], url); if (!u.search && url.search) u.search = url.search; return irPara(u.toString(), ir[1]); }
    if (TIPO === "casa" && p === "/app/" && !/(^|\.)pulsebarberrio\.pages\.dev$|^(localhost|127\.0\.0\.1)$/.test(url.hostname)) return irPara(CASA_DO_APP + "/app/" + url.search, 302);

    const caminho = PAGINAS[p] || (TIPO === "barbeiro" && ARQUIVOS["/barbeiro" + p] ? "/barbeiro" + p : p);
    const sha = ARQUIVOS[caminho];
    if (!sha) return pagina(PAGINA_404, 404, pedido);
    try { return entregar(await conteudo(sha, caminho, env, ctx), caminho, sha, pedido); }
    catch (e) { console.error("[site]", e && e.message); return pagina(PAGINA_503, 503, pedido, { "Retry-After": "30" }); }
  }
};
