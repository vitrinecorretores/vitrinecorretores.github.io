import { chromium } from "playwright"; import fs from "node:fs"; import crypto from "node:crypto";
const S = "https://vitrinecorretores.com.br/", rel = []; fs.mkdirSync("teste/saida", { recursive: true });
const h = (b) => crypto.createHash("sha256").update(b).digest("hex").slice(0, 16);
for (const f of ["index.html", "app.js", "demo.js", "resultado.js"]) { const r = await fetch(S + f + "?v=20270102-instagram"); rel.push({ arquivo: f, http: r.status, igual: h(Buffer.from(await r.arrayBuffer())) === h(fs.readFileSync("../" + f)) }); }
const b = await chromium.launch();
const UA = { instagram: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22B83 Instagram 360.0.0.30.109", safari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1" };
for (const [nome, ua] of Object.entries(UA)) { const c = await b.newContext({ userAgent: ua, viewport: { width: 390, height: 844 } }); const p = await c.newPage(), erros = []; p.on("pageerror", (e) => erros.push(e.message));
  await p.goto(S + "?o=ig-bio"); await p.waitForTimeout(3500); await p.screenshot({ path: `teste/saida/inicio-${nome}.png` });
  await p.goto(S + "?o=ig-bio&t=1#teste"); await p.waitForSelector("#auth-form", { timeout: 20000 }); await p.waitForTimeout(3000);
  rel.push({ nome, google: await p.locator("#auth-google, .auth-google-gsi").count(), aviso: (await p.locator(".auth-note").allInnerTexts()).join(" "), origem: await p.evaluate(() => localStorage.getItem("vitrine-origem")), erros }); await p.screenshot({ path: `teste/saida/cadastro-${nome}.png` }); await c.close(); }
{ const c = await b.newContext({ userAgent: UA.instagram, viewport: { width: 390, height: 844 } }); const p = await c.newPage(), erros = []; p.on("pageerror", (e) => erros.push(e.message)); const t0 = Date.now();
  try { await p.goto(S + "#testar"); await p.waitForTimeout(2500); await p.fill("#demo-assunto", "erros de quem compra o primeiro imóvel"); await p.click("#demo-btn"); await p.waitForSelector("#demo-publicar", { timeout: 60000 }); await p.waitForTimeout(2500);
    await p.evaluate(() => document.getElementById("demo-res").scrollIntoView()); await p.waitForTimeout(800); rel.push({ demo: true, s: Math.round((Date.now() - t0) / 1000), erros }); } catch (e) { rel.push({ demo: false, erro: e.message.slice(0, 300), erros }); }
  await p.screenshot({ path: "teste/saida/demo.png" }); await c.close(); }
await b.close(); fs.writeFileSync("teste/saida/relatorio.json", JSON.stringify(rel, null, 1)); console.log(rel);
