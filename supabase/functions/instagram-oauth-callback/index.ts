// Fluxo "Instagram API com login do Instagram" (não exige Página do Facebook — mais simples pro corretor).
// Deploy com --no-verify-jwt (o GET vem do redirect do Instagram, sem token do Supabase).
//
//  POST (logado)  { acao: "iniciar" }      → { url }   URL de autorização do Instagram (com state anti-CSRF)
//  POST (logado)  { acao: "desconectar", conta_id }  → { ok }   (desconecta só aquela conta)
//  POST (logado)  { acao: "concluir", code, state }  → { resultado }   (26/12/2026: só termina na conta que começou)
//  GET  ?code=…&state=…                     → devolve o código para o app, que chama "concluir" com a pessoa logada.
//       Jeito antigo (terminar aqui mesmo, sem conferir quem está logado): config_privada ig_confirmar_no_site = 'nao'.
//
// Secrets: META_APP_ID, META_APP_SECRET (do produto "Instagram" no app da Meta), APP_URL
// Redirect URI cadastrada no app da Meta = URL desta função:
//   https://qbfmozumntequvecttfs.supabase.co/functions/v1/instagram-oauth-callback
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

// ---- utilitários (copiados de _shared/util.ts) ----
const APP_URL = Deno.env.get("APP_URL") ?? "https://vitrinecorretores.com.br/";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

/** Cliente com service role (ignora RLS) — só usar no servidor. */
function admin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}

/** Valida o JWT do usuário logado e devolve o id dele. */
async function requireUser(req: Request): Promise<string> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Não autenticado.");
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Sessão inválida.");
  return data.user.id;
}

class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
    try { return await fn(req); }
    catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      console.error(e);
      return json({ error: (e as Error).message ?? "Erro interno." }, status);
    }
  };
}
// ---- fim dos utilitários ----


const APP_ID = Deno.env.get("META_APP_ID")!;
const APP_SECRET = Deno.env.get("META_APP_SECRET")!;
const REDIRECT = `${Deno.env.get("SUPABASE_URL")}/functions/v1/instagram-oauth-callback`;
// 04/12/2026: app publicado (modo Live). Só pede as permissões APROVADAS na análise da Meta
// (instagram_business_basic + instagram_business_content_publish). Pedir uma não aprovada
// (ex.: instagram_business_manage_comments) faz o Instagram recusar o login de quem não tem função no app.
const SCOPES = ["instagram_business_basic", "instagram_business_content_publish"];
// permissões extras só para a conta da Vitrine (o Evandro tem função no app, então pode conceder as não aprovadas)
const SCOPES_EXTRAS_VITRINE = ["instagram_business_manage_comments", "instagram_business_manage_insights"];
const CONTAS_COM_INSIGHTS = new Set(["f13c2703-8848-485a-ae60-97e139a2b0a6"]); // corretor_id da @vitrinecorretores
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GRAPH = "https://graph.instagram.com/v21.0";

/** Quantos Instagram o corretor pode conectar: Starter 1, Pro 3, plano de equipe 3, teste grátis 1. */
async function limiteContas(db: SupabaseClient, uid: string): Promise<number> {
  const { data: a } = await db.from("assinaturas").select("status, planos(slug, tipo)")
    .eq("corretor_id", uid).eq("status", "ativa").order("created_at", { ascending: false }).limit(1).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const pl = (Array.isArray((a as any)?.planos) ? (a as any).planos[0] : (a as any)?.planos) as { slug?: string; tipo?: string } | undefined;
  if (!a || !pl) return 1;                       // teste grátis ou sem assinatura
  if (pl.tipo === "equipe") return 3;
  return pl.slug === "pro" ? 3 : 1;
}

/** Troca o código do Instagram pelo token e salva a conta de uid. Devolve a palavra que o app transforma em aviso. */
async function conectar(db: SupabaseClient, uid: string, code: string): Promise<string> {
  try {
    // 1) code → token curto
    const form = new URLSearchParams({ client_id: APP_ID, client_secret: APP_SECRET, grant_type: "authorization_code", redirect_uri: REDIRECT, code });
    const r1 = await fetch("https://api.instagram.com/oauth/access_token", { method: "POST", body: form });
    const t1 = await r1.json();
    if (!r1.ok) throw new Error(JSON.stringify(t1));

    // 2) token curto → longo (60 dias)
    const r2 = await fetch(`https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=${APP_SECRET}&access_token=${t1.access_token}`);
    const t2 = await r2.json();
    if (!r2.ok) throw new Error(JSON.stringify(t2));
    const expires = new Date(Date.now() + (t2.expires_in ?? 5_184_000) * 1000).toISOString();

    // 3) dados da conta
    const r3 = await fetch(`${GRAPH}/me?fields=user_id,username,account_type&access_token=${t2.access_token}`);
    const me = await r3.json();
    if (!r3.ok) throw new Error(JSON.stringify(me));

    const igId = String(me.user_id ?? t1.user_id);

    // limite do plano (reconectar uma conta que já existe não conta como nova)
    const { data: jaTem } = await db.from("instagram_contas").select("id, status").eq("corretor_id", uid).eq("instagram_business_id", igId).maybeSingle();
    if (!jaTem || jaTem.status !== "ativo") {
      const limite = await limiteContas(db, uid);
      const { count } = await db.from("instagram_contas").select("id", { count: "exact", head: true }).eq("corretor_id", uid).eq("status", "ativo");
      if ((count ?? 0) >= limite) return "limite";
    }

    const { data: conta, error: eConta } = await db.from("instagram_contas").upsert({
      corretor_id: uid,
      instagram_business_id: igId,
      username: me.username,
      status: "ativo",
      connected_at: new Date().toISOString(),
      token_expires_at: expires,
    }, { onConflict: "corretor_id,instagram_business_id" }).select("id").single();
    if (eConta || !conta) throw eConta ?? new Error("Não salvou a conta.");
    await db.from("instagram_tokens").upsert({
      conta_id: conta.id, corretor_id: uid, access_token: t2.access_token, expires_at: expires, updated_at: new Date().toISOString(),
    }, { onConflict: "conta_id" });
    return jaTem && jaTem.status === "ativo" ? "ja_conectada" : "conectado";
  } catch (e) {
    console.error("oauth instagram:", e);
    return "erro";
  }
}

