// Teste visual: desenha capas e slides com o app.js DESTA pasta (não o do site) e confere o cadastro dentro do Instagram.
// Não usa banco, chave nem publica nada. Saída em automacao/saida.
import fs from "node:fs"; import http from "node:http"; import path from "node:path";
import { chromium } from "playwright";
import { renderizar } from "../marketing/render.mjs";
import { montarVideo, baixarTrilha } from "../marketing/video.mjs";
const raiz = path.resolve("..");
fs.mkdirSync("saida", { recursive: true });
const local = { appJs: path.join(raiz, "app.js"), fotosJs: path.join(raiz, "fotos.js") };
const slides = [{ tag: "CAPA", titulo: "O Banco Central *não mexeu*", corpo: "O que dizer pro cliente?" }, { tag: "O FATO", titulo: "A Selic ficou em *13,75%*", corpo: "Uma ligação por dia já ajuda." }];
for (const slug of ["bloco-cor", "manchete", "post-social", "checklist", "minimalista", "ficha-imovel", "explicador", "notas"])
  for (const fonte of slug === "bloco-cor" ? ["impacto", "moderna", "elegante", "amigavel", "futurista", "classica"] : ["impacto"]) {
    const j = await renderizar(slides, { slug, fonte: fonte + "|limao", profile: { id: "x" }, assinaturaStatus: "ativa", igUsername: "vitrinecorretores" }, local);
    j.forEach((b, i) => fs.writeFileSync(`saida/${slug}-${fonte}-${i + 1}.jpg`, b));
  }
{ const j = await renderizar(slides, { slug: "bloco-cor", fonte: "impacto|limao", profile: { id: "x" }, assinaturaStatus: "ativa", igUsername: "vitrinecorretores", alto: true }, local);
  j.forEach((b, i) => fs.writeFileSync(`saida/alto-${i + 1}.jpg`, b));
  for (let t = 0; t < 4; t++) { const trilha = await baixarTrilha("saida", t); const v = montarVideo(j, `saida/reel-${t}.mp4`, trilha); console.log("reel", t, !!trilha, v.segundos); } }
for (const r of JSON.parse(fs.readFileSync("teste/rascunhos.json", "utf8"))) {
  const j = await renderizar(r.slides, { slug: r.slug, fonte: r.fonte, profile: { id: "x" }, assinaturaStatus: "ativa", igUsername: "vitrinecorretores" }, local);
  fs.mkdirSync("saida/r", { recursive: true }); j.forEach((b, i) => fs.writeFileSync(`saida/r/${r.id}-${i + 1}.jpg`, b));
}
const tipos = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml" };
const srv = http.createServer((q, r) => { const f = path.join(raiz, decodeURIComponent(q.url.split("?")[0]).replace(/\/$/, "/index.html")); if (!f.startsWith(raiz) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": tipos[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }).listen(8123);
const b = await chromium.launch(); const rel = [];
const UA = { instagram: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Instagram 360.0.0.30.109", safari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" };
for (const [nome, ua] of Object.entries(UA)) for (const modo of ["teste", "entrar"]) {
  const c = await b.newContext({ userAgent: ua, viewport: { width: 390, height: 844 }, serviceWorkers: "block" }); const p = await c.newPage(); const erros = [];
  p.on("pageerror", (e) => erros.push(e.message));
  await p.route(/supabase\.co/, (x) => x.abort());
  await p.goto(`http://localhost:8123/?o=ig-bio#${modo}`); await p.waitForSelector("#auth-form", { timeout: 20000 }); await p.waitForTimeout(1500);
  rel.push({ nome, modo, google: await p.locator("#auth-google, .auth-google-gsi").count(), aviso: (await p.locator(".auth-note").allInnerTexts()).join(" "), origem: await p.evaluate(() => localStorage.getItem("vitrine-origem")), erros });
  await p.screenshot({ path: `saida/auth-${nome}-${modo}.png` }); await c.close();
}
{ const c = await b.newContext({ userAgent: UA.instagram, viewport: { width: 390, height: 844 }, serviceWorkers: "block" }); const p = await c.newPage(); const erros = []; p.on("pageerror", (e) => erros.push(e.message));
  await p.goto("http://localhost:8123/?o=ig-bio#testar"); await p.waitForTimeout(3000); rel.push({ bio: true, y: await p.evaluate(() => Math.round(document.getElementById("testar").getBoundingClientRect().top)), erros });
  await p.screenshot({ path: "saida/bio-testar.png" }); await c.close(); }
// site no ar, sem conta: o teste "sem cadastro" monta mesmo um carrossel?
{ const c = await b.newContext({ userAgent: UA.instagram, viewport: { width: 390, height: 693 }, deviceScaleFactor: 2.77, serviceWorkers: "block" }); const p = await c.newPage(); const t0 = Date.now();
  try { await p.goto("https://vitrinecorretores.com.br/#testar"); await p.waitForTimeout(2500); await p.screenshot({ path: "saida/demo-1.png" });
    await p.fill("#demo-assunto", "erros de quem compra o primeiro imóvel"); await p.screenshot({ path: "saida/demo-2.png" });
    await p.click("#demo-btn"); await p.waitForSelector("#demo-publicar", { timeout: 60000 }); await p.waitForTimeout(2500);
    await p.evaluate(() => document.getElementById("demo-res").scrollIntoView()); await p.waitForTimeout(800); await p.screenshot({ path: "saida/demo-3.png" });
    rel.push({ demo: true, s: Math.round((Date.now() - t0) / 1000), texto: (await p.locator("#demo-res").innerText()).slice(0, 1200) });
  } catch (e) { rel.push({ demo: false, erro: e.message.slice(0, 300), texto: await p.locator("#demo-res").innerText().catch(() => "") }); }
  await c.close(); }
fs.writeFileSync("saida/relatorio.json", JSON.stringify(rel, null, 1)); await b.close(); srv.close();
