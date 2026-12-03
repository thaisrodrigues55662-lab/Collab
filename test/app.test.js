import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { start } from './helpers.js';
import { runReminders } from '../src/reminders.js';
import { processOutbox, TEMPLATE_DEFS } from '../src/whatsapp.js';
import { dashboard } from '../src/dashboard.js';
import { addDays, localDate } from '../src/util.js';

const TZ = 'America/Sao_Paulo';
const today = () => localDate(Date.now(), TZ);
const ok = r => { assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const boardOf = (state, team) => state.boards.find(b => b.team === team);

function zip(files) {
  const locals = [], central = []; let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = zlib.deflateRawSync(Buffer.from(content)), n = Buffer.from(name);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(data.length, 18); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(l, n, data); central.push(c, n); offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

test('login, permissões e isolamento entre colaboradores', async () => {
  const s = await start();
  try {
    const bia = await s.person('Bia Comercial', 'comercial'), caio = await s.person('Caio Marketing', 'marketing'), gil = await s.person('Gil Gestor', 'comercial', 'gestor');
    const st = ok(await gil('GET', '/api/state'));
    const board = boardOf(st, 'marketing');
    const { id } = ok(await gil('POST', '/api/tasks', { boardId: board.id, title: 'Campanha', assignees: [caio.id, bia.id], due: addDays(today(), 5) }));
    const other = ok(await gil('POST', '/api/tasks', { boardId: board.id, title: 'Só do Caio', assignees: [caio.id] })).id;
    assert.equal(ok(await bia('GET', '/api/state')).tasks.length, 1);
    assert.equal((await bia('GET', `/api/tasks/${other}`)).status, 404);
    assert.equal((await bia('PATCH', `/api/tasks/${other}`, { colId: board.columns[1].id })).status, 404);
    assert.equal((await bia('POST', `/api/tasks/${other}/comments`, { body: 'x' })).status, 404);
    assert.equal((await bia('PATCH', `/api/tasks/${id}`, { due: addDays(today(), 9) })).status, 403);
    assert.equal((await bia('PATCH', `/api/tasks/${id}`, { assignees: [] })).status, 403);
    assert.equal((await bia('POST', '/api/tasks', { boardId: board.id, title: 'x' })).status, 403);
    assert.equal((await bia('DELETE', `/api/tasks/${id}`)).status, 403);
    for (const url of ['/api/dashboard', '/api/outbox', '/api/archived', '/api/settings']) assert.equal((await bia('GET', url)).status, 403, url);
    for (const url of ['/api/settings']) assert.equal((await gil('GET', url)).status, 403);
    assert.equal((await gil('POST', '/api/users', { name: 'X', email: 'x@t.com', team: 'comercial', role: 'admin', password: '12345678' })).status, 403);
    ok(await bia('PATCH', `/api/tasks/${id}`, { colId: board.columns[3].id }));
    const d = ok(await bia('GET', `/api/tasks/${id}`));
    assert.equal(d.task.category, 'concluida'); assert.ok(d.task.completedAt);
    assert.ok(d.events.some(e => e.type === 'status' && e.text.includes('Bia')));
    const users = ok(await bia('GET', '/api/state')).users;
    assert.ok(users.every(u => !('email' in u) && !('phone' in u) && !('whatsapp' in u)));
    assert.ok(!(await bia('GET', '/api/export.csv')).body.includes('Só do Caio'));
    // CSRF, sessão e conta desativada
    assert.equal((await bia('POST', '/api/notices/read', null, { headers: { 'X-Collab': '' } })).status, 403);
    assert.equal((await s.client()('GET', '/api/state')).status, 401);
    ok(await s.admin('PATCH', `/api/users/${bia.id}`, { active: false }));
    assert.equal((await bia('GET', '/api/state')).status, 401);
    assert.equal((await s.admin('PATCH', '/api/users/1', { role: 'colaborador' })).status, 400);
    assert.equal((await s.client()('POST', '/api/setup', { code: 'codigo' })).status, 409);
    assert.equal((await s.client()('GET', '/t/5')).headers.get('location'), '/#tarefa-5');
    const bad = s.client(); let last; for (let i = 0; i < 10; i++) last = await bad('POST', '/api/login', { email: 'caio@t.com', password: 'errada' });
    assert.equal(last.status, 429);
  } finally { await s.stop(); }
});

test('limites: checklist simultânea, quadros, menções e login', async () => {
  const s = await start();
  try {
    const bia = await s.person('Bia Comercial', 'comercial'), caio = await s.person('Caio Marketing', 'marketing'), davi = await s.person('Davi Fora', 'administrativo');
    const st = ok(await s.admin('GET', '/api/state')), mk = boardOf(st, 'marketing'), co = boardOf(st, 'comercial');
    const id = ok(await s.admin('POST', '/api/tasks', { boardId: co.id, title: 'X', assignees: [bia.id], checklist: [{ t: 'a', ok: false }, { t: 'b', ok: false }] })).id;
    ok(await bia('PATCH', `/api/tasks/${id}`, { checkOps: [{ op: 'toggle', t: 'a', ok: true }] }));
    ok(await s.admin('PATCH', `/api/tasks/${id}`, { checkOps: [{ op: 'toggle', t: 'b', ok: true }, { op: 'add', t: 'c' }] }));
    assert.deepEqual(ok(await bia('GET', `/api/tasks/${id}`)).task.checklist, [{ t: 'a', ok: true }, { t: 'b', ok: true }, { t: 'c', ok: false }]);
    // participante não amplia o acesso
    ok(await bia('POST', `/api/tasks/${id}/comments`, { body: 'oi @Caio Marketing', mentions: [caio.id] }));
    assert.equal((await davi('GET', `/api/tasks/${id}`)).status, 404);
    ok(await caio('POST', `/api/tasks/${id}/comments`, { body: 'oi @Davi', mentions: [davi.id] }));
    assert.equal((await davi('GET', `/api/tasks/${id}`)).status, 404);
    // quadros
    assert.equal((await s.admin('PATCH', `/api/boards/${mk.id}`, { team: 'comercial' })).status, 400);
    ok(await s.admin('DELETE', `/api/tasks/${id}`));
    const extra = ok(await s.admin('POST', '/api/boards', { name: 'Extra', team: 'comercial', template: 'Projeto' })).id;
  } catch (e) { throw e; } finally { await s.stop(); }
});

test('login em massa não trava e senha correta passa', async () => {
  const s = await start();
  try {
    const t0 = Date.now();
    const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => s.client()('POST', '/api/login', { email: `x${i}@t.com`, password: 'errada123' })));
    assert.ok(rs.every(r => [401, 429, 503].includes(r.status)));
    const c = s.client(); assert.equal((await c('POST', '/api/login', { email: 'admin@t.com', password: 'senha-forte-1' })).status, 200);
    for (let i = 0; i < 9; i++) await s.client()('POST', '/api/login', { email: 'admin@t.com', password: 'errada123' });
    assert.equal((await s.client()('POST', '/api/login', { email: 'admin@t.com', password: 'senha-forte-1' })).status, 429);
  } finally { await s.stop(); }
});

