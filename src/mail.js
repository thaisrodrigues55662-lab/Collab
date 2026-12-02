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

export function inviteMail({ company, name, link, days, reset }) {
  const title = reset ? 'Defina uma nova senha' : `Você foi convidado(a) para o Collab`;
  const lead = reset ? `Recebemos um pedido para criar uma nova senha de acesso ao Collab de ${company}.` : `${company} usa o Collab para organizar tarefas e prazos da equipe. Seu acesso já está pronto: falta só criar a sua senha.`;
  const html = `<!doctype html><html><body style="margin:0;background:#f6f5fb;font-family:Arial,Helvetica,sans-serif;color:#1d1a33">
<div style="max-width:520px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border-radius:14px;padding:28px;border:1px solid #e6e2f3">
<p style="font-size:20px;font-weight:bold;margin:0 0 4px;color:#6d28d9">Collab</p><p style="margin:0 0 20px;font-size:12px;color:#6b6785">Trabalhe conectado. Evolua juntos.</p>
<h1 style="font-size:20px;margin:0 0 12px">${esc(title)}</h1><p style="line-height:1.5">Olá, ${esc(name)}!</p><p style="line-height:1.5">${esc(lead)}</p>
<p style="margin:24px 0"><a href="${esc(link)}" style="background:#6d28d9;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">Criar minha senha e entrar</a></p>
<p style="font-size:13px;line-height:1.5;color:#6b6785">Este link vale por ${days} dias e só pode ser usado uma vez. Se o botão não funcionar, copie e cole este endereço no navegador:<br><span style="word-break:break-all">${esc(link)}</span></p>
<p style="font-size:12px;color:#6b6785;margin-top:20px">Se você não esperava este e-mail, pode ignorá-lo.</p></div></div></body></html>`;
  const plain = `Olá, ${name}!\n\n${lead}\n\nCrie sua senha e entre pelo link (vale por ${days} dias, uso único):\n${link}\n\nSe você não esperava este e-mail, ignore-o.`;
  return { subject: reset ? 'Collab: defina sua nova senha' : `Convite para o Collab de ${company}`, html, text: plain };
}

// ---------- avisos de tarefa por e-mail ----------
import { set, obsolete } from './whatsapp.js';

const BACKOFF = [60e3, 5 * 60e3, 30 * 60e3];
/** Monta o e-mail a partir dos mesmos dados do aviso de WhatsApp. */
export function noticeMail(o, company) {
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
      ajustes: ['Ajustes solicitados', 'O gestor pediu ajustes nesta tarefa. Veja a mensagem abaixo.'], aprovacao: ['Tarefa aprovada', 'Boa notícia: a tarefa foi aprovada.'] }[o.kind] || ['Novo comentário', 'Há uma nova atualização em uma demanda.'];
    subject = `${K[0]}: ${title}`; intro = K[1];
    table = rows(['Tarefa', title], ['Enviada por', who], ['Mensagem', body]);
  } else {
    const [, situation, title, due, status, url] = p; link = url;
    subject = `Prazo: ${title} ${situation}`; intro = `Aviso de prazo: uma demanda sua ${situation}.`;
    table = rows(['Tarefa', title], ['Data de entrega', due], ['Status atual', status]);
  }
  const first = p[0];
  const html = `<!doctype html><html><body style="margin:0;background:#f6f5fb;font-family:Arial,Helvetica,sans-serif;color:#1d1a33"><div style="max-width:520px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border-radius:14px;padding:26px;border:1px solid #e6e2f3">
<p style="font-size:20px;font-weight:bold;margin:0 0 16px;color:#6d28d9">Collab</p><p style="line-height:1.5;margin:0 0 6px">Olá, ${esc(first)}.</p><p style="line-height:1.5;margin:0 0 14px">${esc(intro)}</p>
<table style="border-collapse:collapse;font-size:14px;line-height:1.45">${table}</table>
<p style="margin:22px 0"><a href="${esc(link)}" style="background:#6d28d9;color:#fff;text-decoration:none;padding:11px 20px;border-radius:8px;font-weight:bold;display:inline-block">Abrir a tarefa</a></p>
<p style="font-size:12px;color:#6b6785;margin:0">${esc(company)} · Aviso automático do Collab</p></div></div></body></html>`;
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
    const r = await sendMail(cfg, fetchImpl, { to: user.email, ...noticeMail(o, getSettings(db).company) });
    if (r.ok) set(db, id, 'enviada');
    else if (o.attempts < BACKOFF.length && !/inv[aá]lid|unauthor|key/i.test(r.error || '')) set(db, id, 'pendente', r.error, { nextAt: Date.now() + BACKOFF[o.attempts] });
    else set(db, id, 'falhou', r.error);
  }
}
