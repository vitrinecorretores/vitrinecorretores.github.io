// Amazon Nova 2 Lite pelo Amazon Bedrock (16/12/2026), pago com os créditos do AWS Activate.
// Usa a mesma chave BEDROCK_API_KEY do Claude. Região us-east-1: o modelo não existe em sa-east-1.
// Interruptor por função: secret NOVA_CAPA=off ou NOVA_SUGESTOES=off desliga e volta ao jeito antigo.
const KEY = (Deno.env.get("BEDROCK_API_KEY") || "").trim();
const REGIAO = (Deno.env.get("NOVA_REGION") || "us-east-1").trim();
export const NOVA_ID = "global.amazon.nova-2-lite-v1:0";

export function novaLigado(interruptor: string): boolean {
  return !!KEY && (Deno.env.get(interruptor) || "on").trim().toLowerCase() !== "off";
}

// content = blocos do Converse: { text } ou { image: { format, source: { bytes: base64 } } }
// deno-lint-ignore no-explicit-any
export async function chamarNova(system: string, content: any[], opts: { maxTokens: number; temperature?: number; signal?: AbortSignal }): Promise<{ texto: string; usage: unknown }> {
  const r = await fetch(`https://bedrock-runtime.${REGIAO}.amazonaws.com/model/${encodeURIComponent(NOVA_ID)}/converse`, {
    method: "POST",
    signal: opts.signal,
    headers: { "content-type": "application/json", accept: "application/json", authorization: `Bearer ${KEY}` },
    body: JSON.stringify({
      system: [{ text: system }],
      messages: [{ role: "user", content }],
      inferenceConfig: { maxTokens: opts.maxTokens, temperature: opts.temperature ?? 0.7 },
    }),
  });
  if (!r.ok) throw new Error(`nova ${r.status} ${(await r.text().catch(() => "")).slice(0, 300)}`);
  // deno-lint-ignore no-explicit-any
  const j: any = await r.json();
  // deno-lint-ignore no-explicit-any
  const texto = (j?.output?.message?.content ?? []).map((b: any) => b?.text ?? "").join("");
  return { texto, usage: j?.usage };
}
