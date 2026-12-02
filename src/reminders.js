import { getSettings } from './db.js';
import { localDate, localHour, daysBetween, brDate, json, CATEGORIES } from './util.js';
import { enqueue, addNotice, taskLink, configured, hasConsent } from './notify.js';

/**
 * Cria os lembretes devidos neste momento. Pode ser chamada quantas vezes for preciso:
 * a chave única de cada envio impede repetição.
 *   2 dias antes · no dia · 1º dia de atraso · depois a cada N dias, até o limite.
 */
export function runReminders(ctx, now = Date.now()) {
  const { db, cfg } = ctx;
  const s = getSettings(db);
  if (!s.remindersOn || localHour(now, cfg.tz) < s.reminderHour) return 0;
  const today = localDate(now, cfg.tz);
  const rows = db.all(`SELECT t.id task_id,t.title,t.due,t.col_id,b.columns,u.* FROM tasks t JOIN boards b ON b.id=t.board_id
    JOIN task_users x ON x.task_id=t.id AND x.kind='responsavel' JOIN users u ON u.id=x.user_id
    WHERE t.archived_at IS NULL AND t.completed_at IS NULL AND t.due<>'' AND u.active=1`);
  let created = 0;
  for (const r of rows) {
    const left = daysBetween(today, r.due);
    const base = `${r.task_id}:${r.id}:${r.due}`;
    let kind = 'lembrete', key, situation;
    if (left === 2) { key = `antes:${base}`; situation = 'vence em 2 dias'; }
    else if (left === 0) { key = `dia:${base}`; situation = 'vence hoje'; }
    else if (left < 0) {
      kind = 'atraso';
      const sent = db.all("SELECT meta,status FROM outbox WHERE kind='atraso' AND task_id=? AND user_id=? ORDER BY id", r.task_id, r.id)
        .map(o => ({ ...json(o.meta, {}), status: o.status })).filter(m => m.due === r.due);
      if (sent.length) {
        if (daysBetween(sent.at(-1).day, today) < s.repeatDays) continue;
        // Avisos que não puderam sair pelo WhatsApp não gastam o limite de quem já pode recebê-los.
        const counted = configured(cfg) && hasConsent(r) ? sent.filter(m => !['sem_consentimento', 'nao_configurado', 'cancelada'].includes(m.status)) : sent;
        if (s.maxOverdue > 0 && counted.length >= s.maxOverdue) continue;
      }
      key = `atraso:${base}:${today}`;
      situation = left === -1 ? 'está atrasada há 1 dia' : `está atrasada há ${-left} dias`;
    } else continue;
    const column = json(r.columns, []).find(c => c.id === r.col_id);
    const status = `${column?.name ?? ''} (${left < 0 ? 'Atrasada' : CATEGORIES[column?.category] ?? 'Pendente'})`;
    db.tx(() => {
      const isNew = enqueue(ctx, { user: r, taskId: r.task_id, kind, template: 'collab_lembrete', dedupe: key, meta: { due: r.due, day: today },
        params: [[r.name.split(' ')[0], 40], [situation, 40], [r.title, 150], [brDate(r.due), 20], [status, 80], [taskLink(cfg, r.task_id), 200]] });
      if (isNew) { created++; addNotice(db, r.id, r.task_id, kind, `${r.title} ${situation} (prazo ${brDate(r.due)})`); }
    });
  }
  return created;
}
