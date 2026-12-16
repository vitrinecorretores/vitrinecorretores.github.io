// boas-vindas (16/12/2026): no dia seguinte ao cadastro, pergunta por e-mail (Brevo) se ficou alguma dúvida.
// Roda pelo pg_cron, sem IA e sem depender do claude.ai. Protegida por x-monitor-chave (config_privada.monitor_chave).
// Só escreve para clientes se agente_config.boas_vindas_ativo = 'sim'. Desligada, apenas diz quantos receberiam.
// Body { "teste": true } manda os 3 modelos só para o dono e não escreve para nenhum cliente.
import { createClient } from "npm:@supabase/supabase-js@2";

const BREVO = Deno.env.get("BREVO_API_KEY");
const REMETENTE = Deno.env.get("AVISOS_REMETENTE");
const ADMIN_EMAIL = Deno.env.get("AVISOS_ADMIN_EMAIL") ?? "evandrotorresrj@gmail.com";
const SITE = "https://vitrinecorretores.com.br/";
const EVENTO = "boas_vindas_dia_seguinte";

type Situacao = "novo" | "criou" | "assinou";
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

// ontem em Fortaleza (UTC-3, sem horário de verão), em UTC: [início, fim)
export function ontem(agora = new Date()): [string, string] {
  const local = new Date(agora.getTime() - 3 * 3600_000);
  const hoje = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + 3 * 3600_000;
  return [new Date(hoje - 86_400_000).toISOString(), new Date(hoje).toISOString()];
}

function corpo(nome: string, s: Situacao): string {
  const primeiro = esc((nome || "").trim().split(/\s+/)[0] ?? "");
  const texto = {
    novo: `<p>Vi que você criou sua conta ontem, seja bem-vindo(a)! Conseguiu testar? Ficou alguma dúvida para montar o primeiro post?</p><p>É só entrar em <a href="${SITE}">vitrinecorretores.com.br</a>, escolher um imóvel ou um assunto, e a Vitrine monta tudo.</p>`,
    criou: `<p>Vi que você já criou seu primeiro post na Vitrine. Parabéns! 👏</p><p>Ficou alguma dúvida, por exemplo, para agendar ou conectar o Instagram?</p>`,
    assinou: `<p>Obrigada pela confiança em assinar a Vitrine! 💙</p><p>Ficou alguma dúvida para começar?</p>`,
  }[s];
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1a2e"><p>Oi${primeiro ? `, ${primeiro}` : ""}! Aqui é a Vita, da Vitrine 😊</p>${texto}<p>Se precisar, é só me chamar que eu te ajudo.</p><p>Vita, assistente virtual da Vitrine<br>Responda este e-mail ou chame no <a href="https://wa.me/5585991517218">WhatsApp (85) 99151-7218</a></p></div>`;
}

async function enviar(para: string, nome: string, assunto: string, html: string): Promise<boolean> {
  try {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: { "api-key": BREVO!, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: { name: "Vita da Vitrine", email: REMETENTE }, replyTo: { email: REMETENTE }, to: [{ email: para, name: nome || undefined }], subject: assunto, htmlContent: html }),
    });
    if (!r.ok) console.error("boas-vindas: erro brevo", r.status, (await r.text()).slice(0, 200));
    return r.ok;
  } catch (e) { console.error("boas-vindas: erro brevo", (e as Error).message); return false; }
}

