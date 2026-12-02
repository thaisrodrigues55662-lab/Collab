// Envio de e-mail por API (Brevo ou Resend), sem dependências externas.
import { esc } from './util.js';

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
