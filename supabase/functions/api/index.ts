// Pulse Barber Rio · API pública do site + InfinitePay + contas
// Rotas (prefixo /functions/v1/api):
//   GET  /catalogo
//   GET  /disponibilidade?servico=<id>&de=AAAA-MM-DD&ate=AAAA-MM-DD
//   POST /agendamentos              { nome, whatsapp, email, servico, dia, hora, escolha_app, site }
//   GET  /agendamentos/<codigo>/status
//   POST /pagamento/confirmar       { order_nsu, transaction_nsu, slug, receipt_url, capture_method }
//   POST /webhook/infinitepay       (chamada pela InfinitePay)
//   POST /conta                     { codigo, email, senha } ou { codigo, email, checar: true }
//   POST /cadastro                  { nome, whatsapp, email, senha, ref?, codigo?, site }
//   POST /espera                    { nome, whatsapp, email?, servico, dia, hora, site }  (fila "Avise-me se vagar")
//   POST /assinatura                { plano, nome, whatsapp, email, site }                 (Pulse Club VIP)
//   POST /admin/primeiro-acesso     { email, senha, codigo }
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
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

const SITE = "https://pulsebarberrio.netlify.app";
const ALLOWED = [
  /^https:\/\/pulsebarberrio\.netlify\.app$/,
  /^https:\/\/[a-z0-9-]+--pulsebarberrio\.netlify\.app$/,
  /^https:\/\/pulse-barber-rio\.netlify\.app$/,
  /^https:\/\/([a-z0-9-]+\.)?pulsebarberrio\.pages\.dev$/,
];
const IP_API = "https://api.checkout.infinitepay.io";

const ERROS: Record<string, [string, string, number]> = {
  DADOS_INVALIDOS: ["DADOS_INVALIDOS", "Confira nome, WhatsApp e e-mail.", 400],
  SERVICE_UNAVAILABLE: ["SERVICO_INDISPONIVEL", "Esse serviço não está disponível agora.", 400],
  SLOT_TAKEN: ["HORARIO_OCUPADO", "Esse horário acabou de ser reservado. Escolha outro.", 409],
  OUTSIDE_HOURS: ["FORA_DO_EXPEDIENTE", "Esse horário está fora do expediente.", 400],
  INVALID_SLOT: ["FORA_DO_EXPEDIENTE", "Escolha um horário da lista.", 400],
  TOO_SOON: ["ANTECEDENCIA", "Esse horário está muito em cima. Escolha um mais tarde.", 400],
  PAST_SLOT: ["ANTECEDENCIA", "Esse horário já passou.", 400],
  TOO_FAR: ["MUITO_LONGE", "Ainda não abrimos a agenda para essa data.", 400],
  CLOSED_DAY: ["DIA_FECHADO", "A barbearia não abre nesse dia.", 400],
  BLOCKED: ["HORARIO_OCUPADO", "Esse horário não está disponível.", 409],
  BOOKING_LIMIT: ["LIMITE_DE_HORARIOS", "Você já tem horários marcados. Conclua ou cancele um antes de marcar outro.", 409],
  NOT_FOUND: ["NAO_ENCONTRADO", "Agendamento não encontrado.", 404],
  LIMITE_ESPERA: ["LIMITE_ESPERA", "Você já está na fila de 3 horários. Aguarde o aviso do barbeiro.", 409],
  LIMITE_ASSINATURA: ["LIMITE_ASSINATURA", "Já existe uma assinatura esperando pagamento. Termine aquela ou fale com a barbearia.", 409],
  PLANO_INDISPONIVEL: ["PLANO_INDISPONIVEL", "Esse plano não está disponível agora.", 400],
};
const lista3 = (x: unknown) => (Array.isArray(x) ? x : []).map((v) => String(v)).filter((v) => /^[a-z0-9-]{2,40}$/.test(v)).slice(0, 3);

const refOk = (r: unknown) => typeof r === "string" && /^PULSE-[A-Z0-9]{4}$/i.test(r.trim());

