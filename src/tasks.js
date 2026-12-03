import crypto from 'node:crypto';
import { fail, text, oneOf, isDate, json, brDate, localDate, addDays, daysBetween, TEAMS, TEAM_NAMES, REPEATS, nextDue, tagOf, isReviewCol, PRIORITIES, URGENCIES, CATEGORIES, COLORS } from './util.js';
import { isManager, requireManager } from './users.js';
import { notifyAssigned, notifyDue, notifyComment, notifyReview, notifyRequest, addNotice } from './notify.js';

export const TEMPLATES = {
  Projeto: [['A fazer', 'pendente'], ['Em andamento', 'andamento'], ['Em revisão', 'andamento', true], ['Concluído', 'concluida']],
  Vendas: [['Novos contatos', 'pendente'], ['Em conversa', 'andamento'], ['Proposta enviada', 'andamento'], ['Fechado', 'concluida']],
  Marketing: [['Ideias', 'pendente'], ['Produção', 'andamento'], ['Em revisão', 'andamento', true], ['Publicado', 'concluida']],
  'Em branco': [['A fazer', 'pendente'], ['Concluído', 'concluida']]
};
const newId = () => crypto.randomBytes(6).toString('hex');
export const templateColumns = name => (TEMPLATES[name] || TEMPLATES.Projeto).map(([n, category, review], i) =>
  ({ id: newId(), name: n, category, review: Boolean(review), color: category === 'concluida' ? '#0b7a55' : COLORS[i % 4], autoPriority: '', autoAssignee: null }));

export const event = (db, taskId, userId, type, message, at = Date.now()) =>
  db.run('INSERT INTO events(task_id,user_id,at,type,text) VALUES(?,?,?,?,?)', taskId, userId, at, type, message);
const logStatus = (db, taskId, category, due, at = Date.now()) =>
  db.run('INSERT INTO status_log(task_id,at,category,due) VALUES(?,?,?,?)', taskId, at, category, due);

export function ensureTeamBoards(db) {
  for (const team of TEAMS) if (!db.get('SELECT 1 FROM boards WHERE team=? AND archived_at IS NULL', team))
    db.run('INSERT INTO boards(team,name,columns,created_at) VALUES(?,?,?,?)', team, `Demandas ${TEAM_NAMES[team]}`,
      JSON.stringify(templateColumns(team === 'comercial' ? 'Vendas' : team === 'marketing' ? 'Marketing' : 'Projeto')), Date.now());
}
export const boardOut = b => ({ id: b.id, team: b.team, name: b.name, columns: json(b.columns, []), requestToken: b.request_token || '' });
const getBoard = (db, id) => { const b = db.get('SELECT * FROM boards WHERE id=? AND archived_at IS NULL', id); return b ? boardOut(b) : fail(404, 'Quadro não encontrado.'); };
const columnOf = (board, id) => board.columns.find(c => c.id === id) || board.columns[0];

const people = (db, taskId) => db.all('SELECT user_id,kind FROM task_users WHERE task_id=?', taskId);
export function taskOut(t, board, links) {
  const column = columnOf(board, t.col_id);
  return { id: t.id, boardId: t.board_id, team: board.team, colId: column.id, category: column.category, title: t.title, description: t.description, requester: t.requester || '', repeat: t.repeat_rule || '',
    priority: t.priority, urgency: t.urgency, start: t.start, due: t.due, tags: json(t.tags, []).map(tagOf).filter(x => x.n), checklist: json(t.checklist, []), pos: t.pos,
    createdBy: t.created_by, createdAt: t.created_at, updatedAt: t.updated_at, completedAt: t.completed_at, archived: Boolean(t.archived_at),
    assignees: links.filter(l => l.kind === 'responsavel').map(l => l.user_id), participants: links.filter(l => l.kind === 'participante').map(l => l.user_id) };
}
/** Carrega a tarefa somente se a pessoa puder vê-la. Sem acesso responde 404. */
export function access(db, user, id, { archived = false } = {}) {
  const t = db.get('SELECT * FROM tasks WHERE id=?', id);
  const links = t ? people(db, id) : [];
  const mine = links.find(l => l.user_id === user.id);
  const manager = isManager(user);
  const board = t && boardOut(db.get('SELECT * FROM boards WHERE id=?', t.board_id));
  // Colaborador enxerga as tarefas da própria equipe (só consulta) e as dele (pode mexer).
  if (!t || (!manager && (!(mine || board.team === user.team) || t.archived_at)) || (t.archived_at && !archived)) fail(404, 'Tarefa não encontrada ou sem acesso.');
  return { row: t, board, task: taskOut(t, board, links), manager, responsible: manager || mine?.kind === 'responsavel' };
}
export function listTasks(db, user, { archived = false } = {}) {
  const manager = isManager(user);
  const where = archived && manager ? 'archived_at IS NOT NULL' : 'archived_at IS NULL';
  const rows = manager ? db.all(`SELECT * FROM tasks WHERE ${where} ORDER BY pos`)
    : db.all(`SELECT t.* FROM tasks t WHERE t.${where} AND (t.id IN (SELECT task_id FROM task_users WHERE user_id=?) OR t.board_id IN (SELECT id FROM boards WHERE team=?)) ORDER BY t.pos`, user.id, user.team);
  const boards = new Map(db.all('SELECT * FROM boards').map(b => [b.id, boardOut(b)]));
  const links = new Map();
  for (const l of db.all('SELECT * FROM task_users')) { if (!links.has(l.task_id)) links.set(l.task_id, []); links.get(l.task_id).push(l); }
  const counts = new Map();
  for (const r of db.all('SELECT task_id, COUNT(*) n FROM comments WHERE deleted_at IS NULL GROUP BY task_id')) counts.set(r.task_id, { comments: r.n, files: 0 });
  for (const r of db.all('SELECT task_id, COUNT(*) n FROM files WHERE removed_at IS NULL GROUP BY task_id')) counts.set(r.task_id, { comments: 0, ...counts.get(r.task_id), files: r.n });
  return rows.map(t => ({ ...taskOut(t, boards.get(t.board_id), links.get(t.id) || []), commentCount: counts.get(t.id)?.comments || 0, fileCount: counts.get(t.id)?.files || 0 }));
}

