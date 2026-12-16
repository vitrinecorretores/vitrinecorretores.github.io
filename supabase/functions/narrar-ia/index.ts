// Vitrine — Edge Function: narração por IA (texto -> voz) para os Reels.
// Entrada: { texto, voz, estilo, tom, velocidade, alvo_segundos?, bpm? }
// Saída: { audio_base64, mime, provedor }
// Usa Gemini TTS (camada gratuita) e cai para OpenAI TTS se o Gemini falhar. Valida JWT, rate limit por hora (geracoes_log).
// alvo_segundos/bpm: a voz é pedida no tempo e no ritmo do vídeo; o silêncio do início/fim é cortado para a sincronia ficar justa.
// 16/12/2026: se o Gemini demorar demais (tempo esgotado), tenta de novo antes de desistir — antes, uma demora já virava erro 503.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
const OPENAI_API_KEY = Deno.env.get("OPENAI_API_KEY");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ALLOWED_ORIGIN = Deno.env.get("ALLOWED_ORIGIN") || "*";
const POR_HORA = 30;

const CORS = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

const VOZES: Record<string, { gemini: string; openai: string; desc: string }> = {
  masc_grave: { gemini: "Charon", openai: "onyx", desc: "voz masculina grave e firme" },
  masc_suave: { gemini: "Algieba", openai: "echo", desc: "voz masculina suave e calma" },
  masc_animada: { gemini: "Puck", openai: "ash", desc: "voz masculina animada e jovem" },
  fem_firme: { gemini: "Kore", openai: "nova", desc: "voz feminina firme e confiante" },
  fem_suave: { gemini: "Sulafat", openai: "shimmer", desc: "voz feminina suave e acolhedora" },
  fem_animada: { gemini: "Zephyr", openai: "coral", desc: "voz feminina animada e clara" },
};
const ESTILOS: Record<string, string> = {
  natural: "de forma natural, como um corretor conversando com um cliente",
  suave: "de forma suave, calma e acolhedora",
  animado: "de forma animada e envolvente, com energia",
  elegante: "de forma elegante, sofisticada e segura, como um corretor de imóveis de alto padrão",
  empolgado: "de forma empolgada, como quem apresenta uma grande oportunidade",
};
const TONS: Record<string, string> = { grave: "com a voz mais grave e encorpada", normal: "", agudo: "com a voz um pouco mais aguda e leve" };
const VELOC: Record<string, { txt: string; openai: number }> = {
  lenta: { txt: "falando devagar, com pausas", openai: 0.85 },
  normal: { txt: "em ritmo normal", openai: 1.0 },
  rapida: { txt: "falando um pouco mais rápido, com ritmo dinâmico", openai: 1.15 },
};

function wav(pcm: Uint8Array, rate = 24000) {
  const h = new ArrayBuffer(44), v = new DataView(h);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + pcm.length, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h), 0); out.set(pcm, 44); return out;
}
// corta o silêncio do começo e do fim (PCM 16 bits mono), deixando 0,12 s de folga
function aparar(pcm: Uint8Array, rate: number) {
  const n = Math.floor(pcm.length / 2), dv = new DataView(pcm.buffer, pcm.byteOffset, n * 2), lim = 600, folga = Math.round(rate * 0.12);
  let a = 0, b = n - 1;
  while (a < n && Math.abs(dv.getInt16(a * 2, true)) < lim) a++;
  while (b > a && Math.abs(dv.getInt16(b * 2, true)) < lim) b--;
  if (a >= b) return pcm;
  a = Math.max(0, a - folga); b = Math.min(n - 1, b + folga);
  return pcm.slice(a * 2, (b + 1) * 2);
}
const b64dec = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function b64enc(u: Uint8Array) { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }

