import { getSettings } from './db.js';
import { brDate, PRIORITIES, URGENCIES } from './util.js';
import { mailConfigured } from './mail.js';

const clip = (v, n) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim(); return !s ? '—' : s.length > n ? s.slice(0, n - 1) + '…' : s; };
export const configured = cfg => Boolean(cfg.wa.token && cfg.wa.phoneId);
export const taskLink = (cfg, id) => `${cfg.appUrl}/t/${id}`;
export const hasConsent = u => Boolean(u.phone && u.wa_optin_at && u.wa_optin_phone === u.phone);

export function addNotice(db, userId, taskId, type, message) {
  db.run('INSERT INTO notices(user_id,task_id,type,text,at) VALUES(?,?,?,?,?)', userId, taskId, type, message, Date.now());
}

/** Coloca uma mensagem na fila. Retorna false se a mesma chave já existir. */
export function enqueue({ db, cfg }, { user, taskId, kind, template, params, meta = {}, dedupe = null }) {
  let status = 'pendente', error = null;
  if (!configured(cfg)) { status = 'nao_configurado'; error = 'Integração com WhatsApp ainda não configurada.'; }
  else if (!hasConsent(user)) { status = 'sem_consentimento'; error = user.phone ? 'A pessoa ainda não autorizou o envio.' : 'Sem número cadastrado.'; }
  const now = Date.now();
  const clean = params.map(([v, n]) => clip(v, n));
  const insert = (channel, st, err, key) => db.run(`INSERT OR IGNORE INTO outbox(user_id,task_id,kind,template,params,meta,dedupe,status,next_at,error,created_at,updated_at,channel)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, user.id, taskId, kind, template, JSON.stringify(clean), JSON.stringify(meta), key, st, now, err, now, now, channel).changes > 0;
  const isNew = insert('whatsapp', status, error, dedupe);
  // O mesmo aviso também vai por e-mail, quando o envio de e-mail está configurado e ligado.
  if (isNew && mailConfigured(cfg) && getSettings(db).emailOn) insert('email', 'pendente', null, dedupe ? `${dedupe}:email` : null);
  return isNew;
}

const first = u => u.name.split(' ')[0];
export function notifyAssigned(ctx, userId, task, actor) {
  const user = activeUser(ctx.db, userId); if (!user || userId === actor.id) return;
  addNotice(ctx.db, userId, task.id, 'atribuicao', `${actor.name} atribuiu a você: ${task.title}`);
  const level = (PRIORITIES[task.priority] || PRIORITIES['']) + (task.urgency !== 'normal' ? ` · ${URGENCIES[task.urgency]}` : '');
  enqueue(ctx, { user, taskId: task.id, kind: 'atribuicao', template: 'collab_nova_tarefa',
    params: [[first(user), 40], [task.title, 150], [task.description || 'Sem descrição', 160], [actor.name, 60], [brDate(task.due), 20], [level, 40], [taskLink(ctx.cfg, task.id), 200]] });
}
export function notifyDue(ctx, userId, task, oldDue, actor) {
  const user = activeUser(ctx.db, userId); if (!user || userId === actor.id) return;
  addNotice(ctx.db, userId, task.id, 'prazo', `${actor.name} mudou o prazo de ${task.title}: ${brDate(oldDue)} → ${brDate(task.due)}`);
  // Substitui avisos de prazo ainda não enviados.
  ctx.db.run("UPDATE outbox SET status='cancelada',error='Substituída por prazo mais novo',updated_at=? WHERE user_id=? AND task_id=? AND kind='prazo' AND status='pendente'", Date.now(), userId, task.id);
  enqueue(ctx, { user, taskId: task.id, kind: 'prazo', template: 'collab_prazo_alterado',
    params: [[first(user), 40], [task.title, 150], [brDate(oldDue), 20], [brDate(task.due), 20], [actor.name, 60], [taskLink(ctx.cfg, task.id), 200]] });
}
export function notifyComment(ctx, userId, task, actor, body, { mentioned, important, commentId }) {
  const user = activeUser(ctx.db, userId); if (!user || userId === actor.id) return;
  const type = mentioned ? 'mencao' : 'comentario';
  const what = mentioned ? 'mencionou você em' : important ? 'publicou uma atualização importante em' : 'comentou em';
  addNotice(ctx.db, userId, task.id, type, `${actor.name} ${what} ${task.title}`);
  const mode = getSettings(ctx.db).commentsWa;
  if (mode === 'nenhum' || (mode === 'importantes' && !mentioned && !important)) return;
  enqueue(ctx, { user, taskId: task.id, kind: type, template: 'collab_atualizacao', dedupe: `comentario:${commentId}:${userId}`,
    params: [[first(user), 40], [task.title, 150], [actor.name, 60], [body, 200], [taskLink(ctx.cfg, task.id), 200]] });
}
/** Avisos do fluxo de revisão: 'revisao' (aguardando o gestor), 'ajustes' e 'aprovacao' (resposta ao time). */
export function notifyReview(ctx, userId, task, actor, kind, body = '') {
  const user = activeUser(ctx.db, userId); if (!user || userId === actor.id) return;
  const text = { revisao: `${actor.name} enviou para revisão: ${task.title}`, ajustes: `${actor.name} pediu ajustes em ${task.title}`, aprovacao: `${actor.name} aprovou ${task.title}` }[kind];
  addNotice(ctx.db, userId, task.id, kind, text);
  enqueue(ctx, { user, taskId: task.id, kind, template: 'collab_atualizacao', dedupe: `${kind}:${task.id}:${userId}:${Date.now()}`,
    params: [[first(user), 40], [task.title, 150], [actor.name, 60], [body || (kind === 'revisao' ? 'Aguardando a sua revisão.' : 'Sem mensagem.'), 200], [taskLink(ctx.cfg, task.id), 200]] });
}
/** Pedido recebido pelo formulário público: avisa os gestores. */
export function notifyRequest(ctx, userId, task, who, body) {
  const user = activeUser(ctx.db, userId); if (!user) return;
  addNotice(ctx.db, userId, task.id, 'pedido', `Novo pedido de ${who}: ${task.title}`);
  enqueue(ctx, { user, taskId: task.id, kind: 'pedido', template: 'collab_atualizacao', dedupe: `pedido:${task.id}:${userId}`,
    params: [[first(user), 40], [task.title, 150], [who, 60], [body || 'Sem detalhes.', 200], [taskLink(ctx.cfg, task.id), 200]] });
}
const activeUser = (db, id) => db.get('SELECT * FROM users WHERE id=? AND active=1', id);
