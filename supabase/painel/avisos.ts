// avisos — e-mails automáticos da Vitrine + notificação no celular (Web Push).
// O banco chama esta função (avisar_n8n → pg_net) com { evento, corretor_id, extra }.
//  - E-mail: Brevo (BREVO_API_KEY + AVISOS_REMETENTE). Sem as chaves, repassa pro n8n (formato antigo).
//  - Celular: Web Push para os aparelhos que o corretor ativou (tabela push_inscricoes; chaves VAPID em config_privada).
// Segurança (a função não exige login porque quem chama é o banco): NÃO aceita e-mail nem texto de fora —
// busca o destinatário no banco, só manda se o evento for verdadeiro e nunca manda o mesmo aviso duas vezes (avisos_enviados).
// 28/10/2026: post publicado e falha ao publicar agora avisam TAMBÉM o corretor; novo evento lembrete_post (1h antes do agendado).
// 27/10/2026: posts "eu posto pelo app" (publicar_manual, para escolher a música do Instagram): lembrete adaptado e evento hora_postar.
// 16/12/2026: novo_corretor sai assinado pela Vita e já pergunta se ficou dúvida; o dono recebe na hora o contato com link pronto de WhatsApp.
//             E-mail digitado errado (ex.: hotmai.com) não recebe nada: o dono é avisado para falar pelo WhatsApp.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const BREVO = Deno.env.get("BREVO_API_KEY");
const REMETENTE = Deno.env.get("AVISOS_REMETENTE");
const ADMIN_EMAIL = Deno.env.get("AVISOS_ADMIN_EMAIL") ?? "evandrotorresrj@gmail.com";
const N8N = "https://sleep-womanly-parish.ngrok-free.dev/webhook/vitrine-570f8da3-d6fa-4cd6-b690-2420cfa19e0e";
const SITE = "https://vitrinecorretores.com.br/";
const EVENTOS = ["novo_corretor", "teste_esgotado", "publicado", "erro_publicacao", "lembrete_post", "hora_postar"];

