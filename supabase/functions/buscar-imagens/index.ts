// POST (logado) { contexto?, slides: [{ titulo, corpo }], termos?: string[], excluir?: string[], opcoes?: 1..4, traduzir?: boolean }
//   → { imagens: [{ url, credito, link, termo, alternativas?: [{ url, credito, link }] } | null] }
// termos  = busca escolhida (pula a IA de termos); traduzir = a busca veio digitada pelo corretor (em português) e vira busca em inglês
// excluir = URLs de fotos que ele já viu (pra "trocar foto"); opcoes = quantas fotos devolver para ele escolher (só com 1 slide)
// Busca FOTOS REAIS em alta resolução em bancos com licença livre pra uso comercial: Unsplash (principal) e Pexels (reserva).
// A IA (Claude Haiku, a mais barata) só escolhe as palavras de busca de cada slide.
// 28/10/2026 — fotos mais ligadas ao texto:
//   • a IA descreve uma CENA concreta que ilustra a mensagem do slide (relevância antes de "foto bonita");
//   • Fortaleza só entra quando o texto fala da cidade/bairro/praia (antes era forçada em metade dos slides);
//   • busca específica vai direto ao Unsplash/Pexels; o banco próprio (por categoria) só para busca genérica ou como reserva;
//   • escolhe entre os primeiros resultados (os mais relevantes), não em página/foto aleatória;
//   • memória de fotos já usadas menor (não empurra para resultados piores);
//   • busca digitada em português é traduzida para inglês (os bancos acertam muito mais).
// 15/12/2026: Claude pelo Amazon Bedrock, com reserva na API da Anthropic (ia.ts).
// 15/12/2026 — fotos de Fortaleza: acervo revisado à mão (categorias "fortaleza" = cidade e "fortaleza_praia" = praias do Ceará)
//   vem antes da busca ao vivo, que só aceita foto que cite Fortaleza/Ceará; corretor da região ganha foto local na capa
//   e em mais 1 slide de cidade/prédios/praia.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import { chamarClaude } from "./ia.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
function admin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
}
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
      return json({ error: e instanceof HttpError ? e.message : "Erro interno. Tente de novo em instantes." }, status);
    }
  };
}

const UNSPLASH = Deno.env.get("UNSPLASH_ACCESS_KEY");
const PEXELS = Deno.env.get("PEXELS_API_KEY");
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY");
const BUSCAS_POR_HORA = 60;
const MEMORIA_FOTOS = 150;      // fotos já usadas pelo corretor que não voltam (antes 400: empurrava para resultados piores)
const TOPO = 6;                 // sorteia só entre os N primeiros resultados (os mais relevantes)

type Slide = { titulo?: string; corpo?: string };
type Foto = { id: string; url: string; credito: string; link: string };

const ehFortaleza = (q: string) => /fortaleza|cear[aá]|iracema|meireles|mucuripe|aldeota|cumbuco|eus[eé]bio|aquiraz|porto das dunas/i.test(q);
const base = (u: string) => (u || "").split("?")[0];
const pareceEmPortugues = (t: string) => /[áàâãéêíóôõúç]/i.test(t) || /\b(de|da|do|das|dos|com|para|na|uma|casal|casa|chaves?|varanda|cozinha|quarto|sala|praia|apartamento|imovel|piscina|familia|pessoas?|mulher|homem|crian[cç]a|corretor|contrato|documentos?|mesa|janela|fachada|pr[eé]dio)\b/i.test(t);
const EH_PRAIA = /praia|beach|ocean|\bsea\b|\bmar\b|cumbuco|dunas|aquiraz|iracema/i;
const REGIAO_FORTALEZA = /fortaleza|caucaia|cumbuco|aquiraz|eus[eé]bio|porto das dunas|maracana[uú]|cidade alpha|alphaville cear[aá]/i;
const MAX_LOCAIS = 2;           // fotos locais por carrossel (capa + 1), pra não repetir a cidade em todo slide
const limpar = (s: string) => String(s || "").replace(/\*/g, "").replace(/\s+/g, " ").trim();

