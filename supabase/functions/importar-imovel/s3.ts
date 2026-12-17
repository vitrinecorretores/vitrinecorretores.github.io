// Fotos de imóveis no Amazon S3 (17/12/2026), pagas com os créditos da AWS.
// Bucket privado vitrine-fotos-938415825188 (us-east-1); só o CloudFront lê e serve em
// https://d3gdl4asfg89zh.cloudfront.net/fotos/... . Sem as chaves AWS, ou com o secret FOTOS_S3=off,
// tudo continua no Supabase Storage exatamente como antes. As fotos antigas não mudam de lugar.
import { AwsClient } from "npm:aws4fetch@1.0.20";

// usa a mesma chave do usuário IAM vitrine-polly (que também pode gravar em fotos/ neste bucket)
const ID = (Deno.env.get("AWS_ACCESS_KEY_ID") || Deno.env.get("AWS_POLLY_ACCESS_KEY_ID") || "").trim();
const SEGREDO = (Deno.env.get("AWS_SECRET_ACCESS_KEY") || Deno.env.get("AWS_POLLY_SECRET_ACCESS_KEY") || "").trim();
const REGIAO = "us-east-1";
export const S3_BUCKET = (Deno.env.get("FOTOS_S3_BUCKET") || "vitrine-fotos-938415825188").trim();
export const S3_CDN = (Deno.env.get("FOTOS_S3_CDN") || "https://d3gdl4asfg89zh.cloudfront.net").trim().replace(/\/+$/, "");

export function s3Ligado(): boolean {
  return !!ID && !!SEGREDO && (Deno.env.get("FOTOS_S3") || "on").trim().toLowerCase() !== "off";
}

let cliente: AwsClient | null = null;
function aws(): AwsClient {
  return cliente ??= new AwsClient({ accessKeyId: ID, secretAccessKey: SEGREDO, region: REGIAO, service: "s3" });
}
function urlObjeto(key: string): string {
  return `https://${S3_BUCKET}.s3.${REGIAO}.amazonaws.com/${key.split("/").map(encodeURIComponent).join("/")}`;
}
export function urlPublicaS3(key: string): string {
  return `${S3_CDN}/${key}`;
}

/** Grava direto (funções do servidor). Devolve o endereço público pelo CloudFront. */
export async function enviarS3(key: string, bytes: Uint8Array, contentType: string): Promise<string> {
  const r = await aws().fetch(urlObjeto(key), {
    method: "PUT",
    body: bytes,
    headers: { "content-type": contentType, "cache-control": "public, max-age=31536000, immutable" },
  });
  if (!r.ok) throw new Error(`s3 ${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`);
  return urlPublicaS3(key);
}

/** Endereço assinado para o navegador enviar UMA foto por PUT, válido por poucos minutos. */
export async function urlDeEnvioS3(key: string, contentType: string, segundos = 600): Promise<string> {
  const u = new URL(urlObjeto(key));
  u.searchParams.set("X-Amz-Expires", String(segundos));
  const assinado = await aws().sign(u.toString(), { method: "PUT", headers: { "content-type": contentType }, aws: { signQuery: true } });
  return assinado.url;
}

/** Teste de saúde: grava um arquivo fixo pelo servidor e outro por um endereço assinado. Devolve os códigos HTTP. */
export async function testarS3(): Promise<{ direto: number; assinado: number }> {
  const corpo = new TextEncoder().encode("ok " + new Date().toISOString());
  let direto = 0, assinado = 0;
  try { await enviarS3("fotos/_teste/servidor.txt", corpo, "text/plain"); direto = 200; } catch (e) { direto = Number(String(e).match(/s3 (\d+)/)?.[1] ?? -1); }
  try {
    const put = await urlDeEnvioS3("fotos/_teste/assinado.txt", "text/plain", 60);
    const r = await fetch(put, { method: "PUT", headers: { "content-type": "text/plain" }, body: corpo });
    assinado = r.status; await r.body?.cancel();
  } catch { assinado = -1; }
  return { direto, assinado };
}
