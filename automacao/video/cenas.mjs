// Cenas do Reels "Do assunto ao post" (04/01/2027): gera as imagens 1080x1920; a voz do Evandro entra depois, no ffmpeg.
import fs from "node:fs"; import path from "node:path"; import { chromium } from "playwright";
import { renderizar } from "../marketing/render.mjs"; import { baixarTrilha } from "../marketing/video.mjs";
import { execFileSync } from "node:child_process";
const raiz = path.resolve(".."), out = "saida-video"; fs.mkdirSync(out, { recursive: true });
const ASSUNTO = "erros de quem compra o primeiro imóvel";
const post = JSON.parse(fs.readFileSync("video/post-segunda.json", "utf8"));
const jpgs = await renderizar(post, { slug: "manchete", fonte: "impacto|amarelo", profile: { id: "x" }, assinaturaStatus: "ativa", igUsername: "vitrinecorretores" }, { appJs: path.join(raiz, "app.js"), fotosJs: path.join(raiz, "fotos.js") });
const uri = jpgs.map((b) => "data:image/jpeg;base64," + b.toString("base64"));
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1080, height: 1920 } }); const p = await c.newPage();
const LOGO = "data:image/svg+xml;base64," + (fs.existsSync(path.join(raiz, "favicon.svg")) ? fs.readFileSync(path.join(raiz, "favicon.svg")).toString("base64") : "");
const css = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Anton&family=Manrope:wght@500;700;800&display=block"><style>*{box-sizing:border-box;margin:0}body{width:1080px;height:1920px;background:#0A0A0C;color:#fff;font-family:Manrope;position:relative;overflow:hidden}
.leg{position:absolute;left:70px;right:150px;bottom:400px;font:800 62px/1.22 Manrope;text-align:left}.leg b{background:#D4FF3F;color:#0A0A0A;padding:2px 16px;border-radius:12px;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.g{font:400 150px/1.12 Anton;text-transform:uppercase}.g i{font-style:normal;color:#D4FF3F}.cx{position:absolute;left:70px;right:70px;border-radius:34px;background:#141417;border:3px solid #2A2A30;padding:44px}
.lab{font:800 40px Manrope;color:#D4FF3F}.slide{position:absolute;border-radius:30px;box-shadow:0 30px 90px #000a}.mk{position:absolute;left:70px;top:210px;font:800 44px Manrope;color:#fff}.mk span{color:#D4FF3F}</style>`;
const MARCA = `<div class="mk">Vitrine <span>•</span> do assunto ao post</div>`;
async function cena(nome, html) { await p.setContent(css + html, { waitUntil: "load" }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(150); await p.screenshot({ path: `${out}/${nome}.png` }); }
await cena("1", MARCA + `<div class="g" style="position:absolute;left:70px;top:420px;width:900px">Um post de corretor <i>do zero</i></div><div class="leg"><b>Sem abrir o Canva</b></div>`);
const campo = (t, cursor, botao) => MARCA + `<div class="g" style="position:absolute;left:70px;top:340px;width:940px;font-size:104px">Sobre o que você quer <i>postar?</i></div><div class="cx" style="top:740px;height:300px;font:500 54px/1.35 Manrope;border-color:#D4FF3F">${t}${cursor ? '<span style="color:#D4FF3F">|</span>' : ""}</div><div style="position:absolute;left:70px;top:1080px;padding:34px 50px;border-radius:24px;background:${botao ? "#fff" : "#D4FF3F"};color:#0A0A0A;font:800 48px Manrope">Criar meu carrossel</div><div class="leg" style="bottom:420px"><b>Escrevo só o assunto</b></div>`;
for (let i = 0; i <= ASSUNTO.length; i++) await cena("2-" + String(i).padStart(2, "0"), campo(ASSUNTO.slice(0, i), true, false));
await cena("2-99", campo(ASSUNTO, false, true));
for (let i = 0; i < 4; i++) await cena("3-" + (i + 1), MARCA + `<img class="slide" style="left:110px;top:320px;width:860px" src="${uri[i]}"><div class="leg" style="bottom:330px;font-size:54px"><b>${i < 2 ? "Ela escreve os slides" : i === 2 ? "E coloca as fotos" : "Eu só confiro"}</b></div>`);
await cena("4", MARCA + `<div class="lab" style="position:absolute;left:70px;top:330px">Antes</div><div class="cx" style="top:400px;right:auto;width:420px;height:525px;font:500 46px/1.35 Manrope">${ASSUNTO}</div><div class="lab" style="position:absolute;left:540px;top:330px">Agora</div><img class="slide" style="left:540px;top:400px;width:470px" src="${uri[0]}"><div class="g" style="position:absolute;left:70px;top:1080px;width:900px;font-size:120px">Só uma ideia. <i>Agora, um post.</i></div>`);
await c.close();
// cena 5: o teste sem cadastro, filmado no próprio site
{ const c5 = await b.newContext({ viewport: { width: 390, height: 693 }, deviceScaleFactor: 2.7693, serviceWorkers: "block" }); const q = await c5.newPage();
  await q.goto("https://vitrinecorretores.com.br/#testar"); await q.waitForTimeout(2500); await q.screenshot({ path: `${out}/site.png` }); await c5.close(); }
{ const c6 = await b.newContext({ viewport: { width: 1080, height: 1920 } }); const q = await c6.newPage(); const s = "data:image/png;base64," + fs.readFileSync(`${out}/site.png`).toString("base64");
  await q.setContent(css + `<div class="g" style="position:absolute;left:70px;top:230px;width:900px;font-size:120px">Testa <i>sem cadastro</i></div><div style="position:absolute;left:150px;top:560px;width:780px;height:900px;border-radius:40px;overflow:hidden;border:3px solid #2A2A30"><img style="width:780px;margin-top:-370px" src="${s}"></div><div class="leg" style="bottom:300px"><b>Link na bio</b></div>`, { waitUntil: "load" }); await q.evaluate(() => document.fonts.ready); await q.waitForTimeout(200); await q.screenshot({ path: `${out}/5.png` }); await c6.close(); }
await b.close();
const t = await baixarTrilha(out, 1); if (t) execFileSync("ffmpeg", ["-y", "-i", t, "-t", "45", "-ac", "2", "-b:a", "128k", `${out}/trilha.m4a`], { stdio: "ignore" });