async function claude(prompt: string, maxTokens: number): Promise<string> {
  const r = await chamarClaude({ model: "claude-haiku-4-5", max_tokens: maxTokens, messages: [{ role: "user", content: prompt }] });
  const d = await r.json();
  return d?.content?.[0]?.text ?? "";
}
function arrayJson(txt: string): unknown[] | null {
  try { const a = JSON.parse(txt.slice(txt.indexOf("["), txt.lastIndexOf("]") + 1)); return Array.isArray(a) ? a : null; } catch { return null; }
}

// 1 busca em inglês por slide, descrevendo a CENA que ilustra a mensagem
async function termosDeBusca(contexto: string, slides: Slide[]): Promise<string[]> {
  const fallback = slides.map((s) => (`${contexto} ${limpar(s.titulo ?? "")}`.trim().slice(0, 80) || "real estate agent house keys"));
  if (!ANTHROPIC) return fallback;
  try {
    const lista = slides.map((s, i) => `${i + 1}. ${limpar(s.titulo ?? "")} — ${limpar(s.corpo ?? "").slice(0, 200)}`).join("\n");
    const txt = await claude(`Você escolhe a FOTO de fundo de cada slide de um carrossel de Instagram de um corretor de imóveis no Brasil.
Assunto do carrossel: ${contexto || "mercado imobiliário"}
Slides:
${lista}

Para CADA slide, escreva uma busca em INGLÊS (3 a 6 palavras) para banco de fotos (Unsplash/Pexels) que mostre uma CENA REAL e concreta que ilustre literalmente a mensagem daquele slide — quem lê o texto e vê a foto tem que entender a ligação na hora.
Pense: "que foto um fotógrafo faria para esta frase?". Descreva pessoas fazendo algo, objetos ou ambientes específicos.
Exemplos:
- "Precisa de 30% de entrada?" → "couple calculating budget kitchen table"
- "Cuidado com a vistoria" → "inspector checking wall crack flashlight"
- "Documentos para financiar" → "hands organizing documents folder desk"
- "Varanda gourmet que vira sala" → "gourmet balcony dining table friends"
- "Comenta QUERO" / chamada final → "smiling woman holding smartphone"
- "Imóvel vazio vende menos" → "empty apartment bare white walls"
Regras:
- Relevância vem antes de beleza. Nada de piscina, skyline ou mansão se o slide não falar disso.
- Só use Fortaleza/Ceará (ex.: "Fortaleza Beira Mar", "Praia de Iracema Fortaleza") se o slide ou o assunto falar da cidade, de um bairro ou de praia.
- Capa (slide 1): a cena mais forte e clara do assunto.
- Não repita a mesma busca em dois slides; sem texto, logotipos ou telas com escrita na foto.
Responda SÓ com um array JSON de strings, na mesma ordem dos slides.`, 500);
    const arr = arrayJson(txt);
    if (arr && arr.length === slides.length) return arr.map((q, i) => limpar(String(q || fallback[i])).slice(0, 80));
  } catch (e) { console.error("termos:", e); }
  return fallback;
}

// busca digitada pelo corretor (português) → busca de banco de fotos em inglês
async function traduzirBuscas(termos: string[]): Promise<string[]> {
  if (!ANTHROPIC) return termos;
  try {
    const txt = await claude(`Transforme cada pedido de foto (escrito por um corretor de imóveis brasileiro) em uma busca curta em INGLÊS (3 a 6 palavras) para Unsplash/Pexels, mantendo exatamente a cena pedida. Nomes de lugares do Brasil ficam como estão.
${termos.map((t, i) => `${i + 1}. ${t}`).join("\n")}
Responda SÓ com um array JSON de strings, na mesma ordem.`, 200);
    const arr = arrayJson(txt);
    if (arr && arr.length === termos.length) return arr.map((q, i) => limpar(String(q || termos[i])).slice(0, 80));
  } catch (e) { console.error("traduzir:", e); }
  return termos;
}