function userIds(db, value, label) {
  if (!Array.isArray(value) || value.length > 50) fail(400, `${label}: lista inválida.`);
  const ids = [...new Set(value.map(Number))];
  for (const id of ids) if (!db.get('SELECT 1 FROM users WHERE id=? AND active=1', id)) fail(400, `${label}: pessoa não encontrada ou desativada.`);
  return ids;
}
const names = (db, ids) => ids.map(id => db.get('SELECT name FROM users WHERE id=?', id)?.name).filter(Boolean).join(', ') || 'ninguém';

function fields(body) {
  const out = {};
  if (body.title !== undefined) out.title = text(body.title, 200, 'Nome da tarefa', { required: true });
  if (body.description !== undefined) out.description = text(body.description, 10000, 'Descrição');
  if (body.requester !== undefined) out.requester = text(body.requester, 80, 'Quem passou a demanda');
  if (body.repeat !== undefined) out.repeat_rule = oneOf(body.repeat, Object.keys(REPEATS), 'Repetição');
  if (body.priority !== undefined) out.priority = oneOf(body.priority, Object.keys(PRIORITIES), 'Prioridade');
  if (body.urgency !== undefined) out.urgency = oneOf(body.urgency, Object.keys(URGENCIES), 'Urgência');
  for (const [k, label] of [['start', 'Início'], ['due', 'Prazo']]) if (body[k] !== undefined) out[k] = body[k] === '' || isDate(body[k]) ? body[k] : fail(400, `${label}: data inválida.`);
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) fail(400, 'Etiquetas inválidas.');
    out.tags = JSON.stringify(body.tags.slice(0, 10).map(t => tagOf(typeof t === 'string' ? text(t, 30, 'Etiqueta') : { n: text(t?.n, 30, 'Etiqueta'), c: t?.c })).filter(x => x.n));
  }
  if (body.checklist !== undefined) {
    if (!Array.isArray(body.checklist) || body.checklist.length > 100) fail(400, 'Checklist inválida.');
    out.checklist = JSON.stringify(body.checklist.map(i => ({ t: text(i?.t, 200, 'Item', { required: true }), ok: Boolean(i?.ok) })));
  }
  return out;
}

