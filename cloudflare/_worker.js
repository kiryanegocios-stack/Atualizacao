/* Pulse Barber Rio · porteiro do site no Cloudflare Pages.
   O _worker.js é gerado a partir deste modelo por cloudflare/montar.mjs: edite aqui e rode o montar.
   Cada arquivo do site fica no KV "SITE" com o nome "arq-<sha256 do conteúdo>".
   Se faltar no KV, o worker busca no GitHub (commit fixo abaixo), confere o sha256 e guarda no KV. */
const COMMIT = "f3283c42438e1535ed2b2a68292e717addcd00ec";
const ORIGEM = "https://raw.githubusercontent.com/kiryanegocios-stack/Atualizacao/" + COMMIT + "/";
const ARQUIVOS = {
  "/admin/badge-96.png": "adf2aa01c38e88bc9277d7d979fd5d6bfc2b08bf746bba01023950cb3a8904be",
  "/admin/favicon-32.png": "c171b962ddc3074e419a6cf46bdbd61eefc97af45c74a8fce63f8dea6739305f",
  "/admin/icone-180.png": "96dc1779f98eec274f8f56fb6480a76fa2f35c877f1f3266b17797e1f9330529",
  "/admin/icone-192.png": "4857f7fb3363b193bd5bb7206dc16b71dc6006b379070f36b69c1ac0cf1efdc4",
  "/admin/icone-512.png": "ea294d36c1f1d9713acbeca4a17918a6bfd7e25b3f04face38688304325575b3",
  "/admin/icone-maskable-192.png": "22f0be336551371fd8fe5fd0ee55a4ce614fb8ce0e305c3cbaa13aecd2a744f3",
  "/admin/icone-maskable-512.png": "cab2c892462df63d564c8337ea73c7d1053cdcbb5054b724e4b9ad529a43fb4d",
  "/admin/index.html": "e3163e9ebd3a539ecd9ce83ce4f2013c52cd5fbc25c67fea4bcda2ac832ededc",
  "/admin/manifest.webmanifest": "9d6dfd0cf6ea9ad5a268b5362c42c2a2fbc679d11261172520a84a1a66c9fcce",
  "/admin/sw.js": "a4fe5b578b0f608ecb7c92921b4e8072078478a0aa91d85d034f05549795bee3",
  "/assets/favicon-32.png": "dd4da00cee4f0ed884085bd3e5829b496c7d0718fce6035518dafd595ba56ad6",
  "/assets/fontes/anton-v27-latin.woff2": "23aab0b2692a0c89eb7997d3c7cf5bda41276d6cd4ab6cc0edc3edfcece32b09",
  "/assets/fontes/cormorant-v21-marca.woff2": "49889e530278564bd16ca680a139861fe96055711540a4f2f21311e365be74c9",
  "/assets/fontes/inter-v21-latin.woff2": "b7d69bafd0704aab5f420a560e89d7d1d9794670d298c0f9c643313cc15fbe38",
  "/assets/icone-180.png": "d9a492113382ff1fb9e3a8a1736d6145638bb7e8b501088c5563461dd04b3fb0",
  "/assets/icone-192.png": "843c7d3c5a62e8aa13451d82a8fa61f2fa0d4bffb761000376326a401422848a",
  "/assets/icone-512.png": "c665e549a591c755e520355c16833d083bdbed777336216ffc2e3f62162055ca",
  "/assets/icone-maskable-192.png": "3a5abc5456e0c32d05d9ba6fd3512ec0d9bbe13475c1b86cacdab65434aed915",
  "/assets/icone-maskable-512.png": "28db151fa42f4884f75308d0ed2d93c33cdba5e51c8692a104e0d6c4b9341244",
  "/assets/og-pulse.jpg": "c642c0077f1bbf1a42c89b1b06ef656d239fc9cf847de69988dac69b481f9ab5",
  "/index.html": "656d5f338c83a41ab178a14ed4ee91f28202c3e89f7326eddb6047920da87e81",
  "/manifest.webmanifest": "ed41390eb876cbb364159d894003fea2ab20bc4f5e4e951fdc3ae6d0ca89db2d",
  "/robots.txt": "c86870eaa922afb0bebb33952000913c82338bcbe0fb7f5427eef7ed57d16616",
  "/sitemap.xml": "1f8755fdf33046e69adb877787ff95c3e063aaabd0f0a27d42d383242fdae324",
  "/sw.js": "f9c3c89fafba1996f678969f724be6f14fee93a660cb03f96555ce268aef9fcc"
};

