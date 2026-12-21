/* Pulse Barber Rio · porteiro do site no Cloudflare Pages.
   O _worker.js é gerado a partir deste modelo por cloudflare/montar.mjs: edite aqui e rode o montar.
   Cada arquivo do site fica no KV "SITE" com o nome "arq-<sha256 do conteúdo>".
   Se faltar no KV, o worker busca no GitHub (commit fixo abaixo), confere o sha256 e guarda no KV. */
const COMMIT = "__COMMIT__";
const ORIGEM = "https://raw.githubusercontent.com/kiryanegocios-stack/Atualizacao/" + COMMIT + "/";
const ARQUIVOS = __ARQUIVOS__;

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
