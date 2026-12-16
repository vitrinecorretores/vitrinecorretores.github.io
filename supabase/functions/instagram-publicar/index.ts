// POST (logado) { carrossel_id, legenda?, formato?: "feed"|"stories"|"reels", urls?: string[], video_url?: string }
//   → { media_id, permalink, data_publicada }
// feed    = carrossel (2 a 10 JPEG 4:5) — usa `urls` ou o render_url de cada slide
// stories = um story por imagem (JPEG 9:16)
// reels   = vídeo MP4 9:16 gerado no navegador a partir dos slides
// Arquivos só são aceitos se estiverem na pasta do próprio corretor no Storage.
// 25/11/2026: Reels não exige mais as imagens dos slides (o vídeo já basta — o agente de Reels falhava sempre aqui);
// e o Instagram às vezes responde "Only photo or video can be accepted" mesmo com JPEG válido (falha ao baixar a
// imagem): agora tenta de novo até 3 vezes antes de desistir.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

// ---- utilitários (copiados de _shared/util.ts) ----
const APP_URL = Deno.env.get("APP_URL") ?? "https://vitrinecorretores.com.br/";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("ALLOWED_ORIGIN") || "*",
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


const GRAPH = "https://graph.instagram.com/v21.0";
// erros do Instagram que costumam ser passageiros (ele não conseguiu baixar a mídia na hora)
const PASSAGEIRO = /only photo or video|media download|try again|temporar|unexpected error/i;

async function ig(path: string, params: Record<string, string>, method = "POST") {
  const body = new URLSearchParams(params);
  for (let t = 0; ; t++) {
    const res = method === "POST"
      ? await fetch(`${GRAPH}/${path}`, { method, body })
      : await fetch(`${GRAPH}/${path}?${body}`);
    const data = await res.json();
    if (res.ok && !data.error) return data;
    const msg = data.error?.message ?? res.statusText;
    if (method === "POST" && t < 2 && PASSAGEIRO.test(String(msg))) {
      await new Promise((r) => setTimeout(r, 4000 * (t + 1)));
      continue;
    }
    throw new HttpError(502, "Instagram: " + msg);
  }
}

async function aguardarPronto(id: string, token: string, tentativas = 20, espera = 1500) {
  for (let i = 0; i < tentativas; i++) {
    const s = await ig(id, { fields: "status_code", access_token: token }, "GET");
    if (s.status_code === "FINISHED") return;
    if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new HttpError(502, "Instagram rejeitou uma imagem.");
    await new Promise((r) => setTimeout(r, espera));
  }
  throw new HttpError(504, "O Instagram ainda está processando — tente publicar de novo em alguns minutos.");
}

