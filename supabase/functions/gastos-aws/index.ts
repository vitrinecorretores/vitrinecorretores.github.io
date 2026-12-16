// gastos-aws (16/12/2026): segunda e quinta, lê o orçamento da AWS e avisa o dono por e-mail se o gasto estiver alto.
// Só leitura (AWS Budgets). Sem IA e sem claude.ai. Protegida por x-monitor-chave (config_privada.monitor_chave).
// Precisa dos secrets AWS_GASTOS_KEY_ID e AWS_GASTOS_SECRET (usuário IAM só com AWSBudgetsReadOnlyAccess).
// Body { "teste": true } sempre manda o resumo; { "conexao": true } só confere, com chave falsa, se a AWS responde.
import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const CONTA = "938415825188", ORCAMENTO = "Vitrine-limite-mensal";
const BREVO = Deno.env.get("BREVO_API_KEY");
const REMETENTE = Deno.env.get("AVISOS_REMETENTE");
const ADMIN_EMAIL = Deno.env.get("AVISOS_ADMIN_EMAIL") ?? "evandrotorresrj@gmail.com";
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const us = (n: number) => `US$ ${n.toFixed(2).replace(".", ",")}`;

async function budgets(id: string, segredo: string) {
  const aws = new AwsClient({ accessKeyId: id, secretAccessKey: segredo, region: "us-east-1", service: "budgets", retries: 1 });
  const r = await aws.fetch("https://budgets.amazonaws.com/", {
    method: "POST", signal: AbortSignal.timeout(20000),
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": "AWSBudgetServiceGateway.DescribeBudgets" },
    body: JSON.stringify({ AccountId: CONTA }),
  });
  return { ok: r.ok, status: r.status, corpo: await r.text() };
}
async function email(assunto: string, html: string): Promise<boolean> {
  if (!BREVO || !REMETENTE) { console.error("gastos-aws: erro, Brevo não configurado"); return false; }
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", signal: AbortSignal.timeout(15000),
    headers: { "api-key": BREVO, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ sender: { name: "Vitrine", email: REMETENTE }, to: [{ email: ADMIN_EMAIL }], subject: assunto, htmlContent: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1a2e">${html}</div>` }),
  });
  if (!r.ok) console.error("gastos-aws: erro brevo", r.status, (await r.text()).slice(0, 200));
  return r.ok;
}

Deno.serve(async (req) => {
  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { data: cfg } = await db.from("config_privada").select("valor").eq("chave", "monitor_chave").maybeSingle();
    if (!cfg?.valor || req.headers.get("x-monitor-chave") !== cfg.valor) return json({ ok: false }, 401);
    const body = await req.json().catch(() => ({}));
    if (body?.conexao === true) { const r = await budgets("AKIAIOSFODNN7EXAMPLE", "chave-falsa-so-para-teste"); return json({ status: r.status, corpo: r.corpo.slice(0, 200) }); }

    const id = (Deno.env.get("AWS_GASTOS_KEY_ID") ?? "").trim(), segredo = (Deno.env.get("AWS_GASTOS_SECRET") ?? "").trim();
    if (!id || !segredo) return json({ ok: true, configurado: false });

    const r = await budgets(id, segredo);
    if (!r.ok) {
      console.error("gastos-aws: erro AWS", r.status, r.corpo.slice(0, 200));
      await db.rpc("registrar_alerta", { p_tipo: "auto_gastos_aws", p_mensagem: `Não consegui ler os gastos da AWS (${r.status}). ${r.corpo.slice(0, 160)}`, p_origem: "gastos-aws" });
      return json({ ok: false, status: r.status, erro: r.corpo.slice(0, 200) }, 502);
    }
    await db.rpc("resolver_alerta", { p_tipo: "auto_gastos_aws" });
    const b = (JSON.parse(r.corpo).Budgets ?? []).find((x: { BudgetName: string }) => x.BudgetName === ORCAMENTO);
    if (!b) return json({ ok: false, erro: "orçamento não encontrado" }, 502);
    const gasto = Number(b.CalculatedSpend?.ActualSpend?.Amount ?? 0), limite = Number(b.BudgetLimit?.Amount ?? 45);

    // ritmo do mês (Fortaleza); só projeta a partir do 3º dia, antes disso o número engana
    const h = new Date(Date.now() - 3 * 3600_000), dia = h.getUTCDate();
    const diasMes = new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth() + 1, 0)).getUTCDate();
    const projecao = dia >= 3 ? gasto / dia * diasMes : null;
    const alto = gasto >= limite / 2 || (projecao ?? 0) > limite;
    const mes = `${h.getUTCFullYear()}-${String(h.getUTCMonth() + 1).padStart(2, "0")}`;

    // no máximo um resumo por mês e um aviso de gasto alto por semana
    const { data: ja } = await db.from("avisos_enviados").select("chave, created_at").like("chave", "gastos_aws:%").gte("created_at", new Date(Date.now() - 32 * 86_400_000).toISOString());
    const temMes = ja?.some((x) => x.chave.startsWith(`gastos_aws:${mes}:`));
    const altoRecente = ja?.some((x) => x.chave.includes(":alto:") && Date.now() - new Date(x.created_at).getTime() < 6.5 * 86_400_000);
    const motivo = body?.teste === true ? "teste" : alto && !altoRecente ? "alto" : !temMes ? "resumo" : null;
    let enviado = false;
    if (motivo) {
      enviado = await email(alto ? `⚠️ Vitrine: gasto da AWS em ${us(gasto)} neste mês` : `Vitrine: gastos da AWS (${us(gasto)} neste mês)`,
        `<p><b>Gasto no mês:</b> ${us(gasto)} de ${us(limite)} (${Math.round(gasto / limite * 100)}%)<br><b>No ritmo atual, o mês fecha em:</b> ${projecao === null ? "ainda é cedo para estimar" : us(projecao)}</p>${alto ? "<p><b>O que fazer:</b> veja se o uso pessoal do Claude pela AWS aumentou. Os créditos também pagam a Vitrine.</p>" : "<p>Está tudo dentro do limite. Nada a fazer.</p>"}<p>Os valores da AWS atrasam cerca de um dia. O saldo dos créditos aparece em <a href="https://us-east-1.console.aws.amazon.com/costmanagement/home#/credits">Credits</a>.</p>`);
      if (enviado && motivo !== "teste") await db.from("avisos_enviados").insert({ chave: `gastos_aws:${mes}:${motivo}:${Date.now()}`, evento: "gastos_aws" });
    }
    return json({ ok: true, gasto, limite, projecao, alto, motivo, enviado });
  } catch (e) {
    console.error("gastos-aws: erro", (e as Error).message);
    return json({ ok: false }, 500);
  }
});
