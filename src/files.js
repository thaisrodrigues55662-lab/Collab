import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fail, HttpError } from './util.js';
import { access, event } from './tasks.js';

export const TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', bmp: 'image/bmp', svg: 'image/svg+xml',
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', csv: 'text/csv',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
  txt: 'text/plain', rtf: 'application/rtf', zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
  mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg', wav: 'audio/wav',
  ai: 'application/postscript', eps: 'application/postscript', psd: 'image/vnd.adobe.photoshop', cdr: 'application/octet-stream', fig: 'application/octet-stream'
};
// Somente estes tipos abrem dentro do navegador. SVG fica de fora porque pode conter código.
export const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'application/pdf', 'text/plain', 'video/mp4', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/wav']);

export async function upload(ctx, user, taskId, req, { name, commentId }) {
  const { db, cfg } = ctx;
  access(db, user, taskId);
  const clean = String(name || '').replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩/\\]/g, '_').trim().slice(-180);
  const ext = clean.split('.').pop().toLowerCase();
  if (!clean.includes('.') || !Object.hasOwn(TYPES, ext)) fail(415, `Formato não permitido. Aceitos: ${Object.keys(TYPES).join(', ')}.`);
  if (commentId && !db.get('SELECT 1 FROM comments WHERE id=? AND task_id=? AND user_id=?', commentId, taskId, user.id)) fail(400, 'Comentário inválido para este anexo.');
  const limit = cfg.maxUpload, tooBig = () => new HttpError(413, `Arquivo maior que ${Math.round(limit / 1048576)} MB.`);
  if (Number(req.headers['content-length']) > limit) throw tooBig();
  if (db.get('SELECT COALESCE(SUM(size),0) n FROM files WHERE task_id=? AND removed_at IS NULL', taskId).n + (Number(req.headers['content-length']) || 0) > 40 * limit)
    fail(413, 'Esta tarefa atingiu o limite de armazenamento de anexos. Remova arquivos antigos.');
  const stored = crypto.randomBytes(24).toString('hex');
  const target = path.join(cfg.dataDir, 'uploads', stored);
  let size = 0;
  const handle = await fs.promises.open(target, 'wx');
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > limit) throw tooBig();
      await handle.write(chunk);
    }
    await handle.close();
    if (!size) fail(400, 'O arquivo está vazio.');
    return db.tx(() => {
      access(db, user, taskId); // o acesso pode ter mudado durante o envio
      const id = Number(db.run('INSERT INTO files(task_id,comment_id,user_id,name,mime,size,stored,created_at) VALUES(?,?,?,?,?,?,?,?)',
        taskId, commentId || null, user.id, clean, TYPES[ext], size, stored, Date.now()).lastInsertRowid);
      event(db, taskId, user.id, 'arquivo', `${user.name} anexou o arquivo “${clean}”${commentId ? ' em um comentário' : ''}.`);
      db.run('UPDATE tasks SET updated_at=? WHERE id=?', Date.now(), taskId);
      return id;
    });
  } catch (e) {
    await handle.close().catch(() => {});
    await fs.promises.rm(target, { force: true });
    throw e;
  }
}

export function getFile(ctx, user, id) {
  const f = ctx.db.get('SELECT * FROM files WHERE id=? AND removed_at IS NULL', id) || fail(404, 'Arquivo não encontrado.');
  access(ctx.db, user, f.task_id, { archived: true });
  return { ...f, path: path.join(ctx.cfg.dataDir, 'uploads', f.stored) };
}
/** Remoção lógica: o arquivo sai da tarefa, mas continua guardado para auditoria. */
export function removeFile(ctx, user, id) {
  const f = getFile(ctx, user, id);
  const a = access(ctx.db, user, f.task_id);
  if (!a.manager && f.user_id !== user.id) fail(403, 'Você só pode remover arquivos enviados por você.');
  if (!a.manager && f.comment_id) fail(403, 'Anexos de comentários fazem parte do histórico. Peça ao gestor para remover.');
  ctx.db.tx(() => {
    ctx.db.run('UPDATE files SET removed_at=?,removed_by=? WHERE id=?', Date.now(), user.id, id);
    event(ctx.db, f.task_id, user.id, 'arquivo', `${user.name} removeu o arquivo “${f.name}”.`);
  });
}

