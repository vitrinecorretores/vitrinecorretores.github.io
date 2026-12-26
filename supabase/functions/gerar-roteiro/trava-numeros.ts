// trava-numeros.ts — bloqueia número inventado pela IA (Vitrine, 27/10/2026).
// Regra: todo número que a IA escrever precisa existir nos dados que ela recebeu (entrada).
// Exceções: inteiros de 0 a 10 sem unidade (estrutura: "3 erros", "ERRO #2") e o ano atual/seguinte.
// Também bloqueia frases de estatística sem fonte: "X em cada Y", "a maioria dos", "metade dos".

export type Achado = { trecho: string; valor: number };

const RE_NUM = /(R\$\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?\s*(%|por\s*cento|mil\b|milh(?:ão|ao|ões|oes)\b|bilh(?:ão|ao|ões|oes)\b|k\b|m²|m2\b|metros?)?/gi;
const RE_ESTAT = /\b\d+\s+(?:em|a)\s+cada\s+\d+\b|\b(?:a\s+maioria|metade|grande\s+parte|maior\s+parte)\s+d[oa]s?\b/gi;

function valorDe(m: RegExpMatchArray): number {
  const inteiro = m[2].replace(/\./g, "");
  let v = parseFloat(inteiro + (m[3] ? "." + m[3] : ""));
  const u = (m[4] || "").toLowerCase();
  if (u.startsWith("milh")) v *= 1_000_000;
  else if (u.startsWith("mil")) v *= 1000;
  else if (u.startsWith("bilh")) v *= 1_000_000_000;
  else if (u === "k") v *= 1000;
  return v;
}

export function numerosDe(texto: string) {
  const out: { valor: number; trecho: string; unidade: string; moeda: boolean }[] = [];
  for (const m of String(texto || "").matchAll(RE_NUM)) {
    const v = valorDe(m);
    if (isFinite(v)) out.push({ valor: v, trecho: m[0].trim(), unidade: (m[4] || "").toLowerCase(), moeda: !!m[1] });
  }
  return out;
}

export function numerosInventados(saida: string, entrada: string, opts: { bloquearEstatistica?: boolean } = {}): Achado[] {
  const permitidos = numerosDe(entrada).map((n) => n.valor);
  const ano = new Date().getFullYear();
  const achados: Achado[] = [];
  for (const n of numerosDe(saida)) {
    const semUnidade = !n.unidade && !n.moeda;
    if (semUnidade && Number.isInteger(n.valor) && n.valor >= 0 && n.valor <= 10) continue;   // estrutura
    if (semUnidade && (n.valor === ano || n.valor === ano + 1)) continue;                     // ano atual
    const ok = permitidos.some((p) => Math.abs(p - n.valor) <= Math.max(0.005 * Math.abs(p), 0.01));
    if (!ok) achados.push({ trecho: n.trecho, valor: n.valor });
  }
  if (opts.bloquearEstatistica !== false) {
    const ent = String(entrada || "").toLowerCase();
    for (const m of String(saida || "").matchAll(RE_ESTAT)) {
      if (!ent.includes(m[0].toLowerCase())) achados.push({ trecho: m[0], valor: NaN });
    }
  }
  return achados;
}

/** Remove do texto as frases que contêm algum dos trechos inventados. */
export function tirarFrases(texto: string, achados: Achado[]): string {
  if (!achados.length) return texto;
  const frases = String(texto || "").split(/(?<=[.!?…])\s+|\n+/);
  return frases.filter((f) => !achados.some((a) => f.toLowerCase().includes(a.trecho.toLowerCase()))).join(" ").trim();
}
