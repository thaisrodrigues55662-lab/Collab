import { localDate, addDays, daysBetween, isDate, fail, json, TEAMS } from './util.js';
import { requireManager } from './users.js';

/**
 * Indicadores calculados a partir do histórico real.
 * A situação de cada tarefa é a que valia no último dia do período escolhido.
 * Entram as tarefas já criadas até essa data e que não estavam concluídas antes do início.
 * Equipe, responsáveis e prioridade usam o cadastro atual.
 */
export function dashboard({ db, cfg }, actor, query, now = Date.now()) {
  requireManager(actor);
  const today = localDate(now, cfg.tz);
  const to = query.to || today, from = query.from || addDays(to, -29);
  if (!isDate(from) || !isDate(to) || from > to) fail(400, 'Período inválido.');
  const ref = to < today ? to : today;
  const day = ms => localDate(ms, cfg.tz);
  const logs = new Map();
  for (const l of db.all('SELECT task_id,at,category,due FROM status_log ORDER BY at,id')) { if (!logs.has(l.task_id)) logs.set(l.task_id, []); logs.get(l.task_id).push(l); }
  const assignees = new Map();
  for (const l of db.all("SELECT task_id,user_id FROM task_users WHERE kind='responsavel'")) { if (!assignees.has(l.task_id)) assignees.set(l.task_id, []); assignees.get(l.task_id).push(l.user_id); }
  const userFilter = Number(query.user) || null;

  const items = [];
  for (const t of db.all('SELECT t.*,b.team FROM tasks t JOIN boards b ON b.id=t.board_id')) {
    if (day(t.created_at) > ref || (t.archived_at && day(t.archived_at) <= ref)) continue;
    let state = null, done = null;
    for (const l of logs.get(t.id) || []) {
      if (day(l.at) > ref) break;
      if (l.category === 'concluida') done ??= day(l.at); else done = null;
      state = l;
    }
    if (!state || (done && done < from)) continue;
    const open = state.category !== 'concluida';
    const item = { id: t.id, boardId: t.board_id, title: t.title, team: t.team, priority: t.priority, urgency: t.urgency, assignees: assignees.get(t.id) || [], category: state.category, due: state.due, completed: done,
      overdue: open && state.due !== '' && state.due < ref, near: open && state.due !== '' && state.due >= ref && daysBetween(ref, state.due) <= 2 };
    if (query.team && item.team !== query.team) continue;
    if (query.board && item.boardId !== Number(query.board)) continue;
    if (userFilter && !item.assignees.includes(userFilter)) continue;
    if (query.priority && (query.priority === 'nenhuma' ? item.priority !== '' : item.priority !== query.priority)) continue;
    if (query.status && !(query.status === 'atrasada' ? item.overdue : query.status === 'proxima' ? item.near : item.category === query.status)) continue;
    items.push(item);
  }
  const count = list => {
    const c = { total: list.length, pendente: 0, andamento: 0, concluida: 0, atrasada: 0, proxima: 0 };
    for (const i of list) { c[i.category]++; if (i.overdue) c.atrasada++; if (i.near) c.proxima++; }
    c.percent = c.total ? Math.round(c.concluida / c.total * 100) : 0;
    return c;
  };
  const users = db.all('SELECT id,name,team,active FROM users')
    .map(u => ({ id: u.id, name: u.name, team: u.team, active: Boolean(u.active), ...count(items.filter(i => i.assignees.includes(u.id))) }))
    .filter(u => userFilter ? u.id === userFilter : u.total > 0 || (u.active && (!query.team || u.team === query.team || u.team === 'todas')));

  const span = daysBetween(from, to) + 1;
  const unit = span <= 31 ? 'dia' : span <= 182 ? 'semana' : 'mes';
  const bucket = d => unit === 'dia' ? d : unit === 'mes' ? d.slice(0, 7) : addDays(from, Math.floor(daysBetween(from, d) / 7) * 7);
  const series = new Map();
  for (let d = from; d <= ref && series.size < 400; d = addDays(d, 1)) series.set(bucket(d), 0);
  const deliveries = items.filter(i => i.completed && i.completed >= from && i.completed <= ref);
  for (const i of deliveries) series.set(bucket(i.completed), (series.get(bucket(i.completed)) || 0) + 1);

  return {
    from, to, reference: ref, unit,
    totals: count(items),
    delivered: deliveries.length,
    onTime: deliveries.filter(i => !i.due || i.completed <= i.due).length,
    teams: TEAMS.filter(t => !query.team || t === query.team).map(team => ({ team, ...count(items.filter(i => i.team === team)) })),
    users,
    evolution: [...series].map(([key, value]) => ({ key, value })),
    ranking: users.map(u => ({ id: u.id, name: u.name, value: deliveries.filter(i => i.assignees.includes(u.id)).length })).filter(u => u.value).sort((a, b) => b.value - a.value || a.name.localeCompare(b.name)),
    history: deliveries.sort((a, b) => b.completed.localeCompare(a.completed)).slice(0, 200).map(i => ({ id: i.id, title: i.title, team: i.team, assignees: i.assignees, due: i.due, completed: i.completed, late: Boolean(i.due) && i.completed > i.due })),
    attention: items.filter(i => i.overdue || i.near).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 200).map(i => ({ id: i.id, title: i.title, team: i.team, assignees: i.assignees, due: i.due, overdue: i.overdue }))
  };
}
