import crypto from 'node:crypto';
import { json, localDate } from './util.js';
import { configured, hasConsent } from './notify.js';
import { revokeConsent } from './users.js';
import { getSettings } from './db.js';

/** Modelos (categoria UTILITY) que precisam ser aprovados pela Meta. */
export const TEMPLATE_DEFS = [
  { name: 'collab_nova_tarefa', body: 'Olá, {{1}}. Uma nova demanda foi atribuída a você no Collab.\n\nTarefa: {{2}}\nResumo: {{3}}\nAtribuída por: {{4}}\nPrazo de entrega: {{5}}\nPrioridade: {{6}}\n\nAcesse a tarefa pelo link: {{7}}\n\nPara não receber mais avisos, responda SAIR.',
    example: ['Ana', 'Enviar proposta', 'Preparar e enviar a proposta ao cliente', 'Marcos Lima', '15/12/2026', 'Alta', 'https://exemplo.com.br/t/1'] },
  { name: 'collab_prazo_alterado', body: 'Olá, {{1}}. O prazo de uma demanda sua foi alterado no Collab.\n\nTarefa: {{2}}\nPrazo anterior: {{3}}\nNovo prazo: {{4}}\nAlterado por: {{5}}\n\nAcesse a tarefa pelo link: {{6}}\n\nPara não receber mais avisos, responda SAIR.',
    example: ['Ana', 'Enviar proposta', '15/12/2026', '18/12/2026', 'Marcos Lima', 'https://exemplo.com.br/t/1'] },
  { name: 'collab_atualizacao', body: 'Olá, {{1}}. Há uma nova atualização em uma demanda no Collab.\n\nTarefa: {{2}}\nEnviada por: {{3}}\nMensagem: {{4}}\n\nAcesse a tarefa pelo link: {{5}}\n\nPara não receber mais avisos, responda SAIR.',
    example: ['Ana', 'Enviar proposta', 'Marcos Lima', 'O cliente pediu a inclusão do frete.', 'https://exemplo.com.br/t/1'] },
  { name: 'collab_lembrete', body: 'Olá, {{1}}. Aviso de prazo do Collab: uma demanda sua {{2}}.\n\nTarefa: {{3}}\nPrazo de entrega: {{4}}\nStatus atual: {{5}}\n\nAcesse a tarefa pelo link: {{6}}\n\nPara não receber mais avisos, responda SAIR.',
    example: ['Ana', 'vence em 2 dias', 'Enviar proposta', '15/12/2026', 'Em andamento', 'https://exemplo.com.br/t/1'] }
];

const BACKOFF = [60e3, 5 * 60e3, 30 * 60e3, 2 * 3600e3];
// Limites de taxa e indisponibilidade temporária da API.
const RETRY_CODES = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131048, 131056, 133004]);

export function set(db, id, status, error = null, extra = {}) {
  db.run('UPDATE outbox SET status=?,error=?,wamid=COALESCE(?,wamid),next_at=COALESCE(?,next_at),updated_at=? WHERE id=?',
    status, error, extra.wamid ?? null, extra.nextAt ?? null, Date.now(), id);
}

/** Confere no momento do envio se o aviso ainda faz sentido. */
export function obsolete(ctx, o, user) {
  const t = ctx.db.get('SELECT * FROM tasks WHERE id=?', o.task_id);
  if (!user?.active) return 'Pessoa desativada';
  if (!t || t.archived_at) return 'Tarefa arquivada';
  const link = ctx.db.get('SELECT kind FROM task_users WHERE task_id=? AND user_id=?', o.task_id, o.user_id);
  if (['atribuicao', 'prazo', 'lembrete', 'atraso'].includes(o.kind) && link?.kind !== 'responsavel') return 'Pessoa não é mais responsável';
  if (['mencao', 'comentario'].includes(o.kind) && !link && user.role === 'colaborador') return 'Pessoa sem acesso à tarefa';
  if (['lembrete', 'atraso'].includes(o.kind)) {
    const meta = json(o.meta, {});
    if (t.completed_at) return 'Tarefa concluída';
    if (meta.due !== t.due) return 'Prazo alterado';
    if (meta.day !== localDate(Date.now(), ctx.cfg.tz)) return 'Lembrete vencido';
    if (!getSettings(ctx.db).remindersOn) return 'Lembretes desativados';
  }
  return null;
}

