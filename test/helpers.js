import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

export async function start(env = {}, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collab-'));
  const cfg = loadConfig({ DATA_DIR: dir, PORT: '0', SETUP_CODE: 'codigo', MAX_UPLOAD_MB: '1', APP_URL: 'http://localhost:3000', ...env });
  const app = createApp(cfg, options);
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  function client() {
    let cookie = '';
    const call = async (method, url, body, { raw, headers = {} } = {}) => {
      const res = await fetch(base + url, { method, redirect: 'manual', headers: { 'X-Collab': '1', Cookie: cookie, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
      const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
      const type = res.headers.get('content-type') || '';
      return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : await res.text() };
    };
    return call;
  }
  const admin = client();
  await admin('POST', '/api/setup', { code: 'codigo', company: 'Empresa Teste', name: 'Alice Admin', email: 'admin@t.com', team: 'administrativo', password: 'senha-forte-1' });
  async function person(name, team, role = 'colaborador', phone = '') {
    const email = `${name.split(' ')[0].toLowerCase()}@t.com`;
    const r = await admin('POST', '/api/users', { name, email, team, role, phone, password: 'temporaria1' });
    if (r.status !== 200) throw new Error(r.body.error);
    const c = client();
    await c('POST', '/api/login', { email, password: 'temporaria1' });
    await c('POST', '/api/password', { current: 'temporaria1', password: 'senha-forte-2' });
    c.id = r.body.id;
    return c;
  }
  return { app, cfg, dir, base, client, admin, person, stop: async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