function admin(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const caixa = (html: string) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1a2e">${html}</div>`;

type Email = { para: string; nome?: string; assunto: string; html: string };
type Push = { titulo: string; corpo: string; url: string };
type Extra = { titulo: string; permalink: string; erro: string; quando: string; manual: boolean; telefone: string };

// domínios de e-mail digitados errado com frequência
const DOMINIO_ERRADO = /@(hotmai|hotmal|hotmial|hotmil|homail|hotamil|gmai|gmial|gmal|gnail|gamil|gmeil|gemail|outlok|outloo|otlook|yaho|yhaoo|iclou|icloud)\.(com|com\.br|co)$|@(hotmail|gmail|outlook|yahoo|icloud)\.(co|cm|om|con|comm|combr)$|\.con$/i;
const emailErrado = (e: string) => DOMINIO_ERRADO.test(e.trim()) && !/@icloud\.com$/i.test(e.trim());

function linkWhats(telefone: string, texto: string): string {
  let d = telefone.replace(/\D/g, "").replace(/^0+/, "");
  if (d.length === 10 || d.length === 11) d = "55" + d;
  return d.length >= 12 ? `https://wa.me/${d}?text=${encodeURIComponent(texto)}` : "";
}

function emails(evento: string, nome: string, email: string, x: Extra): Email[] {
  const n = esc(nome || "corretor");
  if (evento === "novo_corretor") {
    const primeiro = (nome || "").trim().split(/\s+/)[0] ?? "", oi = primeiro ? `Oi, ${primeiro}!` : "Oi!";
    const errado = emailErrado(email);
    const zap = linkWhats(x.telefone, errado
      ? `${oi} Aqui é a Vita, assistente virtual da Vitrine 😊 Vi que você criou sua conta, seja bem-vindo(a)! O e-mail do cadastro parece ter sido digitado errado (${email}), por isso a confirmação não chega. Me manda o e-mail certo que a gente resolve pra você?`
      : `${oi} Aqui é a Vita, assistente virtual da Vitrine 😊 Vi que você acabou de criar sua conta, seja bem-vindo(a)! Ficou alguma dúvida pra montar o primeiro post? Se precisar, me chama aqui que eu te ajudo.`);
    const dono: Email = { para: ADMIN_EMAIL, assunto: `${errado ? "⚠️ Novo cadastro com e-mail errado" : "🆕 Novo cadastro"}: ${nome || email}`, html: caixa(
      `<p><b>${n}</b> acabou de se cadastrar na Vitrine.</p><p><b>E-mail:</b> ${esc(email)}<br><b>Telefone:</b> ${esc(x.telefone || "não informado")}</p>${errado ? "<p>⚠️ <b>O e-mail parece digitado errado.</b> A pessoa não consegue confirmar a conta e não recebeu nossas boas-vindas. Fale com ela pelo WhatsApp.</p>" : "<p>As boas-vindas já foram enviadas por e-mail.</p>"}${zap ? `<p><a href="${esc(zap)}">💬 Chamar no WhatsApp (mensagem pronta)</a></p><p>Use o WhatsApp da Vitrine, (85) 99151-7218.</p>` : ""}`) };
    if (errado) return [dono];
    return [{ para: email, nome, assunto: "Bem-vindo(a) à Vitrine! Ficou alguma dúvida?", html: caixa(
      `<p>${esc(oi)} Aqui é a Vita, assistente virtual da Vitrine 😊</p><p>Que bom ter você com a gente! Para criar seu primeiro carrossel:</p><ol><li>Entre em <a href="${SITE}">vitrinecorretores.com.br</a>;</li><li>Escreva sua ideia em <b>“Sobre o que você quer postar hoje?”</b> ou escolha uma sugestão;</li><li>Confira a prévia e toque em <b>📲 Postar no Instagram</b> ou <b>📅 Agendar</b>.</li></ol><p>Ficou alguma dúvida? Responda este e-mail ou me chame no <a href="https://wa.me/5585991517218">WhatsApp (85) 99151-7218</a>.</p><p>Vita, assistente virtual da Vitrine</p>`) }, dono];
  }
  if (evento === "teste_esgotado") return [{ para: email, nome, assunto: "Seus 3 carrosséis grátis acabaram — continue postando", html: caixa(
    `<p>Olá, ${n}!</p><p>Você já usou os <b>3 carrosséis do teste grátis</b> da Vitrine. 👏</p><p>Pra continuar criando carrosséis e agendando posts no Instagram, escolha um plano na aba <b>Plano</b>: <a href="${SITE}">vitrinecorretores.com.br</a></p><p>Ficou com alguma dúvida? Responda este e-mail.</p><p>Equipe Vitrine</p>`) }];
  if (evento === "publicado") return [
    { para: email, nome, assunto: `✅ Seu post foi publicado: ${x.titulo}`, html: caixa(
      `<p>Olá, ${n}!</p><p>Seu carrossel <b>${esc(x.titulo)}</b> acabou de sair no Instagram.</p>${x.permalink ? `<p><a href="${esc(x.permalink)}">Ver o post no Instagram</a></p>` : ""}<p>Dica: responda os comentários na primeira hora — isso ajuda o post a chegar em mais gente.</p><p>Equipe Vitrine</p>`) },
    { para: ADMIN_EMAIL, assunto: `✅ Post publicado — ${x.titulo}`, html: caixa(
      `<p>Um carrossel acabou de ser publicado no Instagram.</p><p><b>Corretor:</b> ${n} (${esc(email)})<br><b>Carrossel:</b> ${esc(x.titulo)}<br><b>Link:</b> ${esc(x.permalink || "—")}</p>`) },
  ];
  if (evento === "erro_publicacao") return [
    { para: email, nome, assunto: `⚠️ Seu post não foi publicado: ${x.titulo}`, html: caixa(
      `<p>Olá, ${n}!</p><p>O carrossel agendado <b>${esc(x.titulo)}</b> <b>não conseguiu ser publicado</b> no Instagram.</p><p>Abra a <a href="${SITE}">Vitrine</a>, confira se o Instagram continua conectado (aba Instagram) e toque em publicar de novo. Se continuar dando erro, responda este e-mail que a gente ajuda.</p><p>Equipe Vitrine</p>`) },
    { para: ADMIN_EMAIL, assunto: `⚠️ Falha ao publicar — ${x.titulo}`, html: caixa(
      `<p>Um carrossel agendado <b>não foi publicado</b>.</p><p><b>Corretor:</b> ${n} (${esc(email)})<br><b>Carrossel:</b> ${esc(x.titulo)}<br><b>Erro:</b> ${esc(x.erro)}</p><p>Abra o painel Admin da Vitrine para ver a conta.</p>`) },
  ];
  if (evento === "lembrete_post" && x.manual) return [{ para: email, nome, assunto: `⏰ Daqui a 1 hora é hora de postar: ${x.titulo}`, html: caixa(
    `<p>Olá, ${n}!</p><p>Às <b>${esc(x.quando)}</b> é a hora de postar <b>${esc(x.titulo)}</b>. Você escolheu postar pelo app para colocar uma música do Instagram.</p><p>Na hora, abra a <a href="${SITE}">Vitrine</a> no celular, toque no post e em <b>📲 Postar pelo app</b>: o vídeo vai para o Instagram e a legenda já fica copiada. Lá, toque em 🎵 e escolha a música.</p><p>Equipe Vitrine</p>`) }];
  if (evento === "hora_postar") return [{ para: email, nome, assunto: `🎵 Hora de postar: ${x.titulo}`, html: caixa(
    `<p>Olá, ${n}!</p><p>Chegou a hora de postar <b>${esc(x.titulo)}</b>.</p><p>Abra a <a href="${SITE}">Vitrine</a> no celular, toque no post e em <b>📲 Postar pelo app</b>. O vídeo vai para o Instagram com a legenda copiada: toque em 🎵, escolha a música e publique.</p><p>Equipe Vitrine</p>`) }];
  if (evento === "lembrete_post") return [{ para: email, nome, assunto: `⏰ Daqui a 1 hora sai seu post: ${x.titulo}`, html: caixa(
    `<p>Olá, ${n}!</p><p>Seu carrossel <b>${esc(x.titulo)}</b> vai ser publicado hoje às <b>${esc(x.quando)}</b>.</p><p>Quer mudar alguma coisa? Ainda dá tempo: abra a <a href="${SITE}">Vitrine</a> e edite o post agendado. Depois que sair, fique de olho nos comentários na primeira hora.</p><p>Equipe Vitrine</p>`) }];
  return [];
}

function push(evento: string, x: Extra): Push | null {
  if (evento === "publicado") return { titulo: "✅ Post publicado", corpo: `${x.titulo} já está no Instagram. Responda os comentários na 1ª hora!`, url: x.permalink || SITE };
  if (evento === "erro_publicacao") return { titulo: "⚠️ Seu post não foi publicado", corpo: `${x.titulo}: abra a Vitrine e publique de novo.`, url: SITE };
  if (evento === "lembrete_post" && x.manual) return { titulo: "⏰ Em 1 hora: hora de postar", corpo: `${x.titulo}: às ${x.quando} poste pelo app e escolha a música no Instagram.`, url: SITE };
  if (evento === "hora_postar") return { titulo: "🎵 Hora de postar seu Reels", corpo: `${x.titulo}: abra a Vitrine e toque em Postar pelo app para escolher a música no Instagram.`, url: SITE };
  if (evento === "lembrete_post") return { titulo: "⏰ Seu post sai em 1 hora", corpo: `${x.titulo} será publicado às ${x.quando}.`, url: SITE };
  return null;
}

// confere no banco se o evento aconteceu mesmo (ninguém de fora consegue disparar aviso à toa)
async function verdadeiro(db: SupabaseClient, evento: string, uid: string, carrosselId: string | null): Promise<boolean> {
  if (evento === "novo_corretor") {
    const { data } = await db.from("profiles").select("created_at").eq("id", uid).maybeSingle();
    return !!data && Date.now() - new Date(data.created_at).getTime() < 86_400_000;
  }
  if (evento === "teste_esgotado") {
    const { data } = await db.from("profiles").select("trial_usado, trial_limite").eq("id", uid).maybeSingle();
    return !!data && (data.trial_usado ?? 0) >= (data.trial_limite ?? 3);
  }
  if (!carrosselId) return false;
  const { data } = await db.from("carrosseis").select("status, erro_publicacao, data_agendada, publicar_manual").eq("id", carrosselId).eq("corretor_id", uid).maybeSingle();
  if (!data) return false;
  if (evento === "lembrete_post") {
    const falta = new Date(data.data_agendada).getTime() - Date.now();
    return data.status === "agendado" && falta > 30 * 60_000 && falta < 90 * 60_000;
  }
  if (evento === "hora_postar") {
    const falta = new Date(data.data_agendada).getTime() - Date.now();
    return data.status === "agendado" && !!data.publicar_manual && falta < 10 * 60_000 && falta > -20 * 60_000;
  }
  return evento === "publicado" ? data.status === "publicado" : !!data.erro_publicacao;
}

async function enviarEmail(m: Email): Promise<boolean> {
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": BREVO!, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: { name: "Vitrine", email: REMETENTE }, replyTo: { email: REMETENTE }, to: [{ email: m.para, name: m.nome || undefined }], subject: m.assunto, htmlContent: m.html }),
  });
  if (!r.ok) console.error("brevo", r.status, (await r.text()).slice(0, 300));
  return r.ok;
}