test('senha temporária precisa ser trocada', async () => {
  const s = await start();
  try {
    ok(await s.admin('POST', '/api/users', { name: 'Novo', email: 'n@t.com', team: 'comercial', password: 'temporaria1' }));
    const c = s.client(); ok(await c('POST', '/api/login', { email: 'n@t.com', password: 'temporaria1' }));
    assert.deepEqual(Object.keys(ok(await c('GET', '/api/state'))), ['me']);
    assert.equal((await c('GET', '/api/export.csv')).status, 403);
  } finally { await s.stop(); }
});

test('comentários, menções, anexos e prévias', async () => {
  const s = await start();
  try {
    const bia = await s.person('Bia Comercial', 'comercial'), caio = await s.person('Caio Marketing', 'marketing');
    const board = boardOf(ok(await s.admin('GET', '/api/state')), 'comercial');
    const { id } = ok(await s.admin('POST', '/api/tasks', { boardId: board.id, title: 'Proposta', assignees: [bia.id] }));
    const first = ok(await bia('POST', `/api/tasks/${id}/comments`, { body: 'Olá @Caio Marketing', mentions: [caio.id] })).id;
    const c = ok(await caio('GET', '/api/state'));
    assert.equal(c.tasks.length, 1); assert.deepEqual(c.tasks[0].participants, [caio.id]);
    assert.ok(c.notices.some(n => n.type === 'mencao'));
    assert.equal((await caio('PATCH', `/api/tasks/${id}`, { colId: board.columns[1].id })).status, 403);
    const reply = ok(await caio('POST', `/api/tasks/${id}/comments`, { body: 'Vou ajudar', parentId: first })).id;
    assert.ok(ok(await bia('GET', '/api/state')).notices.some(n => n.type === 'comentario'));
    const up = (who, name, data, extra = '') => who('POST', `/api/tasks/${id}/files?name=${encodeURIComponent(name)}${extra}`, null, { raw: data });
    const pdf = ok(await up(bia, 'comprovante.pdf', Buffer.from('%PDF-1.4 teste'), `&comment=${first}`)).id;
    const doc = ok(await up(caio, 'texto.docx', zip({ 'word/document.xml': '<w:document><w:p><w:r><w:t>Primeira &amp; linha</w:t></w:r></w:p></w:document>' }), `&comment=${reply}`)).id;
    const xls = ok(await up(bia, 'plan.xlsx', zip({ 'xl/sharedStrings.xml': '<sst><si><t>Item</t></si></sst>', 'xl/worksheets/sheet1.xml': '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>42</v></c></row></sheetData>' }))).id;
    const ppt = ok(await up(bia, 'a.pptx', zip({ 'ppt/slides/slide1.xml': '<a:p><a:r><a:t>Capa</a:t></a:r></a:p>' }))).id;
    const svg = ok(await up(bia, 'x.svg', Buffer.from('<svg onload="alert(1)"/>'))).id;
    assert.equal((await up(bia, 'virus.exe', Buffer.from('x'))).status, 415);
    assert.equal((await up(bia, 'pagina.html', Buffer.from('x'))).status, 415);
    assert.equal((await up(bia, 'grande.pdf', Buffer.alloc(1024 * 1024 + 10))).status, 413);
    assert.equal((await up(bia, 'vazio.txt', Buffer.alloc(0))).status, 400);
    assert.equal((await up(bia, 'a.pdf', Buffer.from('x'), `&comment=${reply}`)).status, 400);
    assert.deepEqual(ok(await bia('GET', `/api/files/${doc}/preview`)).lines, ['Primeira & linha']);
    assert.deepEqual(ok(await bia('GET', `/api/files/${xls}/preview`)).sheets[0].rows, [['Item', '', '42']]);
    assert.ok(ok(await bia('GET', `/api/files/${ppt}/preview`)).lines.includes('Capa'));
    assert.match((await bia('GET', `/api/files/${pdf}?inline=1`)).headers.get('content-disposition'), /^inline/);
    const dl = await bia('GET', `/api/files/${svg}?inline=1`);
    assert.match(dl.headers.get('content-disposition'), /^attachment/); assert.match(dl.headers.get('content-security-policy'), /sandbox/);
    const outsider = await s.person('Davi Fora', 'administrativo');
    assert.equal((await outsider('GET', `/api/files/${pdf}`)).status, 404);
    assert.equal((await outsider('GET', `/api/files/${pdf}/preview`)).status, 404);
    assert.equal((await caio('DELETE', `/api/files/${xls}`)).status, 403);
    assert.equal((await bia('DELETE', `/api/files/${pdf}`)).status, 403);
    ok(await bia('DELETE', `/api/files/${xls}`));
    ok(await s.admin('PATCH', `/api/tasks/${id}`, { colId: board.columns[3].id, title: 'Proposta final' }));
    const d = ok(await bia('GET', `/api/tasks/${id}`));
    assert.equal(d.files.length, 4); assert.equal(d.comments.length, 2);
    assert.ok(d.events.some(e => e.text.includes('removeu o arquivo')));
    // Participante removido perde o acesso
    ok(await s.admin('PATCH', `/api/tasks/${id}`, { removeParticipant: caio.id }));
    assert.equal((await caio('GET', `/api/tasks/${id}`)).status, 404);
    assert.ok(ok(await caio('GET', '/api/state')).notices.every(n => !n.text.includes('Proposta')));
    ok(await s.admin('DELETE', `/api/tasks/${id}`));
    assert.equal((await bia('GET', `/api/tasks/${id}`)).status, 404);
    assert.equal(ok(await s.admin('GET', `/api/tasks/${id}`)).comments.length, 2);
    ok(await s.admin('POST', `/api/tasks/${id}/restore`));
    ok(await bia('GET', `/api/tasks/${id}`));
  } finally { await s.stop(); }
});

