// Monta o Reels a partir dos slides prontos (ffmpeg), com a trilha da Vitrine ao fundo. Não usa banco nem chave.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const UID = "f13c2703-8848-485a-ae60-97e139a2b0a6";
const SUPABASE_URL = process.env.SUPABASE_URL || "https://qbfmozumntequvecttfs.supabase.co";
const SEG_POR_SLIDE = 3, TRANSICAO = 0.4;
const log = (...a) => console.log("[video]", ...a);

// trilhas instrumentais próprias da Vitrine (as mesmas do criador de Reels do app): sem direitos autorais
const TRILHAS = ["animada", "leve", "lofi", "house"];
const TRILHAS_URL = `${SUPABASE_URL}/storage/v1/object/public/slides-render/${UID}/trilhas/`;
export async function baixarTrilha(dir, semente) {
  const id = TRILHAS[semente % TRILHAS.length];
  try {
    const r = await fetch(TRILHAS_URL + id + ".wav");
    if (!r.ok) throw new Error("HTTP " + r.status);
    const f = path.join(dir, `trilha-${id}.wav`);
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    log(`trilha: ${id}`);
    return f;
  } catch (e) { log("sem trilha (segue com silêncio):", e.message); return null; }
}

// vídeo 1080x1920: cada slide 3 s, com fade entre eles, e a trilha da Vitrine ao fundo (entra e sai suave)
export function montarVideo(jpgs, saida, trilha) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reel-"));
  const args = ["-y"];
  jpgs.forEach((b, i) => { const f = path.join(dir, `s${i}.jpg`); fs.writeFileSync(f, b); args.push("-loop", "1", "-t", String(SEG_POR_SLIDE), "-i", f); });
  const total = jpgs.length * SEG_POR_SLIDE - (jpgs.length - 1) * TRANSICAO;
  if (trilha) args.push("-stream_loop", "-1", "-t", total.toFixed(2), "-i", trilha);
  else args.push("-f", "lavfi", "-t", total.toFixed(2), "-i", "anullsrc=r=44100:cl=stereo");
  let filtro = jpgs.map((_, i) => `[${i}:v]scale=1080:1920,setsar=1,fps=30,format=yuv420p[v${i}]`).join(";");
  let ultimo = "v0";
  for (let i = 1; i < jpgs.length; i++) {
    const off = (i * (SEG_POR_SLIDE - TRANSICAO)).toFixed(2);
    filtro += `;[${ultimo}][v${i}]xfade=transition=fade:duration=${TRANSICAO}:offset=${off}[x${i}]`;
    ultimo = `x${i}`;
  }
  args.push("-filter_complex", filtro, "-map", `[${ultimo}]`, "-map", `${jpgs.length}:a`,
    "-c:v", "libx264", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", "30", "-b:v", "6M",
    ...(trilha ? ["-af", `volume=0.8,afade=t=in:d=0.5,afade=t=out:st=${Math.max(0, total - 1.5).toFixed(2)}:d=1.5`] : []),
    "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", saida);
  execFileSync(process.env.FFMPEG || "ffmpeg", args, { stdio: ["ignore", "ignore", "inherit"] });
  fs.rmSync(dir, { recursive: true, force: true });
  return { segundos: total };
}