const APELIDOS = {
  "/": "/index.html",
  "/admin/": "/admin/index.html",
  "/favicon.ico": "/assets/favicon-32.png",
  "/apple-touch-icon.png": "/assets/icone-180.png",
  "/apple-touch-icon-precomposed.png": "/assets/icone-180.png"
};
const REDIRECIONA = {
  "/index.html": ["/", 301],
  "/admin": ["/admin/", 301],
  "/admin/index.html": ["/admin/", 301],
  // links do site antigo: o app do cliente agora abre em /#/app
  "/app": ["/#/app", 302], "/app/": ["/#/app", 302], "/app/index.html": ["/#/app", 302],
  "/entrar": ["/#/app", 302], "/entrar/": ["/#/app", 302],
  // volta do pagamento da InfinitePay (o servidor manda para /retorno.html?order_nsu=...): a página inicial confere
  "/retorno.html": ["/", 302], "/retorno": ["/", 302], "/retorno/": ["/", 302]
};
const TIPOS = {
  html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", webmanifest: "application/manifest+json; charset=utf-8",
  png: "image/png", jpg: "image/jpeg", woff2: "font/woff2", txt: "text/plain; charset=utf-8", xml: "application/xml; charset=utf-8"
};

function cacheDe(caminho) {
  if (caminho.endsWith(".html")) return "public, max-age=0, must-revalidate";        // página: sempre confere se há versão nova
  if (caminho.endsWith("sw.js")) return "no-cache";                                  // service worker: idem
  if (caminho.startsWith("/assets/fontes/")) return "public, max-age=31536000, immutable"; // nome da fonte já traz a versão
  if (/\.(png|jpg)$/.test(caminho)) return "public, max-age=604800, stale-while-revalidate=86400";
  if (caminho.endsWith(".webmanifest")) return "public, max-age=3600";
  return "public, max-age=86400";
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

function entregar(dados, caminho, sha, pedido) {
  const ext = caminho.slice(caminho.lastIndexOf(".") + 1);
  const etag = '"' + sha.slice(0, 32) + '"';
  const h = new Headers({ "Content-Type": TIPOS[ext] || "application/octet-stream", "Cache-Control": cacheDe(caminho), "ETag": etag, "X-Content-Type-Options": "nosniff" });
  if (caminho.startsWith("/admin/")) h.set("X-Robots-Tag", "noindex, nofollow");
  if (ext === "woff2") h.set("Access-Control-Allow-Origin", "*");
  const inm = pedido.headers.get("If-None-Match");
  if (inm && inm.split(",").some(t => t.trim().replace(/^W\//, "") === etag)) return new Response(null, { status: 304, headers: h });
  return new Response(pedido.method === "HEAD" ? null : dados.slice(0), { headers: h });
}

const ESTILO = '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><link rel="icon" href="/assets/favicon-32.png"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0B0C10;color:#F3EFE6;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:center;padding:24px;box-sizing:border-box}h1{font-size:28px;margin:0 0 8px}p{color:#A9A49B;margin:0 0 24px}a{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border-radius:999px;background:#D4AF37;color:#16130A;font-weight:700;text-decoration:none;margin:6px}a.s{background:transparent;color:#F3EFE6;border:1px solid rgba(212,175,55,.6)}</style>';
const PAGINA_404 = '<!DOCTYPE html><html lang="pt-BR"><head>' + ESTILO + '<title>Página não encontrada · Pulse Barber Rio</title></head><body><main><h1>Página não encontrada</h1><p>Esse endereço não existe mais ou foi digitado errado.</p><a href="/?agendar=1">Agendar horário</a><a class="s" href="/">Ir para o início</a></main></body></html>';
const PAGINA_503 = '<!DOCTYPE html><html lang="pt-BR"><head>' + ESTILO + '<title>Um instante · Pulse Barber Rio</title></head><body><main><h1>Um instante</h1><p>O site está carregando uma atualização. Tente de novo em alguns segundos.</p><a href="/">Tentar de novo</a></main></body></html>';
function pagina(html, status, pedido, extras = {}) {
  const h = Object.assign({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, extras);
  return new Response(pedido.method === "HEAD" ? null : html, { status, headers: h });
}

export default {
  async fetch(pedido, env, ctx) {
    if (pedido.method !== "GET" && pedido.method !== "HEAD") return new Response("Método não permitido", { status: 405, headers: { Allow: "GET, HEAD" } });
    const url = new URL(pedido.url);
    const ir = REDIRECIONA[url.pathname];
    if (ir) { const u = new URL(ir[0], url); if (!u.search && url.search) u.search = url.search; return Response.redirect(u.toString(), ir[1]); }
    const caminho = APELIDOS[url.pathname] || url.pathname;
    const sha = ARQUIVOS[caminho];
    if (!sha) return pagina(PAGINA_404, 404, pedido);
    try { return entregar(await conteudo(sha, caminho, env, ctx), caminho, sha, pedido); }
    catch (e) { console.error("[site]", e && e.message); return pagina(PAGINA_503, 503, pedido, { "Retry-After": "30" }); }
  }
};