test('WhatsApp: consentimento, envio, novas tentativas, webhook e SAIR', async () => {
  const sent = []; let mode = 'ok';
  const fetchImpl = async (url, opt) => {
    sent.push({ url, body: JSON.parse(opt.body) });
    if (mode === 'rate') return new Response(JSON.stringify({ error: { code: 130429, message: 'limite' } }), { status: 400 });
    if (mode === 'bad') return new Response(JSON.stringify({ error: { code: 132001, message: 'template' } }), { status: 404 });
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.' + sent.length }] }), { status: 200 });
  };
  const s = await start({ WA_TOKEN: 't', WA_PHONE_NUMBER_ID: '123', WA_APP_SECRET: 'segredo', WA_VERIFY_TOKEN: 'verifica' }, { fetchImpl });
  try {
    const bia = await s.person('Bia Comercial', 'comercial', 'colaborador', '(11) 91234-5678');
    const board = boardOf(ok(await s.admin('GET', '/api/state')), 'comercial');
    const make = async title => { const r = ok(await s.admin('POST', '/api/tasks', { boardId: board.id, title, description: 'linha 1\nlinha 2', assignees: [bia.id], due: addDays(today(), 10) })).id; await new Promise(r => setTimeout(r, 40)); return r; };
    const list = async () => ok(await s.admin('GET', '/api/outbox')).items;
    await make('Sem consentimento');
    assert.equal(sent.length, 0); assert.equal((await list())[0].status, 'sem_consentimento');
    ok(await bia('POST', '/api/me/whatsapp', { phone: '99999999999', optin: true }));
    const id = await make('Com consentimento');
    assert.equal(sent.length, 1);
    const m = sent[0].body;
    assert.equal(m.to, '5511912345678'); assert.equal(m.template.name, 'collab_nova_tarefa');
    const params = m.template.components[0].parameters.map(p => p.text);
    assert.deepEqual([params[1], params[2], params[3], params[6]], ['Com consentimento', 'linha 1 linha 2', 'Alice Admin', `http://localhost:3000/t/${id}`]);
    for (const t of TEMPLATE_DEFS) assert.ok(!/^\{\{|\}\}$/.test(t.body) && t.example.length === new Set(t.body.match(/\{\{\d+\}\}/g)).size);
    ok(await s.admin('PATCH', `/api/tasks/${id}`, { due: addDays(today(), 12) })); await new Promise(r => setTimeout(r, 40));
    assert.equal(sent.at(-1).body.template.name, 'collab_prazo_alterado');
    ok(await s.admin('POST', `/api/tasks/${id}/comments`, { body: 'normal' })); await new Promise(r => setTimeout(r, 40));
    const n = sent.length;
    ok(await s.admin('POST', `/api/tasks/${id}/comments`, { body: 'urgente', important: true })); await new Promise(r => setTimeout(r, 40));
    assert.equal(sent.length, n + 1); assert.equal(sent.at(-1).body.template.name, 'collab_atualizacao');
    mode = 'rate'; await make('Limite');
    let item = (await list())[0]; assert.equal(item.status, 'pendente'); assert.equal(item.attempts, 1);
    mode = 'bad'; await make('Erro'); item = (await list())[0]; assert.equal(item.status, 'falhou'); assert.match(item.error, /132001/);
    mode = 'ok'; ok(await s.admin('POST', `/api/outbox/${item.id}/retry`)); await new Promise(r => setTimeout(r, 40));
    assert.equal((await list())[0].status, 'enviada');
    // webhook
    const hook = async (payload, secret = 'segredo') => { const raw = JSON.stringify(payload); return fetch(s.base + '/webhook/whatsapp', { method: 'POST', body: raw, headers: { 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex') } }); };
    const wrap = value => ({ entry: [{ changes: [{ value }] }] });
    const wamid = s.app.db.get("SELECT wamid FROM outbox WHERE status='enviada' ORDER BY id LIMIT 1").wamid;
    assert.equal((await hook(wrap({}), 'errado')).status, 401);
    for (const status of ['read', 'delivered', 'sent']) assert.equal((await hook(wrap({ statuses: [{ id: wamid, status }] }))).status, 200);
    assert.equal(s.app.db.get('SELECT status FROM outbox WHERE wamid=?', wamid).status, 'lida');
    assert.equal((await s.client()('GET', '/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=verifica&hub.challenge=987')).body, '987');
    assert.equal((await s.client()('GET', '/webhook/whatsapp?hub.mode=subscribe&hub.verify_token=x&hub.challenge=987')).status, 403);
    // resposta sem o nono dígito
    await hook(wrap({ messages: [{ from: '551112345678', text: { body: 'Sair.' } }] }));
    assert.equal(ok(await bia('GET', '/api/state')).me.optin, false);
    assert.ok((await list()).some(i => i.status === 'cancelada'));
    const before = sent.length; await make('Depois de sair'); assert.equal(sent.length, before);
    assert.deepEqual(s.app.db.all('SELECT action FROM consent_log ORDER BY id').map(r => r.action), ['autorizado', 'revogado']);
  } finally { await s.stop(); }
});

test('lembretes: 2 dias antes, no dia, atraso, intervalo, limite e conclusão', async () => {
  const sent = [];
  const s = await start({ WA_TOKEN: 't', WA_PHONE_NUMBER_ID: '1' }, { fetchImpl: async (u, o) => { sent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ messages: [{ id: 'w' + sent.length }] })); } });
  try {
    const bia = await s.person('Bia Comercial', 'comercial', 'colaborador', '11912345678');
    ok(await bia('POST', '/api/me/whatsapp', { optin: true }));
    ok(await s.admin('PUT', '/api/settings', { company: 'E', remindersOn: true, reminderHour: 8, repeatDays: 3, maxOverdue: 3, commentsWa: 'importantes' }));
    const board = boardOf(ok(await s.admin('GET', '/api/state')), 'comercial');
    const due = '2030-03-10';
    const id = ok(await s.admin('POST', '/api/tasks', { boardId: board.id, title: 'Prazo', assignees: [bia.id], due })).id;
    const at = (offset, hour = 9) => Date.parse(`${addDays(due, offset)}T${String(hour).padStart(2, '0')}:00:00-03:00`);
    const run = (offset, hour) => runReminders(s.app.ctx, at(offset, hour));
    assert.equal(run(-3), 0); assert.equal(run(-2, 7), 0);
    assert.equal(run(-2), 1); assert.equal(run(-2, 15), 0);
    assert.equal(run(-1), 0); assert.equal(run(0), 1); assert.equal(run(0), 0);
    const fired = []; for (let d = 1; d <= 15; d++) if (run(d)) fired.push(d);
    assert.deepEqual(fired, [1, 4, 7]);
    // novo prazo reinicia o ciclo; concluir interrompe
    ok(await s.admin('PATCH', `/api/tasks/${id}`, { due: '2030-05-01' }));
    assert.equal(runReminders(s.app.ctx, Date.parse('2030-04-29T12:00:00-03:00')), 1);
    ok(await s.admin('PATCH', `/api/tasks/${id}`, { colId: board.columns.at(-1).id }));
    assert.equal(runReminders(s.app.ctx, Date.parse('2030-05-01T12:00:00-03:00')), 0);
    await new Promise(r => setTimeout(r, 60)); await processOutbox(s.app.ctx, async () => { throw new Error('não deveria enviar'); });
    assert.ok(sent.every(m => m.template.name !== 'collab_lembrete'), 'lembretes de datas passadas não saem');
    // lembrete do dia é enviado com os campos pedidos
    const t2 = ok(await s.admin('POST', '/api/tasks', { boardId: board.id, title: 'Hoje', assignees: [bia.id], due: today() })).id;
    ok(await s.admin('PUT', '/api/settings', { company: 'E', remindersOn: true, reminderHour: 0, repeatDays: 3, maxOverdue: 3, commentsWa: 'importantes' }));
    s.app.tick(); await new Promise(r => setTimeout(r, 80)); await s.app.flush();
    const reminder = sent.find(m => m.template.name === 'collab_lembrete');
    assert.deepEqual(reminder.template.components[0].parameters.map(p => p.text).slice(1), ['vence hoje', 'Hoje', today().split('-').reverse().join('/'), 'Novos contatos (Pendente)', `http://localhost:3000/t/${t2}`]);
  } finally { await s.stop(); }
});

test('dashboard calcula indicadores atuais e de períodos anteriores', async () => {
  const s = await start();
  try {
    const bia = await s.person('Bia Comercial', 'comercial');
    const empty = ok(await s.admin('GET', '/api/dashboard'));
    assert.equal(empty.totals.total, 0);
    const st = ok(await s.admin('GET', '/api/state'));
    const board = boardOf(st, 'comercial'), mk = boardOf(st, 'marketing');
    const add = async (b, extra) => ok(await s.admin('POST', '/api/tasks', { boardId: b.id, title: 'T', assignees: [bia.id], ...extra })).id;
    const a = await add(board, { due: addDays(today(), -1) }), b = await add(board, { due: addDays(today(), 1) }); await add(mk, { priority: 'alta' });
    ok(await bia('PATCH', `/api/tasks/${b}`, { colId: board.columns.at(-1).id }));
    const d = ok(await s.admin('GET', '/api/dashboard'));
    assert.deepEqual([d.totals.total, d.totals.pendente, d.totals.concluida, d.totals.atrasada, d.delivered, d.onTime], [3, 2, 1, 1, 1, 1]);
    assert.equal(d.teams.find(t => t.team === 'comercial').total, 2);
    assert.equal(d.users.find(u => u.id === bia.id).percent, 33);
    assert.equal(d.ranking[0].value, 1); assert.equal(d.history.length, 1);
    assert.equal(ok(await s.admin('GET', '/api/dashboard?team=marketing&priority=alta')).totals.total, 1);
    assert.equal(ok(await s.admin('GET', '/api/dashboard?status=atrasada')).totals.total, 1);
    // volta no tempo: a tarefa "a" criada há 40 dias, entregue há 30
    const ago = n => Date.now() - n * 864e5, db = s.app.db;
    db.run('UPDATE tasks SET created_at=? WHERE id=?', ago(40), a);
    db.run('UPDATE status_log SET at=?,due=? WHERE task_id=?', ago(40), addDays(today(), -35), a);
    db.run("INSERT INTO status_log(task_id,at,category,due) VALUES(?,?,'concluida',?)", a, ago(30), addDays(today(), -35));
    const past = dashboard(s.app.ctx, { role: 'admin' }, { from: addDays(today(), -45), to: addDays(today(), -33) });
    assert.deepEqual([past.totals.total, past.totals.atrasada, past.totals.concluida], [1, 1, 0]);
    const delivered = dashboard(s.app.ctx, { role: 'admin' }, { from: addDays(today(), -32), to: addDays(today(), -25) });
    assert.deepEqual([delivered.totals.concluida, delivered.delivered, delivered.onTime], [1, 1, 0]);
    assert.equal(ok(await s.admin('GET', '/api/dashboard')).totals.total, 2);
    assert.equal((await s.admin('GET', '/api/dashboard?from=2030-01-02&to=2030-01-01')).status, 400);
  } finally { await s.stop(); }
});

test('quadros, automações, ordem e importação da versão anterior', async () => {
  const s = await start();
  try {
    const bia = await s.person('Bia Comercial', 'comercial');
    const bid = ok(await s.admin('POST', '/api/boards', { name: 'Auto', team: 'comercial', template: 'Projeto' })).id;
    let b = ok(await s.admin('GET', '/api/state')).boards.find(x => x.id === bid);
    b.columns[1].autoPriority = 'alta'; b.columns[1].autoAssignee = bia.id;
    ok(await s.admin('PATCH', `/api/boards/${bid}`, { columns: b.columns }));
    const t = ok(await s.admin('POST', '/api/tasks', { boardId: bid, title: 'x' })).id;
    ok(await s.admin('PATCH', `/api/tasks/${t}`, { colId: b.columns[1].id }));
    const d = ok(await bia('GET', `/api/tasks/${t}`));
    assert.equal(d.task.priority, 'alta'); assert.deepEqual(d.task.assignees, [bia.id]);
    assert.equal((await s.admin('DELETE', `/api/boards/${bid}`)).status, 400);
    ok(await s.admin('PATCH', `/api/boards/${bid}`, { columns: b.columns.filter((_, i) => i !== 1) }));
    assert.equal(ok(await bia('GET', `/api/tasks/${t}`)).task.category, 'andamento');
    const data = { boards: { b1: { name: 'Antigo', columns: [{ id: 'c1', name: 'A fazer' }, { id: 'c2', name: 'Feito', done: true }] } },
      members: { m1: { name: 'Bia Comercial' }, m2: { name: 'Fulano' } },
      cards: { k1: { board: 'b1', col: 'c2', title: 'Velha', who: ['m1', 'm2'], prio: 'urgente', comments: [{ t: 'oi', by: 'm1', at: 1000 }], check: [{ t: 'a', ok: true }] } } };
    const r = ok(await s.admin('POST', '/api/import', { team: 'marketing', data }));
    assert.deepEqual([r.boards, r.tasks, r.unmatched], [1, 1, ['Fulano']]);
    assert.equal(ok(await s.admin('POST', '/api/import', { team: 'marketing', data })).tasks, 0);
    const imported = ok(await bia('GET', '/api/state')).tasks.find(x => x.title === 'Velha');
    assert.equal(imported.urgency, 'urgente'); assert.equal(imported.category, 'concluida');
    assert.equal((await s.admin('POST', '/api/import', { team: 'marketing', data: { boards: null } })).status, 400);
    assert.equal((await s.admin('PATCH', `/api/tasks/${t}`, { due: '2026-02-30' })).status, 400);
    assert.equal((await s.admin('PATCH', `/api/tasks/abc`, {})).status, 404);
  } finally { await s.stop(); }
});

test('convite por e-mail: criar senha pelo link, reenvio e esqueci a senha', async () => {
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push({ url, init, body: JSON.parse(init.body) }); return new Response('{}', { status: 201 }); };
  const s = await start({ BREVO_API_KEY: 'chave-teste', MAIL_FROM: 'contato@empresa.com', APP_URL: 'https://collab.exemplo.com' }, { fetchImpl });
  try {
    const created = ok(await s.admin('POST', '/api/users', { name: 'Bruno <b>Souza', email: 'Bruno@t.com', team: 'comercial', role: 'gestor' }));
    assert.equal(created.invite.sent, true);
    assert.equal(sent.length, 1);
    assert.match(sent[0].url, /api\.brevo\.com\/v3\/smtp\/email$/);
    assert.equal(sent[0].init.headers['api-key'], 'chave-teste');
    assert.equal(sent[0].body.to[0].email, 'bruno@t.com');
    assert.ok(!sent[0].body.htmlContent.includes('<b>Souza'), 'nome escapado no HTML');
    const link = created.invite.link;
    assert.ok(link.startsWith('https://collab.exemplo.com/?convite='));
    assert.ok(sent[0].body.textContent.includes(link));
    const token = new URL(link).searchParams.get('convite');

    const c = s.client();
    assert.equal((await c('POST', '/api/login', { email: 'bruno@t.com', password: 'qualquer-senha' })).status, 401, 'sem senha, não entra');
    assert.equal((await c('POST', '/api/invite/check', { token: 'x'.repeat(43) })).status, 400);
    assert.equal(ok(await c('POST', '/api/invite/check', { token })).name, 'Bruno <b>Souza');
    assert.equal((await c('POST', '/api/invite/accept', { token, password: 'curta' })).status, 400);
    ok(await c('POST', '/api/invite/accept', { token, password: 'minha-senha-1' }));
    const st = ok(await c('GET', '/api/state'));
    assert.equal(st.me.role, 'gestor');
    assert.equal((await c('POST', '/api/invite/accept', { token, password: 'outra-senha-2' })).status, 400, 'link de uso único');
    const login = s.client();
    ok(await login('POST', '/api/login', { email: 'bruno@t.com', password: 'minha-senha-1' }));

    // painel do administrador mostra convite pendente até a senha ser criada
    const d = ok(await s.admin('POST', '/api/users', { name: 'Carla', email: 'carla@t.com', team: 'marketing' }));
    const list = ok(await s.admin('GET', '/api/state')).users;
    assert.equal(list.find(u => u.email === 'carla@t.com').invite, 'pendente');
    assert.equal(list.find(u => u.email === 'bruno@t.com').invite, null);
    assert.equal((await login('POST', `/api/users/${d.id}/invite`)).status, 403, 'só administrador reenvia');
    const again = ok(await s.admin('POST', `/api/users/${d.id}/invite`));
    assert.notEqual(again.invite.link, d.invite.link);
    assert.equal((await s.client()('POST', '/api/invite/check', { token: new URL(d.invite.link).searchParams.get('convite') })).status, 400, 'convite antigo deixa de valer');

    // esqueci a senha: resposta igual para qualquer e-mail, e-mail só sai para cadastrados
    const before = sent.length;
    ok(await s.client()('POST', '/api/forgot', { email: 'naoexiste@t.com' }));
    ok(await s.client()('POST', '/api/forgot', { email: 'bruno@t.com' }));
    await new Promise(r => setTimeout(r, 50));
    assert.equal(sent.length, before + 1);
    assert.match(sent.at(-1).body.subject, /nova senha/i);
  } finally { await s.stop(); }
});

