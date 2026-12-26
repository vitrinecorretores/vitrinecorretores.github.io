// Gera uma página curta por imóvel em /i/<id>.html com a prévia do link (foto de capa + título + descrição).
// WhatsApp, Instagram e Facebook não rodam JavaScript ao montar a prévia: eles leem só as tags og:* do HTML.
// Como o site é estático (GitHub Pages), cada imóvel ganha um HTML próprio com essas tags, e a pessoa que
// abre o link é levada na hora para imovel.html?id=<id>.
// A capa vira /i/<id>.jpg em 1200x630 (leve, o WhatsApp só mostra a miniatura com imagem pequena).
// Roda pelo workflow .github/workflows/og-imoveis.yml; só regrava o que mudou.
import { readFile, writeFile, mkdir, readdir, unlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";

const run = promisify(execFile);
const SUPABASE_URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SITE = "https://vitrinecorretores.com.br";
const DIR = path.resolve(process.cwd(), "..", "i");
if (!SUPABASE_URL || !KEY) { console.error("faltam SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY"); process.exit(1); }

const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const brl = (n) => Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const plural = (n, um, varios) => `${n} ${Number(n) === 1 ? um : varios}`;
const TIPOS = { apartamento: "Apartamento", casa: "Casa", terreno: "Terreno" };

// corta no fim de uma palavra, sem passar do limite (a prévia do WhatsApp mostra ~2 linhas)
function curto(t, max) {
  t = String(t || "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const c = t.slice(0, max - 1);
  return c.slice(0, Math.max(c.lastIndexOf(" "), max * 0.6)).replace(/[\s,.;:–-]+$/, "") + "…";
}

function textos(p) {
  const tipo = TIPOS[p.tipo] || "Imóvel";
  const aluguel = p.finalidade === "aluguel";
  const titulo = curto(p.titulo || `${tipo} ${aluguel ? "para alugar" : "à venda"}`, 90);
  const precoTxt = p.preco ? brl(p.preco) + (aluguel ? "/mês" : "") : "";
  const onde = [p.bairro, (p.cidade || "").split("·")[0].trim()].filter(Boolean).join(", ");
  const specs = [];
  if (p.area_m2) specs.push(`${Number(p.area_m2).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} m²`);
  if (p.tipo !== "terreno") {
    if (p.quartos) specs.push(plural(p.quartos, "quarto", "quartos"));
    if (p.suites) specs.push(plural(p.suites, "suíte", "suítes"));
    if (p.vagas) specs.push(plural(p.vagas, "vaga", "vagas"));
  }
  const cabeca = [precoTxt, specs.join(" · "), onde].filter(Boolean).join(" · ");
  const corpo = p.descricao || (Array.isArray(p.diferenciais) && p.diferenciais.length ? "Destaques: " + p.diferenciais.join(", ") + "." : "Veja as fotos e fale com o corretor pelo WhatsApp.");
  return { titulo, descricao: curto(cabeca ? `${cabeca}. ${corpo}` : corpo, 200) };
}

function capaDe(p) {
  const f = (Array.isArray(p.fotos) ? p.fotos : []).map((x) => (typeof x === "string" ? x : x && x.url) || "").find((u) => /^https:\/\//.test(u));
  return f || "";
}

function html(p, t, temCapa) {
  const url = `${SITE}/i/${p.id}`;
  const destino = `/imovel.html?id=${encodeURIComponent(p.id)}`;
  const img = temCapa ? `${SITE}/i/${p.id}.jpg` : `${SITE}/og-vitrine.png`;
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.titulo)}</title>
<meta name="description" content="${esc(t.descricao)}">
<meta name="robots" content="noindex">
<meta property="og:type" content="website">
<meta property="og:locale" content="pt_BR">
<meta property="og:site_name" content="Vitrine">
<meta property="og:url" content="${esc(url)}">
<meta property="og:title" content="${esc(t.titulo)}">
<meta property="og:description" content="${esc(t.descricao)}">
<meta property="og:image" content="${esc(img)}">
<meta property="og:image:secure_url" content="${esc(img)}">
<meta property="og:image:type" content="${temCapa ? "image/jpeg" : "image/png"}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(t.titulo)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(t.titulo)}">
<meta name="twitter:description" content="${esc(t.descricao)}">
<meta name="twitter:image" content="${esc(img)}">
<link rel="canonical" href="${esc(url)}">
<meta http-equiv="refresh" content="0; url=${esc(destino)}">
<script>location.replace(${JSON.stringify(destino)} + location.hash);</script>
</head>
<body style="font-family:system-ui,sans-serif;text-align:center;padding:80px 16px;">
<p><a href="${esc(destino)}">Ver o imóvel: ${esc(t.titulo)}</a></p>
</body>
</html>
`;
}

// 26/12/2026 (segurança): a foto vem do cadastro do corretor, então não é confiável. Só baixa dos lugares onde a Vitrine
// guarda fotos, com limite de tamanho, e confere pelos bytes se é mesmo JPEG, PNG ou WEBP antes de abrir no ImageMagick.
const ORIGENS = [`${SUPABASE_URL}/storage/v1/object/public/slides-render/`, "https://d3gdl4asfg89zh.cloudfront.net/", "https://vitrine-fotos-938415825188.s3.us-east-1.amazonaws.com/fotos/"];
const MAX_BYTES = 30 * 1024 * 1024;
function formatoDe(b) {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  return null;
}
async function baixar(u) {
  if (!ORIGENS.some((o) => u.startsWith(o)) || u.includes("..")) throw new Error("endereço de foto não permitido");
  const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (Number(r.headers.get("content-length") || 0) > MAX_BYTES) throw new Error("foto grande demais");
  const b = Buffer.from(await r.arrayBuffer());
  if (b.length > MAX_BYTES) throw new Error("foto grande demais");
  const formato = formatoDe(b);
  if (!formato) throw new Error("o arquivo não é uma foto");
  return { b, formato };
}

const res = await fetch(`${SUPABASE_URL}/rest/v1/propriedades?select=id,titulo,tipo,finalidade,preco,bairro,cidade,area_m2,quartos,suites,vagas,descricao,diferenciais,fotos&limit=10000`,
  { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
if (!res.ok) { console.error("Supabase:", res.status, await res.text()); process.exit(1); }
const imoveis = await res.json();
await mkdir(DIR, { recursive: true });

// controle do que já foi gerado (hash dos dados + da capa) para não refazer tudo a cada rodada
const ESTADO = path.join(DIR, "estado.json");
let estado = {};
try { estado = JSON.parse(await readFile(ESTADO, "utf8")); } catch { /* primeira vez */ }
const novoEstado = {};
let feitos = 0, falhas = 0;

for (const p of imoveis) {
  const t = textos(p);
  const capa = capaDe(p);
  const assinatura = createHash("sha1").update(JSON.stringify([t, capa, 1])).digest("hex");
  if (estado[p.id] === assinatura) { novoEstado[p.id] = assinatura; continue; }
  let temCapa = false;
  if (capa) {
    try {
      const orig = path.join(DIR, `${p.id}.orig`);
      const { b, formato } = await baixar(capa);
      await writeFile(orig, b);
      // corta no centro em 1200x630 e comprime (fica ~100–200 KB)
      await run("convert", [`${formato}:${orig}[0]`, "-auto-orient", "-resize", "1200x630^", "-gravity", "center", "-extent", "1200x630", "-strip", "-quality", "78", "-sampling-factor", "4:2:0", "-interlace", "JPEG", path.join(DIR, `${p.id}.jpg`)], { env: { PATH: process.env.PATH }, timeout: 60000 });   // sem as chaves do banco no ambiente
      await unlink(orig);
      temCapa = true;
    } catch (e) { console.warn(`capa de ${p.id} falhou: ${e.message}`); falhas++; }
  }
  if (!temCapa) { try { await unlink(path.join(DIR, `${p.id}.jpg`)); } catch { /* não tinha */ } }
  await writeFile(path.join(DIR, `${p.id}.html`), html(p, t, temCapa));
  novoEstado[p.id] = temCapa || !capa ? assinatura : "refazer";
  feitos++;
}

// imóvel excluído: some a página dele
const vivos = new Set(imoveis.map((p) => p.id));
let removidos = 0;
for (const arq of await readdir(DIR)) {
  const m = arq.match(/^([0-9a-f-]{36})\.(html|jpg)$/);
  if (m && !vivos.has(m[1])) { await unlink(path.join(DIR, arq)); removidos++; }
}
await writeFile(ESTADO, JSON.stringify(novoEstado, null, 0) + "\n");
console.log(`imóveis: ${imoveis.length} · gerados/atualizados: ${feitos} · removidos: ${removidos} · capas com falha: ${falhas}`);
