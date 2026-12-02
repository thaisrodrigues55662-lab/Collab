import { fail, isDate, oneOf, TEAMS, COLORS, text } from './util.js';
import { requireAdmin } from './users.js';
import { event } from './tasks.js';

/** Importa a cópia de segurança (JSON) da primeira versão do Collab. Não envia notificações. */
export function importLegacy(db, actor, body) {
  requireAdmin(actor);
  const team = oneOf(body.team, TEAMS, 'Equipe de destino');
  const data = body.data;
  if (!data?.boards || !data.cards || typeof data.boards !== 'object' || typeof data.cards !== 'object') fail(400, 'Use o arquivo collab-backup.json gerado pela versão anterior.');
  const s = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
  const arr = v => Array.isArray(v) ? v : [];
  return db.tx(() => {
    const byName = new Map(db.all('SELECT id,name FROM users').map(u => [u.name.toLowerCase(), u.id]));
    const person = id => byName.get(s(data.members?.[id]?.name, 80).toLowerCase());
    const done = new Set(db.all("SELECT value FROM settings WHERE key LIKE 'import:%'").map(r => r.value));
    const result = { boards: 0, tasks: 0, skipped: 0, unmatched: new Set() };
    for (const [oldBoard, b] of Object.entries(data.boards)) {
      const mark = JSON.stringify(oldBoard);
      if (done.has(mark) || !Array.isArray(b?.columns) || !b.columns.length) { result.skipped++; continue; }
      const columns = b.columns.slice(0, 18).map((c, i) => ({ id: `i${i}`, old: c.id, name: s(c.name, 60) || 'Coluna', category: c.done ? 'concluida' : i === 0 ? 'pendente' : 'andamento',
        color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : COLORS[i % 4], autoPriority: c.autoPrio === 'urgente' ? 'alta' : ['baixa', 'media', 'alta'].includes(c.autoPrio) ? c.autoPrio : '', autoAssignee: person(c.autoWho) ?? null }));
      if (!columns.some(c => c.category === 'concluida')) columns.push({ id: 'ic', name: 'Concluído', category: 'concluida', color: '#0b7a55', autoPriority: '', autoAssignee: null });
      if (!columns.some(c => c.category !== 'concluida')) columns.unshift({ id: 'ip', name: 'A fazer', category: 'pendente', color: COLORS[0], autoPriority: '', autoAssignee: null });
      const boardId = Number(db.run('INSERT INTO boards(team,name,columns,created_at) VALUES(?,?,?,?)', team, text(s(b.name, 80) || 'Importado', 80, 'Quadro'),
        JSON.stringify(columns.map(({ old, ...c }) => c)), Date.now()).lastInsertRowid);
      db.run('INSERT INTO settings(key,value) VALUES(?,?)', `import:${boardId}`, mark);
      result.boards++;
      for (const c of Object.values(data.cards)) {
        if (c?.board !== oldBoard) continue;
        const col = columns.find(k => k.old === c.col) || columns[0];
        const now = Date.now(), created = Number.isFinite(c.created) && c.created > 0 && c.created <= now ? c.created : now;
        const completed = col.category === 'concluida' ? now : null;
        const id = Number(db.run(`INSERT INTO tasks(board_id,col_id,title,description,priority,urgency,start,due,tags,checklist,pos,created_by,created_at,updated_at,completed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          boardId, col.id, s(c.title, 200) || 'Sem título', s(c.desc, 10000), c.prio === 'urgente' ? 'alta' : ['baixa', 'media', 'alta'].includes(c.prio) ? c.prio : '', c.prio === 'urgente' ? 'urgente' : 'normal',
          isDate(c.start) ? c.start : '', isDate(c.due) ? c.due : '', JSON.stringify(arr(c.tags).slice(0, 10).map(t => s(t, 30)).filter(Boolean)),
          JSON.stringify(arr(c.check).slice(0, 100).map(i => ({ t: s(i?.t, 200), ok: Boolean(i?.ok) })).filter(i => i.t)), Number.isFinite(c.pos) ? c.pos : now, actor.id, created, now, completed).lastInsertRowid);
        db.run('INSERT INTO status_log(task_id,at,category,due) VALUES(?,?,?,?)', id, completed ? now : created, col.category, isDate(c.due) ? c.due : '');
        const missing = [];
        for (const who of arr(c.who)) {
          const u = person(who);
          if (u) db.run("INSERT OR IGNORE INTO task_users(task_id,user_id,kind) VALUES(?,?,'responsavel')", id, u);
          else if (data.members?.[who]?.name) { missing.push(s(data.members[who].name, 80)); result.unmatched.add(s(data.members[who].name, 80)); }
        }
        event(db, id, actor.id, 'criacao', `Importada da versão anterior por ${actor.name}.${missing.length ? ' Responsáveis sem conta: ' + missing.join(', ') + '.' : ''}`);
        for (const old of arr(c.log).slice().reverse()) if (s(old?.t, 300)) event(db, id, null, 'importado', `(versão anterior) ${s(old.t, 300)}`, Number(old.at) || created);
        for (const m of arr(c.comments)) if (s(m?.t, 5000)) db.run('INSERT INTO comments(task_id,user_id,body,created_at) VALUES(?,?,?,?)', id, person(m.by) ?? actor.id,
          person(m.by) ? s(m.t, 5000) : `[Autor na versão anterior: ${s(data.members?.[m.by]?.name, 80) || 'não identificado'}] ${s(m.t, 5000)}`, Number(m.at) || created);
        result.tasks++;
      }
    }
    return { ...result, unmatched: [...result.unmatched] };
  });
}
