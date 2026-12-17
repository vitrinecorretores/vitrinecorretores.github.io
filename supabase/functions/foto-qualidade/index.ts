// Edge function: foto-qualidade  (verify_jwt = true)  — 17/12/2026
// Aviso de foto borrada: o site manda os endereços das fotos que o corretor acabou de subir e o
// Amazon Rekognition (DetectLabels, só IMAGE_PROPERTIES) devolve a nitidez de cada uma (0 a 100).
// Abaixo de LIMITE a foto volta marcada como "borrada" e o site mostra o aviso. Nada é bloqueado:
// a foto continua salva, é só um alerta. Custo ~US$ 0,00075 por foto (créditos AWS).
// Desligar: secret FOTO_BORRADA=off (o site então não mostra aviso nenhum).
// Recebe { fotos: [url, ...] } (até 15). Devolve { ligado, fotos: [{ url, nitidez, borrada }] }.
import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

const ID = (Deno.env.get("AWS_ACCESS_KEY_ID") || Deno.env.get("AWS_POLLY_ACCESS_KEY_ID") || "").trim();
const SEGREDO = (Deno.env.get("AWS_SECRET_ACCESS_KEY") || Deno.env.get("AWS_POLLY_SECRET_ACCESS_KEY") || "").trim();
const LIMITE = Number(Deno.env.get("FOTO_BORRADA_LIMITE") || "25");
const MAX = 15;
const MAX_BYTES = 5 * 1024 * 1024; // limite do Rekognition para a imagem enviada em bytes
const CDN = (Deno.env.get("FOTOS_S3_CDN") || "https://d3gdl4asfg89zh.cloudfront.net").trim().replace(/\/+$/, "");
const SUPA = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
// só fotos de imóveis da própria Vitrine (nunca um endereço qualquer)
const PERMITIDOS = [CDN + "/fotos/", SUPA + "/storage/v1/object/public/slides-render/"];

function ligado(): boolean {
  return !!ID && !!SEGREDO && (Deno.env.get("FOTO_BORRADA") || "on").trim().toLowerCase() !== "off";
}
let cliente: AwsClient | null = null;
function aws(): AwsClient {
  return cliente ??= new AwsClient({ accessKeyId: ID, secretAccessKey: SEGREDO, region: "us-east-1", service: "rekognition" });
}
function base64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
function ehJpegOuPng(b: Uint8Array): boolean {
  return (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47);
}

/** Nitidez de 0 a 100, ou null quando não deu para medir (formato WEBP, foto grande demais, erro). */
async function nitidez(url: string): Promise<number | null> {
  if (!PERMITIDOS.some((p) => url.startsWith(p)) || url.includes("..")) return null;
  const r = await fetch(url);
  if (!r.ok) { await r.body?.cancel(); return null; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length > MAX_BYTES || !ehJpegOuPng(bytes)) return null; // Rekognition só lê JPEG e PNG
  const res = await aws().fetch("https://rekognition.us-east-1.amazonaws.com/", {
    method: "POST",
    headers: { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": "RekognitionService.DetectLabels" },
    body: JSON.stringify({
      Image: { Bytes: base64(bytes) },
      Features: ["IMAGE_PROPERTIES"],
      Settings: { ImageProperties: { MaxDominantColors: 1 } },
    }),
  });
  const txt = await res.text();
  if (!res.ok) { console.error("rekognition", res.status, txt.slice(0, 200)); return null; }
  const v = JSON.parse(txt)?.ImageProperties?.Quality?.Sharpness;
  return typeof v === "number" ? Math.round(v * 10) / 10 : null;
}

async function avaliar(urls: string[]) {
  return await Promise.all(urls.map(async (url) => {
    let n: number | null = null;
    try { n = await nitidez(url); } catch (e) { console.error("foto-qualidade:", String(e).slice(0, 200)); }
    return { url, nitidez: n, borrada: n !== null && n < LIMITE };
  }));
}

// conferência de saúde: mede só as duas fotos fixas de teste (uma nítida e uma borrada de propósito)
let ultimoTeste: { em: number; r: unknown } | null = null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.status === true) {
      if (!ligado()) return json({ ligado: false });
      if (!ultimoTeste || Date.now() - ultimoTeste.em > 10 * 60 * 1000) {
        ultimoTeste = { em: Date.now(), r: await avaliar([CDN + "/fotos/_teste/nitida.jpg", CDN + "/fotos/_teste/borrada.jpg"]) };
      }
      return json({ ligado: true, limite: LIMITE, fotos: ultimoTeste.r });
    }
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Sessão inválida." }, 401);
    const db = createClient(SUPA, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { data: u, error } = await db.auth.getUser(token);
    if (error || !u?.user) return json({ error: "Sessão inválida." }, 401);
    if (!ligado()) return json({ ligado: false, fotos: [] });

    const urls = (Array.isArray(body?.fotos) ? body.fotos : []).map((x: unknown) => String(x)).slice(0, MAX);
    const fotos = await avaliar(urls);
    console.log("foto-qualidade:", fotos.length, "fotos,", fotos.filter((f) => f.borrada).length, "borradas");
    return json({ ligado: true, fotos });
  } catch (e) {
    console.error("foto-qualidade:", String(e).slice(0, 300));
    return json({ ligado: false, fotos: [] });
  }
});