// ---- banco próprio de fotos (tabela banco_fotos, abastecida pelo abastecer-fotos): por categoria ----
const CATEGORIA_POR_PALAVRA: [RegExp, string][] = [
  [/fortaleza|cear[aá]|iracema|meireles|mucuripe|aldeota|cumbuco/i, "fortaleza"],
  [/kitchen|cozinha/i, "cozinha"],
  [/bedroom|quarto/i, "quarto"],
  [/bathroom|banheiro/i, "banheiro"],
  [/living|sofa|sala/i, "sala"],
  [/balcon|terrace|varanda/i, "varanda"],
  [/pool|piscina/i, "piscina"],
  [/beach|ocean|\bsea\b|praia|mar\b/i, "praia"],
  [/key|chave/i, "chaves"],
  [/contract|\bsign|document|paper|handshake|contrato|pen\b/i, "contrato"],
  [/calculat|coin|money|mortgage|piggy|financ|budget|bank|savings/i, "financas"],
  [/chart|graph|stock|growth|data|economy|gr[aá]fico/i, "graficos"],
  [/moving|boxes|unpack|mudan/i, "mudanca"],
  [/construct|crane|blueprint|architect|obra|building site/i, "obra"],
  [/phone|smartphone|social|instagram|celular/i, "celular"],
  [/agent|meeting|office|laptop|desk|broker|corretor/i, "trabalho"],
  [/gated|condomin|community|suburb/i, "condominio"],
  [/skyline|aerial|drone|city|cidade/i, "cidade"],
  [/tower|high.?rise|apartment building|residential building|pr[eé]dio/i, "predios"],
  [/facade|exterior|house|home|villa|casa/i, "fachada"],
  [/decor|interior|dining|design/i, "decoracao"],
];
function categoriaDe(q: string): string | null {
  for (const [re, cat] of CATEGORIA_POR_PALAVRA) if (re.test(q)) return cat;
  return null;
}
// busca genérica (1–2 palavras, ex.: "modern kitchen") pode sair do banco próprio; específica vai ao vivo
const ehGenerica = (q: string) => q.trim().split(/\s+/).length <= 2;

async function doBanco(db: SupabaseClient, uid: string, categoria: string | null, usados: Set<string>, qtd = 1): Promise<Foto[]> {
  if (!categoria) return [];
  const { data, error } = await db.rpc("banco_fotos_sortear", { p_categoria: categoria, p_corretor: uid, p_excluir: [...usados], p_qtd: Math.max(5, qtd + 2) });
  if (error) { console.error("banco_fotos:", error.message); return []; }
  const out: Foto[] = [];
  // deno-lint-ignore no-explicit-any
  for (const f of (data ?? []) as any[]) {
    if (out.length >= qtd) break;
    if (usados.has(f.id) || usados.has(base(f.url))) continue;
    usados.add(f.id);
    if (f.download_location && UNSPLASH) fetch(f.download_location, { headers: { Authorization: "Client-ID " + UNSPLASH } }).catch(() => {});
    out.push({ id: f.id, url: f.url, credito: f.credito, link: f.link });
  }
  return out;
}

// sorteia `qtd` fotos entre as primeiras `TOPO` (mantém a relevância e ainda varia)
function escolherDoTopo<T>(lista: T[], qtd: number): T[] {
  const topo = lista.slice(0, Math.max(TOPO, qtd)), out: T[] = [];
  while (topo.length && out.length < qtd) out.push(topo.splice(Math.floor(Math.random() * Math.min(topo.length, TOPO)), 1)[0]);
  return out;
}

// "fortaleza" também quer dizer forte: sem isto vinham fortes de Portugal e dos EUA
// deno-lint-ignore no-explicit-any
function citaFortaleza(p: any): boolean {
  // deno-lint-ignore no-explicit-any
  const t = [p.description, p.alt_description, p.slug, ...(p.tags ?? []).map((x: any) => x?.title)].filter(Boolean).join(" ");
  return /fortaleza|cear[aá](?![a-zà-ú])/i.test(t) && !/portugal|sagres|fortress|castle|\bfort\b/i.test(t);
}

// 16/12/2026 — limite do Unsplash (50 buscas/hora na chave atual): quando ele recusa (403/429) ou avisa que a cota zerou,
// paramos de chamá-lo por um tempo e usamos Pexels/banco próprio, em vez de insistir em cada slide.
const PAUSA_UNSPLASH_MS = 10 * 60_000;
let unsplashPausadoAte = 0;