// Último instante do mês corrente no horário de Brasília
function fimDoMes() {
  const { dia } = fmtData(new Date().toISOString());
  const [y, m] = dia.split("-").map(Number);
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(ultimo).padStart(2, "0")}T23:59:59-03:00`;
}

async function premioDoMes(s: Record<string, any>) {
  const [{ data: elegiveis }, { data: ult }] = await Promise.all([
    db.rpc("raffle_eligible").select("id"),
    db.from("raffles").select("month,prize,winner_name").order("month", { ascending: false }).limit(1),
  ]);
  const u = ult?.[0];
  return {
    premio: s.raffle_prize, fim: fimDoMes(), participantes: (elegiveis || []).length,
    ultimo: u ? { mes: u.month, ganhador: u.winner_name, premio: u.prize } : null,
  };
}

async function avaliacoes() {
  const [{ data: lista }, { data: notas }] = await Promise.all([
    db.rpc("public_reviews", { _limit: 9 }),
    db.from("reviews").select("rating").eq("hidden", false),
  ]);
  const n = (notas || []).length;
  const media = n ? (notas || []).reduce((t: number, r: any) => t + r.rating, 0) / n : null;
  return {
    total: n, media: media === null ? null : Math.round(media * 10) / 10,
    lista: (lista || []).map((r: any) => ({ nome: r.nome, nota: r.nota, texto: r.comentario, servico: r.servico, dia: r.dia })),
  };
}

function corsHeaders(origin: string | null): Record<string, string> {
  const ok = !!origin && ALLOWED.some((r) => r.test(origin));
  return {
    "Access-Control-Allow-Origin": ok ? origin! : SITE,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
function json(data: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(origin), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function erro(dbMessage: string, origin: string | null) {
  const key = Object.keys(ERROS).find((k) => dbMessage.includes(k));
  if (key) {
    const [codigo, mensagem, status] = ERROS[key];
    return json({ erro: codigo, mensagem }, status, origin);
  }
  console.error("[api] erro inesperado:", dbMessage);
  return json({ erro: "ERRO_INTERNO", mensagem: "Não deu certo agora. Tente de novo em instantes." }, 500, origin);
}

// Limite simples de tentativas por IP (por instância)
const hits = new Map<string, number[]>();
function limitado(ip: string, max = 20, janelaMs = 10 * 60 * 1000) {
  const agora = Date.now();
  const lista = (hits.get(ip) || []).filter((t) => agora - t < janelaMs);
  lista.push(agora);
  hits.set(ip, lista);
  return lista.length > max;
}

const fmtData = (iso: string) => {
  const p: Record<string, string> = {};
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(iso)).forEach((x) => (p[x.type] = x.value));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
};

async function comTempo(url: string, init: RequestInit, ms = 9000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}

async function settings() {
  const { data } = await db.from("shop_settings").select("*").eq("id", 1).single();
  return data as Record<string, any>;
}

async function criarLinkInfinitePay(a: Record<string, any>, handle: string, origin: string | null) {
  const { dia, hora } = fmtData(a.starts_at);
  return criarLink(a.code, a.price_cents, `${a.service_name} · ${dia.split("-").reverse().join("/")} ${hora} · ticket ${a.code}`, handle, origin);
}
async function criarLink(code: string, price: number, description: string, handle: string, origin: string | null) {
  const voltaBase = origin && ALLOWED.some((r) => r.test(origin)) ? origin : SITE;
  const body = {
    handle,
    order_nsu: code,
    redirect_url: `${voltaBase}/retorno.html`,
    webhook_url: `${SUPABASE_URL}/functions/v1/api/webhook/infinitepay`,
    items: [{ quantity: 1, price, description: description.slice(0, 120) }],
  };
  try {
    const r = await comTempo(`${IP_API}/links`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const txt = await r.text();
    let j: any = {};
    try { j = JSON.parse(txt); } catch { /* resposta não JSON */ }
    const url = j.url || j.link || j.checkout_url || j?.data?.url;
    if (r.ok && typeof url === "string" && url.startsWith("https://")) return url;
    console.error("[infinitepay] link falhou", r.status, txt.slice(0, 300));
  } catch (e) {
    console.error("[infinitepay] link erro", String(e));
  }
  return null;
}

async function verificarPagamento(handle: string, order_nsu: string, transaction_nsu: string, slug: string) {
  try {
    const r = await comTempo(`${IP_API}/payment_check`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, order_nsu, transaction_nsu, slug }),
    });
    const j: any = await r.json().catch(() => ({}));
    return { ok: r.ok && j.success !== false, paid: j.paid === true, j };
  } catch (e) {
    console.error("[infinitepay] payment_check erro", String(e));
    return { ok: false, paid: false, j: {} };
  }
}

async function resumo(code: string, incluirContato: boolean) {
  const { data: a } = await db.from("appointments")
    .select("code,status,payment_status,service_name,starts_at,price_cents,app_choice,walkin_name,guest_email,customer_id,needs_attention")
    .eq("code", code).maybeSingle();
  if (!a) return null;
  const { dia, hora } = fmtData(a.starts_at);
  const out: Record<string, unknown> = {
    codigo: a.code, status: a.status, pagamento: a.payment_status, servico: a.service_name, dia, hora,
    valor: a.price_cents, escolha_app: a.app_choice, atencao: a.needs_attention,
  };
  if (incluirContato) {
    let temConta = false;
    if (a.customer_id) {
      const { data: c } = await db.from("customers").select("user_id").eq("id", a.customer_id).maybeSingle();
      temConta = !!c?.user_id;
    }
    out.nome = (a.walkin_name || "").split(" ")[0];
    out.email = a.guest_email;
    out.tem_conta = temConta;
  }
  return out;
}

async function confirmar(order_nsu: string, transaction_nsu: string, slug: string, extra: Record<string, any>) {
  const s = await settings();
  const v = await verificarPagamento(s.infinitepay_handle, order_nsu, transaction_nsu, slug);
  if (!v.paid) return { confirmado: false, motivo: v.ok ? "NAO_PAGO" : "SEM_RESPOSTA" };
  const metodo = v.j.capture_method || extra.capture_method || null;
  if (order_nsu.startsWith("PC-")) {
    const { error } = await db.rpc("confirm_subscription_payment", {
      _order_nsu: order_nsu, _transaction_nsu: transaction_nsu, _slug: slug,
      _amount: v.j.amount ?? extra.amount ?? null, _paid_amount: v.j.paid_amount ?? extra.paid_amount ?? null,
      _method: metodo, _installments: v.j.installments ?? extra.installments ?? null,
      _receipt_url: extra.receipt_url || null, _raw: { check: v.j, origem: extra.origem || "retorno" },
    });
    if (error) { console.error("[confirmar assinatura]", error.message); return { confirmado: false, motivo: "ERRO" }; }
    return { confirmado: true };
  }
  const { error } = await db.rpc("confirm_payment", {
    _order_nsu: order_nsu, _transaction_nsu: transaction_nsu, _slug: slug,
    _amount: v.j.amount ?? extra.amount ?? null, _paid_amount: v.j.paid_amount ?? extra.paid_amount ?? null,
    _method: metodo, _installments: v.j.installments ?? extra.installments ?? null,
    _receipt_url: extra.receipt_url || null, _raw: { check: v.j, origem: extra.origem || "retorno" }, _provider: "infinitepay",
  });
  if (error) { console.error("[confirmar]", error.message); return { confirmado: false, motivo: "ERRO" }; }
  return { confirmado: true };
}

async function sha256(txt: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
  return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

const emailOk = (e: unknown) => typeof e === "string" && e.length <= 120 && /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e);

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
  const url = new URL(req.url);
  const rota = url.pathname.replace(/^.*?\/api(?=\/|$)/, "").replace(/\/+$/, "") || "/";
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "?";

  try {
    // ---------- catálogo ----------
    if (req.method === "GET" && rota === "/catalogo") {
      const [{ data: servicos }, { data: horas }, s, aval, { data: produtos }, { data: planos }] = await Promise.all([
        db.from("services").select("slug,name,description,duration_min,price_cents,is_popular,is_addon,sort_order").eq("active", true).order("sort_order"),
        db.from("business_hours").select("*").order("weekday"),
        settings(),
        avaliacoes(),
        db.from("products").select("slug,name,description,price_cents").eq("active", true).order("sort_order"),
        db.from("subscription_plans").select("slug,name,description,price_cents,covers,highlight").eq("active", true).order("sort_order"),
      ]);
      const hoje = fmtData(new Date().toISOString()).dia;
      const passo = s.slot_step_min;
      return json({
        servicos: (servicos || []).map((x: any) => ({
          id: x.slug, nome: x.name, descricao: x.description, duracao: x.duration_min,
          blocos: Math.ceil((x.duration_min + s.buffer_min) / passo) * passo, preco: x.price_cents, mais_pedido: x.is_popular, adicional: x.is_addon,
        })),
        produtos: (produtos || []).map((x: any) => ({ id: x.slug, nome: x.name, descricao: x.description, preco: x.price_cents })),
        planos: (planos || []).map((x: any) => ({ id: x.slug, nome: x.name, descricao: x.description, preco: x.price_cents, cobre: x.covers, destaque: x.highlight })),
        expediente: horas,
        regras: { grade: passo, antecedencia_min: s.min_advance_min, dias_a_frente: s.horizon_days, limite_horarios: s.max_future_bookings },
        banner: s.banner_text && (!s.banner_until || s.banner_until >= hoje) ? s.banner_text : null,
        whatsapp: s.whatsapp, endereco: s.address,
        premio_mes: await premioDoMes(s),
        avaliacoes: aval,
      }, 200, origin);
    }

    // ---------- disponibilidade ----------
    if (req.method === "GET" && rota === "/disponibilidade") {
      const servico = url.searchParams.get("servico") || "";
      const de = url.searchParams.get("de") || "";
      const ate = url.searchParams.get("ate") || de;
      if (!/^[a-z0-9-]{2,40}$/.test(servico) || !/^\d{4}-\d{2}-\d{2}$/.test(de) || !/^\d{4}-\d{2}-\d{2}$/.test(ate)) {
        return json({ erro: "DADOS_INVALIDOS", mensagem: "Parâmetros inválidos." }, 400, origin);
      }
      if ((Date.parse(ate) - Date.parse(de)) / 864e5 > 45) return json({ erro: "DADOS_INVALIDOS", mensagem: "Período longo demais." }, 400, origin);
      const extra = Math.max(0, Math.min(240, parseInt(url.searchParams.get("extra") || "0", 10) || 0));
      const { data, error } = await db.rpc("public_available_slots", { _service_slug: servico, _from: de, _to: ate, _extra_min: extra });
      if (error) return erro(error.message, origin);
      const dias: Record<string, string[]> = {};
      for (const r of data || []) (dias[r.day] ||= []).push(r.slot);
      return json({ servico, dias }, 200, origin);
    }

    // ---------- criar agendamento ----------
    if (req.method === "POST" && rota === "/agendamentos") {
      if (limitado(ip)) return json({ erro: "MUITAS_TENTATIVAS", mensagem: "Muitas tentativas. Espere alguns minutos." }, 429, origin);
      const b = await req.json().catch(() => ({}));
      if (b.site) return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira os dados." }, 400, origin); // campo-isca
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dia || "") || !/^\d{2}:\d{2}$/.test(b.hora || "") || !emailOk(b.email)) {
        return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira nome, WhatsApp, e-mail, dia e horário." }, 400, origin);
      }
      const inicio = `${b.dia}T${b.hora}:00-03:00`;
      const { data: a, error } = await db.rpc("public_create_booking", {
        _name: String(b.nome || "").slice(0, 80), _whatsapp: String(b.whatsapp || "").slice(0, 20), _email: String(b.email).trim(),
        _service_slug: String(b.servico || ""), _starts_at: inicio,
        _app_choice: b.escolha_app === "somente_horario" ? "somente_horario" : "com_app", _source: "site",
        _ref: refOk(b.ref) ? String(b.ref).trim().toUpperCase() : null,
        _extras: lista3(b.extras), _produtos: lista3(b.produtos),
      });
      if (error) return erro(error.message, origin);
      const plano = a.payment_status === "plano";
      let checkout: string | null = null;
      if (a.status === "pending_payment" && a.price_cents > 0) {
        const s = await settings();
        checkout = await criarLinkInfinitePay(a, s.infinitepay_handle, origin);
        if (checkout) await db.from("appointments").update({ checkout_url: checkout }).eq("id", a.id);
      }
      const { dia, hora } = fmtData(a.starts_at);
      return json({
        codigo: a.code, servico: a.service_name, dia, hora, valor: a.price_cents, duracao: a.duration_min,
        expira_em: plano ? null : a.hold_until, checkout_url: checkout, plano, status: a.status, extras: a.extras,
        coberto_pelo_plano: !!a.subscription_id,
      }, 201, origin);
    }

    // ---------- status (sem dados pessoais) ----------
    const mStatus = rota.match(/^\/agendamentos\/(PB-[A-Z0-9]{3,8})\/status$/i);
    if (req.method === "GET" && mStatus) {
      const r = await resumo(mStatus[1].toUpperCase(), false);
      return r ? json(r, 200, origin) : json({ erro: "NAO_ENCONTRADO", mensagem: "Agendamento não encontrado." }, 404, origin);
    }

    // ---------- confirmação na volta da InfinitePay ----------
    if (req.method === "POST" && rota === "/pagamento/confirmar") {
      if (limitado(ip, 40)) return json({ erro: "MUITAS_TENTATIVAS", mensagem: "Muitas tentativas. Espere alguns minutos." }, 429, origin);
      const b = await req.json().catch(() => ({}));
      const order = String(b.order_nsu || "").toUpperCase();
      if (/^PC-[A-Z0-9]{3,8}$/.test(order)) {
        let { data: sub } = await db.from("subscriptions").select("id,order_nsu,status,plan_name,price_cents,ends_at,customer_id").eq("order_nsu", order).maybeSingle();
        if (!sub) return json({ erro: "NAO_ENCONTRADO", mensagem: "Assinatura não encontrada." }, 404, origin);
        let verificacao = "ja_pago";
        if (sub.status !== "ativa" && b.transaction_nsu && b.slug) {
          const c = await confirmar(order, String(b.transaction_nsu), String(b.slug), { receipt_url: b.receipt_url, capture_method: b.capture_method, origem: "retorno" });
          verificacao = c.confirmado ? "confirmado" : c.motivo!;
          ({ data: sub } = await db.from("subscriptions").select("id,order_nsu,status,plan_name,price_cents,ends_at,customer_id").eq("order_nsu", order).maybeSingle());
        } else if (sub.status !== "ativa") verificacao = "sem_dados";
        const ativa = sub!.status === "ativa";
        let extra: Record<string, unknown> = {};
        if (ativa) {
          const { data: c } = await db.from("customers").select("full_name,email,user_id").eq("id", sub!.customer_id).maybeSingle();
          extra = { nome: (c?.full_name || "").split(" ")[0], email: c?.email, tem_conta: !!c?.user_id };
        }
        return json({ tipo: "assinatura", codigo: sub!.order_nsu, pagamento: ativa ? "paid" : "unpaid", plano: sub!.plan_name, valor: sub!.price_cents,
          ate: ativa ? fmtData(sub!.ends_at).dia : null, verificacao, ...extra }, 200, origin);
      }
      if (!/^PB-[A-Z0-9]{3,8}$/.test(order)) return json({ erro: "DADOS_INVALIDOS", mensagem: "Código inválido." }, 400, origin);
      let r = await resumo(order, false);
      if (!r) return json({ erro: "NAO_ENCONTRADO", mensagem: "Agendamento não encontrado." }, 404, origin);
      let verificacao = "ja_pago";
      if (r.pagamento !== "paid" && b.transaction_nsu && b.slug) {
        const c = await confirmar(order, String(b.transaction_nsu), String(b.slug), {
          receipt_url: b.receipt_url, capture_method: b.capture_method, origem: "retorno",
        });
        verificacao = c.confirmado ? "confirmado" : c.motivo!;
        r = await resumo(order, false);
      } else if (r.pagamento !== "paid") {
        verificacao = "sem_dados";
      }
      const pago = r!.pagamento === "paid" || r!.pagamento === "local";
      return json({ ...(await resumo(order, pago)), verificacao }, 200, origin);
    }

    // ---------- webhook da InfinitePay ----------
    if (req.method === "POST" && rota === "/webhook/infinitepay") {
      const b = await req.json().catch(() => ({}));
      const order = String(b.order_nsu || "").toUpperCase();
      const tx = String(b.transaction_nsu || "");
      const slug = String(b.invoice_slug || b.slug || "");
      if (!/^P[BC]-[A-Z0-9]{3,8}$/.test(order) || !tx || !slug) return json({ ok: false }, 400, origin);
      const c = await confirmar(order, tx, slug, {
        amount: b.amount, paid_amount: b.paid_amount, installments: b.installments,
        capture_method: b.capture_method, receipt_url: b.receipt_url, origem: "webhook",
      });
      return json({ ok: c.confirmado }, c.confirmado ? 200 : 400, origin);
    }

    // ---------- fila de espera: "Avise-me se vagar" ----------
    if (req.method === "POST" && rota === "/espera") {
      if (limitado(ip, 10)) return json({ erro: "MUITAS_TENTATIVAS", mensagem: "Muitas tentativas. Espere alguns minutos." }, 429, origin);
      const b = await req.json().catch(() => ({}));
      if (b.site) return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira os dados." }, 400, origin); // campo-isca
      if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dia || "") || !/^\d{2}:\d{2}$/.test(b.hora || "") || (b.email && !emailOk(b.email))) {
        return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira os dados." }, 400, origin);
      }
      const { data: w, error } = await db.rpc("public_join_waitlist", {
        _name: String(b.nome || "").slice(0, 80), _whatsapp: String(b.whatsapp || "").slice(0, 20), _email: b.email ? String(b.email).trim() : null,
        _service_slug: String(b.servico || ""), _dia: b.dia, _hora: b.hora,
      });
      if (error) return erro(error.message, origin);
      return json({ ok: true, dia: w.dia, hora: w.hora, servico: w.service_name }, 201, origin);
    }

    // ---------- assinatura Pulse Club VIP (paga pela InfinitePay, vale 30 dias) ----------
    if (req.method === "POST" && rota === "/assinatura") {
      if (limitado(ip, 8)) return json({ erro: "MUITAS_TENTATIVAS", mensagem: "Muitas tentativas. Espere alguns minutos." }, 429, origin);
      const b = await req.json().catch(() => ({}));
      if (b.site) return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira os dados." }, 400, origin); // campo-isca
      if (!emailOk(String(b.email || "").trim())) return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira nome, WhatsApp e e-mail." }, 400, origin);
      const { data: sub, error } = await db.rpc("public_start_subscription", {
        _name: String(b.nome || "").slice(0, 80), _whatsapp: String(b.whatsapp || "").slice(0, 20), _email: String(b.email).trim(), _plan_slug: String(b.plano || ""),
      });
      if (error) return erro(error.message, origin);
      const s = await settings();
      const checkout = await criarLink(sub.order_nsu, sub.price_cents, `${sub.plan_name} · 30 dias · ${sub.order_nsu}`, s.infinitepay_handle, origin);
      if (checkout) await db.from("subscriptions").update({ checkout_url: checkout }).eq("id", sub.id);
      return json({ codigo: sub.order_nsu, plano: sub.plan_name, valor: sub.price_cents, checkout_url: checkout }, 201, origin);
    }

    // ---------- criar conta depois do pagamento ----------
    if (req.method === "POST" && rota === "/conta") {
      if (limitado(ip, 15)) return json({ erro: "MUITAS_TENTATIVAS", mensagem: "Muitas tentativas. Espere alguns minutos." }, 429, origin);
      const b = await req.json().catch(() => ({}));
      const codigo = String(b.codigo || "").toUpperCase();
      const email = String(b.email || "").trim().toLowerCase();
      const senha = String(b.senha || "");
      const checar = b.checar === true; // só pergunta se já existe conta para este agendamento
      if (!/^P[BC]-[A-Z0-9]{3,8}$/.test(codigo) || !emailOk(email)) return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira o e-mail." }, 400, origin);
      if (!checar && (senha.length < 6 || senha.length > 72)) return json({ erro: "SENHA_CURTA", mensagem: "A senha precisa ter pelo menos 6 caracteres." }, 400, origin);
      let a: any = null;
      if (codigo.startsWith("PC-")) {
        // conta criada depois de pagar a assinatura
        const { data: sub } = await db.from("subscriptions").select("customer_id,created_at").eq("order_nsu", codigo).maybeSingle();
        const { data: cs } = sub ? await db.from("customers").select("id,email,full_name,whatsapp").eq("id", sub.customer_id).maybeSingle() : { data: null };
        if (sub && cs) a = { customer_id: cs.id, guest_email: cs.email, walkin_name: cs.full_name, walkin_whatsapp: cs.whatsapp, created_at: sub.created_at };
      } else {
        ({ data: a } = await db.from("appointments")
          .select("id,customer_id,guest_email,walkin_name,walkin_whatsapp,created_at")
          .eq("code", codigo).maybeSingle());
      }
      if (!a || (a.guest_email || "").toLowerCase() !== email || Date.now() - Date.parse(a.created_at) > 30 * 864e5) {
        return json({ erro: "NAO_ENCONTRADO", mensagem: "Não encontramos um agendamento com esse código e e-mail." }, 404, origin);
      }
      if (a.customer_id) {
        const { data: c } = await db.from("customers").select("user_id").eq("id", a.customer_id).maybeSingle();
        if (c?.user_id) return json({ existe: true }, 200, origin);
      }
      if (checar) return json({ existe: false }, 200, origin);
      const { error } = await db.auth.admin.createUser({
        email, password: senha, email_confirm: true,
        user_metadata: { full_name: a.walkin_name || "", whatsapp: a.walkin_whatsapp || "", password_is_default: senha.toLowerCase() === email },
      });
      if (error) {
        if (/already|registered|exists/i.test(error.message)) return json({ existe: true }, 200, origin);
        if (/password/i.test(error.message)) return json({ erro: "SENHA_FRACA", mensagem: "Essa senha não foi aceita. Tente outra, com letras e números." }, 400, origin);
        console.error("[conta]", error.message);
        return json({ erro: "ERRO_INTERNO", mensagem: "Não deu para criar a conta agora. Tente de novo." }, 500, origin);
      }
      return json({ ok: true }, 201, origin);
    }

    // ---------- cadastro direto no app (sem agendar) ----------
    if (req.method === "POST" && rota === "/cadastro") {
      if (limitado(ip, 6)) return json({ erro: "MUITAS_TENTATIVAS", mensagem: "Muitas tentativas. Espere alguns minutos." }, 429, origin);
      const b = await req.json().catch(() => ({}));
      if (b.site) return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira os dados." }, 400, origin); // campo-isca
      const nome = String(b.nome || "").trim().replace(/\s+/g, " ");
      let wa = String(b.whatsapp || "").replace(/\D/g, "");
      if (/^55\d{10,11}$/.test(wa)) wa = wa.slice(2);
      const email = String(b.email || "").trim().toLowerCase();
      const senha = String(b.senha || "");
      if (nome.length < 3 || nome.length > 80 || !/^\d{10,11}$/.test(wa) || !emailOk(email)) {
        return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira nome, WhatsApp e e-mail." }, 400, origin);
      }
      if (senha.length < 6 || senha.length > 72) return json({ erro: "SENHA_CURTA", mensagem: "A senha precisa ter pelo menos 6 caracteres." }, 400, origin);
      // Quem já tem horário com esse e-mail só cria a conta com o código do ticket (protege o histórico da pessoa)
      const { data: cli } = await db.from("customers").select("id,user_id").eq("email", email).maybeSingle();
      if (cli?.user_id) return json({ existe: true }, 200, origin);
      if (cli) {
        const codigo = String(b.codigo || "").trim().toUpperCase();
        let ok = false;
        if (/^PB-/.test(codigo)) { const { data: x } = await db.from("appointments").select("guest_email").eq("code", codigo).maybeSingle(); ok = !!x && (x.guest_email || "").toLowerCase() === email; }
        else if (/^PC-/.test(codigo)) { const { data: x } = await db.from("subscriptions").select("customer_id").eq("order_nsu", codigo).maybeSingle(); ok = !!x && x.customer_id === cli.id; }
        if (!ok) {
          return json({ erro: "PRECISA_CODIGO", mensagem: "Esse e-mail já tem horário com a gente. Digite o código do seu ticket (PB-…) para criar a conta." }, 409, origin);
        }
      }
      const { error } = await db.auth.admin.createUser({
        email, password: senha, email_confirm: true,
        user_metadata: { full_name: nome, whatsapp: wa, password_is_default: senha.toLowerCase() === email, ref: refOk(b.ref) ? String(b.ref).trim().toUpperCase() : null },
      });
      if (error) {
        if (/already|registered|exists/i.test(error.message)) return json({ existe: true }, 200, origin);
        if (/password/i.test(error.message)) return json({ erro: "SENHA_FRACA", mensagem: "Essa senha não foi aceita. Tente outra, com letras e números." }, 400, origin);
        console.error("[cadastro]", error.message);
        return json({ erro: "ERRO_INTERNO", mensagem: "Não deu para criar a conta agora. Tente de novo." }, 500, origin);
      }
      return json({ ok: true }, 201, origin);
    }

    // ---------- primeiro acesso do barbeiro ----------
    if (req.method === "POST" && rota === "/admin/primeiro-acesso") {
      if (limitado(ip, 8)) return json({ erro: "MUITAS_TENTATIVAS", mensagem: "Muitas tentativas. Espere alguns minutos." }, 429, origin);
      const b = await req.json().catch(() => ({}));
      const email = String(b.email || "").trim().toLowerCase();
      const senha = String(b.senha || "");
      const codigo = String(b.codigo || "").trim().toUpperCase();
      if (!emailOk(email) || senha.length < 8 || senha.length > 72 || !codigo) {
        return json({ erro: "DADOS_INVALIDOS", mensagem: "Confira e-mail, código e senha (mínimo 8 caracteres)." }, 400, origin);
      }
      const hash = await sha256(codigo);
      const { data: cod } = await db.from("admin_setup_codes").select("id,email,expires_at,used_at")
        .eq("code_hash", hash).maybeSingle();
      if (!cod || cod.used_at || Date.parse(cod.expires_at) < Date.now() || cod.email.toLowerCase() !== email) {
        return json({ erro: "CODIGO_INVALIDO", mensagem: "Código de primeiro acesso inválido ou vencido." }, 403, origin);
      }
      const { error } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { full_name: "Barbeiro" } });
      if (error) {
        if (/already|registered|exists/i.test(error.message)) return json({ erro: "JA_EXISTE", mensagem: "Essa conta já existe. Use Entrar." }, 409, origin);
        console.error("[admin]", error.message);
        return json({ erro: "ERRO_INTERNO", mensagem: "Não deu para criar a conta agora." }, 500, origin);
      }
      await db.from("admin_setup_codes").update({ used_at: new Date().toISOString() }).eq("id", cod.id);
      return json({ ok: true }, 201, origin);
    }

    return json({ erro: "ROTA_INEXISTENTE", mensagem: "Rota não encontrada." }, 404, origin);
  } catch (e) {
    console.error("[api] falha", String(e));
    return json({ erro: "ERRO_INTERNO", mensagem: "Não deu certo agora. Tente de novo em instantes." }, 500, origin);
  }
});
