// Ponte do Claude (15/12/2026): usa o Amazon Bedrock (pago com os créditos do AWS Activate) quando o secret
// BEDROCK_API_KEY existe; sem ele — ou se o Bedrock falhar — usa a API da Anthropic exatamente como antes.
// Interruptor: cadastrar BEDROCK_API_KEY no Supabase liga; apagar desliga. Nada mais muda nas funções.
// Corpo do pedido = o mesmo da API da Anthropic (/v1/messages). A resposta do Bedrock tem o mesmo formato.
const BEDROCK_KEY = (Deno.env.get("BEDROCK_API_KEY") || "").trim();
const BEDROCK_REGION = (Deno.env.get("BEDROCK_REGION") || "sa-east-1").trim();
// perfis "global" do Bedrock (conferidos no console em 15/12/2026, região sa-east-1)
const NO_BEDROCK: Record<string, string> = {
  "claude-sonnet-5-5": "global.anthropic.claude-sonnet-5-5",
  "claude-haiku-4-5": "global.anthropic.claude-haiku-4-5-20251001-v1:0",
};

// deno-lint-ignore no-explicit-any
export async function chamarClaude(corpo: any, opts: { signal?: AbortSignal } = {}): Promise<Response> {
  const id = NO_BEDROCK[corpo?.model];
  // ferramentas do servidor (ex.: busca na web) só existem na API da Anthropic
  if (BEDROCK_KEY && id && !corpo.tools) {
    try {
      const { model: _m, ...resto } = corpo;
      const r = await fetch(`https://bedrock-runtime.${BEDROCK_REGION}.amazonaws.com/model/${encodeURIComponent(id)}/invoke`, {
        method: "POST",
        signal: opts.signal,
        headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${BEDROCK_KEY}` },
        body: JSON.stringify({ anthropic_version: "bedrock-2023-05-31", ...resto }),
      });
      if (r.ok) { console.log("ia: bedrock", id); return r; }
      console.error("ia: bedrock recusou", r.status, (await r.text().catch(() => "")).slice(0, 300), "— usando a API da Anthropic");
    } catch (e) {
      if (opts.signal?.aborted) throw e;   // o tempo do chamador acabou: não tenta de novo
      console.error("ia: bedrock falhou", String(e).slice(0, 200), "— usando a API da Anthropic");
    }
  }
  return fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal: opts.signal,
    headers: { "content-type": "application/json", "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(corpo),
  });
}
