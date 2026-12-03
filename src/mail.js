// Envio de e-mail por API (Brevo ou Resend), sem dependências externas.
import { esc, json } from './util.js';
import { getSettings } from './db.js';

export const mailConfigured = cfg => Boolean(cfg.mail.provider && cfg.mail.key && cfg.mail.from);

export async function sendMail(cfg, fetchImpl, { to, subject, html, text }) {
  const m = cfg.mail;
  if (!mailConfigured(cfg)) return { ok: false, error: 'O envio de e-mail ainda não foi configurado.' };
  try {
    const brevo = m.provider === 'brevo';
    const url = brevo ? `${m.base || 'https://api.brevo.com'}/v3/smtp/email` : `${m.base || 'https://api.resend.com'}/emails`;
    const body = brevo
      ? { sender: { name: m.fromName, email: m.from }, to: [{ email: to }], subject, htmlContent: html, textContent: text }
      : { from: `${m.fromName} <${m.from}>`, to: [to], subject, html, text };
    const res = await fetchImpl(url, {
      method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(brevo ? { 'api-key': m.key } : { Authorization: `Bearer ${m.key}` }) },
      body: JSON.stringify(body)
    });
    if (res.ok) return { ok: true };
    const data = await res.json().catch(() => ({}));
    return { ok: false, error: String(data.message || data.error || `Erro ${res.status} no serviço de e-mail`).slice(0, 300) };
  } catch (e) {
    return { ok: false, error: 'Não foi possível contatar o serviço de e-mail.' };
  }
}