export async function processOutbox(ctx, fetchImpl = fetch) {
  const { db, cfg } = ctx;
  if (!configured(cfg)) return;
  const due = db.all("SELECT id FROM outbox WHERE status='pendente' AND channel='whatsapp' AND next_at<=? ORDER BY id LIMIT 20", Date.now());
  for (const { id } of due) {
    const o = db.get("SELECT * FROM outbox WHERE id=? AND status='pendente'", id);
    if (!o) continue;
    const user = db.get('SELECT * FROM users WHERE id=?', o.user_id);
    const why = obsolete(ctx, o, user);
    if (why) { set(db, id, 'cancelada', why); continue; }
    if (!hasConsent(user)) { set(db, id, 'sem_consentimento', 'A pessoa não autorizou o envio.'); continue; }
    db.run("UPDATE outbox SET status='enviando',attempts=attempts+1,updated_at=? WHERE id=?", Date.now(), id);
    const retry = error => o.attempts >= BACKOFF.length ? set(db, id, 'falhou', error) : set(db, id, 'pendente', error, { nextAt: Date.now() + BACKOFF[o.attempts] });
    let res, data;
    try {
      res = await fetchImpl(`${cfg.wa.base}/${cfg.wa.version}/${cfg.wa.phoneId}/messages`, {
        method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${cfg.wa.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', to: user.phone.slice(1), type: 'template',
          template: { name: o.template, language: { code: cfg.wa.language },
            components: [{ type: 'body', parameters: json(o.params, []).map(text => ({ type: 'text', text })) }] } })
      });
      data = await res.json().catch(() => ({}));
    } catch (e) {
      // Sem resposta não dá para saber se a Meta aceitou. Só repete quando a conexão nem foi aberta.
      const code = e.cause?.code;
      if (['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)) retry(`Sem conexão (${code})`);
      else set(db, id, 'falhou', 'Sem confirmação da Meta. Confira antes de reenviar.');
      continue;
    }
    const wamid = data?.messages?.[0]?.id;
    if (res.ok && wamid) { set(db, id, 'enviada', null, { wamid }); continue; }
    const code = data?.error?.code;
    const message = `${code ?? res.status}: ${data?.error?.error_data?.details || data?.error?.message || 'Resposta inesperada'}`.slice(0, 400);
    if (res.status === 429 || res.status >= 500 || RETRY_CODES.has(code)) retry(message); else set(db, id, 'falhou', message);
  }
}
/** Mensagens interrompidas por uma queda do servidor não são reenviadas sozinhas. */
export const recoverOutbox = db => db.run("UPDATE outbox SET status='falhou',error='Envio interrompido. Confira antes de reenviar.' WHERE status='enviando'");

export function verifySignature(secret, raw, header) {
  if (!secret || typeof header !== 'string') return false;
  const expected = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex'));
  const got = Buffer.from(header);
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}
// No Brasil o identificador do WhatsApp pode vir sem o nono dígito.
const key = phone => { const d = String(phone).replace(/\D/g, ''); return d.startsWith('55') && d.length === 13 && d[4] === '9' ? d.slice(0, 4) + d.slice(5) : d; };
const RANK = { pendente: 0, enviando: 1, enviada: 2, falhou: 3, entregue: 3, lida: 4 };
export function handleWebhook(ctx, payload) {
  const { db } = ctx;
  for (const entry of payload?.entry || []) for (const change of entry.changes || []) {
    const value = change.value || {};
    if (value.metadata?.phone_number_id && ctx.cfg.wa.phoneId && value.metadata.phone_number_id !== ctx.cfg.wa.phoneId) continue;
    for (const s of value.statuses || []) {
      const status = { sent: 'enviada', delivered: 'entregue', read: 'lida', failed: 'falhou' }[s.status];
      const o = status && db.get('SELECT * FROM outbox WHERE wamid=?', s.id);
      if (!o || (RANK[status] ?? 0) <= (RANK[o.status] ?? 0)) continue;
      const err = s.errors?.[0];
      set(db, o.id, status, err ? `${err.code}: ${err.error_data?.details || err.title}`.slice(0, 400) : null);
    }
    for (const m of value.messages || []) {
      const reply = String(m.text?.body || m.button?.text || '').trim().toUpperCase().replace(/[.!]+$/, '');
      if (!['SAIR', 'PARAR', 'CANCELAR', 'STOP'].includes(reply)) continue;
      for (const u of db.all("SELECT * FROM users WHERE phone<>''")) if (key(u.phone) === key(m.from)) revokeConsent(db, u, `Resposta "${reply}" pelo WhatsApp`);
    }
  }
}
