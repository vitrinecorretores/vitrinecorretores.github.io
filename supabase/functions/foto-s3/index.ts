// Edge function: foto-s3  (verify_jwt = true)  — 17/12/2026
// O site pede aqui os endereços para enviar as fotos novas de um imóvel direto ao Amazon S3.
// Recebe { imovel_id, tipos: ["image/jpeg", ...] } (até 30). Devolve { s3: true, envios: [{ put, url }] }
// ou { s3: false } quando o S3 está desligado (secret FOTOS_S3=off ou sem chaves AWS): o site então usa o Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";
import { s3Ligado, testarS3, urlDeEnvioS3, urlPublicaS3 } from "./s3.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX = 30;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    // conferência de saúde (só grava dois arquivinhos fixos de teste; não devolve endereço nenhum)
    if (body?.status === true) return json({ s3: s3Ligado(), ...(s3Ligado() ? await testarS3() : {}) });
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    if (!token) return json({ error: "Sessão inválida." }, 401);
    const { data: u, error } = await db.auth.getUser(token);
    if (error || !u?.user) return json({ error: "Sessão inválida." }, 401);
    const uid = u.user.id;
    if (!s3Ligado()) return json({ s3: false });

    const imovel = String(body?.imovel_id ?? "");
    const tipos: unknown[] = Array.isArray(body?.tipos) ? body.tipos.slice(0, MAX) : [];
    if (!UUID.test(imovel) || !tipos.length || tipos.some((t) => !TIPOS[String(t)])) return json({ error: "Pedido inválido." }, 400);

    const stamp = Date.now();
    const envios = await Promise.all(tipos.map(async (t, i) => {
      const tipo = String(t);
      const sufixo = crypto.randomUUID().slice(0, 8);
      const key = `fotos/${uid}/imoveis/${imovel}/${stamp}-${i}-${sufixo}.${TIPOS[tipo]}`;
      return { put: await urlDeEnvioS3(key, tipo), url: urlPublicaS3(key) };
    }));
    return json({ s3: true, envios });
  } catch (e) {
    console.error("foto-s3:", String(e).slice(0, 300));
    return json({ s3: false });
  }
});