async function viaGemini(texto: string, voz: string, instr: string) {
  if (!GEMINI_API_KEY) throw new Error("sem chave Gemini");
  // até 3 tentativas dentro de 120 s no total (a função inteira precisa responder em menos de 150 s)
  const limite = Date.now() + 120_000;
  for (const modelo of ["gemini-2.5-flash-preview-tts", "gemini-2.5-flash-tts", "gemini-2.5-flash-preview-tts"]) {
    const resta = limite - Date.now();
    if (resta < 15_000) break;
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${GEMINI_API_KEY}`, {
        method: "POST", signal: AbortSignal.timeout(Math.min(60_000, resta)), headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `Leia o texto a seguir em português do Brasil, ${instr}. Leia exatamente o texto, sem acrescentar nada:\n\n${texto}` }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voz } } } },
        }),
      });
      if (!r.ok) { console.error("narrar-ia: gemini", modelo, r.status, (await r.text()).slice(0, 300)); continue; }
      const j = await r.json();
      const part = j.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
      if (!part) { console.error("narrar-ia: gemini sem áudio", modelo); continue; }
      const mime = String(part.inlineData.mimeType || "");
      const rate = Number((mime.match(/rate=(\d+)/) || [])[1]) || 24000;
      return { bytes: wav(aparar(b64dec(part.inlineData.data), rate), rate), mime: "audio/wav", provedor: "gemini" };
    } catch (e) {
      // só o nome do erro: a mensagem pode trazer o endereço com a chave
      console.error("narrar-ia: gemini falhou ou demorou demais", modelo, (e as Error)?.name ?? "erro");
    }
  }
  throw new Error("gemini falhou");
}
async function viaOpenAI(texto: string, voz: string, instr: string, speed: number) {
  if (!OPENAI_API_KEY) throw new Error("sem chave OpenAI");
  const r = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST", signal: AbortSignal.timeout(25000),
    headers: { "content-type": "application/json", authorization: `Bearer ${OPENAI_API_KEY}` },
    body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: voz, input: texto, instructions: `Fale em português do Brasil, ${instr}.`, speed, response_format: "mp3" }),
  });
  if (!r.ok) { console.error("narrar-ia: openai", r.status, (await r.text()).slice(0, 300)); throw new Error("openai falhou"); }
  return { bytes: new Uint8Array(await r.arrayBuffer()), mime: "audio/mpeg", provedor: "openai" };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const supabase = createClient(SUPABASE_URL, SERVICE_KEY);
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u, error: ue } = await supabase.auth.getUser(token);
    if (ue || !u?.user) return json({ error: "Não autenticado." }, 401);
    const corretorId = u.user.id;

    const desde = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await supabase.from("geracoes_log").select("id", { count: "exact", head: true }).eq("corretor_id", corretorId).gte("created_at", desde);
    if ((count ?? 0) >= POR_HORA) return json({ error: "Muitas gerações em pouco tempo. Espera um pouco e tenta de novo." }, 429);

    const body = await req.json().catch(() => ({}));
    const texto = String(body.texto ?? "").replace(/\s+\n/g, "\n").trim().slice(0, 1500);
    if (texto.length < 5) return json({ error: "Escreva o texto da narração primeiro." }, 400);
    const v = VOZES[body.voz] || VOZES.masc_grave;
    const est = ESTILOS[body.estilo] || ESTILOS.natural;
    const tom = TONS[body.tom] ?? "";
    const vel = VELOC[body.velocidade] || VELOC.normal;
    const alvo = Number(body.alvo_segundos) || 0, bpm = Number(body.bpm) || 0;
    const ritmo = bpm >= 120 ? "acompanhando um vídeo de cortes rápidos" : bpm > 0 && bpm < 95 ? "acompanhando um vídeo de ritmo calmo" : "";
    const tempo = alvo >= 8 && alvo <= 90 ? `de modo que a leitura completa dure cerca de ${Math.round(alvo)} segundos` : "";
    const instr = [`com ${v.desc}`, est, tom, vel.txt, ritmo, tempo].filter(Boolean).join(", ");

    let res;
    try { res = await viaGemini(texto, v.gemini, instr); }
    catch (_e) {
      try { res = await viaOpenAI(texto, v.openai, instr, vel.openai); }
      catch (_e2) { return json({ error: "A narração por IA está indisponível agora. Tenta de novo em instantes." }, 503); }
    }
    await supabase.from("geracoes_log").insert({ corretor_id: corretorId });
    return json({ audio_base64: b64enc(res.bytes), mime: res.mime, provedor: res.provedor });
  } catch (e) {
    console.error("narrar-ia: erro inesperado:", e);
    return json({ error: "Erro interno. Tenta de novo." }, 500);
  }
});
