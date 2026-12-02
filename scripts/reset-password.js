// Uso: npm run reset-password -- email@empresa.com
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/users.js';
const db = openDb(loadConfig().dataDir);
const user = db.get('SELECT * FROM users WHERE email=?', process.argv[2] || '');
if (!user) { console.error('Conta não encontrada.'); process.exit(1); }
const password = crypto.randomBytes(9).toString('base64url');
db.run('UPDATE users SET pass_hash=?,must_change=1,active=1 WHERE id=?', await hashPassword(password), user.id);
db.run('DELETE FROM sessions WHERE user_id=?', user.id);
console.log(`Senha temporária de ${user.email}: ${password}`);
