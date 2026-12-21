// Pulse Barber Rio · envia Web Push das notificações (tabela notifications) para os aparelhos inscritos.
// Chamada pelo banco (gatilho notifications_push, via pg_net) com o cabeçalho x-pulse-segredo.
// GET devolve só a chave pública VAPID (o app do barbeiro usa para se inscrever).
// O par de chaves VAPID é gerado aqui mesmo na primeira vez e a parte privada fica no Vault do banco
// (função push_chave_vapid, só service_role): a chave privada nunca sai do Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";
import { assinaturaVapid, b64u, cifrar, deB64u, junta, te } from "./webpush.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "https://pulsebarberrio.pages.dev";
const SITE = Deno.env.get("PUSH_SITE") || "https://pulsebarberrio.pages.dev";
// Chave do servidor: a secreta nova (sb_secret_…, em SUPABASE_SECRET_KEYS) vem primeiro.
// A antiga (service_role) só vale até o fim de 2026 e fica só de reserva, com aviso no log.
function chaveDoServidor(): string {
  try {
    const nova = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}")?.default;
    if (typeof nova === "string" && nova.startsWith("sb_secret_")) return nova;
  } catch { /* variável ausente ou com formato estranho */ }
  console.warn("[chave] sem a chave secreta nova (SUPABASE_SECRET_KEYS): usando a antiga, que para no fim de 2026");
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}
const db = createClient(SUPABASE_URL, chaveDoServidor(), { auth: { persistSession: false, autoRefreshToken: false } });

let chavesVapid: { publica: string; privadaJwk: string } | null = null;
async function obterChaves() {
  if (chavesVapid) return chavesVapid;
  let { data: jwk, error } = await db.rpc("push_chave_vapid", {});
  if (error) throw new Error("push_chave_vapid: " + error.message);
  if (!jwk) {
    const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
    const nova = JSON.stringify(await crypto.subtle.exportKey("jwk", par.privateKey));
    ({ data: jwk, error } = await db.rpc("push_chave_vapid", { _nova: nova }));
    if (error || !jwk) throw new Error("push_chave_vapid (guardar): " + (error?.message || "vazio"));
  }
  const j = JSON.parse(jwk as string);
  chavesVapid = { publica: b64u(junta(new Uint8Array([4]), deB64u(j.x), deB64u(j.y))), privadaJwk: jwk as string };
  return chavesVapid;
}

async function enviar(sub: { endpoint: string; p256dh: string; auth: string }, mensagem: unknown, urgente: boolean) {
  const { publica, privadaJwk } = await obterChaves();
  const corpo = await cifrar(te.encode(JSON.stringify(mensagem)), sub.p256dh, sub.auth);
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: await assinaturaVapid(sub.endpoint, publica, privadaJwk, VAPID_SUBJECT),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: urgente ? "high" : "normal",
      },
      body: corpo,
      signal: ctl.signal,
    });
    const txt = r.ok ? "" : (await r.text()).slice(0, 200);
    return { status: r.status, txt };
  } finally { clearTimeout(t); }
}

const resp = (d: unknown, status = 200) => new Response(JSON.stringify(d), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET" } });
  if (req.method === "GET") {
    try { return resp({ chave: (await obterChaves()).publica }); }
    catch (e) { console.error("[push] chaves", String(e)); return resp({ erro: "SEM_CHAVES" }, 500); }
  }
  if (req.method !== "POST") return resp({ erro: "METODO" }, 405);
  try {
    const segredo = req.headers.get("x-pulse-segredo") || "";
    const { data: ok } = await db.rpc("push_confere_segredo", { _s: segredo });
    if (ok !== true) return resp({ erro: "NAO_AUTORIZADO" }, 401);
    const b = await req.json().catch(() => ({}));
    const id = String(b.notification_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return resp({ erro: "DADOS_INVALIDOS" }, 400);
    // marca como enviado antes de mandar: a mesma notificação nunca sai duas vezes
    const { data: n } = await db.from("notifications").update({ push_enviado_em: new Date().toISOString() })
      .eq("id", id).is("push_enviado_em", null).select("id,user_id,title,body,link").maybeSingle();
    if (!n) return resp({ ok: true, enviados: 0, motivo: "ja_enviado_ou_inexistente" });
    const { data: subs } = await db.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", n.user_id);
    if (!subs?.length) return resp({ ok: true, enviados: 0, motivo: "sem_aparelho" });
    // avisos do barbeiro abrem o app do barbeiro; os de cliente abrem a área do cliente no site
    const link = typeof n.link === "string" && n.link.startsWith("/admin") ? n.link : "/#/app";
    const msg = { titulo: n.title, texto: n.body, link: SITE + link, id: n.id, tag: "pulse-" + n.id };
    const urgente = /agendamento|reserva|cancelou|pagamento|horário/i.test(n.title);
    let enviados = 0, removidos = 0, falhas = 0;
    for (const s of subs) {
      try {
        const r = await enviar(s, msg, urgente);
        if (r.status >= 200 && r.status < 300) enviados++;
        else if (r.status === 404 || r.status === 410) {
          await db.from("push_subscriptions").delete().eq("id", s.id);
          removidos++;
        } else { falhas++; console.error("[push] falhou", r.status, r.txt); }
      } catch (e) { falhas++; console.error("[push] erro", String(e)); }
    }
    return resp({ ok: true, enviados, removidos, falhas });
  } catch (e) {
    console.error("[push] falha", String(e));
    return resp({ erro: "ERRO_INTERNO" }, 500);
  }
});
