// Diferenciais vistos nas fotos (17/12/2026): o Amazon Nova 2 Lite olha as primeiras fotos e sugere itens
// que aparecem claramente (piscina, churrasqueira, quadra...). Eles entram DEPOIS dos diferenciais do texto do
// anúncio, sem repetir, no campo que o corretor confere e edita. Qualquer erro = só os do texto (jeito antigo).
// Desligar: secret NOVA_DIFERENCIAIS=off no Supabase.
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { chamarNova, novaLigado, NOVA_ID } from "./nova.ts";

const MAX_FOTOS = 6;
const MAX_BYTES_FOTO = 3_500_000;
const MAX_TOTAL = 10;

const SISTEMA = `Você olha as fotos de um anúncio de imóvel e lista os diferenciais que aparecem CLARAMENTE nelas.
As fotos vêm numeradas ("Foto 1:", "Foto 2:"...).
Liste só o que dá para ver com certeza numa foto (ex.: piscina, churrasqueira, academia, playground, quadra, varanda gourmet, salão de festas, armários planejados).
Cada item com 1 a 4 palavras, em português, sem adjetivos, sem marcas, sem localização, sem preço e sem metragem. Não deduza nada que não aparece (ex.: elevador pela fachada). No máximo 8 itens.
Responda APENAS com JSON, sem markdown: {"diferenciais":[{"item":"piscina","foto":1}]}`;

// palavras que não viram diferencial: chute pela fachada, localização ou enfeite
const BARRADAS = new Set([
  "elevador", "elevadores", "localizacao", "proximo", "proxima", "perto", "bairro", "preco", "m2", "metros",
  "luxo", "luxuoso", "luxuosa", "lindo", "linda", "bonito", "bonita", "incrivel", "espetacular", "maravilhoso",
  "maravilhosa", "paradisiaco", "paradisiaca", "exclusivo", "exclusiva", "sofisticado", "sofisticada",
  "aconchegante", "moderno", "moderna", "amplo", "ampla", "novo", "nova", "imperdivel", "perfeito", "perfeita",
]);

export function norm(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

export function itemValido(s: unknown): string | null {
  if (typeof s !== "string") return null;
  const t = s.replace(/\s+/g, " ").trim().replace(/[.;:,]+$/, "");
  if (t.length < 3 || t.length > 40 || !/^[\p{L} \-]+$/u.test(t)) return null;
  const palavras = norm(t).split(/[ \-]+/).filter(Boolean);
  if (palavras.length > 4 || palavras.some((p) => BARRADAS.has(p))) return null;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Junta os do texto (primeiro, intocados) com os das fotos, sem repetir ("Piscina" x "piscina adulto"). */
export function juntarDiferenciais(doTexto: unknown[], dasFotos: string[]): string[] {
  const saida = (Array.isArray(doTexto) ? doTexto : []).filter((x): x is string => typeof x === "string" && !!x.trim());
  const chaves = saida.map(norm);
  for (const it of dasFotos) {
    if (saida.length >= MAX_TOTAL) break;
    const k = norm(it);
    const nucleo = k.split(" ")[0];   // "piscina adulto" x "piscina com deck": mesmo item
    if (chaves.some((c) => c === k || c.includes(k) || k.includes(c) || c.split(" ").includes(nucleo))) continue;
    saida.push(it);
    chaves.push(k);
  }
  return saida;
}

export async function sugerirDiferenciais(fotos: string[]): Promise<string[]> {
  if (!fotos.length || !novaLigado("NOVA_DIFERENCIAIS")) return [];
  const t0 = Date.now();
  try {
    const sinal = AbortSignal.timeout(20000);
    const baixadas = await Promise.all(fotos.slice(0, MAX_FOTOS).map(async (u) => {
      try {
        const r = await fetch(u, { signal: sinal });
        if (!r.ok) { await r.body?.cancel(); return null; }
        const ct = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const fmt = ct === "image/png" ? "png" : ct === "image/webp" ? "webp" : ct === "image/jpeg" ? "jpeg" : null;
        const b = new Uint8Array(await r.arrayBuffer());
        if (!fmt || b.length > MAX_BYTES_FOTO) return null;
        return { fmt, b };
      } catch { return null; }
    }));
    // deno-lint-ignore no-explicit-any
    const content: any[] = [];
    baixadas.forEach((x, i) => {
      if (!x) return;
      content.push({ text: `Foto ${i + 1}:` }, { image: { format: x.fmt, source: { bytes: encodeBase64(x.b) } } });
    });
    if (!content.length) return [];
    content.push({ text: "Liste os diferenciais que aparecem nas fotos." });

    const { texto, usage } = await chamarNova(SISTEMA, content, { maxTokens: 500, temperature: 0.2, signal: sinal });
    const m = texto.match(/\{[\s\S]*\}/);
    // deno-lint-ignore no-explicit-any
    const j: any = JSON.parse(m ? m[0] : texto);
    const itens: string[] = [];
    for (const d of Array.isArray(j?.diferenciais) ? j.diferenciais : []) {
      const v = itemValido(typeof d === "string" ? d : d?.item);
      if (v && !itens.some((x) => norm(x) === norm(v))) itens.push(v);
    }
    console.log("ia: nova diferenciais", NOVA_ID, itens.length, "itens", Date.now() - t0, "ms", JSON.stringify(usage));
    return itens.slice(0, 8);
  } catch (e) {
    console.error("diferenciais: nova falhou, só os do texto:", String(e).slice(0, 300), Date.now() - t0, "ms");
    return [];
  }
}
