// Pulse Barber Rio · e-mails da conta: "Esqueci a senha" e "Ative sua conta" (cadastro pelo app)
// Os e-mails saem pelo Gmail da barbearia, com a marca Pulse (não aparece "Supabase").
// Os links abrem direto no site (pulsebarberrio.pages.dev) com o código depois do "#", que não passa pelo
// servidor do site. O link de senha só é usado quando a pessoa salva a senha nova, para o verificador de
// links do e-mail não gastá-lo antes dela.
// Pedidos (POST, JSON):
//   { email, app: "cliente" | "barbeiro" }                       → link de senha nova (#redefinir=)
//   { acao: "cadastro", email, senha, nome?, whatsapp? }        → cria a conta e manda o link de ativação (#confirmar=)
//     (também reenvia a ativação de uma conta que ainda não foi ativada)
//   { acao: "configurar", token, senha_app }                    → o dono liga os e-mails colando a senha de app
//     numa página simples. Precisa de um convite de uso único (tabela convites_email, guarda só o resumo do
//     código). A senha só é guardada depois que o Google aceita; aí sai um e-mail de teste para o próprio Gmail.
// Gmail que envia (vale o primeiro que existir):
//   1) segredos da função (Supabase → Edge Functions → Secrets): GMAIL_USUARIO e GMAIL_SENHA_APP
//      (senha de app do Google: 16 letras; os espaços são ignorados)
//   2) cofre do banco (Vault): gmail_usuario e gmail_senha_app, lidos pela função email_credenciais()
// Sem Gmail a função responde { ok: false, motivo: "SEM_EMAIL" } sem criar nada, e a página avisa a pessoa.
import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@10.6.8";

