import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','gestor','colaborador')), team TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '', color TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, must_change INTEGER NOT NULL DEFAULT 0,
  wa_optin_at INTEGER, wa_optin_text TEXT, wa_optin_phone TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS consent_log(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, at INTEGER NOT NULL, action TEXT NOT NULL, phone TEXT, detail TEXT);
CREATE TABLE IF NOT EXISTS boards(id INTEGER PRIMARY KEY AUTOINCREMENT, team TEXT NOT NULL, name TEXT NOT NULL, columns TEXT NOT NULL, created_at INTEGER NOT NULL, archived_at INTEGER);
CREATE TABLE IF NOT EXISTS tasks(
  id INTEGER PRIMARY KEY AUTOINCREMENT, board_id INTEGER NOT NULL REFERENCES boards(id), col_id TEXT NOT NULL,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT '', urgency TEXT NOT NULL DEFAULT 'normal',
  start TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]', checklist TEXT NOT NULL DEFAULT '[]',
  pos REAL NOT NULL, created_by INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  completed_at INTEGER, archived_at INTEGER);
CREATE TABLE IF NOT EXISTS task_users(task_id INTEGER NOT NULL REFERENCES tasks(id), user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK(kind IN ('responsavel','participante')), PRIMARY KEY(task_id,user_id));
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id),
  parent_id INTEGER REFERENCES comments(id), user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL,
  important INTEGER NOT NULL DEFAULT 0, mentions TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS files(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id),
  comment_id INTEGER REFERENCES comments(id), user_id INTEGER NOT NULL REFERENCES users(id), name TEXT NOT NULL, mime TEXT NOT NULL,
  size INTEGER NOT NULL, stored TEXT NOT NULL, created_at INTEGER NOT NULL, removed_at INTEGER, removed_by INTEGER);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id), user_id INTEGER, at INTEGER NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS status_log(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER NOT NULL REFERENCES tasks(id), at INTEGER NOT NULL, category TEXT NOT NULL, due TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notices(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, task_id INTEGER NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, read_at INTEGER);
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, task_id INTEGER NOT NULL, kind TEXT NOT NULL,
  template TEXT NOT NULL, params TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', dedupe TEXT UNIQUE, status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, wamid TEXT, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS i_tu ON task_users(user_id);
CREATE INDEX IF NOT EXISTS i_com ON comments(task_id);
CREATE INDEX IF NOT EXISTS i_files ON files(task_id);
CREATE INDEX IF NOT EXISTS i_events ON events(task_id);
CREATE INDEX IF NOT EXISTS i_slog ON status_log(task_id, at);
CREATE INDEX IF NOT EXISTS i_notices ON notices(user_id, read_at);
CREATE INDEX IF NOT EXISTS i_outbox ON outbox(status, next_at);
CREATE INDEX IF NOT EXISTS i_wamid ON outbox(wamid);
`;

export function openDb(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  const raw = new DatabaseSync(path.join(dataDir, 'collab.db'));
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  raw.exec(SCHEMA);
  const have = new Set(raw.prepare('PRAGMA table_info(users)').all().map(c => c.name));
  const haveT = new Set(raw.prepare('PRAGMA table_info(tasks)').all().map(c => c.name));
  if (!new Set(raw.prepare('PRAGMA table_info(outbox)').all().map(c => c.name)).has('channel')) raw.exec("ALTER TABLE outbox ADD COLUMN channel TEXT NOT NULL DEFAULT 'whatsapp'");
  if (!new Set(raw.prepare('PRAGMA table_info(comments)').all().map(c => c.name)).has('edited_at')) raw.exec('ALTER TABLE comments ADD COLUMN edited_at INTEGER; ALTER TABLE comments ADD COLUMN deleted_at INTEGER');
  if (!haveT.has('repeat_rule')) raw.exec("ALTER TABLE tasks ADD COLUMN repeat_rule TEXT NOT NULL DEFAULT ''; ALTER TABLE tasks ADD COLUMN repeated_at INTEGER");
  if (!new Set(raw.prepare('PRAGMA table_info(boards)').all().map(c => c.name)).has('request_token')) raw.exec('ALTER TABLE boards ADD COLUMN request_token TEXT; ALTER TABLE boards ADD COLUMN request_by INTEGER');
  if (!haveT.has('requester')) raw.exec("ALTER TABLE tasks ADD COLUMN requester TEXT NOT NULL DEFAULT ''");
  for (const [col, type] of [['invite_hash', 'TEXT'], ['invite_expires', 'INTEGER'], ['invite_sent_at', 'INTEGER'], ['invite_error', 'TEXT']])
    if (!have.has(col)) raw.exec(`ALTER TABLE users ADD COLUMN ${col} ${type}`);
  const cache = new Map();
  const st = sql => { let s = cache.get(sql); if (!s) cache.set(sql, s = raw.prepare(sql)); return s; };
  let depth = 0;
  return {
    all: (sql, ...p) => st(sql).all(...p),
    get: (sql, ...p) => st(sql).get(...p),
    run: (sql, ...p) => st(sql).run(...p),
    exec: sql => raw.exec(sql),
    close: () => raw.close(),
    tx(fn) {
      if (depth) return fn();
      raw.exec('BEGIN IMMEDIATE'); depth++;
      try { const r = fn(); raw.exec('COMMIT'); return r; }
      catch (e) { raw.exec('ROLLBACK'); throw e; }
      finally { depth--; }
    }
  };
}

const DEFAULTS = { company: 'Minha Empresa', emailOn: true, remindersOn: true, reminderHour: 8, repeatDays: 3, maxOverdue: 5, commentsWa: 'importantes' };
export function getSettings(db) {
  const out = { ...DEFAULTS };
  for (const r of db.all('SELECT key,value FROM settings')) if (r.key in DEFAULTS) out[r.key] = JSON.parse(r.value);
  return out;
}
export const setSetting = (db, k, v) => db.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));