Deno.serve(async (req) => {
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { data: cfg } = await db.from("config_privada").select("valor").eq("chave", "monitor_chave").maybeSingle();
    if (!cfg?.valor || req.headers.get("x-monitor-chave") !== cfg.valor) return json({ ok: false }, 401);
    if (!BREVO || !REMETENTE) { console.error("boas-vindas: erro, Brevo não configurado"); return json({ ok: false, motivo: "sem Brevo" }, 500); }

    const body = await req.json().catch(() => ({}));
    if (body?.teste === true) {
      let enviados = 0;
      for (const s of ["novo", "criou", "assinou"] as Situacao[]) if (await enviar(ADMIN_EMAIL, "Evandro", `[TESTE: ${s}] Ficou alguma dúvida na Vitrine?`, corpo("Evandro", s))) enviados++;
      return json({ ok: enviados === 3, teste: true, enviados });
    }

    // Body { "email_errado": { corretor_id, email } }: pergunta no endereço provável se a pessoa digitou errado no cadastro.
    // Só aceita o mesmo nome antes do @ e cadastro não confirmado; não altera a conta e manda uma única vez.
    if (body?.email_errado) {
      const { corretor_id, email } = body.email_errado;
      const { data: u } = await db.auth.admin.getUserById(String(corretor_id));
      const atual = u?.user?.email ?? "", novo = String(email ?? "").trim().toLowerCase();
      if (!atual || u?.user?.email_confirmed_at || novo === atual || !/^[^@\s]+@[^@\s]+\.[a-z.]+$/.test(novo) || novo.split("@")[0] !== atual.split("@")[0]) return json({ ok: false, motivo: "não confere" }, 400);
      const reserva = `email_errado:${corretor_id}`;
      const { error: dup } = await db.from("avisos_enviados").insert({ chave: reserva, evento: "email_errado", corretor_id });
      if (dup) return json({ ok: false, motivo: "já enviado" });
      const { data: p } = await db.from("profiles").select("nome").eq("id", corretor_id).maybeSingle();
      const primeiro = esc((p?.nome ?? "").trim().split(/\s+/)[0] ?? "");
      const ok = await enviar(novo, p?.nome ?? "", "Está com dificuldade para entrar na Vitrine?", `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1a2e"><p>Oi${primeiro ? `, ${primeiro}` : ""}! Aqui é a Vita, assistente virtual da Vitrine, a plataforma de posts para corretores de imóveis 😊</p><p>Recebemos um cadastro com o e-mail <b>${esc(atual)}</b>, que parece ter sido digitado errado. Por isso, a confirmação da conta não deve ter chegado.</p><p><b>Foi você?</b> Responda este e-mail com um "sim, este é o meu e-mail", e a equipe corrige o cadastro para você conseguir entrar.</p><p>Se tiver qualquer dificuldade ou dúvida, pode responder aqui ou me chamar no <a href="https://wa.me/5585991517218">WhatsApp (85) 99151-7218</a>.</p><p>Se não foi você, é só ignorar esta mensagem.</p><p>Vita, assistente virtual da Vitrine</p></div>`);
      if (!ok) await db.from("avisos_enviados").delete().eq("chave", reserva);
      return json({ ok });
    }

    const { data: chave } = await db.from("agente_config").select("valor").eq("chave", "boas_vindas_ativo").maybeSingle();
    const ativo = chave?.valor === "sim";
    const [de, ate] = ontem();
    const { data: perfis, error } = await db.from("profiles").select("id, nome, email, conta_teste").gte("created_at", de).lt("created_at", ate);
    if (error) throw new Error(error.message);
    const pessoas = (perfis ?? []).filter((p) => p.email && !p.conta_teste && !/^(evandro|vitrinecorretor@)/i.test(p.email));

    let enviados = 0, falhas = 0, repetidos = 0;
    const resumo: string[] = [];
    if (ativo) for (const p of pessoas) {
      // reserva antes de enviar: nunca manda duas vezes para a mesma pessoa
      const reserva = `${EVENTO}:${p.id}`;
      const { error: dup } = await db.from("avisos_enviados").insert({ chave: reserva, evento: EVENTO, corretor_id: p.id });
      if (dup) { if (dup.code === "23505") repetidos++; else { falhas++; console.error("boas-vindas: erro ao reservar", dup.message); } continue; }
      const [{ count }, { data: ass }] = await Promise.all([
        db.from("carrosseis").select("id", { count: "exact", head: true }).eq("corretor_id", p.id),
        db.from("assinaturas").select("status").eq("corretor_id", p.id).eq("status", "ativa").not("teste_equipe", "is", true).limit(1),
      ]);
      const s: Situacao = ass?.length ? "assinou" : count ? "criou" : "novo";
      if (await enviar(p.email, p.nome ?? "", "Ficou alguma dúvida na Vitrine?", corpo(p.nome ?? "", s))) {
        enviados++;
        resumo.push(`${esc(p.nome || p.email)} (${{ novo: "ainda não criou post", criou: "já criou post", assinou: "já assinou" }[s]})`);
      } else { falhas++; await db.from("avisos_enviados").delete().eq("chave", reserva); }
    }
    if (enviados || falhas) await enviar(ADMIN_EMAIL, "Evandro", `Vitrine: ${enviados} boas-vindas enviada(s)`, `<p>Cadastros de ontem que receberam e-mail: ${resumo.join(", ") || "nenhum"}.</p>${falhas ? `<p><b>${falhas} não foi(ram) enviada(s)</b>. Veja os logs da função boas-vindas.</p>` : ""}`);
    return json({ ok: !falhas, ativo, de, ate, cadastros: pessoas.length, enviados, repetidos, falhas });
  } catch (e) {
    console.error("boas-vindas: erro", (e as Error).message);
    return json({ ok: false }, 500);
  }
});
