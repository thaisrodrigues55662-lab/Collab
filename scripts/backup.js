// Cópia consistente do banco e dos anexos para backups/<data>.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/config.js';
const { dataDir } = loadConfig();
const out = path.resolve(process.argv[2] || 'backups', new Date().toISOString().replace(/[:.]/g, '-'));
fs.mkdirSync(out, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'collab.db'));
db.prepare('VACUUM INTO ?').run(path.join(out, 'collab.db'));
db.close();
fs.cpSync(path.join(dataDir, 'uploads'), path.join(out, 'uploads'), { recursive: true });
console.log('Cópia criada em', out);
