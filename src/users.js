import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { fail, text, oneOf, TEAMS, COLORS } from './util.js';
import { getSettings } from './db.js';

const scryptRaw = promisify(crypto.scrypt);
// No máximo 4 cálculos de senha ao mesmo tempo; o resto espera em fila curta. Evita travar o servidor com tentativas em massa.
let running = 0; const queue = [];
async function scrypt(...args) {
  if (running >= 4) { if (queue.length >= 40) fail(503, 'Servidor ocupado. Tente novamente em instantes.'); await new Promise(r => queue.push(r)); }
  running++;
  try { return await scryptRaw(...args); } finally { running--; queue.shift()?.(); }
}
export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) fail(400, 'A senha precisa ter pelo menos 8 caracteres.');
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
export async function checkPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  const got = await scrypt(String(password), Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
}
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
export const SESSION_DAYS = 14;
export function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.run('DELETE FROM sessions WHERE expires<?', Date.now());
  db.run('INSERT INTO sessions(token_hash,user_id,expires) VALUES(?,?,?)', sha(token), userId, Date.now() + SESSION_DAYS * 864e5);
  return token;
}
export const sessionUser = (db, token) => token
  ? db.get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>? AND u.active=1', sha(token), Date.now()) : undefined;
export const dropSession = (db, token) => token && db.run('DELETE FROM sessions WHERE token_hash=?', sha(token));

export const isManager = u => u.role === 'admin' || u.role === 'gestor';
export const requireManager = u => { if (!isManager(u)) fail(403, 'Acesso exclusivo para gestores.'); };
export const requireAdmin = u => { if (u.role !== 'admin') fail(403, 'Acesso exclusivo para administradores.'); };

export function normalizePhone(value) {
  const raw = text(value, 30, 'WhatsApp');
  if (!raw) return '';
  let d = raw.replace(/\D/g, '');
  if (!raw.startsWith('+') && (d.length === 10 || d.length === 11)) d = '55' + d;
  if (d.length < 11 || d.length > 15) fail(400, 'WhatsApp inválido. Informe DDD e número, por exemplo (11) 91234-5678.');
  return '+' + d;
}
const email = v => { const e = text(v, 200, 'E-mail', { required: true }).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : fail(400, 'E-mail inválido.'); };