test('convite sem e-mail configurado devolve o link ao administrador', async () => {
  const s = await start();
  try {
    const r = ok(await s.admin('POST', '/api/users', { name: 'Dani', email: 'dani@t.com', team: 'comercial' }));
    assert.equal(r.invite.sent, false);
    assert.match(r.invite.link, /\?convite=/);
    assert.equal(ok(await s.admin('GET', '/api/state')).mailOn, false);
  } finally { await s.stop(); }
});

test('tarefa guarda solicitante e classificação; sem solicitante usa quem criou', async () => {
  const s = await start();
  try {
    const st = ok(await s.admin('GET', '/api/state'));
    const boardId = boardOf(st, 'comercial').id, me = st.me.id;
    const a = ok(await s.admin('POST', '/api/tasks', { boardId, title: 'Proposta', description: 'Enviar até sexta', requester: 'Diretor Paulo', priority: 'alta', due: today(), assignees: [me] }));
    const b = ok(await s.admin('POST', '/api/tasks', { boardId, title: 'Sem solicitante', assignees: [me] }));
    const list = ok(await s.admin('GET', '/api/state')).tasks;
    assert.equal(list.find(t => t.id === a.id).requester, 'Diretor Paulo');
    assert.equal(list.find(t => t.id === b.id).requester, 'Alice Admin');
    ok(await s.admin('PATCH', `/api/tasks/${a.id}`, { requester: 'Maria' }));
    const det = ok(await s.admin('GET', `/api/tasks/${a.id}`));
    assert.equal(det.task.requester, 'Maria');
    assert.ok(det.events.some(e => /quem passou a demanda: Diretor Paulo → Maria/.test(e.text)));
    const csv = (await s.admin('GET', '/api/export.csv')).body;
    assert.match(csv, /Quem passou a demanda/);
    assert.match(csv, /Urgente/);
    const c = await s.person('Caio Reis', 'comercial');
    assert.ok((await c('PATCH', `/api/tasks/${a.id}`, { requester: 'X' })).status >= 400, 'colaborador sem acesso não altera');
  } finally { await s.stop(); }
});