async function buscarUnsplash(q: string, usados: Set<string>, qtd: number, pagina = 1): Promise<Foto[]> {
  const u = new URL("https://api.unsplash.com/search/photos");
  u.searchParams.set("page", String(pagina));
  u.searchParams.set("query", q);
  if (!ehFortaleza(q)) u.searchParams.set("orientation", "portrait");
  u.searchParams.set("content_filter", "high");
  u.searchParams.set("per_page", "20");
  const r = await fetch(u, { headers: { Authorization: `Client-ID ${UNSPLASH}`, "Accept-Version": "v1" } });
  const restam = r.headers.get("x-ratelimit-remaining");
  if (r.status === 403 || r.status === 429) {
    const jaPausado = Date.now() < unsplashPausadoAte;
    unsplashPausadoAte = Date.now() + PAUSA_UNSPLASH_MS;
    const motivo = (await r.text().catch(() => "")).slice(0, 120);
    if (!jaPausado) console.error(`unsplash erro ${r.status} (restam ${restam ?? "?"}): ${motivo} — pausado por 10 min, usando a reserva`);
    return [];
  }
  if (!r.ok) throw new Error("unsplash " + r.status);
  if (restam === "0") unsplashPausadoAte = Date.now() + PAUSA_UNSPLASH_MS;
  const d = await r.json();
  // deno-lint-ignore no-explicit-any
  const livres = (d.results ?? []).filter((p: any) => (!ehFortaleza(q) || citaFortaleza(p)) && !usados.has("u" + p.id) && !usados.has(base(p.urls.raw)) && p.width >= 1080);
  if (!livres.length) return pagina === 1 && (d.total_pages ?? 1) > 1 ? await buscarUnsplash(q, usados, qtd, 2) : [];
  // deno-lint-ignore no-explicit-any
  return escolherDoTopo(livres, qtd).map((foto: any) => {
    usados.add("u" + foto.id);
    fetch(foto.links.download_location, { headers: { Authorization: `Client-ID ${UNSPLASH}` } }).catch(() => {});
    return {
      id: "u" + foto.id,
      url: `${foto.urls.raw}&w=1080&h=1350&fit=crop&crop=entropy&q=85&fm=jpg`,
      credito: `Foto: ${foto.user?.name ?? "Unsplash"} / Unsplash`,
      link: `${foto.user?.links?.html ?? "https://unsplash.com"}?utm_source=vitrine&utm_medium=referral`,
    };
  });
}

async function buscarPexels(q: string, usados: Set<string>, qtd: number, pagina = 1): Promise<Foto[]> {
  const u = new URL("https://api.pexels.com/v1/search");
  u.searchParams.set("page", String(pagina));
  u.searchParams.set("query", q);
  if (!ehFortaleza(q)) u.searchParams.set("orientation", "portrait");
  u.searchParams.set("size", "large");
  u.searchParams.set("per_page", "20");
  const r = await fetch(u, { headers: { Authorization: PEXELS! } });
  if (!r.ok) throw new Error("pexels " + r.status);
  const d = await r.json();
  // deno-lint-ignore no-explicit-any
  const livres = (d.photos ?? []).filter((p: any) => (!ehFortaleza(q) || /fortaleza|cear[aá]/i.test(`${p.alt ?? ""} ${p.url ?? ""}`)) && !usados.has("p" + p.id) && !usados.has(base(p.src.original)) && p.width >= 1080);
  if (!livres.length) return pagina === 1 && d.next_page ? await buscarPexels(q, usados, qtd, 2) : [];
  // deno-lint-ignore no-explicit-any
  return escolherDoTopo(livres, qtd).map((foto: any) => {
    usados.add("p" + foto.id);
    return { id: "p" + foto.id, url: foto.src.large2x || foto.src.original, credito: `Foto: ${foto.photographer} / Pexels`, link: foto.url };
  });
}

// Unsplash primeiro (melhor relevância); Pexels completa ou substitui se o Unsplash falhar/limitar
async function buscarAoVivo(q: string, usados: Set<string>, qtd: number): Promise<Foto[]> {
  let out: Foto[] = [];
  if (UNSPLASH && Date.now() >= unsplashPausadoAte) { try { out = await buscarUnsplash(q, usados, qtd); } catch (e) { console.error("unsplash", q, String(e)); } }
  if (out.length < qtd && PEXELS) { try { out = out.concat(await buscarPexels(q, usados, qtd - out.length)); } catch (e) { console.error("pexels", q, String(e)); } }
  return out;
}

