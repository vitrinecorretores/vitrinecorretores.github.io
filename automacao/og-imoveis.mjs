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

async function baixar(u) {
  const r = await fetch(u);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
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
      await writeFile(orig, await baixar(capa));
      // corta no centro em 1200x630 e comprime (fica ~100–200 KB)
      await run("convert", [orig + "[0]", "-auto-orient", "-resize", "1200x630^", "-gravity", "center", "-extent", "1200x630", "-strip", "-quality", "78", "-sampling-factor", "4:2:0", "-interlace", "JPEG", path.join(DIR, `${p.id}.jpg`)]);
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
