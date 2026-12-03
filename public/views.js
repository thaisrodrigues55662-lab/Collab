export const S = { data: null };
export const TEAMS = { comercial: ['Comercial', '#8b5cf6'], administrativo: ['Administrativo', '#d97706'], marketing: ['Marketing', '#0e9f6e'] };
export const PRIO = { '': ['Sem prioridade', '#3a4070'], baixa: ['Baixa', '#2b62c9'], media: ['Média', '#7c2cc0'], alta: ['Urgente', '#c8102e'] };
export const REP = { '': 'Não repete', semanal: 'Toda semana', quinzenal: 'A cada 15 dias', mensal: 'Todo mês' };
export const TAG_COLORS = [['#2b62c9', 'Azul'], ['#0e9f6e', 'Verde'], ['#c2580a', 'Laranja'], ['#c8102e', 'Vermelho'], ['#7c2cc0', 'Roxo'], ['#c0149f', 'Magenta'], ['#0891b2', 'Turquesa'], ['#5b6090', 'Cinza']];
export const URG = { normal: 'Normal', urgente: 'Urgente', imediata: 'Imediata' };
export const CAT = { pendente: ['Pendente', '#3b82f6'], andamento: ['Em andamento', '#8b5cf6'], concluida: ['Concluída', '#0e9f6e'] };
export const ROLES = { admin: 'Administrador', gestor: 'Gestor', colaborador: 'Colaborador' };
export const UI = { view: 'quadro', f: { q: '', team: '', who: '', due: '', priority: '', urgency: '', status: '' }, board: {}, month: new Date() };