// acervo revisado de Fortaleza/Ceará. É pequeno, então as fotos giram (a usada há mais tempo volta primeiro) em vez de
// sumirem por 90 dias como no banco comum. `evitar` = fotos que ele já viu neste pedido.
async function doAcervoLocal(db: SupabaseClient, uid: string, cats: string[], usados: Set<string>, evitar: Set<string>, qtd: number): Promise<Foto[]> {
  const out: Foto[] = [];
  for (const cat of cats) {
    if (out.length >= qtd) break;
    const { data, error } = await db.from("banco_fotos").select("id, url, credito, link, download_location").eq("categoria", cat).eq("ativo", true).limit(300);
    if (error) { console.error("acervo local:", error.message); continue; }
    // deno-lint-ignore no-explicit-any
    const livres = ((data ?? []) as any[]).filter((f) => !evitar.has(f.id) && !evitar.has(base(f.url)));
    if (!livres.length) continue;
    const { data: hist } = await db.from("fotos_usadas").select("foto_id, created_at").eq("corretor_id", uid).in("foto_id", livres.map((f) => f.id));
    const ultimoUso = new Map<string, number>();
    for (const h of hist ?? []) ultimoUso.set(h.foto_id, Math.max(ultimoUso.get(h.foto_id) ?? 0, Date.parse(h.created_at)));
    const fila = livres.map((f) => ({ f, uso: ultimoUso.get(f.id) ?? 0, sorte: Math.random() })).sort((a, b) => a.uso - b.uso || a.sorte - b.sorte);
    for (const { f } of fila.slice(0, qtd - out.length)) {
      evitar.add(f.id); usados.add(f.id);
      if (f.download_location && UNSPLASH) fetch(f.download_location, { headers: { Authorization: "Client-ID " + UNSPLASH } }).catch(() => {});
      out.push({ id: f.id, url: f.url, credito: f.credito, link: f.link });
    }
  }
  return out;
}

// o corretor é da região? vale a cidade do perfil; sem ela, a dos imóveis cadastrados
async function corretorDaRegiao(db: SupabaseClient, uid: string): Promise<boolean> {
  const { data: perfil } = await db.from("profiles").select("cidade").eq("id", uid).maybeSingle();
  if (perfil?.cidade) return REGIAO_FORTALEZA.test(perfil.cidade);
  const { data: imoveis } = await db.from("propriedades").select("cidade").eq("corretor_id", uid).limit(30);
  const cidades = (imoveis ?? []).map((i: { cidade: string | null }) => i.cidade ?? "").filter(Boolean);
  return cidades.length > 0 && cidades.filter((c: string) => REGIAO_FORTALEZA.test(c)).length * 2 >= cidades.length;
}

async function fotosParaBusca(db: SupabaseClient, uid: string, q: string, usados: Set<string>, evitar: Set<string>, qtd: number): Promise<Foto[]> {
  const cat = categoriaDe(q);
  let fotos: Foto[] = [];
  if (ehFortaleza(q)) fotos = await doAcervoLocal(db, uid, EH_PRAIA.test(q) ? ["fortaleza_praia", "fortaleza"] : ["fortaleza", "fortaleza_praia"], usados, evitar, qtd);   // lugar daqui: acervo revisado primeiro
  if (fotos.length < qtd && ehGenerica(q)) fotos = fotos.concat(await doBanco(db, uid, cat, usados, qtd - fotos.length));   // genérica: banco próprio (rápido, sem API)
  if (fotos.length < qtd) fotos = fotos.concat(await buscarAoVivo(q, usados, qtd - fotos.length));   // específica: a cena pedida
  if (fotos.length < qtd) {                                                                    // amplia: tira o último detalhe da busca
    const menor = q.split(" ").slice(0, Math.max(2, q.split(" ").length - 2)).join(" ");
    if (menor !== q) fotos = fotos.concat(await buscarAoVivo(menor, usados, qtd - fotos.length));
  }
  if (fotos.length < qtd) fotos = fotos.concat(await doBanco(db, uid, cat, usados, qtd - fotos.length));   // reserva: banco próprio
  if (!fotos.length && ehFortaleza(q)) fotos = await buscarAoVivo("Fortaleza Brazil", usados, 1);
  if (!fotos.length) fotos = await doBanco(db, uid, cat === "fachada" ? "sala" : "fachada", usados, 1);    // último recurso
  return fotos;
}