export function createTask(ctx, actor, body) {
  const { db } = ctx;
  return db.tx(() => {
    const board = getBoard(db, Number(body.boardId));
    const own = !isManager(actor);
    // Colaborador cria tarefas só nos quadros da própria equipe e sempre como responsável.
    if (own) { if (board.team !== actor.team) fail(403, 'Você só cria tarefas nos quadros da sua equipe.'); body = { ...body, assignees: [actor.id] }; }
    const column = columnOf(board, body.colId);
    const f = { description: '', requester: '', priority: '', urgency: 'normal', start: '', due: '', tags: '[]', checklist: '[]', ...fields({ ...body, title: body.title ?? '' }) };
    if (f.start && f.due && f.start > f.due) fail(400, 'O início não pode ser depois do prazo.');
    let assignees = userIds(db, body.assignees || [], 'Responsáveis');
    if (column.autoPriority) f.priority = column.autoPriority;
    if (!f.requester) f.requester = actor.name;
    if (column.autoAssignee && !assignees.includes(column.autoAssignee) && db.get('SELECT 1 FROM users WHERE id=? AND active=1', column.autoAssignee)) assignees.push(column.autoAssignee);
    const now = Date.now();
    const id = Number(db.run(`INSERT INTO tasks(board_id,col_id,title,description,requester,priority,urgency,start,due,tags,checklist,pos,created_by,created_at,updated_at,completed_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, board.id, column.id, f.title, f.description, f.requester, f.priority, f.urgency, f.start, f.due, f.tags, f.checklist, now, actor.id, now, now,
      column.category === 'concluida' ? now : null).lastInsertRowid);
    if (f.repeat_rule) { if (!f.due) fail(400, 'Para repetir, informe o prazo de entrega.'); db.run('UPDATE tasks SET repeat_rule=? WHERE id=?', f.repeat_rule, id); }
    for (const u of assignees) db.run("INSERT INTO task_users(task_id,user_id,kind) VALUES(?,?,'responsavel')", id, u);
    event(db, id, actor.id, 'criacao', `Tarefa criada por ${actor.name} em ${board.name} / ${column.name}. Prazo: ${brDate(f.due)}.`);
    if (assignees.length) event(db, id, actor.id, 'responsavel', `Responsáveis: ${names(db, assignees)}.`);
    logStatus(db, id, column.category, f.due, now);
    const { task } = access(db, actor, id);
    for (const u of assignees) notifyAssigned(ctx, u, task, actor);
    if (own) for (const m of db.all("SELECT id FROM users WHERE active=1 AND role='gestor' AND (team=? OR team='todas') AND id<>?", board.team, actor.id)) addNotice(db, m.id, id, 'atribuicao', `${actor.name} criou a tarefa: ${f.title}`);
    return id;
  });
}

export function updateTask(ctx, actor, id, body) {
  const { db } = ctx;
  return db.tx(() => {
    const a = access(db, actor, id);
    const old = a.task;
    if (!a.manager) {
      const allowed = ['colId', 'checkOps', 'beforeId', ...(a.task.createdBy === actor.id && a.responsible ? ['title', 'description', 'requester', 'priority', 'start', 'due', 'tags'] : [])];
      if (!a.responsible || Object.keys(body).some(k => !allowed.includes(k))) fail(403, 'Você pode atualizar o andamento e a checklist das suas tarefas. Outras alterações são feitas pelo gestor.');
    }
    if (body.checkOps !== undefined) {
      // Aplica cada mudança sobre a checklist atual do servidor, para duas pessoas não sobrescreverem uma à outra.
      if (!Array.isArray(body.checkOps) || body.checkOps.length > 20) fail(400, 'Checklist inválida.');
      const list = old.checklist.map(i => ({ ...i }));
      for (const op of body.checkOps) {
        const name = text(op?.t, 200, 'Item', { required: true }), i = list.findIndex(x => x.t === name);
        if (op.op === 'add') { if (i < 0) list.push({ t: name, ok: false }); }
        else if (i < 0) continue;
        else if (op.op === 'toggle') list[i].ok = Boolean(op.ok);
        else if (op.op === 'del') list.splice(i, 1);
        else fail(400, 'Operação inválida.');
      }
      body = { ...body, checklist: list };
    }
    const f = fields(body);
    let board = a.board;
    if (body.boardId !== undefined && Number(body.boardId) !== old.boardId) {
      board = getBoard(db, Number(body.boardId));
      f.board_id = board.id;
      if (body.colId === undefined) body = { ...body, colId: (board.columns.find(c => c.category === old.category) || board.columns[0]).id };
    }
    let assignees = body.assignees === undefined ? null : userIds(db, body.assignees.filter(u => !old.assignees.includes(Number(u))), 'Responsáveis')
      .concat(body.assignees.map(Number).filter(u => old.assignees.includes(u)));
    let column = columnOf(board, body.colId ?? old.colId);
    if (body.colId !== undefined && !board.columns.some(c => c.id === body.colId)) fail(400, 'Coluna não encontrada neste quadro.');
    const moved = column.id !== old.colId || board.id !== old.boardId;
    if (moved) {
      f.col_id = column.id;
      if (column.autoPriority) f.priority = column.autoPriority;
      if (column.autoAssignee && db.get('SELECT 1 FROM users WHERE id=? AND active=1', column.autoAssignee)) {
        const list = assignees ?? [...old.assignees];
        if (!list.includes(column.autoAssignee)) assignees = [...list, column.autoAssignee];
      }
    }
    if (body.beforeId !== undefined || moved) {
      const list = db.all('SELECT id,pos FROM tasks WHERE board_id=? AND col_id=? AND id<>? AND archived_at IS NULL ORDER BY pos', board.id, column.id, id);
      let i = list.findIndex(x => x.id === Number(body.beforeId)); if (i < 0) i = list.length;
      const p = list[i - 1]?.pos, n = list[i]?.pos;
      f.pos = p == null ? (n == null ? Date.now() : n - 1000) : n == null ? p + 1000 : (p + n) / 2;
    }
    const start = f.start ?? old.start, due = f.due ?? old.due;
    if ((f.start !== undefined || f.due !== undefined) && start && due && start > due) fail(400, 'O início não pode ser depois do prazo.');

    const say = (type, message) => event(db, id, actor.id, type, `${actor.name} ${message}`);
    const changed = k => f[k] !== undefined && f[k] !== old[k];
    if (changed('title')) say('alteracao', `renomeou de “${old.title}” para “${f.title}”.`);
    if (changed('description')) say('alteracao', `alterou a descrição. Texto anterior: “${old.description || 'vazio'}”`);
    if (changed('requester')) say('alteracao', `mudou quem passou a demanda: ${old.requester || 'não informado'} → ${f.requester || 'não informado'}.`);
    if (changed('priority')) say('alteracao', `mudou a classificação: ${PRIORITIES[old.priority]} → ${PRIORITIES[f.priority]}.`);
    if (changed('repeat_rule')) say('alteracao', `mudou a repetição: ${REPEATS[old.repeat || '']} → ${REPEATS[f.repeat_rule]}.`);
    if ((f.repeat_rule ?? old.repeat) && !(f.due ?? old.due)) fail(400, 'Para repetir, informe o prazo de entrega.');
    if (changed('urgency')) say('alteracao', `mudou a urgência: ${URGENCIES[old.urgency]} → ${URGENCIES[f.urgency]}.`);
    if (changed('start')) say('alteracao', `mudou o início: ${brDate(old.start)} → ${brDate(f.start)}.`);
    if (changed('due')) say('prazo', `mudou o prazo: ${brDate(old.due)} → ${brDate(f.due)}.`);
    if (f.tags !== undefined && f.tags !== JSON.stringify(old.tags.map(x => ({ n: x.n, c: x.c })))) say('alteracao', `alterou as etiquetas para: ${JSON.parse(f.tags).map(x => x.n).join(', ') || 'nenhuma'}.`);
    if (f.checklist !== undefined && f.checklist !== JSON.stringify(old.checklist)) {
      const next = JSON.parse(f.checklist), prev = new Map(old.checklist.map(i => [i.t, i.ok]));
      for (const i of next) if (!prev.has(i.t)) say('checklist', `adicionou o item “${i.t}”.`); else if (prev.get(i.t) !== i.ok) say('checklist', `${i.ok ? 'concluiu' : 'reabriu'} o item “${i.t}”.`);
      for (const i of old.checklist) if (!next.some(n => n.t === i.t)) say('checklist', `removeu o item “${i.t}”.`);
    }
    if (board.id !== old.boardId) say('alteracao', `moveu para o quadro ${board.name} (${TEAM_NAMES[board.team]}).`);
    if (moved) say('status', `mudou o status: ${columnOf(a.board, old.colId).name} → ${column.name} (${CATEGORIES[column.category]}).`);
    if (column.category !== old.category) f.completed_at = column.category === 'concluida' ? Date.now() : null;
    if (column.category !== old.category || due !== old.due) logStatus(db, id, column.category, due);

    const keys = Object.keys(f);
    if (keys.length || assignees) {
      keys.push('updated_at'); f.updated_at = Date.now();
      db.run(`UPDATE tasks SET ${keys.map(k => k + '=?').join(',')} WHERE id=?`, ...keys.map(k => f[k]), id);
    }
    let added = [];
    if (assignees) {
      assignees = [...new Set(assignees)];
      added = assignees.filter(u => !old.assignees.includes(u));
      const removed = old.assignees.filter(u => !assignees.includes(u));
      for (const u of removed) db.run('DELETE FROM task_users WHERE task_id=? AND user_id=?', id, u);
      for (const u of added) db.run("INSERT INTO task_users(task_id,user_id,kind) VALUES(?,?,'responsavel') ON CONFLICT(task_id,user_id) DO UPDATE SET kind='responsavel'", id, u);
      if (added.length) say('responsavel', `atribuiu a: ${names(db, added)}.`);
      if (removed.length) say('responsavel', `removeu da responsabilidade: ${names(db, removed)}.`);
    }
    if (body.removeParticipant !== undefined) {
      const u = Number(body.removeParticipant);
      if (db.run("DELETE FROM task_users WHERE task_id=? AND user_id=? AND kind='participante'", id, u).changes) say('responsavel', `removeu o participante ${names(db, [u])}.`);
    }
    const after = taskOut(db.get('SELECT * FROM tasks WHERE id=?', id), board, people(db, id));
    for (const u of added) notifyAssigned(ctx, u, after, actor);
    if (after.due !== old.due) for (const u of after.assignees) if (!added.includes(u)) notifyDue(ctx, u, after, old.due, actor);
    if (moved && isReviewCol(column) && !isReviewCol(columnOf(a.board, old.colId))) notifyReviewers(ctx, after, board, actor);
    if (after.category !== old.category) {
      // Quem criou a tarefa acompanha a conclusão feita por outra pessoa.
      if (after.category === 'concluida' && after.createdBy !== actor.id) addNotice(db, after.createdBy, id, 'status', `${actor.name} concluiu: ${after.title}`);
      if (after.category === 'concluida') spawnNext(ctx, id, actor);
      if (after.category === 'concluida') db.run("UPDATE outbox SET status='cancelada',error='Tarefa concluída',updated_at=? WHERE task_id=? AND kind IN ('lembrete','atraso') AND status='pendente'", Date.now(), id);
    }
  });
}

/** Quando uma tarefa que se repete é concluída, cria a próxima (uma única vez por tarefa). */
function spawnNext(ctx, id, actor) {
  const { db } = ctx;
  const t = db.get('SELECT * FROM tasks WHERE id=?', id);
  if (!t || !t.repeat_rule || t.repeated_at || !t.due) return;
  const board = getBoard(db, t.board_id);
  const column = board.columns.find(c => c.category === 'pendente') || board.columns.find(c => c.category !== 'concluida');
  const now = Date.now();
  let due = nextDue(t.due, t.repeat_rule);
  const today = localDate(now, ctx.cfg.tz);
  while (due < today) due = nextDue(due, t.repeat_rule);
  const start = t.start && t.due >= t.start ? addDays(due, -daysBetween(t.start, t.due)) : '';
  const checklist = JSON.stringify(json(t.checklist, []).map(i => ({ ...i, ok: false })));
  const nid = Number(db.run(`INSERT INTO tasks(board_id,col_id,title,description,requester,priority,urgency,start,due,tags,checklist,pos,created_by,created_at,updated_at,repeat_rule)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, t.board_id, column.id, t.title, t.description, t.requester, t.priority, t.urgency, start, due, t.tags, checklist, now, t.created_by, now, now, t.repeat_rule).lastInsertRowid);
  const owners = db.all("SELECT user_id FROM task_users WHERE task_id=? AND kind='responsavel'", id).map(r => r.user_id);
  for (const u of owners) db.run("INSERT INTO task_users(task_id,user_id,kind) VALUES(?,?,'responsavel')", nid, u);
  db.run('UPDATE tasks SET repeated_at=? WHERE id=?', now, id);
  logStatus(db, nid, column.category, due, now);
  event(db, nid, actor.id, 'criacao', `Tarefa criada automaticamente (${REPEATS[t.repeat_rule].toLowerCase()}) após a conclusão da anterior. Prazo: ${brDate(due)}.`);
  event(db, id, actor.id, 'status', `Próxima tarefa criada automaticamente com prazo ${brDate(due)}.`);
  const { task } = access(db, { id: -1, role: 'admin' }, nid);
  for (const u of owners) notifyAssigned(ctx, u, task, { id: -1, name: 'Collab (repetição automática)' });
}

/** Gestores que devem revisar: quem criou a tarefa (se for gestor); senão os gestores da equipe do quadro; senão qualquer gestor. */
function reviewers(db, task, board, actor) {
  const mgr = db.all("SELECT * FROM users WHERE active=1 AND role IN ('admin','gestor')").filter(u => u.id !== actor.id);
  const creator = mgr.find(u => u.id === task.createdBy);
  if (creator) return [creator.id];
  const team = mgr.filter(u => u.team === board.team || u.team === 'todas');
  return (team.length ? team : mgr).map(u => u.id);
}
function notifyReviewers(ctx, task, board, actor) {
  for (const u of reviewers(ctx.db, task, board, actor)) notifyReview(ctx, u, task, actor, 'revisao');
}

/** Decisão do gestor sobre uma tarefa em revisão: aprovar (vai para concluída) ou pedir ajustes (volta para andamento, com mensagem). */
export function reviewTask(ctx, actor, id, body) {
  requireManager(actor);
  const { db } = ctx;
  return db.tx(() => {
    const a = access(db, actor, id);
    if (!isReviewCol(columnOf(a.board, a.task.colId))) fail(400, 'Esta tarefa não está aguardando revisão.');
    const action = oneOf(body.action, ['aprovar', 'ajustes'], 'Decisão');
    const message = text(body.message, 5000, 'Mensagem', { required: action === 'ajustes' });
    const target = action === 'aprovar' ? a.board.columns.find(c => c.category === 'concluida')
      : a.board.columns.find(c => c.category === 'andamento' && !isReviewCol(c)) || a.board.columns.find(c => c.category === 'pendente');
    if (!target) fail(400, 'O quadro não tem uma coluna de destino.');
    const now = Date.now();
    const last = db.get('SELECT MAX(pos) p FROM tasks WHERE board_id=? AND col_id=?', a.board.id, target.id)?.p;
    db.run('UPDATE tasks SET col_id=?,pos=?,completed_at=?,updated_at=? WHERE id=?', target.id, (last ?? 0) + 1000, action === 'aprovar' ? now : null, now, id);
    logStatus(db, id, target.category, a.task.due, now);
    const label = action === 'aprovar' ? 'aprovou' : 'pediu ajustes em';
    event(db, id, actor.id, 'revisao', `${actor.name} ${label} a tarefa${message ? `: “${message}”` : '.'} Status: ${columnOf(a.board, a.task.colId).name} → ${target.name}.`);
    if (message) {
      db.run('INSERT INTO comments(task_id,parent_id,user_id,body,important,mentions,created_at) VALUES(?,?,?,?,?,?,?)',
        id, null, actor.id, `${action === 'aprovar' ? '✅ Aprovado' : '🔁 Ajustes solicitados'}: ${message}`, action === 'ajustes' ? 1 : 0, '[]', now);
    }
    const kind = action === 'aprovar' ? 'aprovacao' : 'ajustes';
    const targets = new Set([...a.task.assignees, ...(a.task.createdBy !== actor.id ? [a.task.createdBy] : [])]);
    for (const u of targets) notifyReview(ctx, u, a.task, actor, kind, message);
    db.run("UPDATE outbox SET status='cancelada',error='Revisão concluída',updated_at=? WHERE task_id=? AND kind='revisao' AND status='pendente'", now, id);
    if (action === 'aprovar') spawnNext(ctx, id, actor);
    if (action === 'aprovar') db.run("UPDATE outbox SET status='cancelada',error='Tarefa concluída',updated_at=? WHERE task_id=? AND kind IN ('lembrete','atraso') AND status='pendente'", now, id);
  });
}

export function setArchived(db, actor, id, archived) {
  requireManager(actor);
  db.tx(() => {
    const a = access(db, actor, id, { archived: true });
    if (a.task.archived === archived) return;
    if (!archived) getBoard(db, a.task.boardId);
    db.run('UPDATE tasks SET archived_at=?,updated_at=? WHERE id=?', archived ? Date.now() : null, Date.now(), id);
    event(db, id, actor.id, 'arquivo', `${actor.name} ${archived ? 'arquivou' : 'restaurou'} a tarefa.`);
  });
}

export function addComment(ctx, actor, id, body) {
  const { db } = ctx;
  return db.tx(() => {
    const a = access(db, actor, id);
    const message = text(body.body, 5000, 'Comentário', { required: true });
    let mentions = userIds(db, body.mentions || [], 'Menções');
    // Quem só participa não amplia o acesso a outras pessoas: só pode mencionar quem já enxerga a tarefa.
    if (!a.manager && !a.responsible) mentions = mentions.filter(u => isManager(db.get('SELECT role FROM users WHERE id=?', u)) || db.get('SELECT 1 FROM task_users WHERE task_id=? AND user_id=?', id, u));
    let parent = null;
    if (body.parentId) parent = db.get('SELECT * FROM comments WHERE id=? AND task_id=?', Number(body.parentId), id) || fail(400, 'Comentário respondido não encontrado.');
    const important = Boolean(body.important);
    const commentId = Number(db.run('INSERT INTO comments(task_id,parent_id,user_id,body,important,mentions,created_at) VALUES(?,?,?,?,?,?,?)',
      id, parent?.id ?? null, actor.id, message, important ? 1 : 0, JSON.stringify(mentions), Date.now()).lastInsertRowid);
    event(db, id, actor.id, 'comentario', `${actor.name} ${parent ? 'respondeu um comentário' : 'comentou'}${important ? ' (atualização importante)' : ''}: “${message}”`);
    for (const u of mentions) {
      const target = db.get('SELECT * FROM users WHERE id=?', u);
      if (!isManager(target) && db.run("INSERT OR IGNORE INTO task_users(task_id,user_id,kind) VALUES(?,?,'participante')", id, u).changes)
        event(db, id, actor.id, 'responsavel', `${target.name} entrou como participante por menção de ${actor.name}.`);
    }
    const authors = db.all('SELECT DISTINCT user_id FROM comments WHERE task_id=?', id).map(r => r.user_id);
    const involved = new Set([...people(db, id).map(l => l.user_id), a.task.createdBy, ...authors, ...mentions]);
    for (const u of involved) {
      const target = db.get('SELECT * FROM users WHERE id=?', u);
      // Quem perdeu o acesso à tarefa não recebe o conteúdo dela.
      if (!isManager(target) && !db.get('SELECT 1 FROM task_users WHERE task_id=? AND user_id=?', id, u)) continue;
      notifyComment(ctx, u, a.task, actor, message, { mentioned: mentions.includes(u), important, commentId });
    }
    db.run('UPDATE tasks SET updated_at=? WHERE id=?', Date.now(), id);
    return commentId;
  });
}

/** Quem escreveu pode editar; quem escreveu ou um gestor pode apagar. O comentário apagado some, mas as respostas continuam. */
export function changeComment(ctx, actor, taskId, commentId, body) {
  const { db } = ctx;
  return db.tx(() => {
    const a = access(db, actor, taskId);
    const c = db.get('SELECT * FROM comments WHERE id=? AND task_id=? AND deleted_at IS NULL', commentId, taskId) || fail(404, 'Comentário não encontrado.');
    const mine = c.user_id === actor.id;
    if (body === null) {
      if (!mine && !a.manager) fail(403, 'Você só pode apagar os seus comentários.');
      db.run('UPDATE comments SET deleted_at=? WHERE id=?', Date.now(), commentId);
      event(db, taskId, actor.id, 'comentario', `${actor.name} apagou ${mine ? 'um comentário seu' : `um comentário de ${db.get('SELECT name FROM users WHERE id=?', c.user_id)?.name}`}.`);
    } else {
      if (!mine) fail(403, 'Você só pode editar os seus comentários.');
      const message = text(body, 5000, 'Comentário', { required: true });
      if (message === c.body) return;
      db.run('UPDATE comments SET body=?,edited_at=? WHERE id=?', message, Date.now(), commentId);
      event(db, taskId, actor.id, 'comentario', `${actor.name} editou um comentário. Texto anterior: “${c.body}”`);
    }
  });
}

export function detail(db, user, id) {
  const a = access(db, user, id, { archived: true });
  return {
    task: a.task, canEdit: a.manager && !a.task.archived, canEditOwn: !a.manager && a.responsible && a.task.createdBy === user.id && !a.task.archived, canProgress: a.responsible && !a.task.archived,
    board: a.board,
    comments: db.all('SELECT id,parent_id parentId,user_id userId,body,important,mentions,created_at createdAt,edited_at editedAt,deleted_at deletedAt FROM comments WHERE task_id=? ORDER BY id', id).map(c => ({ ...c, body: c.deletedAt ? '' : c.body, deleted: Boolean(c.deletedAt), mentions: json(c.mentions, []) })),
    files: db.all('SELECT id,comment_id commentId,user_id userId,name,mime,size,created_at createdAt FROM files WHERE task_id=? AND removed_at IS NULL ORDER BY id', id),
    events: db.all('SELECT id,user_id userId,at,type,text FROM events WHERE task_id=? ORDER BY id DESC', id)
  };
}

function columnsInput(db, value) {
  if (!Array.isArray(value) || !value.length || value.length > 20) fail(400, 'O quadro precisa ter de 1 a 20 colunas.');
  const seen = new Set();
  const cols = value.map(c => {
    let id = typeof c.id === 'string' && /^[\w-]{1,40}$/.test(c.id) ? c.id : newId();
    if (seen.has(id)) fail(400, 'Colunas repetidas.'); seen.add(id);
    return { id, name: text(c.name, 60, 'Nome da coluna', { required: true }), category: oneOf(c.category, Object.keys(CATEGORIES), 'Tipo da coluna'),
      color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : COLORS[0], review: Boolean(c.review), autoPriority: oneOf(c.autoPriority || '', Object.keys(PRIORITIES), 'Automação de prioridade'),
      autoAssignee: c.autoAssignee && db.get('SELECT 1 FROM users WHERE id=?', Number(c.autoAssignee)) ? Number(c.autoAssignee) : null };
  });
  if (!cols.some(c => c.category === 'concluida') || !cols.some(c => c.category !== 'concluida')) fail(400, 'Mantenha ao menos uma coluna em aberto e uma de concluídas.');
  return cols;
}
export function createBoard(db, actor, body) {
  requireManager(actor);
  return Number(db.run('INSERT INTO boards(team,name,columns,created_at) VALUES(?,?,?,?)', oneOf(body.team, TEAMS, 'Equipe'),
    text(body.name, 80, 'Nome do quadro', { required: true }), JSON.stringify(templateColumns(body.template)), Date.now()).lastInsertRowid);
}
/** Liga, renova ou desliga o link público de pedidos de um quadro. */
export function setRequestLink(db, actor, id, action) {
  requireManager(actor);
  getBoard(db, id);
  const mode = oneOf(action, ['on', 'renew', 'off'], 'Ação');
  const cur = db.get('SELECT request_token t FROM boards WHERE id=?', id).t;
  const token = mode === 'off' ? null : mode === 'on' && cur ? cur : crypto.randomBytes(18).toString('base64url');
  db.run('UPDATE boards SET request_token=?, request_by=? WHERE id=?', token, token ? actor.id : null, id);
  return token || '';
}
export function requestForm(db, token) {
  const b = token && db.get('SELECT * FROM boards WHERE request_token=? AND archived_at IS NULL', String(token).slice(0, 80));
  return b ? { name: b.name } : null;
}
/** Pedido vindo de fora (sem login): vira uma tarefa na primeira coluna do quadro, sem responsável, e avisa os gestores. */
export function receiveRequest(ctx, token, body) {
  const { db } = ctx;
  const b = token && db.get('SELECT * FROM boards WHERE request_token=? AND archived_at IS NULL', String(token).slice(0, 80)) || fail(404, 'Este link de pedidos não está mais disponível.');
  if (String(body.website || '').trim()) return null; // campo-isca: robôs preenchem, pessoas não veem
  const creator = db.get("SELECT * FROM users WHERE id=? AND active=1 AND role IN ('admin','gestor')", b.request_by) || fail(404, 'Este link de pedidos não está mais disponível.');
  const who = text(body.name, 80, 'Seu nome', { required: true });
  const contact = text(body.contact, 120, 'Contato', { required: true });
  const title = text(body.title, 120, 'O que você precisa', { required: true });
  const details = text(body.description, 2000, 'Detalhes', { required: true });
  const due = body.due ? fields({ due: body.due }).due : '';
  const priority = oneOf(body.priority || 'media', Object.keys(PRIORITIES), 'Urgência');
  return db.tx(() => {
    const id = createTask(ctx, creator, { boardId: b.id, title, description: `${details}\n\nContato: ${contact}`, requester: who, priority, due,
      tags: [{ n: 'Pedido externo', c: '#c0149f' }] });
    db.run("UPDATE events SET user_id=NULL, text=? WHERE task_id=? AND type='criacao'", `Pedido recebido pelo formulário público, enviado por ${who} (${contact}).`, id);
    const task = access(db, creator, id).task;
    const team = db.all("SELECT id FROM users WHERE active=1 AND (role='admin' OR (role='gestor' AND (team=? OR team='todas')))", b.team).map(u => u.id);
    for (const u of new Set([creator.id, ...team])) notifyRequest(ctx, u, task, who, details);
    return id;
  });
}

export function updateBoard(ctx, actor, id, body) {
  requireManager(actor);
  const { db } = ctx;
  db.tx(() => {
    const board = getBoard(db, id);
    const name = body.name === undefined ? board.name : text(body.name, 80, 'Nome do quadro', { required: true });
    const team = body.team === undefined ? board.team : oneOf(body.team, TEAMS, 'Equipe');
    const cols = body.columns === undefined ? board.columns : columnsInput(db, body.columns);
    if (team !== board.team && !db.get('SELECT 1 FROM boards WHERE team=? AND id<>? AND archived_at IS NULL', board.team, id)) fail(400, 'Cada equipe precisa ter pelo menos um quadro. Crie outro quadro para a equipe antes de mover este.');
    db.run('UPDATE boards SET name=?,team=?,columns=? WHERE id=?', name, team, JSON.stringify(cols), id);
    const fallback = cols.find(c => c.category !== 'concluida');
    for (const t of db.all('SELECT * FROM tasks WHERE board_id=?', id)) {
      const before = columnOf(board, t.col_id);
      const after = cols.find(c => c.id === before.id) || cols.find(c => c.category === before.category) || fallback;
      if (after.id === t.col_id && after.category === before.category) continue;
      const done = after.category === 'concluida';
      db.run('UPDATE tasks SET col_id=?,completed_at=?,updated_at=? WHERE id=?', after.id, done ? (t.completed_at || Date.now()) : null, Date.now(), t.id);
      event(db, t.id, actor.id, 'status', `${actor.name} reconfigurou o quadro. Status: ${before.name} → ${after.name} (${CATEGORIES[after.category]}).`);
      if (after.category !== before.category) logStatus(db, t.id, after.category, t.due);
    }
  });
}
export function archiveBoard(db, actor, id) {
  requireManager(actor);
  db.tx(() => {
    const b = getBoard(db, id);
    if (db.get('SELECT 1 FROM tasks WHERE board_id=?', id)) fail(400, 'Há tarefas (inclusive arquivadas) neste quadro. Mova as tarefas para outro quadro antes de excluí-lo.');
    if (!db.get('SELECT 1 FROM boards WHERE team=? AND id<>? AND archived_at IS NULL', b.team, id)) fail(400, 'Cada equipe precisa ter pelo menos um quadro.');
    db.run('UPDATE boards SET archived_at=? WHERE id=?', Date.now(), id);
  });
}

export function exportCsv(db, user, tz) {
  const q = v => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const users = new Map(db.all('SELECT id,name FROM users').map(u => [u.id, u.name]));
  const boards = new Map(db.all('SELECT * FROM boards').map(b => [b.id, boardOut(b)]));
  const rows = listTasks(db, user).map(t => { const b = boards.get(t.boardId); return [TEAM_NAMES[b.team], b.name, columnOf(b, t.colId).name, CATEGORIES[t.category], t.title,
    PRIORITIES[t.priority], t.requester, t.assignees.map(i => users.get(i)).join(', '), brDate(t.start), brDate(t.due),
    t.completedAt ? brDate(localDate(t.completedAt, tz)) : '', t.tags.map(x => x.n).join(', ')]; });
  return '﻿' + [['Equipe', 'Quadro', 'Coluna', 'Status', 'Tarefa', 'Classificação', 'Quem passou a demanda', 'Responsáveis', 'Início', 'Prazo', 'Concluída em', 'Etiquetas'], ...rows].map(r => r.map(q).join(';')).join('\r\n');
}