Deno.serve(handle(async (req) => {
  const db = admin();

  if (req.method === "POST") {
    const uid = await requireUser(req);
    const { acao, conta_id, code, state: volta } = await req.json();
    if (acao === "iniciar") {
      const limite = await limiteContas(db, uid);
      const { count } = await db.from("instagram_contas").select("id", { count: "exact", head: true }).eq("corretor_id", uid).eq("status", "ativo");
      if ((count ?? 0) >= limite) {
        throw new HttpError(409, `Seu plano permite ${limite} ${limite === 1 ? "conta de Instagram" : "contas de Instagram"} e você já conectou ${count}. Desconecte uma ou mude de plano para conectar outra.`);
      }
      const state = crypto.randomUUID();
      await db.from("instagram_oauth_states").insert({ state, corretor_id: uid });
      const u = new URL("https://www.instagram.com/oauth/authorize");
      u.searchParams.set("client_id", APP_ID);
      u.searchParams.set("redirect_uri", REDIRECT);
      u.searchParams.set("response_type", "code");
      const escopos = CONTAS_COM_INSIGHTS.has(uid) ? [...SCOPES, ...SCOPES_EXTRAS_VITRINE] : SCOPES;
      u.searchParams.set("scope", escopos.join(","));
      u.searchParams.set("state", state);
      // pede login de novo: sem isso o Instagram usa a conta que já está aberta no navegador e não deixa escolher outra
      u.searchParams.set("force_reauth", "true");
      return json({ url: u.toString() });
    }
    if (acao === "desconectar") {
      // sem conta_id (app antigo, de antes das várias contas): desconecta a conta principal (a mais antiga ativa)
      const { data: c } = conta_id
        ? await db.from("instagram_contas").select("id").eq("id", conta_id).eq("corretor_id", uid).maybeSingle()
        : await db.from("instagram_contas").select("id").eq("corretor_id", uid).eq("status", "ativo").order("connected_at", { ascending: true }).limit(1).maybeSingle();
      if (!c) throw new HttpError(404, "Conta não encontrada.");
      await db.from("instagram_tokens").delete().eq("conta_id", c.id);
      await db.from("instagram_contas").update({ status: "inativo" }).eq("id", c.id);
      return json({ ok: true });
    }
    if (acao === "concluir") {
      if (typeof code !== "string" || !code || code.length > 2000 || typeof volta !== "string" || !UUID.test(volta)) return json({ resultado: "erro" });
      const { data: st } = await db.from("instagram_oauth_states").delete().eq("state", volta).select("corretor_id, created_at").maybeSingle();   // uso único
      if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) return json({ resultado: "expirado" });
      if (st.corretor_id !== uid) return json({ resultado: "outra_conta" });
      return json({ resultado: await conectar(db, uid, code) });
    }
    throw new HttpError(400, "Ação inválida.");
  }

  // ---- GET: retorno do Instagram ----
  const url = new URL(req.url);
  const voltar = (q: string) => Response.redirect(`${APP_URL}?instagram=${q}`, 302);
  if (url.searchParams.get("error")) return voltar("negado");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !UUID.test(state)) return voltar("erro");

  const { data: st } = await db.from("instagram_oauth_states").select("*").eq("state", state).maybeSingle();
  if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) return voltar("expirado");
  const { data: cfg } = await db.from("config_privada").select("valor").eq("chave", "ig_confirmar_no_site").maybeSingle();
  if (cfg?.valor !== "nao") return Response.redirect(`${APP_URL}?instagram=concluir#ig_code=${encodeURIComponent(code)}&ig_state=${encodeURIComponent(state)}`, 302);
  await db.from("instagram_oauth_states").delete().eq("state", state);
  return voltar(await conectar(db, st.corretor_id as string, code));
}));