Deno.serve(handle(async (req) => {
  const uid = await requireUser(req);
  const db = admin();
  const { data: plano } = await db.from("assinaturas").select("status").eq("corretor_id", uid).in("status", ["trial", "ativa"]).maybeSingle();
  if (!plano) throw new HttpError(402, "Você não tem um plano ativo.");
  const umaHora = new Date(Date.now() - 3_600_000).toISOString();
  const { count } = await db.from("buscas_imagens_log").select("id", { count: "exact", head: true }).eq("corretor_id", uid).gte("created_at", umaHora);
  if ((count ?? 0) >= BUSCAS_POR_HORA) throw new HttpError(429, "Muitas buscas de foto em pouco tempo. Espere um pouco e tente de novo.");
  await db.from("buscas_imagens_log").insert({ corretor_id: uid });
  if (!UNSPLASH && !PEXELS) throw new HttpError(500, "Chave do banco de fotos (UNSPLASH_ACCESS_KEY) não configurada no servidor.");
  const { contexto = "", slides, termos: termosDoCorretor, excluir = [], opcoes = 1, traduzir = false } = await req.json();
  if (!Array.isArray(slides) || !slides.length || slides.length > 10) throw new HttpError(400, "Envie de 1 a 10 slides.");
  const nOpcoes = slides.length === 1 ? Math.max(1, Math.min(4, Number(opcoes) || 1)) : 1;

  let termos: string[] = Array.isArray(termosDoCorretor) && termosDoCorretor.length === slides.length
    ? termosDoCorretor.map((t: unknown) => limpar(String(t)).slice(0, 80))
    : await termosDeBusca(String(contexto), slides);
  // busca digitada em português (pelo botão Buscar…, inclusive em versões antigas do app) vira busca em inglês
  if (Array.isArray(termosDoCorretor) && (traduzir || termos.some(pareceEmPortugues))) termos = await traduzirBuscas(termos);

  const usados = new Set<string>((Array.isArray(excluir) ? excluir : []).map((u: unknown) => base(String(u))));
  const evitar = new Set<string>(usados);   // só o que ele já viu neste pedido (o histórico entra em `usados`)
  const { data: jaUsadas } = await db.from("fotos_usadas").select("foto_id").eq("corretor_id", uid)
    .order("created_at", { ascending: false }).limit(MEMORIA_FOTOS);
  for (const r of jaUsadas ?? []) usados.add(r.foto_id);

  const imagens = [];
  const escolhidas: string[] = [];
  // foto local: só no carrossel inteiro (não em "trocar foto") e quando a busca não foi escolhida pelo corretor
  const local = slides.length > 1 && !Array.isArray(termosDoCorretor) && await corretorDaRegiao(db, uid);
  let locais = 0;
  for (const [i, q] of termos.entries()) {
    let fotos: Foto[] = [];
    const cat = categoriaDe(q);
    if (local && locais < MAX_LOCAIS && (i === 0 || ["cidade", "predios", "praia"].includes(cat ?? ""))) {
      fotos = await doAcervoLocal(db, uid, [cat === "praia" ? "fortaleza_praia" : "fortaleza"], usados, evitar, 1);
      if (fotos.length) locais++;
    }
    if (!fotos.length) fotos = await fotosParaBusca(db, uid, q, usados, evitar, nOpcoes);
    const foto = fotos[0];
    if (foto) escolhidas.push(foto.id);
    imagens.push(foto ? {
      url: foto.url, credito: foto.credito, link: foto.link, termo: q,
      ...(nOpcoes > 1 ? { alternativas: fotos.map((f) => ({ url: f.url, credito: f.credito, link: f.link })) } : {}),
    } : null);
  }
  if (escolhidas.length) {
    const { error: eu } = await db.from("fotos_usadas").insert(escolhidas.map((foto_id) => ({ corretor_id: uid, foto_id })));
    if (eu) console.error("fotos_usadas:", eu);
  }
  return json({ imagens });
}));