const SITE = "https://pulsebarberrio.pages.dev";
const ORIGENS = [
  /^https:\/\/([a-z0-9-]+\.)?pulsebarberrio\.pages\.dev$/,
  /^https:\/\/([a-z0-9-]+--)?pulsebarberrio\.netlify\.app$/,
];
const LIMITES = {             // pedidos por hora
  senha: { email: 3, ip: 10 },
  cadastro: { email: 3, ip: 6 },
};
const JANELA_MS = 60 * 60 * 1000;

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
const db = createClient(Deno.env.get("SUPABASE_URL")!, chaveDoServidor(), {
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
const texto = (v: unknown, max: number) =>
  String(v ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const primeiroNome = (v: unknown) => texto(v, 80).split(" ")[0].slice(0, 40);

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
// true = pode seguir; false = passou do limite (não manda outro e-mail)
async function dentroDoLimite(acao: "senha" | "cadastro", email: string, ip: string) {
  const p = acao === "senha" ? "" : "c";   // cadastro conta separado do "esqueci a senha"
  const [kEmail, kIp] = await Promise.all([resumo(p + "e:" + email), resumo(p + "i:" + ip)]);
  const [cheioEmail, cheioIp] = await Promise.all([
    excedeu(kEmail, LIMITES[acao].email),
    excedeu(kIp, LIMITES[acao].ip),
  ]);
  if (cheioEmail || cheioIp) return false;
  const { error } = await db.from("pedidos_senha").insert([{ chave: kEmail }, { chave: kIp }]);
  if (error) console.warn("[senha] registro:", error.message);
  await db.from("pedidos_senha").delete().lt("criado_em", new Date(Date.now() - 24 * JANELA_MS).toISOString());
  return true;
}

type Modelo = { assunto: string; resumo: string; frase: string; botao: string; textoLink: string; aviso: string };
const MODELOS = {
  senha: (barbeiro: boolean): Modelo => ({
    assunto: "Crie sua senha nova · Pulse Barber Rio",
    resumo: "Toque no botão para criar sua senha nova.",
    frase: `Recebemos um pedido para criar uma senha nova em ${barbeiro ? "sua conta de barbeiro" : "sua conta"} da Pulse Barber Rio.`,
    botao: "Criar senha nova",
    textoLink: "Abra este link para criar a senha nova:",
    aviso: "Se não foi você que pediu, ignore este e-mail: sua senha continua a mesma.",
  }),
  cadastro: (): Modelo => ({
    assunto: "Ative sua conta · Pulse Barber Rio",
    resumo: "Toque no botão para ativar sua conta no app da Pulse.",
    frase: "Falta só um passo para ativar sua conta no app da Pulse Barber Rio: confirmar que este e-mail é seu.",
    botao: "Ativar minha conta",
    textoLink: "Abra este link para ativar sua conta:",
    aviso: "Se não foi você que criou a conta, ignore este e-mail: nada será ativado.",
  }),
};

function montarEmail(nome: string, link: string, m: Modelo) {
  const ola = nome ? `Olá, ${nome}!` : "Olá!";
  const txt = [
    ola, "", m.frase, m.textoLink, link, "",
    "Por segurança, o link funciona uma vez só e vale por tempo limitado.",
    m.aviso, "", "Pulse Barber Rio",
  ].join("\n");
  const l = esc(link);
  const html = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.assunto)}</title></head>
<body style="margin:0;padding:0;background:#f4f1ea;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(m.resumo)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ea;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
<tr><td style="background:#0B0C10;padding:22px 24px;text-align:center;">
<div style="font-size:24px;letter-spacing:5px;font-weight:bold;color:#D4AF37;">PULSE</div>
<div style="font-size:11px;letter-spacing:5px;color:#F3EFE6;margin-top:4px;">BARBER RIO</div>
</td></tr>
<tr><td style="padding:28px 24px 6px;">
<p style="margin:0 0 14px;font-size:18px;font-weight:bold;">${esc(ola)}</p>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5;">${esc(m.frase)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 24px;"><tr><td style="border-radius:10px;background:#D4AF37;">
<a href="${l}" style="display:inline-block;padding:16px 30px;font-size:16px;font-weight:bold;color:#0B0C10;text-decoration:none;border-radius:10px;">${esc(m.botao)}</a>
</td></tr></table>
<p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#555555;">Por segurança, o link funciona uma vez só e vale por tempo limitado.</p>
<p style="margin:0 0 14px;font-size:14px;line-height:1.5;color:#555555;">Se o botão não abrir, copie este endereço e cole no navegador:<br><a href="${l}" style="color:#8E6F17;word-break:break-all;">${l}</a></p>
<p style="margin:0 0 22px;font-size:14px;line-height:1.5;color:#555555;">${esc(m.aviso)}</p>
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #eeeeee;font-size:12px;color:#666666;text-align:center;">Pulse Barber Rio</td></tr>
</table>
</td></tr></table>
</body></html>`;
  return { assunto: m.assunto, texto: txt, html };
}

// Gmail e senha de app: primeiro os segredos da função; se faltarem, o cofre do banco
async function credenciais() {
  let usuario = (Deno.env.get("GMAIL_USUARIO") || "").trim();
  let senha = (Deno.env.get("GMAIL_SENHA_APP") || "").replace(/\s+/g, "");
  if (!usuario || !senha) {
    const { data, error } = await db.rpc("email_credenciais");
    if (error) console.warn("[senha] cofre:", error.message);
    const linha = (Array.isArray(data) ? data[0] : data) as { usuario?: string | null; senha?: string | null } | null;
    if (!usuario) usuario = String(linha?.usuario ?? "").trim();
    if (!senha) senha = String(linha?.senha ?? "").replace(/\s+/g, "");
  }
  return { usuario, senha };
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

const AVISO_LIGADO =
  "Tudo certo! A partir de agora, os e-mails de \"Esqueci a senha\" e de ativação de conta do app saem por este Gmail, com a marca Pulse Barber Rio.";

// o dono cola a senha de app do Google numa página simples, com um convite de uso único
async function configurar(corpo: Record<string, unknown>, cab: Record<string, string>) {
  const token = String(corpo.token ?? "");
  const senhaApp = String(corpo.senha_app ?? "").replace(/\s+/g, "").toLowerCase();
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json({ ok: false, motivo: "CONVITE" }, 400, cab);
  if (!/^[a-z]{16}$/.test(senhaApp)) return json({ ok: false, motivo: "FORMATO" }, 400, cab);

  const hash = await resumo("convite:" + token);
  const { data: vale, error: e1 } = await db.rpc("email_convite_tentar", { p_hash: hash });   // no máximo 5 tentativas
  if (e1) { console.warn("[senha] convite:", e1.message); return json({ ok: false, motivo: "ERRO" }, 500, cab); }
  if (vale !== true) return json({ ok: false, motivo: "CONVITE" }, 403, cab);

  const { usuario } = await credenciais();
  if (!usuario) { console.warn("[senha] falta o Gmail que envia (gmail_usuario no cofre)"); return json({ ok: false, motivo: "SEM_EMAIL" }, 500, cab); }
  const transporte = correio(usuario, senhaApp);
  try {
    await transporte.verify();   // o Google confere o Gmail e a senha de app
  } catch (e) {
    console.warn("[senha] o Google recusou a senha de app:", (e as Error)?.message);
    return json({ ok: false, motivo: "GOOGLE_RECUSOU" }, 200, cab);
  }
  const { data: guardou, error: e2 } = await db.rpc("email_guardar_senha", { p_hash: hash, p_senha: senhaApp });
  if (e2 || guardou !== true) { console.warn("[senha] guardar:", e2?.message ?? "convite já usado"); return json({ ok: false, motivo: "CONVITE" }, 409, cab); }

  try {
    await transporte.sendMail({
      from: { name: "Pulse Barber Rio", address: usuario },
      to: usuario,
      subject: "E-mails ligados · Pulse Barber Rio",
      text: `${AVISO_LIGADO}\n\nNão precisa responder este e-mail.\n\nPulse Barber Rio`,
      html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f4f1ea;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;">
<tr><td style="background:#0B0C10;padding:22px 24px;text-align:center;"><div style="font-size:24px;letter-spacing:5px;font-weight:bold;color:#D4AF37;">PULSE</div><div style="font-size:11px;letter-spacing:5px;color:#F3EFE6;margin-top:4px;">BARBER RIO</div></td></tr>
<tr><td style="padding:28px 24px;font-size:16px;line-height:1.5;"><p style="margin:0 0 14px;">${esc(AVISO_LIGADO)}</p><p style="margin:0;color:#555555;font-size:14px;">Não precisa responder este e-mail.</p></td></tr>
</table></body></html>`,
    });
  } catch (e) {
    console.warn("[senha] e-mail de teste:", (e as Error)?.message);
  }
  return json({ ok: true }, 200, cab);
}