Deno.serve(handle(async (req) => {
  const uid = await requireUser(req);
  const { carrossel_id, legenda, formato = "feed", urls, video_url, conta_ids } = await req.json();
  if (!["feed", "stories", "reels"].includes(formato)) throw new HttpError(400, "Formato inválido.");
  const pastaDoCorretor = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/slides-render/${uid}/`;
  const daPasta = (u: unknown) => typeof u === "string" && u.startsWith(pastaDoCorretor);
  const db = admin();

  const { data: car } = await db.from("carrosseis").select("*, slides(*)").eq("id", carrossel_id).eq("corretor_id", uid).single();
  if (!car) throw new HttpError(404, "Carrossel não encontrado.");
  // trava (mesma da agenda, publicar-agendados): só um pedido publica este carrossel por vez.
  // Evita duplicar a publicação no Instagram com duplo clique ou quando a agenda pega o mesmo post.
  const travaVelha = new Date(Date.now() - 10 * 60_000).toISOString();   // trava presa há 10 min = execução que caiu
  const { data: pego } = await db.from("carrosseis").update({ publicando_em: new Date().toISOString() })
    .eq("id", carrossel_id).eq("corretor_id", uid).or(`publicando_em.is.null,publicando_em.lt.${travaVelha}`)
    .select("id").maybeSingle();
  if (!pego) throw new HttpError(409, "Este carrossel já está sendo publicado. Aguarde um instante.");
  try {
  // contas de destino: as escolhidas (conta_ids) ou, sem escolha, as gravadas no carrossel, ou a principal (mais antiga ativa)
  const pedidas: string[] = Array.isArray(conta_ids) && conta_ids.length ? conta_ids : (car.instagram_contas_ids ?? []);
  const { data: todas } = await db.from("instagram_contas").select("*").eq("corretor_id", uid).eq("status", "ativo").order("connected_at", { ascending: true });
  const contas = pedidas.length ? (todas ?? []).filter((c) => pedidas.includes(c.id)) : (todas ?? []).slice(0, 1);
  if (!contas.length) throw new HttpError(400, "Conecte o Instagram antes de publicar.");

  // teste grátis: limite de publicações e link da Vitrine na legenda (a marca nas imagens é feita no app)
  const { data: assinTeste } = await db.from("assinaturas").select("status").eq("corretor_id", uid).in("status", ["trial", "ativa"]).maybeSingle();
  const emTeste = !assinTeste || assinTeste.status === "trial";
  if (emTeste) {
    const { data: perfilTeste } = await db.from("profiles").select("trial_limite").eq("id", uid).maybeSingle();
    const { count: jaPublicados } = await db.from("carrosseis").select("id", { count: "exact", head: true })
      .eq("corretor_id", uid).eq("status", "publicado").not("instagram_media_id", "is", null);
    const limite = perfilTeste?.trial_limite ?? 3;
    if ((jaPublicados ?? 0) >= limite) throw new HttpError(402, `Você já publicou os ${limite} carrosséis do teste grátis. Assine um plano para continuar publicando.`);
  }
  const LINK_TESTE = "\n\n✨ Criado com a Vitrine — vitrinecorretores.com.br";

  const slides = (car.slides ?? []).sort((a: { ordem: number }, b: { ordem: number }) => a.ordem - b.ordem);
  let imagens: string[];
  if (Array.isArray(urls) && urls.length) {
    if (!urls.every(daPasta)) throw new HttpError(400, "Imagens fora da sua pasta não são aceitas.");
    imagens = urls;
  } else {
    imagens = slides.map((s: { render_url?: string }) => s.render_url).filter(Boolean);
    // Reels usa só o vídeo: não precisa das imagens dos slides
    if (formato !== "reels" && imagens.length !== slides.length) throw new HttpError(400, "Os slides ainda não foram renderizados como imagem.");
  }
  let caption = String(legenda ?? car.legenda ?? "");
  if (emTeste && !caption.includes("vitrinecorretores.com.br")) caption = caption.slice(0, 2200 - LINK_TESTE.length) + LINK_TESTE;
  caption = caption.slice(0, 2200);
  const agora = () => new Date().toISOString();
  // publica numa conta; devolve { mediaId, permalink }
  const publicarNaConta = async (conta: { id: string; instagram_business_id: string }) => {
    const { data: tok } = await db.from("instagram_tokens").select("*").eq("conta_id", conta.id).maybeSingle();
    if (!tok) throw new HttpError(400, "Essa conta precisa ser reconectada.");
    // renova o token se faltar menos de 7 dias
    let token = tok.access_token as string;
    if (tok.expires_at && new Date(tok.expires_at).getTime() - Date.now() < 7 * 86_400_000) {
      const r = await fetch(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${token}`);
      const d = await r.json();
      if (r.ok && d.access_token) {
        token = d.access_token;
        const exp = new Date(Date.now() + d.expires_in * 1000).toISOString();
        await db.from("instagram_tokens").update({ access_token: token, expires_at: exp, updated_at: new Date().toISOString() }).eq("conta_id", conta.id);
        await db.from("instagram_contas").update({ token_expires_at: exp }).eq("id", conta.id);
      }
    }
    const igId = conta.instagram_business_id;
    if (formato === "stories") {
      if (imagens.length > 10) throw new HttpError(400, "No máximo 10 stories por vez.");
      let primeiro = "";
      for (const image_url of imagens) {               // um story por slide, na ordem
        const c = await ig(`${igId}/media`, { image_url, media_type: "STORIES", access_token: token });
        await aguardarPronto(c.id, token);
        const pub = await ig(`${igId}/media_publish`, { creation_id: c.id, access_token: token });
        primeiro ||= pub.id;
      }
      return { mediaId: primeiro, permalink: null as string | null };
    }

    if (formato === "reels") {
      if (!daPasta(video_url)) throw new HttpError(400, "Vídeo do Reels inválido.");
      const c = await ig(`${igId}/media`, { media_type: "REELS", video_url, caption, share_to_feed: "true", access_token: token });
      await aguardarPronto(c.id, token, 40, 3000);    // vídeo demora mais pra processar
      const pub = await ig(`${igId}/media_publish`, { creation_id: c.id, access_token: token });
      const info = await ig(pub.id, { fields: "permalink", access_token: token }, "GET");
      return { mediaId: pub.id as string, permalink: (info.permalink ?? null) as string | null };
    }

    if (imagens.length < 2 || imagens.length > 10) throw new HttpError(400, "O carrossel do feed aceita de 2 a 10 slides.");
    // 1) um container por imagem
    const filhos: string[] = [];
    for (const image_url of imagens) {
      const c = await ig(`${igId}/media`, { image_url, is_carousel_item: "true", access_token: token });
      filhos.push(c.id);
    }
    for (const id of filhos) await aguardarPronto(id, token);

    // 2) container do carrossel
    const pai = await ig(`${igId}/media`, { media_type: "CAROUSEL", children: filhos.join(","), caption, access_token: token });
    await aguardarPronto(pai.id, token);

    // 3) publica
    const pub = await ig(`${igId}/media_publish`, { creation_id: pai.id, access_token: token });
    const info = await ig(pub.id, { fields: "permalink", access_token: token }, "GET");
    return { mediaId: pub.id as string, permalink: (info.permalink ?? null) as string | null };
  };

  // publica em cada conta escolhida; se uma falhar, as outras continuam
  const ok: { conta_id: string; username: string; media_id: string; permalink: string | null }[] = [];
  const erros: { conta_id: string; username: string; erro: string }[] = [];
  for (const conta of contas) {
    try {
      const r = await publicarNaConta(conta);
      ok.push({ conta_id: conta.id, username: conta.username, media_id: r.mediaId, permalink: r.permalink });
    } catch (e) {
      erros.push({ conta_id: conta.id, username: conta.username, erro: (e as Error).message });
    }
  }
  const msgErro = erros.length ? erros.map((x) => `@${x.username}: ${x.erro}`).join(" | ") : null;
  if (!ok.length) {
    await db.from("carrosseis").update({ erro_publicacao: msgErro }).eq("id", carrossel_id);
    throw new HttpError(502, msgErro ?? "Não foi possível publicar.");
  }
  const quando = agora();
  await db.from("carrosseis").update({
    status: "publicado", data_publicada: quando, instagram_media_id: ok[0].media_id, instagram_permalink: ok[0].permalink,
    erro_publicacao: msgErro ? "Falhou em: " + msgErro : null,
  }).eq("id", carrossel_id);
  return json({ media_id: ok[0].media_id, permalink: ok[0].permalink, data_publicada: quando, formato, publicados: ok, erros });
  } finally {
    await db.from("carrosseis").update({ publicando_em: null }).eq("id", carrossel_id);
  }
}));
