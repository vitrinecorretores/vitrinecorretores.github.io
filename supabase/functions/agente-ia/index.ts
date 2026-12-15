// agente-ia — usada só pelo Agente de Marketing (GitHub Actions) para falar com a Claude
// usando a mesma chave do servidor (secret ANTHROPIC_API_KEY) que a Vitrine já usa.
// Só a conta dona da Vitrine (admin) pode chamar. Modelo e tamanho limitados.
// 27/10/2026: TRAVA DE NÚMEROS — todo número da resposta precisa existir no pedido (system + user).
//             Se a IA inventar, pede correção 1 vez; se insistir, devolve 422 e o agente não publica.
// 15/12/2026: Claude pelo Amazon Bedrock, com reserva na API da Anthropic (ia.ts).
import { createClient } from "npm:@supabase/supabase-js@2";
import { numerosInventados } from "./trava-numeros.ts";
import { chamarClaude } from "./ia.ts";

const ADMIN = "f13c2703-8848-485a-ae60-97e139a2b0a6";
// 04/12/2026: claude-sonnet-4-5 foi aposentado em 30/11/2026
const MODELOS = ["claude-sonnet-5-5", "claude-haiku-4-5"];
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const REGRA = "\n\nREGRA DE NÚMEROS (obrigatória): só escreva número (valor, percentual, quantidade, prazo, métrica) que esteja no pedido abaixo. Nunca invente estatística, dado de mercado ou métrica, nem como exemplo.";

// 15/12/2026: o Sonnet 5.5 pensa antes de responder e isso conta no max_tokens; sem folga o texto vinha cortado
const FOLGA_RACIOCINIO = 4000;

async function chamar(modelo: string, system: string, user: string, maxTokens: number) {
  const r = await chamarClaude(
    { model: modelo, max_tokens: maxTokens + (modelo === "claude-sonnet-5-5" ? FOLGA_RACIOCINIO : 0), system: [{ type: "text", text: system + REGRA, cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content: user }] },
    { signal: AbortSignal.timeout(120000) },
  );
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j, text: (Array.isArray((j as any).content)?(j as any).content:[]).filter((b:any)=>b?.type==="text").map((b:any)=>b.text??"").join("") };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await db.auth.getUser(token);
  if (error || data.user?.id !== ADMIN) return json({ error: "Não autorizado." }, 403);

  const { system, user, max_tokens, model } = await req.json().catch(() => ({}));
  if (typeof system !== "string" || typeof user !== "string" || system.length > 20000 || user.length > 40000) return json({ error: "Pedido inválido." }, 400);
  const modelo = MODELOS.includes(model) ? model : MODELOS[0];
  const maxT = Math.min(Math.max(+max_tokens || 2000, 200), 4000);

  let r = await chamar(modelo, system, user, maxT);
  if (!r.ok) { console.error("agente-ia:", r.status, JSON.stringify(r.j).slice(0, 300)); return json({ error: `IA ${r.status}` }, r.status === 429 || r.status >= 500 ? 503 : 502); }

  const entrada = system + "\n" + user;
  let achados = numerosInventados(r.text, entrada);
  if (achados.length) {
    const lista = [...new Set(achados.map((a) => a.trecho))].join(", ");
    console.warn("agente-ia: números inventados, pedindo correção:", lista);
    const r2 = await chamar(modelo, system, user + `\n\nATENÇÃO: numa versão anterior você inventou estes números que NÃO estão no pedido: ${lista}. Refaça sem nenhum número que não esteja no pedido. Mesmo formato.`, maxT);
    if (r2.ok) { r = r2; achados = numerosInventados(r.text, entrada); }
  }
  if (achados.length) {
    return json({ error: "A resposta tinha números que não vieram dos dados; nada foi publicado.", numeros: achados.map((a) => a.trecho).slice(0, 10) }, 422);
  }
  return json({ text: r.text });
});