test('avisos de tarefa também saem por e-mail e respeitam a configuração', async () => {
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); };
  const s = await start({ BREVO_API_KEY: 'k', MAIL_FROM: 'a@b.com' }, { fetchImpl });
  try {
    const ana = await s.person('Ana Lima', 'comercial');
    const st = ok(await s.admin('GET', '/api/state'));
    const boardId = boardOf(st, 'comercial').id;
    const t = ok(await s.admin('POST', '/api/tasks', { boardId, title: 'Proposta <x>', description: 'Enviar', requester: 'Paulo', priority: 'alta', due: addDays(today(), 2), assignees: [ana.id] }));
    await s.app.flush();
    const mails = sent.filter(m => m.to?.[0]?.email === 'ana@t.com');
    assert.equal(mails.length, 1);
    assert.match(mails[0].subject, /Nova tarefa para você/);
    assert.ok(!mails[0].htmlContent.includes('<x>'), 'texto escapado');
    assert.match(mails[0].htmlContent, /Urgente/);
    // lembrete do dia gera e-mail com o mesmo fluxo
    runReminders({ db: s.app.db, cfg: s.cfg }, Date.now());
    ok(await s.admin('PATCH', `/api/tasks/${t.id}`, { due: addDays(today(), 5) }));
    await s.app.flush();
    assert.ok(sent.some(m => /Prazo alterado/.test(m.subject || '')));
    // desligar nas configurações para de enviar
    ok(await s.admin('PUT', '/api/settings', { company: 'X', remindersOn: true, reminderHour: 8, repeatDays: 3, maxOverdue: 5, commentsWa: 'importantes', emailOn: false }));
    const before = sent.length;
    ok(await s.admin('PATCH', `/api/tasks/${t.id}`, { due: addDays(today(), 9) }));
    await s.app.flush();
    assert.equal(sent.length, before);
    const list = ok(await s.admin('GET', '/api/outbox')).items;
    assert.ok(list.some(i => i.channel === 'email' && i.status === 'enviada'));
  } finally { await s.stop(); }
});