Deno.serve(async (req) => {
  const cab = cabecalhos(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cab });
  if (req.method !== "POST") return json({ erro: "METODO" }, 405, cab);

  let corpo: Record<string, unknown> | null = null;
  try { corpo = await req.json(); } catch { /* corpo inválido */ }
  if (corpo?.acao === "configurar") return configurar(corpo, cab);
  const acao = corpo?.acao === "cadastro" ? "cadastro" : "senha";
  const email = String(corpo?.email ?? "").trim().toLowerCase();
  if (!emailOk(email)) return json({ erro: "EMAIL_INVALIDO" }, 400, cab);
  const senhaNova = typeof corpo?.senha === "string" ? corpo.senha : "";
  if (acao === "cadastro" && (senhaNova.length < 6 || senhaNova.length > 72)) return json({ erro: "SENHA_INVALIDA" }, 400, cab);

  const { usuario, senha: senhaApp } = await credenciais();
  if (!usuario || !senhaApp) {
    console.warn("[senha] falta o Gmail que envia (segredos GMAIL_USUARIO/GMAIL_SENHA_APP ou o cofre)");
    return json({ ok: false, motivo: "SEM_EMAIL" }, 200, cab);
  }

  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "sem-ip";
  // passou do limite: no "esqueci a senha" responde igual (não revela quem tem conta); no cadastro avisa para esperar
  if (!await dentroDoLimite(acao, email, ip)) return json(acao === "cadastro" ? { ok: false, motivo: "LIMITE" } : { ok: true }, 200, cab);

  let link: string, nome: string, modelo: Modelo;
  if (acao === "cadastro") {
    const dados: Record<string, string> = {};
    const nomeCompleto = texto(corpo?.nome, 80);
    const whatsapp = String(corpo?.whatsapp ?? "").replace(/\D/g, "").slice(0, 13);
    if (nomeCompleto) dados.full_name = nomeCompleto;
    if (whatsapp) dados.whatsapp = whatsapp;
    // cria a conta (ainda não ativada) ou, se ela já existe sem ativação, gera um link novo
    const { data, error } = await db.auth.admin.generateLink({
      type: "signup",
      email,
      password: senhaNova,
      ...(Object.keys(dados).length ? { options: { data: dados } } : {}),
    });
    if (error || !data?.properties?.hashed_token) {
      const cod = String((error as { code?: string } | null)?.code || "");
      const msg = String(error?.message || "");
      if (cod === "email_exists" || /already (been )?registered|already exists/i.test(msg)) return json({ ok: false, motivo: "EXISTE" }, 200, cab);
      if (cod === "weak_password" || /password/i.test(msg)) return json({ ok: false, motivo: "SENHA_FRACA" }, 200, cab);
      console.warn("[senha] cadastro:", cod, msg);
      return json({ ok: false, motivo: "ERRO" }, 200, cab);
    }
    link = `${SITE}/#confirmar=${encodeURIComponent(data.properties.hashed_token)}`;
    const meta = (data.user?.user_metadata || {}) as Record<string, unknown>;
    nome = primeiroNome(nomeCompleto || meta.full_name || meta.name);
    modelo = MODELOS.cadastro();
  } else {
    const barbeiro = corpo?.app === "barbeiro";
    const { data, error } = await db.auth.admin.generateLink({ type: "recovery", email });
    if (error || !data?.properties?.hashed_token) {
      // e-mail sem conta: mesma resposta, para não revelar quem tem conta
      if (error && error.status !== 404 && !/not.?found/i.test(error.message)) console.warn("[senha] link:", error.message);
      return json({ ok: true }, 200, cab);
    }
    link = `${SITE}${barbeiro ? "/admin/" : "/"}#redefinir=${encodeURIComponent(data.properties.hashed_token)}`;
    const meta = (data.user?.user_metadata || {}) as Record<string, unknown>;
    nome = primeiroNome(meta.full_name || meta.name);
    modelo = MODELOS.senha(barbeiro);
  }

  const { assunto, texto: txt, html } = montarEmail(nome, link, modelo);
  try {
    await correio(usuario, senhaApp).sendMail({
      from: { name: "Pulse Barber Rio", address: usuario },
      to: email,
      subject: assunto,
      text: txt,
      html,
    });
  } catch (e) {
    console.error("[senha] envio falhou:", (e as Error)?.message);
    return json({ ok: false, motivo: "FALHA_ENVIO" }, 200, cab);
  }
  return json({ ok: true }, 200, cab);
});
