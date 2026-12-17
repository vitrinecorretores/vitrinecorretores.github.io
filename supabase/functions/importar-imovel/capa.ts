// Capa e ordem das fotos importadas (16/12/2026): o Amazon Nova 2 Lite olha as fotos e escolhe a capa.
// Só muda a ORDEM da lista (a 1ª é a capa no app); nunca altera as fotos. Qualquer erro = ordem original.
// Desligar: secret NOVA_CAPA=off no Supabase.
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { chamarNova, novaLigado, NOVA_ID } from "./nova.ts";

const MAX_ANALISE = 10;          // fotos olhadas pela IA (as demais ficam no fim, na ordem do anúncio)
const MAX_BYTES_FOTO = 3_500_000;
const MAX_BYTES_TOTAL = 15_000_000;
// ordem de "visita": depois da capa, de fora pra dentro
const ORDEM = ["fachada", "vista", "varanda", "sala", "cozinha", "quarto", "banheiro", "lazer", "externa", "outro", "planta"];

const SISTEMA = `Você organiza as fotos de um anúncio de imóvel para um post de Instagram.
As fotos vêm numeradas ("Foto 1:", "Foto 2:"...). Para cada uma, diga o cômodo, usando só um destes tipos:
fachada, vista, varanda, sala, cozinha, quarto, banheiro, lazer, externa, planta, outro.
Escolha a melhor CAPA: a foto mais bonita e que mais vende o imóvel (fachada bonita, vista, sala ampla, varanda ou área de lazer).
Nunca escolha como capa banheiro, planta baixa, foto escura, torta, borrada ou com texto/logo grande.
Responda APENAS com JSON, sem markdown: {"capa": número, "fotos": [{"n": número, "tipo": "sala"}]}`;

export async function ordenarFotos(fotos: string[]): Promise<string[]> {
  if (fotos.length < 2 || !novaLigado("NOVA_CAPA")) return fotos;
  const t0 = Date.now();
  try {
    const sinal = AbortSignal.timeout(25000);
    const baixadas = await Promise.all(fotos.slice(0, MAX_ANALISE).map(async (u) => {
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
    const analisadas = new Set<number>();
    let total = 0;
    baixadas.forEach((x, i) => {
      if (!x || total + x.b.length > MAX_BYTES_TOTAL) return;
      total += x.b.length;
      analisadas.add(i + 1);
      content.push({ text: `Foto ${i + 1}:` }, { image: { format: x.fmt, source: { bytes: encodeBase64(x.b) } } });
    });
    if (analisadas.size < 2) return fotos;
    content.push({ text: "Classifique as fotos e escolha a capa." });

    const { texto, usage } = await chamarNova(SISTEMA, content, { maxTokens: 600, temperature: 0, signal: sinal });
    const m = texto.match(/\{[\s\S]*\}/);
    // deno-lint-ignore no-explicit-any
    const j: any = JSON.parse(m ? m[0] : texto);
    const tipos = new Map<number, string>();
    // deno-lint-ignore no-explicit-any
    for (const f of Array.isArray(j?.fotos) ? j.fotos : []) {
      const n = Number(f?.n);
      if (analisadas.has(n)) tipos.set(n, ORDEM.includes(String(f?.tipo)) ? String(f.tipo) : "outro");
    }
    let capa = Number(j?.capa);
    if (!analisadas.has(capa) || ["banheiro", "planta"].includes(tipos.get(capa) ?? "")) capa = 0;

    const pos = (n: number) => { const k = ORDEM.indexOf(tipos.get(n) ?? "outro"); return k < 0 ? ORDEM.length : k; };
    const vistas = [...analisadas].filter((n) => n !== capa).sort((a, b) => pos(a) - pos(b) || a - b);
    const ordem = [...(capa ? [capa] : []), ...vistas];
    const usados = new Set(ordem);
    const resto = fotos.map((_, i) => i + 1).filter((n) => !usados.has(n));
    const nova = [...ordem, ...resto].map((n) => fotos[n - 1]);
    console.log("nova capa", NOVA_ID, "capa", capa, "fotos", analisadas.size, Date.now() - t0, "ms", JSON.stringify(usage));
    return nova.length === fotos.length ? nova : fotos;
  } catch (e) {
    console.error("nova capa falhou, ordem original:", String(e).slice(0, 300), Date.now() - t0, "ms");
    return fotos;
  }
}