/** Moldura visual comum a todos os e-mails do Collab (logo, faixa de cor, botão e rodapé). */
export function layout({ appUrl, company, heading, intro, body = '', button, note = '', link }) {
  const logo = `${String(appUrl || '').replace(/\/$/, '')}/logo.png`;
  const grad = 'background-color:#7c2cc0;background-image:linear-gradient(90deg,#5b21b6,#c0149f 60%,#d9153f)';
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#f4f1fb;font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:#1d1a33">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(intro)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1fb"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e6e2f3">
<tr><td align="center" style="${grad};padding:26px 20px 22px">
<img src="${esc(logo)}" width="72" height="72" alt="Collab" style="display:block;border-radius:36px;background:#ffffff;border:0;margin:0 auto 10px">
<div style="font-size:24px;font-weight:700;color:#ffffff;letter-spacing:.3px">Collab</div>
<div style="font-size:12px;color:#f1e8ff;margin-top:2px">Trabalhe conectado. Evolua juntos.</div></td></tr>
<tr><td style="padding:30px 30px 8px">
<h1 style="font-size:21px;line-height:1.3;margin:0 0 14px;color:#1d1a33">${esc(heading)}</h1>
<p style="font-size:15px;line-height:1.6;margin:0 0 16px;color:#34304f">${esc(intro)}</p>${body}
${button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:26px 0 8px"><tr><td align="center" style="border-radius:10px;${grad}"><a href="${esc(link)}" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px">${esc(button)}</a></td></tr></table>` : ''}
${note ? `<p style="font-size:13px;line-height:1.6;color:#6b6785;margin:16px 0 0">${note}</p>` : ''}</td></tr>
<tr><td style="padding:22px 30px 26px"><div style="border-top:1px solid #ece8f6;padding-top:16px;font-size:12px;line-height:1.5;color:#8a86a3">${esc(company)} · Mensagem automática do Collab.<br>Não responda a este e-mail.</div></td></tr>
</table></td></tr></table></body></html>`;
}

export function inviteMail({ company, name, link, days, reset, appUrl }) {
  const heading = reset ? 'Defina uma nova senha' : `Bem-vindo(a) ao Collab, ${name.split(' ')[0]}!`;
  const lead = reset ? `Recebemos um pedido para criar uma nova senha de acesso ao Collab de ${company}.` : `${company} usa o Collab para organizar tarefas, prazos e entregas da equipe. Seu acesso já está pronto: falta só criar a sua senha.`;
  const html = layout({ appUrl, company, heading, intro: lead, link, button: reset ? 'Criar nova senha' : 'Criar minha senha e entrar',
    note: `Este link vale por ${days} dias e só pode ser usado uma vez. Se o botão não funcionar, copie e cole este endereço no navegador:<br><span style="word-break:break-all;color:#6d28d9">${esc(link)}</span><br><br>Se você não esperava este e-mail, pode ignorá-lo com segurança.` });
  const plain = `Olá, ${name}!\n\n${lead}\n\nCrie sua senha e entre pelo link (vale por ${days} dias, uso único):\n${link}\n\nSe você não esperava este e-mail, ignore-o.`;
  return { subject: reset ? 'Collab: defina sua nova senha' : `Convite para o Collab de ${company}`, html, text: plain };
}

// ---------- avisos de tarefa por e-mail ----------
import { set, obsolete } from './whatsapp.js';

const BACKOFF = [60e3, 5 * 60e3, 30 * 60e3];
/** Monta o e-mail a partir dos mesmos dados do aviso de WhatsApp. */
export function noticeMail(o, company, appUrl) {
  const p = json(o.params, []);
  const rows = (...pairs) => pairs.filter(([, v]) => v && v !== '—').map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#6b6785;vertical-align:top">${esc(k)}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join('');
  let subject, intro, table, link;
  if (o.template === 'collab_nova_tarefa') {
    const [, title, desc, who, due, level, url] = p; link = url;
    subject = `Nova tarefa para você: ${title}`; intro = 'Uma nova demanda foi atribuída a você no Collab.';
    table = rows(['Tarefa', title], ['Resumo', desc], ['Atribuída por', who], ['Data de entrega', due], ['Classificação', level]);
  } else if (o.template === 'collab_prazo_alterado') {
    const [, title, oldDue, newDue, who, url] = p; link = url;
    subject = `Prazo alterado: ${title}`; intro = 'O prazo de uma demanda sua foi alterado.';
    table = rows(['Tarefa', title], ['Prazo anterior', oldDue], ['Novo prazo', newDue], ['Alterado por', who]);
  } else if (o.template === 'collab_atualizacao') {
    const [, title, who, body, url] = p; link = url;
    const K = { mencao: ['Você foi mencionado', 'Você foi mencionado em uma demanda.'], revisao: ['Aguardando sua revisão', 'Uma tarefa foi enviada e está aguardando a sua revisão.'],
      ajustes: ['Ajustes solicitados', 'O gestor pediu ajustes nesta tarefa. Veja a mensagem abaixo.'], aprovacao: ['Tarefa aprovada', 'Boa notícia: a tarefa foi aprovada.'], pedido: ['Novo pedido recebido', 'Um novo pedido chegou pelo formulário e aguarda um responsável.'] }[o.kind] || ['Novo comentário', 'Há uma nova atualização em uma demanda.'];
    subject = `${K[0]}: ${title}`; intro = K[1];
    table = rows(['Tarefa', title], ['Enviada por', who], ['Mensagem', body]);
  } else {
    const [, situation, title, due, status, url] = p; link = url;
    subject = `Prazo: ${title} ${situation}`; intro = `Aviso de prazo: uma demanda sua ${situation}.`;
    table = rows(['Tarefa', title], ['Data de entrega', due], ['Status atual', status]);
  }
  const first = p[0];
  const tbl = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px;line-height:1.5;width:100%;background:#f8f6fd;border-radius:12px;margin:0 0 6px"><tr><td style="padding:12px 16px"><table role="presentation" cellpadding="0" cellspacing="0" style="font-size:14px;line-height:1.5">${table}</table></td></tr></table>`;
  const html = layout({ appUrl, company, heading: subject, intro: `Olá, ${first}. ${intro}`, body: tbl, button: 'Abrir a tarefa', link });
  const plain = `Olá, ${first}.\n${intro}\n\n${p.join('\n')}\n\nAbrir a tarefa: ${link}`;
  return { subject, html, text: plain };
}

export async function processMail(ctx, fetchImpl = fetch) {
  const { db, cfg } = ctx;
  if (!mailConfigured(cfg)) return;
  const rows = db.all("SELECT id FROM outbox WHERE status='pendente' AND channel='email' AND next_at<=? ORDER BY id LIMIT 20", Date.now());
  for (const { id } of rows) {
    const o = db.get("SELECT * FROM outbox WHERE id=? AND status='pendente'", id);
    if (!o) continue;
    const user = db.get('SELECT * FROM users WHERE id=?', o.user_id);
    const why = obsolete(ctx, o, user);
    if (why) { set(db, id, 'cancelada', why); continue; }
    db.run("UPDATE outbox SET status='enviando',attempts=attempts+1,updated_at=? WHERE id=?", Date.now(), id);
    const r = await sendMail(cfg, fetchImpl, { to: user.email, ...noticeMail(o, getSettings(db).company, cfg.appUrl) });
    if (r.ok) set(db, id, 'enviada');
    else if (o.attempts < BACKOFF.length && !/inv[aá]lid|unauthor|key/i.test(r.error || '')) set(db, id, 'pendente', r.error, { nextAt: Date.now() + BACKOFF[o.attempts] });
    else set(db, id, 'falhou', r.error);
  }
}