/** Gestor e administrador podem atuar em todas as equipes ('todas'); colaborador precisa de uma equipe. */
export const teamFor = (role, value) => value === 'todas' ? (role === 'colaborador' ? fail(400, 'Colaborador precisa de uma equipe específica.') : 'todas') : oneOf(value, TEAMS, 'Equipe');
export async function createUser(db, body, { mustChange = true } = {}) {
  const name = text(body.name, 80, 'Nome', { required: true });
  const mail = email(body.email);
  const role = oneOf(body.role || 'colaborador', ['admin', 'gestor', 'colaborador'], 'Perfil');
  const team = teamFor(role, body.team);
  const phone = normalizePhone(body.phone);
  // Sem senha informada, a pessoa recebe um convite e cria a própria senha.
  const hash = body.password ? await hashPassword(body.password) : `${crypto.randomBytes(16).toString('hex')}:${crypto.randomBytes(64).toString('hex')}`;
  if (db.get('SELECT 1 FROM users WHERE email=?', mail)) fail(409, 'Já existe uma conta com este e-mail.');
  const n = db.get('SELECT COUNT(*) n FROM users').n;
  const r = db.run('INSERT INTO users(name,email,pass_hash,role,team,phone,color,must_change,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    name, mail, hash, role, team, phone, COLORS[n % COLORS.length], mustChange && body.password ? 1 : 0, Date.now());
  return Number(r.lastInsertRowid);
}

export const INVITE_DAYS = 7;
/** Gera um link de uso único. Só o hash do código fica guardado. */
export function issueInvite(db, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.run('UPDATE users SET invite_hash=?,invite_expires=?,invite_error=NULL WHERE id=?', sha(token), Date.now() + INVITE_DAYS * 864e5, userId);
  return token;
}
export const inviteUser = (db, token) => typeof token === 'string' && token.length >= 20 && token.length <= 100
  ? db.get('SELECT * FROM users WHERE invite_hash=? AND invite_expires>? AND active=1', sha(token), Date.now()) : undefined;
export async function acceptInvite(db, token, password) {
  const u = inviteUser(db, token) || fail(400, 'Este convite expirou ou já foi usado. Peça um novo ao administrador.');
  const hash = await hashPassword(password);
  db.tx(() => {
    db.run('UPDATE users SET pass_hash=?,must_change=0,invite_hash=NULL,invite_expires=NULL WHERE id=? AND invite_hash=?', hash, u.id, sha(token));
    db.run('DELETE FROM sessions WHERE user_id=?', u.id);
  });
  return u.id;
}

export function revokeConsent(db, user, detail) {
  if (!user.wa_optin_at) return;
  db.run('UPDATE users SET wa_optin_at=NULL,wa_optin_text=NULL,wa_optin_phone=NULL WHERE id=?', user.id);
  db.run("INSERT INTO consent_log(user_id,at,action,phone,detail) VALUES(?,?,'revogado',?,?)", user.id, Date.now(), user.wa_optin_phone, detail);
  db.run("UPDATE outbox SET status='cancelada',error=?,updated_at=? WHERE user_id=? AND status='pendente'", 'Consentimento revogado', Date.now(), user.id);
}

export async function updateUser(db, actor, id, body) {
  requireAdmin(actor);
  const u = db.get('SELECT * FROM users WHERE id=?', id) || fail(404, 'Pessoa não encontrada.');
  const next = { ...u };
  if (body.name !== undefined) next.name = text(body.name, 80, 'Nome', { required: true });
  if (body.email !== undefined) next.email = email(body.email);
  if (body.role !== undefined) next.role = oneOf(body.role, ['admin', 'gestor', 'colaborador'], 'Perfil');
  if (body.team !== undefined || body.role !== undefined) next.team = teamFor(next.role, body.team ?? next.team);
  if (body.phone !== undefined) next.phone = normalizePhone(body.phone);
  if (body.active !== undefined) next.active = body.active ? 1 : 0;
  const hash = body.password ? await hashPassword(body.password) : null;
  db.tx(() => {
    if (u.role === 'admin' && u.active && (next.role !== 'admin' || !next.active) &&
      !db.get("SELECT 1 FROM users WHERE role='admin' AND active=1 AND id<>?", id)) fail(400, 'É preciso manter pelo menos um administrador ativo.');
    if (db.get('SELECT 1 FROM users WHERE email=? AND id<>?', next.email, id)) fail(409, 'Já existe uma conta com este e-mail.');
    db.run('UPDATE users SET name=?,email=?,role=?,team=?,phone=?,active=? WHERE id=?', next.name, next.email, next.role, next.team, next.phone, next.active, id);
    if (next.phone !== u.phone) revokeConsent(db, u, 'Número alterado pelo administrador');
    if (hash) db.run('UPDATE users SET pass_hash=?,must_change=1 WHERE id=?', hash, id);
    if (hash || !next.active) db.run('DELETE FROM sessions WHERE user_id=?', id);
  });
}

export const consentText = db => `Aceito receber neste número de WhatsApp notificações de tarefas, prazos e comentários enviadas pela empresa ${getSettings(db).company} por meio do Collab. Posso cancelar a qualquer momento em Minha conta ou respondendo SAIR.`;

// O consentimento só pode ser dado pela própria pessoa.
export function updateOwnWhatsApp(db, user, body) {
  // O número é cadastrado pelo administrador. A pessoa só confirma que é dela e autoriza o envio.
  const phone = user.phone;
  db.tx(() => {
    const cur = db.get('SELECT * FROM users WHERE id=?', user.id);
    if (body.optin === true && !(cur.wa_optin_at && cur.wa_optin_phone === phone)) {
      if (!phone) fail(400, 'Peça ao administrador para cadastrar seu número em Pessoas.');
      const t = consentText(db);
      db.run('UPDATE users SET wa_optin_at=?,wa_optin_text=?,wa_optin_phone=? WHERE id=?', Date.now(), t, phone, user.id);
      db.run("INSERT INTO consent_log(user_id,at,action,phone,detail) VALUES(?,?,'autorizado',?,?)", user.id, Date.now(), phone, t);
    } else if (body.optin === false) revokeConsent(db, cur, 'Cancelado em Minha conta');
  });
}