test('revisão: avisa o gestor, aprova ou pede ajustes e avisa a equipe', async () => {
  const sent = [];
  const fetchImpl = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); };
  const s = await start({ BREVO_API_KEY: 'k', MAIL_FROM: 'a@b.com' }, { fetchImpl });
  try {
    const caio = await s.person('Caio Marketing', 'marketing');
    const gina = await s.person('Gina Gestora', 'marketing', 'gestor');
    const st = ok(await s.admin('GET', '/api/state'));
    const b = boardOf(st, 'marketing');
    const rev = b.columns.find(c => /revis/i.test(c.name)), prod = b.columns.find(c => c.name === 'Produção'), pub = b.columns.find(c => c.category === 'concluida');
    assert.ok(rev && rev.review);
    const { id } = ok(await gina('POST', '/api/tasks', { boardId: b.id, title: 'Post do Instagram', assignees: [caio.id], due: addDays(today(), 3) }));
    // não está em revisão ainda
    assert.equal((await gina('POST', `/api/tasks/${id}/review`, { action: 'aprovar' })).status, 400);
    ok(await caio('PATCH', `/api/tasks/${id}`, { colId: rev.id }));
    await s.app.flush();
    let ginaNotices = ok(await gina('GET', '/api/state')).notices || [];
    assert.ok(ginaNotices.some(n => n.type === 'revisao' && n.taskId === id), 'gestora avisada');
    assert.ok(sent.some(m => m.to?.[0]?.email === 'gina@t.com' && /Aguardando sua revisão/.test(m.subject)));
    // colaborador não decide
    assert.equal((await caio('POST', `/api/tasks/${id}/review`, { action: 'aprovar' })).status, 403);
    // ajustes exigem mensagem
    assert.equal((await gina('POST', `/api/tasks/${id}/review`, { action: 'ajustes' })).status, 400);
    ok(await gina('POST', `/api/tasks/${id}/review`, { action: 'ajustes', message: 'Trocar a imagem' }));
    await s.app.flush();
    let d = ok(await gina('GET', `/api/tasks/${id}`));
    assert.equal(d.task.colId, prod.id);
    assert.ok(d.comments.some(c => /Trocar a imagem/.test(c.body)));
    assert.ok(sent.some(m => m.to?.[0]?.email === 'caio@t.com' && /Ajustes solicitados/.test(m.subject)));
    // reenvia e aprova
    ok(await caio('PATCH', `/api/tasks/${id}`, { colId: rev.id }));
    ok(await gina('POST', `/api/tasks/${id}/review`, { action: 'aprovar' }));
    await s.app.flush();
    d = ok(await gina('GET', `/api/tasks/${id}`));
    assert.equal(d.task.colId, pub.id);
    assert.ok(d.task.completedAt);
    assert.ok(sent.some(m => m.to?.[0]?.email === 'caio@t.com' && /Tarefa aprovada/.test(m.subject)));
    assert.ok(d.events.some(e => e.type === 'revisao'));
  } finally { await s.stop(); }
});

