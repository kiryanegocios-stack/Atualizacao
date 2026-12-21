// Pulse Barber Rio · "Esqueci a senha"
// Manda o link de senha nova pelo Gmail da barbearia, com a marca Pulse (o e-mail não mostra "Supabase").
// O link abre direto no site (pulsebarberrio.pages.dev) com o código depois do "#": o código não passa pelo
// servidor do site e só é usado quando a pessoa salva a senha nova. Assim o verificador de links do Gmail
// não gasta o link antes dela.
// Segredos (Supabase → Edge Functions → Secrets):
//   GMAIL_USUARIO   = endereço do Gmail que envia (ex.: barbearia@gmail.com)
//   GMAIL_SENHA_APP = senha de app do Google (16 letras; os espaços são ignorados)
// Sem os segredos a função responde { ok: false, motivo: "SEM_EMAIL" } e a página avisa a pessoa.
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@10.6.8";

const SITE = "https://pulsebarberrio.pages.dev";
const ORIGENS = [
  /^https:\/\/([a-z0-9-]+\.)?pulsebarberrio\.pages\.dev$/,
  /^https:\/\/([a-z0-9-]+--)?pulsebarberrio\.netlify\.app$/,
];
const LIMITE_EMAIL = 3;   // pedidos por e-mail a cada hora
const LIMITE_IP = 10;     // pedidos por aparelho/rede a cada hora
const JANELA_MS = 60 * 60 * 1000;

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function cabecalhos(origem: string | null): Record<string, string> {
  const ok = !!origem && ORIGENS.some((r) => r.test(origem));
  return {
    "Access-Control-Allow-Origin": ok ? origem! : SITE,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}
const json = (corpo: unknown, status: number, cab: Record<string, string>) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { ...cab, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const emailOk = (e: string) => e.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(e);
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// e-mail e IP ficam guardados só como resumo (hash), nunca em texto
async function resumo(txt: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("pulse-senha:" + txt));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function excedeu(chave: string, max: number) {
  const desde = new Date(Date.now() - JANELA_MS).toISOString();
  const { count, error } = await db.from("pedidos_senha")
    .select("id", { count: "exact", head: true }).eq("chave", chave).gte("criado_em", desde);
  if (error) { console.warn("[senha] limite:", error.message); return false; }
  return (count ?? 0) >= max;
}

function montarEmail(nome: string, link: string, barbeiro: boolean) {
  const ola = nome ? `Olá, ${nome}!` : "Olá!";
  const conta = barbeiro ? "sua conta de barbeiro" : "sua conta";
  const assunto = "Crie sua senha nova · Pulse Barber Rio";
  const texto = [
    ola,
    "",
    `Recebemos um pedido para criar uma senha nova em ${conta} da Pulse Barber Rio.`,
    "Abra este link para criar a senha nova:",
    link,
    "",
    "Por segurança, o link funciona uma vez só e vale por tempo limitado.",
    "Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma.",
    "",
    "Pulse Barber Rio",
  ].join("\n");
  const l = esc(link);
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(assunto)}</title></head>
<body style="margin:0;padding:0;background:#f4f1ea;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Toque no botão para criar sua senha nova.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
<tr><td style="background:#0B0C10;padding:22px 24px;text-align:center;">
<div style="font-size:24px;letter-spacing:5px;font-weight:bold;color:#D4AF37;">PULSE</div>
<div style="font-size:11px;letter-spacing:5px;color:#F3EFE6;margin-top:4px;">BARBER RIO</div>
</td></tr>
<tr><td style="padding:28px 24px 6px;">
<p style="margin:0 0 14px;font-size:18px;font-weight:bold;">${esc(ola)}</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5;">Recebemos um pedido para criar uma senha nova em ${conta} da Pulse Barber Rio.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 24px;"><tr><td style="border-radius:10px;background:#D4AF37;">
<a href="${l}" style="display:inline-block;padding:16px 30px;font-size:16px;font-weight:bold;color:#0B0C10;text-decoration:none;border-radius:10px;">Criar senha nova</a>
</td></tr></table>
<p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#555555;">Por segurança, o link funciona uma vez só e vale por tempo limitado.</p>
<p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#555555;">Se o botão não abrir, copie este endereço e cole no navegador:<br><a href="${l}" style="color:#8E6F17;word-break:break-all;">${l}</a></p>
<p style="margin:0 0 22px;font-size:14px;line-height:1.5;color:#555555;">Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma.</p>
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #eeeeee;font-size:12px;color:#666666;text-align:center;">Pulse Barber Rio</td></tr>
</table>
</td></tr></table>
</body></html>`;
  return { assunto, texto, html };
}

function correio(usuario: string, senha: string) {
  const porta = Number(Deno.env.get("SMTP_PORTA") || 465);   // a 587 é bloqueada nas Edge Functions
  return nodemailer.createTransport({
    host: Deno.env.get("SMTP_SERVIDOR") || "smtp.gmail.com",
    port: porta,
    secure: porta === 465,
    auth: { user: usuario, pass: senha },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
}

Deno.serve(async (req) => {
  const cab = cabecalhos(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cab });
  if (req.method !== "POST") return json({ erro: "METODO" }, 405, cab);

  let corpo: { email?: unknown; app?: unknown } | null = null;
  try { corpo = await req.json(); } catch { /* corpo inválido */ }
  const email = String(corpo?.email ?? "").trim().toLowerCase();
  const barbeiro = corpo?.app === "barbeiro";
  if (!emailOk(email)) return json({ erro: "EMAIL_INVALIDO" }, 400, cab);

  const usuario = (Deno.env.get("GMAIL_USUARIO") || "").trim();
  const senhaApp = (Deno.env.get("GMAIL_SENHA_APP") || "").replace(/\s+/g, "");
  if (!usuario || !senhaApp) {
    console.warn("[senha] faltam os segredos GMAIL_USUARIO e GMAIL_SENHA_APP");
    return json({ ok: false, motivo: "SEM_EMAIL" }, 200, cab);
  }

  // limite de pedidos: passou do limite, responde igual e não manda outro e-mail
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "sem-ip";
  const [kEmail, kIp] = await Promise.all([resumo("e:" + email), resumo("i:" + ip)]);
  const [cheioEmail, cheioIp] = await Promise.all([excedeu(kEmail, LIMITE_EMAIL), excedeu(kIp, LIMITE_IP)]);
  if (cheioEmail || cheioIp) return json({ ok: true }, 200, cab);
  const { error: erroReg } = await db.from("pedidos_senha").insert([{ chave: kEmail }, { chave: kIp }]);
  if (erroReg) console.warn("[senha] registro:", erroReg.message);
  await db.from("pedidos_senha").delete().lt("criado_em", new Date(Date.now() - 24 * JANELA_MS).toISOString());

  const { data, error } = await db.auth.admin.generateLink({ type: "recovery", email });
  const codigo = data?.properties?.hashed_token;
  if (error || !codigo) {
    // e-mail sem conta: mesma resposta, para não revelar quem tem conta
    if (error && error.status !== 404 && !/not.?found/i.test(error.message)) console.warn("[senha] link:", error.message);
    return json({ ok: true }, 200, cab);
  }

  const link = `${SITE}${barbeiro ? "/admin/" : "/"}#redefinir=${encodeURIComponent(codigo)}`;
  const meta = (data.user?.user_metadata || {}) as Record<string, unknown>;
  const nome = String(meta.full_name || meta.name || "").trim().split(/\s+/)[0].slice(0, 40);
  const { assunto, texto, html } = montarEmail(nome, link, barbeiro);
  try {
    await correio(usuario, senhaApp).sendMail({
      from: { name: "Pulse Barber Rio", address: usuario },
      to: email,
      subject: assunto,
      text: texto,
      html,
    });
  } catch (e) {
    console.error("[senha] envio falhou:", (e as Error)?.message);
    return json({ ok: false, motivo: "FALHA_ENVIO" }, 200, cab);
  }
  return json({ ok: true }, 200, cab);
});
