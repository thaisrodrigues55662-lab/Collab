import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { openDb, getSettings, setSetting } from './db.js';
import { HttpError, fail, text, oneOf, localDate } from './util.js';
import * as U from './users.js';
import * as T from './tasks.js';
import * as F from './files.js';
import { runReminders } from './reminders.js';
import { processMail } from './mail.js';
import { processOutbox, recoverOutbox, verifySignature, handleWebhook } from './whatsapp.js';
import { configured, hasConsent } from './notify.js';
import { dashboard } from './dashboard.js';
import { importLegacy } from './import.js';
import { sendMail, inviteMail, mailConfigured } from './mail.js';

const PUBLIC = new URL('../public/', import.meta.url);
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/views.js': ['views.js', 'text/javascript; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'], '/logo.png': ['logo.png', 'image/png'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'], '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/icon-192.png': ['icon-192.png', 'image/png'], '/icon-512.png': ['icon-512.png', 'image/png'], '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'] };
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'; object-src 'none'";

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Conteúdo grande demais.')); req.pause(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function bodyJson(req, limit = 1024 * 1024) {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  try { const v = JSON.parse(raw); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {}
  return fail(400, 'Dados inválidos.');
}
function send(res, status, data, headers = {}) {
  const body = Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

export function createApp(cfg, { fetchImpl = fetch } = {}) {
  const db = openDb(cfg.dataDir);
  const ctx = { db, cfg };
  T.ensureTeamBoards(db);
  recoverOutbox(db);
  const setupCode = cfg.setupCode || crypto.randomBytes(4).toString('hex');
  const secure = cfg.appUrl.startsWith('https://');
  const cookie = (value, age) => `collab_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const tokenOf = req => /(?:^|;\s*)collab_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];

  const streams = new Set();
  let pingTimer = null;
  const changed = () => { pingTimer ||= setTimeout(() => { pingTimer = null; for (const s of streams) { if (U.sessionUser(db, s.token)) s.res.write('data: atualizado\n\n'); else s.res.end(); } }, 150); };

  let sending = false;
  async function flush() {
    if (sending) return; sending = true;
    try { await processOutbox(ctx, fetchImpl); } catch (e) { console.error('Fila do WhatsApp:', e); }
    try { await processMail(ctx, fetchImpl); } catch (e) { console.error('Fila de e-mail:', e); } finally { sending = false; }
  }
  function tick() {
    try { if (runReminders(ctx)) changed(); } catch (e) { console.error('Lembretes:', e); }
    flush();
  }

  const attempts = new Map();
  const slot = key => { const a = attempts.get(key), now = Date.now(); return a && a.until > now ? a : null; };
  function hit(key) {
    const now = Date.now();
    if (attempts.size > 5000) { for (const [k, v] of attempts) if (v.until < now) attempts.delete(k); while (attempts.size > 5000) attempts.delete(attempts.keys().next().value); }
    const a = slot(key); if (a) a.n++; else attempts.set(key, { n: 1, until: now + 15 * 60e3 });
  }
  const blocked = (key, max) => { if ((slot(key)?.n ?? 0) >= max) fail(429, 'Muitas tentativas. Aguarde 15 minutos.'); };
  // Para ações com limite simples (configuração inicial e troca de senha).
  const throttle = key => { blocked(key, 8); hit(key); };

  /** Gera o link e envia o e-mail. O link também volta ao administrador, para o caso de o e-mail não chegar. */
  async function invite(u, reset = false) {
    const link = `${cfg.appUrl}/?convite=${U.issueInvite(db, u.id)}`;
    const r = await sendMail(cfg, fetchImpl, { to: u.email, ...inviteMail({ appUrl: cfg.appUrl, company: getSettings(db).company, name: u.name, link, days: U.INVITE_DAYS, reset }) });
    db.run('UPDATE users SET invite_sent_at=?,invite_error=? WHERE id=?', r.ok ? Date.now() : null, r.ok ? null : r.error, u.id);
    return { sent: r.ok, error: r.error || null, link: reset ? undefined : link };
  }
  const publicUser = (u, viewer) => ({ id: u.id, name: u.name, team: u.team, role: u.role, color: u.color, active: Boolean(u.active),
    ...(viewer.role === 'admin' ? { email: u.email, phone: u.phone, invite: u.invite_hash ? (u.invite_expires > Date.now() ? 'pendente' : 'expirado') : null } : {}), ...(U.isManager(viewer) ? { whatsapp: hasConsent(u) } : {}) });
  const meOut = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, team: u.team, phone: u.phone, optin: hasConsent(u), mustChange: Boolean(u.must_change) });

  function state(user) {
    const tasks = T.listTasks(db, user);
    const manager = U.isManager(user);
    const visible = new Set(tasks.map(t => t.boardId));
    const s = getSettings(db);
    return {
      me: meOut(user), today: localDate(Date.now(), cfg.tz), tz: cfg.tz, company: s.company, maxUploadMb: Math.round(cfg.maxUpload / 1048576), consentText: U.consentText(db),
      mailOn: mailConfigured(cfg), users: db.all('SELECT * FROM users ORDER BY name COLLATE NOCASE').map(u => publicUser(u, user)),
      boards: db.all('SELECT * FROM boards WHERE archived_at IS NULL ORDER BY id').filter(b => manager || visible.has(b.id) || b.team === user.team).map(b => { const o = T.boardOut(b); if (!manager) delete o.requestToken; return o; }),
      tasks,
      notices: db.all('SELECT id,task_id taskId,type,text,at,read_at readAt FROM notices WHERE user_id=? ORDER BY id DESC LIMIT 60', user.id)
        .map(n => (manager || tasks.some(t => t.id === n.taskId)) ? n : { ...n, text: 'Aviso de uma tarefa à qual você não tem mais acesso.', taskId: null }),
      unread: db.get('SELECT COUNT(*) n FROM notices WHERE user_id=? AND read_at IS NULL', user.id).n
    };
  }

  const routes = [];
  const route = (method, pattern, handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:id/g, '(\\d{1,15})').replace(/:cid/g, '(\\d{1,15})') + '$'), handler });

  route('GET', '/api/state', ({ user }) => state(user));
  route('POST', '/api/password', async ({ user, req, res }) => {
    const b = await bodyJson(req);
    throttle('senha:' + user.id);
    if (!await U.checkPassword(b.current || '', user.pass_hash)) fail(400, 'Senha atual incorreta.');
    if (b.current === b.password) fail(400, 'A nova senha precisa ser diferente.');
    db.run('UPDATE users SET pass_hash=?,must_change=0 WHERE id=?', await U.hashPassword(b.password), user.id);
    db.run('DELETE FROM sessions WHERE user_id=?', user.id);
    res.setHeader('Set-Cookie', cookie(U.createSession(db, user.id), U.SESSION_DAYS * 86400));
    return { ok: true };
  });
  route('POST', '/api/me/whatsapp', async ({ user, req }) => { U.updateOwnWhatsApp(db, user, await bodyJson(req)); return { ok: true }; });
  route('POST', '/api/tasks', async ({ user, req }) => ({ id: T.createTask(ctx, user, await bodyJson(req)) }));
  route('GET', '/api/tasks/:id', ({ user, id }) => {
    db.run('UPDATE notices SET read_at=? WHERE user_id=? AND task_id=? AND read_at IS NULL', Date.now(), user.id, id);
    return T.detail(db, user, id);
  });
  route('PATCH', '/api/tasks/:id', async ({ user, req, id }) => {
    const b = await bodyJson(req);
    if (b.assignees !== undefined && !Array.isArray(b.assignees)) fail(400, 'Responsáveis inválidos.');
    T.updateTask(ctx, user, id, b); return { ok: true };
  });
  route('DELETE', '/api/tasks/:id', ({ user, id }) => { T.setArchived(db, user, id, true); return { ok: true }; });
  route('POST', '/api/tasks/:id/restore', ({ user, id }) => { T.setArchived(db, user, id, false); return { ok: true }; });
  route('POST', '/api/boards/:id/request-link', async ({ user, req, id }) => ({ token: T.setRequestLink(db, user, id, (await bodyJson(req)).action) }));
  route('POST', '/api/tasks/:id/review', async ({ user, req, id }) => { T.reviewTask(ctx, user, id, await bodyJson(req)); return { ok: true }; });
  route('GET', '/api/archived', ({ user }) => { U.requireManager(user); return T.listTasks(db, user, { archived: true }); });
  route('POST', '/api/tasks/:id/comments', async ({ user, req, id }) => ({ id: T.addComment(ctx, user, id, await bodyJson(req)) }));
  route('PATCH', '/api/tasks/:id/comments/:cid', async ({ user, req, id, cid }) => { T.changeComment(ctx, user, id, cid, (await bodyJson(req)).body ?? fail(400, 'Comentário inválido.')); return { ok: true }; });
  route('DELETE', '/api/tasks/:id/comments/:cid', ({ user, id, cid }) => { T.changeComment(ctx, user, id, cid, null); return { ok: true }; });
  route('POST', '/api/tasks/:id/files', async ({ user, req, id, query }) => ({ id: await F.upload(ctx, user, id, req, { name: query.name, commentId: Number(query.comment) || null }) }));
  route('GET', '/api/files/:id', ({ user, id, query, res }) => {
    const f = F.getFile(ctx, user, id);
    if (!fs.existsSync(f.path)) fail(404, 'O arquivo não está no armazenamento.');
    const inline = query.inline === '1' && F.INLINE.has(f.mime);
    res.writeHead(200, {
      'Content-Type': inline && f.mime === 'text/plain' ? 'text/plain; charset=utf-8' : f.mime, 'Content-Length': fs.statSync(f.path).size,
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))}`,
      'Cache-Control': 'private, no-store',
      ...(f.mime === 'application/pdf' ? {} : { 'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'" })
    });
    fs.createReadStream(f.path).on('error', () => res.destroy()).pipe(res);
  });
  route('GET', '/api/files/:id/preview', ({ user, id }) => F.preview(F.getFile(ctx, user, id)));
  route('DELETE', '/api/files/:id', ({ user, id }) => { F.removeFile(ctx, user, id); return { ok: true }; });
  route('POST', '/api/boards', async ({ user, req }) => ({ id: T.createBoard(db, user, await bodyJson(req)) }));
  route('PATCH', '/api/boards/:id', async ({ user, req, id }) => { T.updateBoard(ctx, user, id, await bodyJson(req)); return { ok: true }; });
  route('DELETE', '/api/boards/:id', ({ user, id }) => { T.archiveBoard(db, user, id); return { ok: true }; });
  route('POST', '/api/users', async ({ user, req }) => {
    U.requireAdmin(user);
    const b = await bodyJson(req);
    const id = await U.createUser(db, b);
    return { id, ...(b.password ? {} : { invite: await invite(db.get('SELECT * FROM users WHERE id=?', id)) }) };
  });
  route('POST', '/api/users/:id/invite', async ({ user, id }) => {
    U.requireAdmin(user);
    const u = db.get('SELECT * FROM users WHERE id=? AND active=1', id) || fail(404, 'Pessoa não encontrada ou desativada.');
    return { invite: await invite(u) };
  });
  route('PATCH', '/api/users/:id', async ({ user, req, id }) => { await U.updateUser(db, user, id, await bodyJson(req)); return { ok: true }; });
  route('POST', '/api/notices/read', ({ user }) => { db.run('UPDATE notices SET read_at=? WHERE user_id=? AND read_at IS NULL', Date.now(), user.id); return { ok: true }; });
  route('GET', '/api/dashboard', ({ user, query }) => dashboard(ctx, user, query));
  route('GET', '/api/outbox', ({ user }) => {
    U.requireManager(user);
    return {
      configured: configured(cfg), mailOn: mailConfigured(cfg) && getSettings(db).emailOn, webhook: Boolean(cfg.wa.appSecret && cfg.wa.verifyToken), webhookUrl: `${cfg.appUrl}/webhook/whatsapp`,
      items: db.all(`SELECT o.id,o.kind,o.channel,o.status,o.error,o.attempts,o.created_at createdAt,o.updated_at updatedAt,o.task_id taskId,u.name,t.title
        FROM outbox o JOIN users u ON u.id=o.user_id JOIN tasks t ON t.id=o.task_id ORDER BY o.id DESC LIMIT 300`)
    };
  });
  route('POST', '/api/outbox/:id/retry', ({ user, id }) => {
    U.requireAdmin(user);
    if (!configured(cfg)) fail(400, 'Configure a integração antes de reenviar.');
    const r = db.run("UPDATE outbox SET status='pendente',attempts=0,next_at=?,error=NULL,wamid=NULL,updated_at=? WHERE id=? AND status IN ('falhou','sem_consentimento','nao_configurado')", Date.now(), Date.now(), id);
    if (!r.changes) fail(400, 'Esta mensagem não pode ser reenviada.');
    return { ok: true };
  });
  route('GET', '/api/settings', ({ user }) => { U.requireAdmin(user); return getSettings(db); });
  route('PUT', '/api/settings', async ({ user, req }) => {
    U.requireAdmin(user);
    const b = await bodyJson(req);
    const int = (v, min, max, label) => Number.isInteger(v) && v >= min && v <= max ? v : fail(400, `${label}: use um número de ${min} a ${max}.`);
    const next = { company: text(b.company, 80, 'Empresa', { required: true }), remindersOn: Boolean(b.remindersOn), reminderHour: int(b.reminderHour, 0, 23, 'Horário'),
      repeatDays: int(b.repeatDays, 1, 30, 'Intervalo'), maxOverdue: int(b.maxOverdue, 0, 100, 'Limite'), commentsWa: oneOf(b.commentsWa, ['todos', 'importantes', 'nenhum'], 'Comentários'), emailOn: b.emailOn !== false };
    db.tx(() => Object.entries(next).forEach(([k, v]) => setSetting(db, k, v)));
    return { ok: true };
  });
  route('POST', '/api/import', async ({ user, req }) => { U.requireAdmin(user); return importLegacy(db, user, await bodyJson(req, 20 * 1024 * 1024)); });
  route('GET', '/api/export.csv', ({ user, res }) => send(res, 200, T.exportCsv(db, user, cfg.tz), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="collab-tarefas.csv"' }));

  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const url = new URL(req.url, 'http://local');
    const p = url.pathname, query = Object.fromEntries(url.searchParams);

    if (p === '/health') return send(res, 200, { ok: true });
    if (p === '/webhook/whatsapp') {
      if (req.method === 'GET') {
        if (cfg.wa.verifyToken && query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === cfg.wa.verifyToken)
          return send(res, 200, String(query['hub.challenge'] || ''), { 'Content-Type': 'text/plain' });
        return send(res, 403, { error: 'Token inválido.' });
      }
      if (req.method !== 'POST') fail(405, 'Método não permitido.');
      const raw = await readBody(req, 3 * 1024 * 1024);
      if (!verifySignature(cfg.wa.appSecret, raw, req.headers['x-hub-signature-256'])) return send(res, 401, { error: 'Assinatura inválida.' });
      let payload; try { payload = JSON.parse(raw); } catch { fail(400, 'JSON inválido.'); }
      handleWebhook(ctx, payload); changed();
      return send(res, 200, { ok: true });
    }
    const link = /^\/t\/(\d{1,15})$/.exec(p);
    if (link) { res.writeHead(302, { Location: `/#tarefa-${link[1]}` }); return res.end(); }
    if (req.method === 'GET' && Object.hasOwn(STATIC, p)) {
      const [file, type] = STATIC[p];
      return send(res, 200, await fs.promises.readFile(new URL(file, PUBLIC)), { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP });
    }
    if (!p.startsWith('/api/')) return send(res, 404, { error: 'Não encontrado.' });

    // Proteção contra requisições forjadas por outros sites.
    if (req.method !== 'GET' && req.headers['x-collab'] !== '1') fail(403, 'Requisição não autorizada.');
    const ip = (cfg.trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;
    const token = tokenOf(req);
    const hasUsers = () => Boolean(db.get('SELECT 1 FROM users LIMIT 1'));

    if (p === '/api/boot' && req.method === 'GET') { const u = U.sessionUser(db, token); return send(res, 200, { needsSetup: !hasUsers(), mailOn: mailConfigured(cfg), me: u ? meOut(u) : null }); }
    if (p === '/api/setup' && req.method === 'POST') {
      const b = await bodyJson(req);
      throttle('setup:' + ip);
      if (hasUsers()) fail(409, 'A configuração inicial já foi feita.');
      if (b.code !== setupCode) fail(403, 'Código de instalação incorreto. Veja o terminal do servidor.');
      const company = text(b.company, 80, 'Empresa', { required: true });
      const id = await U.createUser(db, { ...b, role: 'admin' }, { mustChange: false });
      if (db.get('SELECT COUNT(*) n FROM users').n > 1) { db.run('DELETE FROM users WHERE id=?', id); fail(409, 'A configuração inicial já foi feita.'); }
      setSetting(db, 'company', company);
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(U.createSession(db, id), U.SESSION_DAYS * 86400) });
    }
    if (p === '/api/public/request' && req.method === 'GET') {
      blocked(`pedido-ver:${ip}`, 120); hit(`pedido-ver:${ip}`);
      const f = T.requestForm(db, new URL(req.url, 'http://x').searchParams.get('token')) || fail(404, 'Este link de pedidos não está mais disponível.');
      return send(res, 200, { ...f, company: getSettings(db).company });
    }
    if (p === '/api/public/request' && req.method === 'POST') {
      const b = await bodyJson(req);
      blocked(`pedido:${ip}`, 6); hit(`pedido:${ip}`);
      T.receiveRequest(ctx, b.token, b); changed(); setImmediate(flush);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/invite/check' && req.method === 'POST') {
      const b = await bodyJson(req);
      throttle('convite:' + ip);
      const u = U.inviteUser(db, b.token) || fail(400, 'Este convite expirou ou já foi usado. Peça um novo ao administrador.');
      return send(res, 200, { name: u.name, company: getSettings(db).company });
    }
    if (p === '/api/invite/accept' && req.method === 'POST') {
      const b = await bodyJson(req);
      throttle('convite:' + ip);
      const id = await U.acceptInvite(db, b.token, b.password);
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(U.createSession(db, id), U.SESSION_DAYS * 86400) });
    }
    if (p === '/api/forgot' && req.method === 'POST') {
      // Resposta sempre igual, para não revelar quais e-mails existem.
      const b = await bodyJson(req);
      const mail = String(b.email || '').trim().toLowerCase().slice(0, 200);
      blocked(`forgot:${ip}`, 10); hit(`forgot:${ip}`); blocked(`forgot:${mail}`, 3); hit(`forgot:${mail}`);
      const u = mailConfigured(cfg) && db.get('SELECT * FROM users WHERE email=? AND active=1', mail);
      if (u) invite(u, true).catch(e => console.error('Convite:', e));
      return send(res, 200, { ok: true });
    }
    if (p === '/api/login' && req.method === 'POST') {
      const b = await bodyJson(req);
      const mail = String(b.email || '').trim().toLowerCase().slice(0, 200);
      blocked(`login:${ip}:${mail}`, 8); blocked(`login:${ip}`, 200);
      // Conta a tentativa antes de conferir a senha, para pedidos simultâneos não furarem o limite.
      hit(`login:${ip}:${mail}`); hit(`login:${ip}`);
      const u = db.get('SELECT * FROM users WHERE email=? AND active=1', mail);
      const ok = u ? await U.checkPassword(b.password || '', u.pass_hash) : (await U.hashPassword('senha-inexistente'), false);
      if (!ok) fail(401, 'E-mail ou senha incorretos.');
      attempts.delete(`login:${ip}:${mail}`); { const g = slot(`login:${ip}`); if (g && g.n > 0) g.n--; }
      return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(U.createSession(db, u.id), U.SESSION_DAYS * 86400) });
    }
    const user = U.sessionUser(db, token) || fail(401, 'Entre novamente para continuar.');
    if (p === '/api/logout' && req.method === 'POST') { U.dropSession(db, token); return send(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) }); }
    if (user.must_change && !(p === '/api/password' || (p === '/api/state' && req.method === 'GET'))) fail(403, 'Defina sua nova senha para continuar.');
    if (user.must_change && p === '/api/state') return send(res, 200, { me: meOut(user) });
    if (p === '/api/events' && req.method === 'GET') {
      if ([...streams].filter(s => s.userId === user.id).length >= 8) fail(429, 'Muitas abas abertas.');
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write('retry: 5000\n\n');
      const s = { res, token, userId: user.id }; streams.add(s);
      req.on('close', () => streams.delete(s));
      return;
    }
    for (const r of routes) {
      const m = r.method === req.method && r.re.exec(p);
      if (!m) continue;
      const out = await r.handler({ req, res, user, query, id: m[1] ? Number(m[1]) : undefined, cid: m[2] ? Number(m[2]) : undefined });
      if (req.method !== 'GET') { changed(); setImmediate(flush); }
      if (!res.headersSent) send(res, 200, out);
      return;
    }
    fail(404, 'Não encontrado.');
  }

  const server = http.createServer((req, res) => handle(req, res).catch(e => {
    if (!(e instanceof HttpError)) console.error(e);
    if (res.headersSent) return res.destroy();
    send(res, e.status || 500, { error: e instanceof HttpError ? e.message : 'Erro interno. Tente novamente.' }, req.complete ? {} : { Connection: 'close' });
    if (!req.complete) req.resume();
  }));
  const timers = [];
  return {
    server, db, ctx, setupCode, tick, flush,
    startJobs() { tick(); timers.push(setInterval(tick, 30000), setInterval(() => { for (const s of streams) s.res.write(': ok\n\n'); }, 25000)); },
    close() { timers.forEach(clearInterval); clearTimeout(pingTimer); for (const s of streams) s.res.end(); return new Promise(r => server.close(() => { db.close(); r(); })); }
  };
}