test('dashboard filtra por quadro', async () => {
  const s = await start();
  try {
    const st = ok(await s.admin('GET', '/api/state'));
    const b1 = boardOf(st, 'marketing');
    const b2 = ok(await s.admin('POST', '/api/boards', { name: 'Empresa B', team: 'marketing', template: 'Marketing' }));
    ok(await s.admin('POST', '/api/tasks', { boardId: b1.id, title: 'A' }));
    const id2 = b2.id ?? ok(await s.admin('GET', '/api/state')).boards.find(b => b.name === 'Empresa B').id;
    ok(await s.admin('POST', '/api/tasks', { boardId: id2, title: 'B1' })); ok(await s.admin('POST', '/api/tasks', { boardId: id2, title: 'B2' }));
    assert.equal(ok(await s.admin('GET', `/api/dashboard?board=${id2}`)).totals.total, 2);
    assert.equal(ok(await s.admin('GET', `/api/dashboard?board=${b1.id}`)).totals.total, 1);
    assert.equal(ok(await s.admin('GET', '/api/dashboard')).totals.total, 3);
  } finally { await s.stop(); }
});

test('comentários podem ser editados e apagados; tarefas repetem ao concluir', async () => {
  const s = await start();
  try {
    const ana = await s.person('Ana Col', 'comercial'), bia = await s.person('Bia Col', 'administrativo');
    const b = boardOf(ok(await s.admin('GET', '/api/state')), 'comercial');
    const done = b.columns.find(c => c.category === 'concluida'), todo = b.columns.find(c => c.category === 'pendente');
    const due = addDays(today(), 2);
    assert.equal((await s.admin('POST', '/api/tasks', { boardId: b.id, title: 'x', repeat: 'mensal' })).status, 400, 'repetir exige prazo');
    const { id } = ok(await s.admin('POST', '/api/tasks', { boardId: b.id, title: 'Relatório', due, repeat: 'semanal', assignees: [ana.id], checklist: [{ t: 'a', ok: true }] }));
    // comentários
    const c1 = ok(await ana('POST', `/api/tasks/${id}/comments`, { body: 'oi' })).id;
    assert.equal((await ana('PATCH', `/api/tasks/${id}/comments/${c1}`, { body: 'oi editado' })).status, 200);
    assert.equal((await s.admin('PATCH', `/api/tasks/${id}/comments/${c1}`, { body: 'x' })).status, 403, 'só o autor edita');
    let d = ok(await s.admin('GET', `/api/tasks/${id}`));
    assert.equal(d.comments[0].body, 'oi editado'); assert.ok(d.comments[0].editedAt);
    assert.equal((await s.admin('DELETE', `/api/tasks/${id}/comments/${c1}`)).status, 200, 'gestor apaga');
    d = ok(await s.admin('GET', `/api/tasks/${id}`)); assert.ok(d.comments[0].deleted && d.comments[0].body === '');
    // repetição: concluir cria a próxima só uma vez
    ok(await ana('PATCH', `/api/tasks/${id}`, { colId: done.id }));
    ok(await s.admin('PATCH', `/api/tasks/${id}`, { colId: todo.id }));
    ok(await ana('PATCH', `/api/tasks/${id}`, { colId: done.id }));
    const tasks = ok(await s.admin('GET', '/api/state')).tasks.filter(t => t.title === 'Relatório');
    assert.equal(tasks.length, 2);
    const next = tasks.find(t => t.id !== id);
    assert.equal(next.due, addDays(due, 7)); assert.equal(next.category, 'pendente'); assert.deepEqual(next.assignees, [ana.id]); assert.equal(next.checklist[0].ok, false); assert.equal(next.repeat, 'semanal');
    assert.equal((await bia('GET', `/api/tasks/${next.id}`)).status, 404);
  } finally { await s.stop(); }
});