export const $ = s => document.querySelector(s);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const color = c => /^#[0-9a-f]{6}$/i.test(c) ? c : '#5b6090';
export const opt = (v, label, sel) => `<option value="${esc(v)}"${String(v) === String(sel ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
export const opts = (map, sel) => Object.entries(map).map(([k, v]) => opt(k, Array.isArray(v) ? v[0] : v, sel)).join('');
export const day = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (s, n) => { const d = day(s); d.setDate(d.getDate() + n); return iso(d); };
export const fmt = s => s ? day(s).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) : '';
export const fmtFull = s => s ? s.split('-').reverse().join('/') : 'sem prazo';
export const when = ms => new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: S.data.tz });
export const size = n => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB';

export const teamName = t => t === 'todas' ? 'Todas as equipes' : (TEAMS[t]?.[0] ?? '');
export const manager = () => S.data.me.role !== 'colaborador';
export const admin = () => S.data.me.role === 'admin';
export const user = id => S.data.users.find(u => u.id === id);
export const userName = id => user(id)?.name || 'Sistema';
export const isReview = c => Boolean(c && (c.review || /revis/i.test(c.name || '')));
export const board = id => S.data.boards.find(b => b.id === id);
export const column = t => board(t.boardId)?.columns.find(c => c.id === t.colId) || { name: '', color: '#5b6090' };
export const isLate = t => t.category !== 'concluida' && t.due && t.due < S.data.today;
export const isNear = t => t.category !== 'concluida' && t.due && t.due >= S.data.today && t.due <= addDays(S.data.today, 2);
export const initials = n => String(n || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
export const av = id => { const u = user(id); return u ? `<span class="av" style="background:${color(u.color)}" title="${esc(u.name)}">${esc(initials(u.name))}</span>` : ''; };

/** Página atual a partir do endereço. */
export function page() {
  const h = location.hash.slice(1);
  const team = /^equipe-(comercial|administrativo|marketing)$/.exec(h)?.[1];
  const person = Number(/^pessoa-(\d+)$/.exec(h)?.[1]);
  if (manager()) {
    if (team) return { kind: 'equipe', team };
    if (person && user(person)) return { kind: 'pessoa', who: person };
    if (['dashboard', 'whatsapp', 'arquivadas', 'meu', 'conta'].includes(h)) return { kind: h };
    if (admin() && ['pessoas', 'config'].includes(h)) return { kind: h };
    return { kind: 'geral' };
  }
  if (team && team === S.data.me.team) return { kind: 'equipe', team };
  return { kind: h === 'conta' ? 'conta' : 'meu' };
}
export const isTaskPage = p => ['geral', 'equipe', 'pessoa', 'meu'].includes(p.kind);
export const pageTitle = p => ({ geral: 'Visão geral', meu: 'Meu painel', dashboard: 'Dashboard gerencial', whatsapp: 'Avisos enviados', arquivadas: 'Tarefas arquivadas', conta: 'Minha conta', pessoas: 'Pessoas', config: 'Configurações' }[p.kind]
  || (p.kind === 'equipe' ? 'Equipe ' + TEAMS[p.team][0] : 'Painel de ' + user(p.who).name));

export function scoped(p = page()) {
  return S.data.tasks.filter(t => {
    if (p.kind === 'equipe') return t.team === p.team && (!UI.board[p.team] || !board(UI.board[p.team]) || t.boardId === UI.board[p.team]);
    if (p.kind === 'pessoa') return t.assignees.includes(p.who) || t.participants.includes(p.who);
    if (p.kind === 'meu') return t.assignees.includes(S.data.me.id) || t.participants.includes(S.data.me.id);
    return true;
  });
}
export function filtered(ignoreStatus = false) {
  const f = UI.f, p = page(), today = S.data.today;
  return scoped(p).filter(t => {
    if (f.q && !`${t.title} ${t.description} ${t.tags.map(x => x.n).join(' ')}`.toLowerCase().includes(f.q.toLowerCase())) return false;
    if (f.team && p.kind !== 'equipe' && t.team !== f.team) return false;
    if (f.who && p.kind !== 'pessoa' && p.kind !== 'meu' && !t.assignees.includes(+f.who)) return false;
    if (f.priority && (f.priority === 'nenhuma' ? t.priority : t.priority !== f.priority)) return false;
    if (f.urgency && t.urgency !== f.urgency) return false;
    if (f.due === 'hoje' && t.due !== today) return false;
    if (f.due === 'semana' && !(t.due && t.due >= today && t.due <= addDays(today, 7))) return false;
    if (f.due === 'vencidos' && !(t.due && t.due < today)) return false;
    if (f.due === 'sem' && t.due) return false;
    if (!ignoreStatus && f.status && !(f.status === 'atrasada' ? isLate(t) : f.status === 'proxima' ? isNear(t) : t.category === f.status)) return false;
    return true;
  });
}

export function cardHTML(t) {
  const n = t.checklist.filter(i => i.ok).length, p = page();
  return `<article class="card${t.category === 'concluida' ? ' done' : ''}" draggable="${manager() || t.assignees.includes(S.data.me.id)}" tabindex="0" data-a="open" data-id="${t.id}" data-card="${t.id}">
  <div class="chips">${p.kind !== 'equipe' ? `<span class="chip" style="border-left:4px solid ${TEAMS[t.team][1]}">${TEAMS[t.team][0]}</span>` : ''}${t.tags.map(x => `<span class="chip tag" style="background:${color(x.c)}">${esc(x.n)}</span>`).join('')}</div>
  <div class="t">${esc(t.title)}</div>${t.description ? `<div class="desc">${esc(t.description)}</div>` : ''}${t.requester ? `<div class="req">Pedido por <b>${esc(t.requester)}</b></div>` : ''}
  <div class="chips">${t.priority ? `<span class="chip" style="background:${PRIO[t.priority][1]}">${PRIO[t.priority][0]}</span>` : ''}
  ${isReview(board(t.boardId)?.columns.find(c => c.id === t.colId)) ? '<span class="chip rev">⏳ Aguardando revisão</span>' : ''}${t.due ? `<span class="chip ${isLate(t) ? 'late' : isNear(t) ? 'soon' : t.category === 'concluida' ? 'ok' : ''}">${isLate(t) ? 'Atrasada ' : ''}${fmt(t.due)}</span>` : ''}${t.checklist.length ? `<span class="chip">☑ ${n}/${t.checklist.length}</span>` : ''}${t.commentCount ? `<span class="chip">💬 ${t.commentCount}</span>` : ''}${t.repeat ? '<span class="chip" title="Tarefa que se repete">🔁</span>' : ''}${t.fileCount ? `<span class="chip">📎 ${t.fileCount}</span>` : ''}<span class="avs">${t.assignees.map(av).join('')}</span></div></article>`;
}
const quickAdd = key => (manager() || page().kind === 'meu') ? `<form class="add" data-f="quick" data-id="${esc(key)}"><input id="add-${esc(key)}" placeholder="+ Adicionar tarefa (Enter)" aria-label="Nova tarefa" maxlength="200"></form>` : '';
export const singleBoard = () => { const p = page(); if (p.kind !== 'equipe') return null; const mine = S.data.boards.filter(b => b.team === p.team); return board(UI.board[p.team]) || (mine.length === 1 && UI.board[p.team] == null ? mine[0] : null); };

function vBoard(list) {
  const b = singleBoard();
  if (b) return `<div class="board">${b.columns.map(k => { const l = list.filter(t => t.colId === k.id); return `<section class="col" data-col="${esc(k.id)}"><div class="colh" ${manager() ? `draggable="true" data-colh="${esc(k.id)}"` : ''}><span class="dot" style="background:${color(k.color)}"></span><h3>${esc(k.name)}</h3><span class="count">${l.length}</span></div>${l.map(cardHTML).join('')}${quickAdd(k.id)}</section>`; }).join('')}${manager() ? '<button class="newcol" data-a="boardcfg">Colunas e automações</button>' : ''}</div>`;
  return `<div class="board">${Object.entries(CAT).map(([k, [name, c]]) => { const l = list.filter(t => t.category === k); return `<section class="col cat" data-cat="${k}"><div class="colh"><span class="dot" style="background:${c}"></span><h3>${name}</h3><span class="count">${l.length}</span></div>${l.map(cardHTML).join('') || '<p class="muted">Nenhuma tarefa.</p>'}${quickAdd('cat-' + k)}</section>`; }).join('')}</div>`;
}
function vList(list) {
  if (!list.length) return '<p class="muted">Nenhuma tarefa com esses filtros.</p>';
  return `<div class="scroll"><table><thead><tr><th>Tarefa</th><th>Equipe</th><th>Responsáveis</th><th>Status</th><th>Classificação</th><th>Quem passou</th><th>Prazo</th></tr></thead><tbody>${[...list].sort((a, b) => (a.due || '9').localeCompare(b.due || '9')).map(t => {
    const b = board(t.boardId), can = manager() || t.assignees.includes(S.data.me.id), m = manager(), i = t.id;
    return `<tr><td><button class="link" data-a="open" data-id="${i}">${esc(t.title)}</button>${isLate(t) ? ' <span class="chip late">Atrasada</span>' : ''}</td><td>${TEAMS[t.team][0]}</td><td><span class="avs" style="margin:0">${t.assignees.map(av).join('') || '<span class="muted">—</span>'}</span></td>
    <td class="cell"><select id="lc${i}" data-c="l-colId" data-id="${i}" style="background:${color(column(t).color)}" aria-label="Status"${can ? '' : ' disabled'}>${b.columns.map(c => opt(c.id, c.name, t.colId)).join('')}</select></td>
    <td class="cell"><select id="lp${i}" data-c="l-priority" data-id="${i}" style="background:${PRIO[t.priority][1]}" aria-label="Prioridade"${m ? '' : ' disabled'}>${opts(PRIO, t.priority)}</select></td>
    <td>${esc(t.requester) || '<span class="muted">—</span>'}</td>
    <td><input type="date" id="ld${i}" data-c="l-due" data-id="${i}" value="${esc(t.due)}" aria-label="Prazo"${m ? '' : ' disabled'}></td></tr>`; }).join('')}</tbody></table></div>`;
}
function vCalendar(list) {
  const m = UI.month, first = new Date(m.getFullYear(), m.getMonth(), 1), start = new Date(first); start.setDate(1 - first.getDay());
  const weeks = Math.ceil((first.getDay() + new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate()) / 7);
  let cells = '';
  for (let i = 0; i < weeks * 7; i++) { const d = new Date(start); d.setDate(start.getDate() + i); const s = iso(d);
    cells += `<div class="day${d.getMonth() !== m.getMonth() ? ' off' : ''}${s === S.data.today ? ' today' : ''}" data-day="${s}"><span>${d.getDate()}</span>${list.filter(t => t.due === s).map(t => `<button class="ev" draggable="${manager()}" data-card="${t.id}" data-a="open" data-id="${t.id}" style="background:${isLate(t) ? '#c8102e' : color(column(t).color)}">${esc(t.title)}</button>`).join('')}</div>`; }
  const none = list.filter(t => !t.due).length;
  return `<div class="row" style="margin-bottom:10px"><button data-a="month" data-id="-1" aria-label="Mês anterior">‹</button><button data-a="month" data-id="0">Hoje</button><button data-a="month" data-id="1" aria-label="Próximo mês">›</button><h2>${esc(m.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase()))}</h2>${none ? `<span class="muted">${none} sem prazo</span>` : ''}</div><div class="scroll"><div class="cal">${['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map(d => `<b>${d}</b>`).join('')}${cells}</div></div>`;
}
function vTimeline(list) {
  const l = list.filter(t => t.due || t.start).map(t => { let s = t.start || t.due, e = t.due || t.start; if (s > e) [s, e] = [e, s]; return { t, s, e }; }).sort((a, b) => a.s.localeCompare(b.s));
  if (!l.length) return '<p class="muted">Defina início ou prazo nas tarefas para vê-las no cronograma.</p>';
  const diff = (a, b) => Math.round((day(b) - day(a)) / 864e5);
  const from = addDays(l[0].s, -2), to = l.reduce((m, x) => x.e > m ? x.e : m, l[0].e), n = Math.min(Math.max(diff(from, to) + 5, 21), 400), W = n * 30, now = diff(from, S.data.today);
  let head = ''; for (let i = 0; i < n; i++) { const d = day(addDays(from, i)); head += `<span class="gd">${d.getDate() === 1 || i === 0 ? esc(d.toLocaleDateString('pt-BR', { month: 'short' }).slice(0, 3)) : d.getDate()}</span>`; }
  return `<div class="scroll"><div class="gantt"><div class="gr"><div class="gn"><b>Tarefa</b></div><div class="gt" style="width:${W}px;display:flex;align-items:center">${head}</div></div>${l.map(({ t, s, e }) => `<div class="gr"><div class="gn"><button class="link" data-a="open" data-id="${t.id}">${esc(t.title)}</button></div><div class="gt" style="width:${W}px">${now >= 0 && now < n ? `<i class="now" style="left:${now * 30 + 14}px"></i>` : ''}<button class="ev" data-a="open" data-id="${t.id}" title="${fmt(s)} a ${fmt(e)}" aria-label="${esc(t.title)}: ${fmt(s)} a ${fmt(e)}" style="left:${diff(from, s) * 30 + 2}px;width:${(diff(s, e) + 1) * 30 - 4}px;background:${isLate(t) ? '#c8102e' : color(column(t).color)}"></button></div></div>`).join('')}</div></div>`;
}
export function bars(title, rows, empty = 'Sem dados no período.') {
  const max = Math.max(1, ...rows.map(r => r[1]));
  return `<div class="box"><h3>${esc(title)}</h3>${rows.length ? rows.map(([n, v, c, id]) => `<div class="hb" title="${esc(n)}: ${v}">${id ? `<button class="link" data-a="dashuser" data-id="${id}">${esc(n)}</button>` : `<span>${esc(n)}</span>`}<span class="bar"><i style="width:${v / max * 100}%;background:${color(c)}"></i></span><span>${v}</span></div>`).join('') : `<p class="muted">${empty}</p>`}</div>`;
}
export const attentionRows = rows => rows.map(t => `<div class="li"><button class="link grow" data-a="open" data-id="${t.id}">${esc(t.title)} <span class="muted">· ${esc(t.assignees.map(userName).join(', ') || 'sem responsável')}</span></button><span class="chip ${t.overdue ? 'late' : 'soon'}">${t.overdue ? 'Atrasada ' : ''}${fmt(t.due)}</span></div>`).join('') || '<p class="muted">Nenhuma tarefa atrasada ou perto do vencimento.</p>';
function vSummary(list) {
  const open = list.filter(t => t.category !== 'concluida');
  const people = S.data.users.map(u => [u.name, open.filter(t => t.assignees.includes(u.id)).length, u.color]).filter(r => r[1]);
  const attention = open.filter(t => isLate(t) || isNear(t)).sort((a, b) => a.due.localeCompare(b.due)).map(t => ({ ...t, overdue: isLate(t) }));
  return `<div class="grid2">${bars('Por status', Object.entries(CAT).map(([k, [n, c]]) => [n, list.filter(t => t.category === k).length, c]))}
  ${manager() ? bars('Em aberto por pessoa', people) : ''}${bars('Por classificação', Object.entries(PRIO).map(([k, [n, c]]) => [n, list.filter(t => t.priority === k).length, c]).filter(r => r[1]))}
  <div class="box"><h3>Atenção agora</h3>${attentionRows(attention.slice(0, 15))}</div></div>`;
}
export const VIEWS = { quadro: ['Quadro', vBoard], lista: ['Lista', vList], calendario: ['Calendário', vCalendar], cronograma: ['Cronograma', vTimeline], resumo: ['Resumo', vSummary] };

function boardPicker(p, boards) {
  const [name, c] = TEAMS[p.team];
  return `<div class="picker"><h2>Qual quadro você quer ver?</h2><p class="muted">A equipe ${esc(name)} tem ${boards.length} quadros. Escolha um para abrir.</p><div class="teams">${boards.map(b => {
    const l = S.data.tasks.filter(t => t.boardId === b.id), open = l.filter(t => t.category !== 'concluida');
    return `<button class="pickcard" style="--tc:${c}" data-a="pickboard" data-id="${b.id}"><h3>${esc(b.name)}</h3><div>${open.length} em aberto · ${l.length - open.length} concluídas</div><div class="${open.filter(isLate).length ? 'late' : 'muted'}">${open.filter(isLate).length} atrasadas</div></button>`; }).join('')}</div>
  <button class="ghost" data-a="pickboard" data-id="-1">Ver todos os quadros juntos</button></div>`;
}
export function taskArea() {
  const p0 = page(), bs = p0.kind === 'equipe' ? S.data.boards.filter(b => b.team === p0.team) : [];
  if (bs.length > 1 && UI.board[p0.team] == null) return boardPicker(p0, bs);
  const base = filtered(true), list = filtered(), p = page();
  const tiles = [['pendente', 'Pendentes', base.filter(t => t.category === 'pendente').length], ['andamento', 'Em andamento', base.filter(t => t.category === 'andamento').length],
    ['concluida', 'Concluídas', base.filter(t => t.category === 'concluida').length], ['atrasada', 'Atrasadas', base.filter(isLate).length, 'warn'], ['proxima', 'Vencem em até 2 dias', base.filter(isNear).length, 'soon']];
  const teams = p.kind === 'geral' ? `<div class="teams">${Object.entries(TEAMS).map(([k, [name, c]]) => { const l = S.data.tasks.filter(t => t.team === k); return `<a href="#equipe-${k}" style="--tc:${c}"><h3>${name}</h3><div>${l.filter(t => t.category !== 'concluida').length} em aberto · ${l.filter(t => t.category === 'concluida').length} concluídas</div><div class="muted">${l.filter(isLate).length} atrasadas · ${l.filter(isNear).length} perto do vencimento</div></a>`; }).join('')}</div>` : '';
  return `${teams}<div class="tiles">${tiles.map(([k, n, v, cls]) => `<button class="tile ${cls || ''}${UI.f.status === k ? ' on' : ''}" data-a="tile" data-id="${k}" aria-pressed="${UI.f.status === k}"><b>${v}</b>${n}</button>`).join('')}</div>${VIEWS[UI.view][1](list)}`;
}
export function header() {
  const p = page(), f = UI.f, m = manager();
  const sel = (key, label, options) => `<select id="f-${key}" data-c="f-${key}" aria-label="${label}">${opt('', label, f[key])}${options}</select>`;
  const boards = p.kind === 'equipe' ? S.data.boards.filter(b => b.team === p.team) : [];
  return `<div class="row"><div class="hl"><button class="menubtn ghost" data-a="menu" aria-label="Abrir menu">☰</button><h1>${esc(pageTitle(p))}</h1></div><div class="hs">
  ${p.kind === 'equipe' ? `<select id="board" data-c="board" aria-label="Quadro">${opt('', 'Escolher quadro…', UI.board[p.team])}${opt(-1, 'Todos os quadros', UI.board[p.team])}${boards.map(b => opt(b.id, b.name, UI.board[p.team])).join('')}</select><button class="ghost" data-a="newboard">Novo quadro</button>${singleBoard() ? '<button class="ghost" data-a="boardcfg">Configurar quadro</button>' : ''}` : ''}
  ${m && (p.kind === 'geral' || p.kind === 'pessoa') ? `<select id="person" data-c="person" aria-label="Ver painel de colaborador">${opt('', 'Ver painel de…', p.who)}${S.data.users.map(u => opt(u.id, u.name + (u.active ? '' : ' (desativado)'), p.who)).join('')}</select>` : ''}</div>
  <div class="hr"><span class="sp"></span><button data-a="notices" aria-label="Avisos">🔔<span class="lt"> Avisos</span>${S.data.unread ? `<span class="badge">${S.data.unread}</span>` : ''}</button>
  ${(m || p.kind === 'meu') && isTaskPage(p) ? `<button class="pri" data-a="newtask">Nova tarefa${p.kind === 'pessoa' ? ' para ' + esc(user(p.who).name.split(' ')[0]) : ''}</button>` : ''}</div></div>
  ${isTaskPage(p) ? `<nav class="tabs">${Object.entries(VIEWS).map(([k, [n]]) => `<button class="${UI.view === k ? 'on' : ''}" data-a="view" data-id="${k}">${n}</button>`).join('')}</nav>
  <div class="row filters${UI.fopen ? ' fopen' : ''}"><input type="search" id="q" placeholder="Buscar tarefas" aria-label="Buscar tarefas" value="${esc(f.q)}"><button type="button" class="ftoggle" data-a="filters" aria-expanded="${Boolean(UI.fopen)}">Filtros${Object.values(f).some(Boolean) ? ' •' : ''}</button><div class="fsel">
  ${p.kind !== 'equipe' ? sel('team', 'Todas as equipes', opts(TEAMS, f.team)) : ''}
  ${m && ['geral', 'equipe'].includes(p.kind) ? sel('who', 'Todos os responsáveis', S.data.users.map(u => opt(u.id, u.name, f.who)).join('')) : ''}
  ${sel('due', 'Qualquer prazo', opts({ hoje: 'Vence hoje', semana: 'Próximos 7 dias', vencidos: 'Prazo já passou', sem: 'Sem prazo' }, f.due))}
  ${sel('priority', 'Toda classificação', opts({ alta: 'Alta', media: 'Média', baixa: 'Baixa', nenhuma: 'Sem prioridade' }, f.priority))}
  ${sel('status', 'Todos os status', opts({ pendente: 'Pendentes', andamento: 'Em andamento', concluida: 'Concluídas', atrasada: 'Atrasadas', proxima: 'Perto do vencimento' }, f.status))}
  <a class="btn" href="/api/export.csv" download>Exportar CSV</a></div></div>` : '<div style="height:10px"></div>'}`;
}
