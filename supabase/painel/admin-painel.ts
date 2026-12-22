// admin-painel — lista as contas da Vitrine para o DONO da plataforma.
// POST (logado) {} → { resumo, alertas, contas: [...] } (cada conta traz tipo_conta: imobiliaria | pessoal | null e parecidos: possíveis cadastros repetidos) · { acao: "alertas" } → { alertas } · { acao: "resolver_alertas" }
// Segurança: valida o login (JWT) e só responde se o usuário estiver em ADMIN_IDS. Qualquer outro recebe 403.
// Os dados vêm com service role (ignora RLS), por isso a checagem de admin aqui no servidor é obrigatória.
// Configuração no painel: "Verify JWT with legacy secret" DESLIGADO (o login é validado no código, como nas outras funções).
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

const ADMIN_IDS = ["f13c2703-8848-485a-ae60-97e139a2b0a6"];   // Evandro (evandrotorresrj@hotmail.com)
const ALLOWED_ORIGIN = Deno.env.get("ALLOWED_ORIGIN") || "*";

const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
function admin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const db = admin();
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u, error } = await db.auth.getUser(token);
    if (error || !u?.user) return json({ error: "Não autenticado." }, 401);
    if (!ADMIN_IDS.includes(u.user.id)) return json({ error: "Acesso restrito." }, 403);

    // alertas do sistema (ex.: IA sem crédito) — faixa vermelha no app do dono
    const body = await req.json().catch(() => ({}));
    const alertasAbertos = async () =>
      (await db.from("alertas_sistema").select("id, tipo, mensagem, origem, ocorrencias, created_at, ultima_em").is("resolvido_em", null).order("created_at")).data ?? [];
    if (body?.acao === "alertas") return json({ alertas: await alertasAbertos() });
    if (body?.acao === "resolver_alertas") {
      await db.from("alertas_sistema").update({ resolvido_em: new Date().toISOString() }).is("resolvido_em", null);
      return json({ ok: true });
    }

    // contas (Auth) — até 1000 por página
    const users: { id: string; email?: string; created_at: string; last_sign_in_at?: string; email_confirmed_at?: string }[] = [];
    for (let page = 1; page <= 10; page++) {
      const { data, error: e } = await db.auth.admin.listUsers({ page, perPage: 1000 });
      if (e) throw e;
      users.push(...data.users);
      if (data.users.length < 1000) break;
    }
    const [{ data: perfis }, { data: assin }, { data: planos }, { data: cars }, { data: igs }] = await Promise.all([
      db.from("profiles").select("id, nome, telefone, creci, cidade, trial_usado, trial_limite, tipo_conta, conta_teste"),
      db.from("assinaturas").select("corretor_id, status, periodo, plano_id, data_fim, created_at, stripe_subscription_id").order("created_at", { ascending: false }),
      db.from("planos").select("id, nome, preco_mensal, preco_anual"),
      db.from("carrosseis").select("corretor_id, status"),
      db.from("instagram_contas").select("corretor_id, username, status"),
    ]);
    // deno-lint-ignore no-explicit-any
    const porId = <T extends Record<string, any>>(rows: T[] | null, key: string) => {
      const m = new Map<string, T[]>();
      for (const r of rows ?? []) { const k = r[key]; m.set(k, [...(m.get(k) ?? []), r]); }
      return m;
    };
    const perfilDe = new Map((perfis ?? []).map((p) => [p.id, p]));
    const planoDe = new Map((planos ?? []).map((p) => [p.id, p]));
    const assinDe = porId(assin, "corretor_id");
    const carsDe = porId(cars, "corretor_id");
    const igDe = porId((igs ?? []).filter((i) => i.status === "ativo"), "corretor_id");

    // possível cadastro repetido (mesmo corretor com outro e-mail): mesmo celular (DDD + 8 últimos dígitos) ou mesmo nome e sobrenome
    const foneChave = (t?: string | null) => {
      let d = String(t ?? "").replace(/\D/g, "");
      if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
      return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : "";
    };
    const nomeChave = (n?: string | null) => {
      const w = String(n ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]/g, " ")
        .split(/\s+/).filter((x) => x.length > 1 && !["de", "da", "do", "das", "dos", "e"].includes(x));
      return w.length >= 2 ? w[0] + " " + w[1] : "";
    };
    const emailDe = new Map(users.map((usr) => [usr.id, usr.email ?? ""]));
    const grupos = new Map<string, string[]>();
    for (const p of perfis ?? []) {
      if (p.conta_teste) continue;
      for (const k of ["celular:" + foneChave(p.telefone), "nome:" + nomeChave(p.nome)]) {
        if (k.endsWith(":")) continue;
        grupos.set(k, [...(grupos.get(k) ?? []), p.id]);
      }
    }
    const parecidosDe = (id: string) => {
      const out: { email: string; motivo: string }[] = [];
      for (const [k, ids] of grupos) {
        if (ids.length < 2 || !ids.includes(id)) continue;
        for (const outro of ids) if (outro !== id && !out.some((o) => o.email === emailDe.get(outro))) out.push({ email: emailDe.get(outro) ?? "", motivo: k.split(":")[0] });
      }
      return out;
    };

    let ativos = 0, trials = 0, receitaMensal = 0;
    const contas = users.map((usr) => {
      const p = perfilDe.get(usr.id);
      const lista = assinDe.get(usr.id) ?? [];
      const atual = lista.find((a) => a.status === "ativa") ?? lista.find((a) => a.status === "trial") ?? lista[0];
      const plano = atual?.plano_id ? planoDe.get(atual.plano_id) : null;
      if (atual?.status === "ativa") {
        ativos++;
        if (plano) receitaMensal += atual.periodo === "anual" ? Number(plano.preco_anual) / 12 : Number(plano.preco_mensal);
      } else if (atual?.status === "trial") trials++;
      const cs = carsDe.get(usr.id) ?? [];
      const ig = igDe.get(usr.id);
      return {
        email: usr.email ?? "",
        nome: p?.nome ?? "",
        telefone: p?.telefone ?? "",
        cidade: p?.cidade ?? "",
        creci: p?.creci ?? "",
        tipo_conta: p?.tipo_conta ?? null,
        parecidos: parecidosDe(usr.id),
        cadastrado_em: usr.created_at,
        ultimo_login: usr.last_sign_in_at ?? null,
        email_confirmado: !!usr.email_confirmed_at,
        status: atual?.status ?? "sem plano",
        plano: plano?.nome ?? (atual?.status === "trial" ? "Teste grátis" : ""),
        periodo: atual?.periodo ?? "",
        fim: atual?.data_fim ?? null,
        pagante: !!atual?.stripe_subscription_id && atual?.status === "ativa",
        trial_usado: p?.trial_usado ?? 0,
        trial_limite: p?.trial_limite ?? 0,
        carrosseis: cs.length,
        publicados: cs.filter((c) => c.status === "publicado").length,
        instagram: (ig ?? []).map((i) => "@" + i.username).join(", "),
      };
    }).sort((a, b) => (b.cadastrado_em || "").localeCompare(a.cadastrado_em || ""));

    const seteDias = Date.now() - 7 * 86_400_000;
    return json({
      resumo: {
        contas: contas.length,
        novas_7_dias: contas.filter((c) => new Date(c.cadastrado_em).getTime() > seteDias).length,
        assinantes_ativos: ativos,
        em_teste: trials,
        receita_mensal_estimada: Math.round(receitaMensal * 100) / 100,
        carrosseis: (cars ?? []).length,
      },
      alertas: await alertasAbertos(),
      contas,
    });
  } catch (e) {
    console.error(e);
    return json({ error: "Erro interno. Tente de novo em instantes." }, 500);
  }
});