test('colaborador cria as próprias tarefas; etiquetas têm cor', async () => {
  const s = await start();
  try {
    const caio = await s.person('Caio Col', 'marketing'), bia = await s.person('Bia Col', 'comercial');
    const st = ok(await caio('GET', '/api/state'));
    const mk = boardOf(st, 'marketing');
    assert.ok(mk, 'colaborador enxerga os quadros da própria equipe');
    assert.ok(!boardOf(st, 'comercial'));
    const com = boardOf(ok(await s.admin('GET', '/api/state')), 'comercial');
    assert.equal((await caio('POST', '/api/tasks', { boardId: com.id, title: 'x' })).status, 403, 'outra equipe');
    // tenta atribuir a outra pessoa: vira dele mesmo
    const { id } = ok(await caio('POST', '/api/tasks', { boardId: mk.id, title: 'Minha tarefa', assignees: [bia.id], description: 'd', due: addDays(today(), 3), tags: [{ n: 'Urgente', c: '#c8102e' }, 'texto'] }));
    const d = ok(await caio('GET', `/api/tasks/${id}`));
    assert.deepEqual(d.task.assignees, [caio.id]);
    assert.equal(d.canEditOwn, true); assert.equal(d.canEdit, false);
    assert.equal(d.task.tags[0].c, '#c8102e'); assert.match(d.task.tags[1].c, /^#[0-9a-f]{6}$/i);
    assert.equal((await bia('GET', `/api/tasks/${id}`)).status, 404);
    // edita o que é dele, mas não responsáveis/quadro
    ok(await caio('PATCH', `/api/tasks/${id}`, { title: 'Novo nome', tags: [{ n: 'Ok', c: '#0e9f6e' }] }));
    assert.equal((await caio('PATCH', `/api/tasks/${id}`, { assignees: [bia.id] })).status, 403);
    assert.equal((await caio('PATCH', `/api/tasks/${id}`, { boardId: com.id })).status, 403);
    // tarefa criada por gestor continua só andamento
    const t2 = ok(await s.admin('POST', '/api/tasks', { boardId: mk.id, title: 'Do gestor', assignees: [caio.id] })).id;
    assert.equal((await caio('PATCH', `/api/tasks/${t2}`, { title: 'x' })).status, 403);
    assert.equal(ok(await caio('GET', `/api/tasks/${t2}`)).canEditOwn, false);
  } finally { await s.stop(); }
});

test('gestor pode ser de todas as equipes; colaborador não', async () => {
  const s = await start({ BREVO_API_KEY: 'k', MAIL_FROM: 'a@b.com' }, { fetchImpl: async () => new Response('{}', { status: 201 }) });
  try {
    const g = ok(await s.admin('POST', '/api/users', { name: 'Gil Todas', email: 'gil@t.com', team: 'todas', role: 'gestor', password: 'temporaria1' }));
    assert.equal((await s.admin('POST', '/api/users', { name: 'Col', email: 'col@t.com', team: 'todas', role: 'colaborador', password: 'temporaria1' })).status, 400);
    const col = ok(await s.admin('POST', '/api/users', { name: 'Caio Col', email: 'caio@t.com', team: 'marketing', role: 'colaborador', password: 'temporaria1' }));
    assert.equal((await s.admin('PATCH', `/api/users/${g.id}`, { role: 'colaborador' })).status, 400, 'não vira colaborador sem equipe');
    assert.equal((await s.admin('PATCH', `/api/users/${col.id}`, { team: 'todas' })).status, 400);
    const st = ok(await s.admin('GET', '/api/state'));
    assert.equal(st.users.find(u => u.id === g.id).team, 'todas');
    // gestor de todas as equipes recebe aviso de revisão de qualquer quadro
    const b = boardOf(st, 'marketing'); const rev = b.columns.find(c => c.review);
    const t = ok(await s.admin('POST', '/api/tasks', { boardId: b.id, title: 'x', assignees: [col.id] }));
    await s.admin('PATCH', `/api/tasks/${t.id}`, { colId: rev.id });
    const gc = s.client(); await gc('POST', '/api/login', { email: 'gil@t.com', password: 'temporaria1' }); await gc('POST', '/api/password', { current: 'temporaria1', password: 'senha-forte-3' });
    assert.ok(ok(await gc('GET', '/api/state')).notices.some(n => n.type === 'revisao'), 'gestor de todas as equipes avisado');
  } finally { await s.stop(); }
});

test('formulário público de pedidos: cria tarefa, avisa gestores, tem proteções', async () => {
  const sent = [];
  const s = await start({ BREVO_API_KEY: 'k', MAIL_FROM: 'a@b.com' }, { fetchImpl: async (u, i) => { sent.push(JSON.parse(i.body)); return new Response('{}', { status: 201 }); } });
  try {
    const gil = await s.person('Gil Gestor', 'marketing', 'gestor');
    const caio = await s.person('Caio Col', 'marketing');
    const st = ok(await s.admin('GET', '/api/state'));
    const b = boardOf(st, 'marketing');
    assert.equal(b.requestToken, '');
    assert.equal((await caio('POST', `/api/boards/${b.id}/request-link`, { action: 'on' })).status, 403);
    const { token } = ok(await s.admin('POST', `/api/boards/${b.id}/request-link`, { action: 'on' }));
    assert.ok(token && token.length >= 20);
    assert.equal(boardOf(ok(await caio('GET', '/api/state')), 'marketing').requestToken, undefined, 'token não vaza para colaborador');
    const pub = s.client();
    assert.equal((await pub('GET', '/api/public/request?token=errado')).status, 404);
    assert.equal(ok(await pub('GET', `/api/public/request?token=${token}`)).name, b.name);
    assert.equal((await pub('POST', '/api/public/request', { token, name: 'Cliente', contact: 'c@x.com', title: '' })).status, 400);
    // robô (campo-isca): resposta ok, nada criado
    ok(await pub('POST', '/api/public/request', { token, name: 'Bot', contact: 'b', title: 'spam', description: 'spam', website: 'http://spam' }));
    ok(await pub('POST', '/api/public/request', { token, name: 'Joana Cliente', contact: 'joana@cliente.com', title: 'Banner do site', description: 'Preciso de um banner novo', due: addDays(today(), 5), priority: 'alta' }));
    await s.app.flush();
    const tasks = ok(await s.admin('GET', '/api/state')).tasks;
    assert.equal(tasks.filter(t => t.title === 'spam').length, 0);
    const t = tasks.find(x => x.title === 'Banner do site');
    assert.ok(t); assert.equal(t.requester, 'Joana Cliente'); assert.equal(t.priority, 'alta'); assert.deepEqual(t.assignees, []);
    assert.ok(t.tags.some(x => x.n === 'Pedido externo')); assert.match(t.description, /joana@cliente\.com/);
    assert.ok(ok(await gil('GET', '/api/state')).notices.some(n => n.type === 'pedido'), 'gestor avisado');
    assert.ok(sent.some(m => m.to?.[0]?.email === 'gil@t.com' && /Novo pedido recebido/.test(m.subject)));
    // limite por IP
    const codes = []; for (let i = 0; i < 8; i++) codes.push((await pub('POST', '/api/public/request', { token, name: 'X', contact: 'x', title: 't', description: 'd' })).status);
    assert.ok(codes.includes(429));
    // desligar o link
    ok(await s.admin('POST', `/api/boards/${b.id}/request-link`, { action: 'off' }));
    assert.equal((await s.client()('GET', `/api/public/request?token=${token}`)).status, 404);
  } finally { await s.stop(); }
});

test('colaborador vê as tarefas da própria equipe, mas só mexe nas dele', async () => {
  const s = await start();
  try {
    const ana = await s.person('Ana Col', 'marketing'), caio = await s.person('Caio Col', 'marketing'), bia = await s.person('Bia Col', 'comercial');
    const b = boardOf(ok(await s.admin('GET', '/api/state')), 'marketing');
    const id = ok(await s.admin('POST', '/api/tasks', { boardId: b.id, title: 'Da Ana', assignees: [ana.id] })).id;
    assert.ok(ok(await caio('GET', '/api/state')).tasks.some(t => t.id === id), 'colega da equipe vê no quadro');
    const d = ok(await caio('GET', `/api/tasks/${id}`)); assert.equal(d.canProgress, false); assert.equal(d.canEdit, false);
    assert.equal((await caio('PATCH', `/api/tasks/${id}`, { colId: b.columns[1].id })).status, 403);
    assert.equal((await bia('GET', `/api/tasks/${id}`)).status, 404, 'outra equipe não vê');
    assert.ok(!ok(await bia('GET', '/api/state')).tasks.some(t => t.id === id));
  } finally { await s.stop(); }
});
