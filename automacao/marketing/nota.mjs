// Regras que os dois agentes (carrossel e Reels) usam para aprender e para montar a legenda. Sem banco nem rede: dá para testar sozinho.
// 02/01/2027: a nota antiga dividia pelo alcance, então 1 curtida em 3 pessoas valia mais que 1 envio em 46, e somava
// os posts do @evandrorebelocorretor. Agora o envio pesa mais, alcance muito baixo não conta e cada conta aprende só com ela.
export const ALCANCE_MINIMO = 10;   // abaixo disso o número não diz nada sobre o post
const PRUDENCIA = 50;               // "pessoas imaginárias": segura a nota de quem teve pouquíssimo alcance

export const temAmostra = (m) => !!m && ((m.alcance || 0) >= ALCANCE_MINIMO || (m.compartilhamentos || 0) + (m.salvamentos || 0) > 0);

export function pontos(m) {
  if (!m) return 0;
  const eng = (m.compartilhamentos || 0) * 10 + (m.salvamentos || 0) * 6 + (m.comentarios || 0) * 4 + (m.curtidas || 0);
  const alcance = Math.max(0, m.alcance || 0);
  return (eng / (alcance + PRUDENCIA)) * 100 + 5 * Math.log10(alcance + 1);
}

// o Instagram aceita no máximo 5 hashtags por post: ficam as primeiras
export function limitarHashtags(texto, max = 5) {
  let n = 0;
  return String(texto || "").replace(/(^|\s)(#[\p{L}\p{N}_]+)/gu, (tudo, antes) => (++n <= max ? tudo : antes === "\n" ? "\n" : ""))
    .replace(/[^\S\n]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}
