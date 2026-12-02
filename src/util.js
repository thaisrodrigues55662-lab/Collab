export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new HttpError(status, message); };

export const TEAMS = ['comercial', 'administrativo', 'marketing'];
export const TEAM_NAMES = { comercial: 'Comercial', administrativo: 'Administrativo', marketing: 'Marketing' };
export const PRIORITIES = { '': 'Sem prioridade', baixa: 'Baixa', media: 'Média', alta: 'Urgente' };
export const URGENCIES = { normal: 'Normal', urgente: 'Urgente', imediata: 'Imediata' };
export const CATEGORIES = { pendente: 'Pendente', andamento: 'Em andamento', concluida: 'Concluída' };
export const COLORS = ['#6d28d9', '#c0149f', '#d9153f', '#c2580a', '#0b7a55', '#1d63d8', '#5b6090'];

export const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s);
const formatters = new Map();
function parts(ms, tz) {
  let f = formatters.get(tz);
  if (!f) formatters.set(tz, f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }));
  return Object.fromEntries(f.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
}
export const localDate = (ms, tz) => { const p = parts(ms, tz); return `${p.year}-${p.month}-${p.day}`; };
export const localHour = (ms, tz) => Number(parts(ms, tz).hour);
export const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
export const brDate = d => d ? d.split('-').reverse().join('/') : 'sem prazo';

export function text(value, max, label, { required = false } = {}) {
  if (value === undefined || value === null) value = '';
  if (typeof value !== 'string') fail(400, `${label}: valor inválido.`);
  const v = value.trim();
  if (required && !v) fail(400, `${label} é obrigatório.`);
  if (v.length > max) fail(400, `${label}: máximo de ${max} caracteres.`);
  return v;
}
export const oneOf = (value, list, label) => list.includes(value) ? value : fail(400, `${label}: valor inválido.`);
export const json = (s, fallback) => { try { return JSON.parse(s) ?? fallback; } catch { return fallback; } };

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const isReviewCol = c => Boolean(c && (c.review || /revis/i.test(c.name || '')));

export const REPEATS = { '': 'Não repete', semanal: 'Toda semana', quinzenal: 'A cada 15 dias', mensal: 'Todo mês' };
/** Próxima data de uma tarefa que se repete. No mensal, dia 31 vira o último dia do mês seguinte quando preciso. */
export function nextDue(date, rule) {
  const [y, m, d] = date.split('-').map(Number);
  if (rule === 'mensal') { const last = new Date(y, m + 1, 0).getDate(); return localIso(new Date(y, m, Math.min(d, last))); }
  return localIso(new Date(y, m - 1, d + (rule === 'semanal' ? 7 : 15)));
}
const localIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const TAG_COLORS = ['#2b62c9', '#0e9f6e', '#c2580a', '#c8102e', '#7c2cc0', '#c0149f', '#0891b2', '#5b6090'];
/** Etiqueta = { n: nome, c: cor }. Etiquetas antigas (só texto) ganham uma cor fixa a partir do nome. */
export function tagOf(t) {
  const n = String(typeof t === 'string' ? t : t?.n ?? '').trim().slice(0, 30);
  const c = typeof t === 'object' && TAG_COLORS.includes(t?.c) ? t.c : TAG_COLORS[[...n].reduce((a, ch) => (a * 31 + ch.charCodeAt(0)) >>> 0, 7) % TAG_COLORS.length];
  return { n, c };
}