/* ---------- Prévia de texto para Word, Excel e PowerPoint (sem serviços externos) ---------- */
function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && end > buf.length - 66000 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || buf.readUInt32LE(end) !== 0x06054b50) throw new Error('zip');
  const count = Math.min(buf.readUInt16LE(end + 10), 2000);
  let p = buf.readUInt32LE(end + 16);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), n = buf.readUInt16LE(p + 28);
    entries.set(buf.toString('utf8', p + 46, p + 46 + n), { method, csize, offset: buf.readUInt32LE(p + 42) });
    p += 46 + n + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  let budget = 12 * 1024 * 1024;
  return {
    names: [...entries.keys()],
    read(name) {
      const e = entries.get(name); if (!e) return '';
      const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
      const data = buf.subarray(start, start + e.csize);
      const out = e.method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: Math.max(budget, 1) }) : data;
      budget -= out.length; if (budget < 0) throw new Error('grande');
      return out.toString('utf8');
    }
  };
}
const decode = s => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
  const named = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()];
  if (named) return named;
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
// Divide o XML por marcadores, evitando expressões regulares com retrocesso em arquivos malformados.
const blocks = (xml, tag) => xml.split(`</${tag}>`).slice(0, -1);
const runs = (xml, tag) => {
  let out = '';
  for (const part of xml.split('<').slice(0)) {
    const close = part.indexOf('>'); if (close < 0) continue;
    const head = part.slice(0, close);
    if ((head === tag || head.startsWith(tag + ' ')) && !head.endsWith('/')) out += part.slice(close + 1);
  }
  return decode(out);
};
export function preview(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  const none = { kind: 'none' };
  if (file.size > 15 * 1024 * 1024) return none;
  try {
    if (ext === 'csv') return { kind: 'table', sheets: [{ name: file.name, rows: fs.readFileSync(file.path, 'utf8').split(/\r?\n/).slice(0, 200).map(l => l.split(l.includes(';') ? ';' : ',').slice(0, 30)) }] };
    if (!['docx', 'xlsx', 'pptx'].includes(ext)) return none;
    const zip = unzip(fs.readFileSync(file.path));
    if (ext === 'docx') return { kind: 'text', lines: blocks(zip.read('word/document.xml'), 'w:p').map(p => runs(p, 'w:t')).filter(Boolean).slice(0, 500) };
    if (ext === 'pptx') {
      const slides = zip.names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]).slice(0, 60);
      return { kind: 'text', lines: slides.flatMap((n, i) => [`— Slide ${i + 1} —`, ...blocks(zip.read(n), 'a:p').map(p => runs(p, 'a:t')).filter(Boolean)]) };
    }
    const shared = blocks(zip.read('xl/sharedStrings.xml'), 'si').map(s => runs(s, 't'));
    const sheets = zip.names.filter(n => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]).slice(0, 5);
    return { kind: 'table', sheets: sheets.map((n, i) => ({ name: `Planilha ${i + 1}`, rows: blocks(zip.read(n), 'row').slice(0, 200).map(row => {
      const cells = [];
      for (const chunk of row.split('<c ').slice(1)) {
        const ref = /r="([A-Z]{1,3})\d+"/.exec(chunk)?.[1];
        let col = ref ? [...ref].reduce((v, ch) => v * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cells.length;
        if (col > 29) continue;
        const type = /^[^>]*\bt="(\w+)"/.exec(chunk)?.[1];
        const v = runs(chunk, 'v');
        cells[col] = type === 's' ? shared[Number(v)] ?? '' : type === 'inlineStr' ? runs(chunk, 't') : v;
      }
      return Array.from(cells, c => c ?? '');
    }) })) };
  } catch { return none; }
}