async function enviarPush(db: SupabaseClient, uid: string, p: Push): Promise<number> {
  try {
    const { data: cfg } = await db.from("config_privada").select("chave, valor").in("chave", ["vapid_public", "vapid_private"]);
    const pub = cfg?.find((c) => c.chave === "vapid_public")?.valor, priv = cfg?.find((c) => c.chave === "vapid_private")?.valor;
    if (!pub || !priv) return 0;
    webpush.setVapidDetails("mailto:" + (REMETENTE || ADMIN_EMAIL), pub, priv);
    const { data: subs } = await db.from("push_inscricoes").select("id, endpoint, p256dh, auth").eq("corretor_id", uid);
    let ok = 0;
    for (const s of subs ?? []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title: p.titulo, body: p.corpo, url: p.url }), { TTL: 3600 });
        ok++;
      } catch (e) {
        const st = (e as { statusCode?: number }).statusCode;
        if (st === 404 || st === 410) await db.from("push_inscricoes").delete().eq("id", s.id);   // aparelho desinscrito
        else console.error("push", st, String((e as Error).message).slice(0, 200));
      }
    }
    return ok;
  } catch (e) { console.error("push geral", (e as Error).message); return 0; }
}

Deno.serve(async (req) => {
  try {
    const { evento, corretor_id, extra = {} } = await req.json().catch(() => ({}));
    if (!EVENTOS.includes(evento) || typeof corretor_id !== "string") return json({ ok: false }, 400);
    const db = admin();
    const carrosselId = typeof extra.carrossel_id === "string" ? extra.carrossel_id : null;
    if (!(await verdadeiro(db, evento, corretor_id, carrosselId))) return json({ ok: false, motivo: "evento não confere" });

    // 1 aviso por evento (por carrossel, nos de publicação/lembrete)
    const chave = `${evento}:${corretor_id}:${carrosselId ?? ""}:${evento === "erro_publicacao" ? String(extra.erro ?? "").slice(0, 60) : ""}`;
    const { error: dup } = await db.from("avisos_enviados").insert({ chave, evento, corretor_id });
    if (dup) return json({ ok: true, repetido: true });

    const { data: u } = await db.auth.admin.getUserById(corretor_id);
    const { data: p } = await db.from("profiles").select("nome, telefone").eq("id", corretor_id).maybeSingle();
    const email = u?.user?.email ?? "", nome = p?.nome ?? "";
    const x: Extra = { titulo: String(extra.titulo ?? "").slice(0, 140) || "seu carrossel", permalink: String(extra.permalink ?? ""), erro: String(extra.erro ?? "").slice(0, 300), quando: String(extra.quando ?? "").slice(0, 10), manual: extra.manual === true, telefone: p?.telefone ?? "" };

    const pm = push(evento, x);
    const nPush = pm ? await enviarPush(db, corretor_id, pm) : 0;

    if (BREVO && REMETENTE) {
      const lista = emails(evento, nome, email, x).filter((m) => m.para);
      let enviados = 0;
      for (const m of lista) if (await enviarEmail(m)) enviados++;
      if (!enviados && lista.length && !nPush) { await db.from("avisos_enviados").delete().eq("chave", chave); return json({ ok: false }, 502); }
      return json({ ok: true, via: "brevo", emails: enviados, push: nPush });
    }
    // sem Brevo: repassa pro n8n no formato antigo
    const r = await fetch(N8N, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ evento, email, nome, titulo: x.titulo, permalink: x.permalink, erro: x.erro }) }).catch(() => null);
    return json({ ok: !!r?.ok, via: "n8n", push: nPush });
  } catch (e) {
    console.error("avisos:", e);
    return json({ error: "Erro interno." }, 500);
  }
});
