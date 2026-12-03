import { S, UI, TEAMS, PRIO, URG, CAT, ROLES, $, esc, color, opt, opts, iso, addDays, fmt, fmtFull, when, size, manager, admin, user, userName, board, teamName, REP, TAG_COLORS, isReview, av, page, isTaskPage, header, taskArea, singleBoard, bars, attentionRows } from './views.js';

const root = $('#root'), O = $('#overlay'), O2 = $('#overlay2');
let modalHandler = null, openTask = null, events = null, mailOn = false, inviteToken = '';
const val = id => document.getElementById(id)?.value.trim() ?? '';
const checked = id => Boolean(document.getElementById(id)?.checked);

function toast(message) { const t = $('#toast'); t.textContent = message; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 5000); }
async function api(method, url, body, raw) {
  let res;
  try {
    res = await fetch(url, { method, headers: { 'X-Collab': '1', ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('Sem conexão com o servidor.'); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') { signedOut(); throw new Error(data.error); }
  if (!res.ok) throw new Error(data.error || (res.status === 413 ? 'Arquivo grande demais.' : 'Não foi possível concluir.'));
  return data;
}
/** Executa uma ação e mostra o erro, se houver. */
async function run(fn) { try { await fn(); return true; } catch (e) { toast(e.message); return false; } }

/* ---------- sessão ---------- */
async function boot() {
  const b = await api('GET', '/api/boot').catch(e => { root.innerHTML = `<div class="auth"><p>${esc(e.message)}</p></div>`; });
  if (!b) return;
  if (b.needsSetup) return auth('setup');
  mailOn = b.mailOn;
  const pedido = new URLSearchParams(location.search).get('pedido');
  if (pedido) return requestPage(pedido);
  const token = new URLSearchParams(location.search).get('convite');
  if (token) {
    const info = await api('POST', '/api/invite/check', { token }).catch(e => { history.replaceState(null, '', '/'); toast(e.message); });
    if (info) { inviteToken = token; return auth('convite', info); }
  }
  if (!b.me) return auth('login');
  if (b.me.mustChange) return auth('password');
  await load(); listen(); route();
}
/** Página pública (sem login) para pedir uma tarefa a uma equipe. */
async function requestPage(token) {
  document.body.classList.add('scroll');
  const info = await api('GET', `/api/public/request?token=${encodeURIComponent(token)}`).catch(() => null);
  const shell = inner => { root.innerHTML = `<div class="auth"><div class="reqform"><div class="brandrow"><img src="/logo.png" alt="Logo Collab"><b>Collab</b></div>${inner}</div></div>`; };
  if (!info) return shell('<h2>Link indisponível</h2><p class="muted">Este link de pedidos não está mais ativo. Peça um novo link a quem enviou este.</p>');
  const draw = () => shell(`<form data-pedido="${esc(token)}" class="stack"><h2>Fazer um pedido</h2><p class="muted">${esc(info.company)} · ${esc(info.name)}. Conte o que você precisa e a equipe recebe seu pedido.</p>
    ${input('r-name', 'Seu nome *', '', 'text', 'required maxlength="80" autocomplete="name"')}${input('r-contact', 'Seu e-mail ou WhatsApp *', '', 'text', 'required maxlength="120" autocomplete="email"')}
    ${input('r-title', 'O que você precisa? *', '', 'text', 'required maxlength="120" placeholder="Ex.: Banner para o site"')}
    <label class="f">Detalhes *<textarea id="r-desc" required rows="5" maxlength="2000" placeholder="Explique o pedido com o máximo de detalhes: formato, medidas, referências…"></textarea></label>
    <div class="fields">${input('r-due', 'Prazo desejado', '', 'date')}${field('Urgência', `<select id="r-prio">${opt('baixa', 'Baixa', 'media')}${opt('media', 'Média', 'media')}${opt('alta', 'Urgente', 'media')}</select>`)}</div>
    <div class="hp" aria-hidden="true"><label>Não preencha<input id="r-site" tabindex="-1" autocomplete="off"></label></div>
    <button class="pri">Enviar pedido</button></form>`);
  draw();
  root.onsubmit = async e => {
    const f = e.target.closest('form[data-pedido]'); if (!f) return; e.preventDefault();
    const btn = f.querySelector('button'); btn.disabled = true;
    try {
      await api('POST', '/api/public/request', { token, name: val('r-name'), contact: val('r-contact'), title: val('r-title'), description: val('r-desc'), due: $('#r-due').value, priority: val('r-prio'), website: $('#r-site').value });
      shell(`<div class="stack"><h2>Pedido enviado! ✅</h2><p class="muted">A equipe recebeu o seu pedido e vai entrar em contato pelo contato que você informou.</p><button class="pri" id="r-again">Fazer outro pedido</button></div>`);
      $('#r-again').onclick = draw;
    } catch (err) { toast(err.message); btn.disabled = false; }
  };
}
function signedOut() { if (!S.data) return; S.data = null; events?.close(); events = null; closeAll(); auth('login'); }
function auth(kind, info = {}) {
  const f = (id, label, type = 'text', extra = '') => `<label class="f">${label}<input id="${id}" type="${type}" required ${extra}></label>`;
  const teams = `<label class="f">Sua equipe<select id="a-team">${opts(TEAMS, 'administrativo')}</select></label>`;
  document.body.classList.add('scroll');
  root.innerHTML = `<div class="auth"><form data-auth="${kind}"><div class="brandrow"><img src="/logo.png" alt="Logo Collab"><b>Collab</b><p class="tag">Trabalhe conectado. Evolua juntos.</p></div>
  ${kind === 'login' ? f('a-email', 'E-mail', 'email', 'autocomplete="username"') + f('a-pass', 'Senha', 'password', 'autocomplete="current-password"') + '<button class="pri">Entrar</button><p class="muted">Esqueceu a senha? ' + (mailOn ? '<button type="button" class="link" data-go="forgot">Receber link por e-mail</button>' : 'Peça uma nova ao administrador.') + '</p>'
    : kind === 'forgot' ? '<h2>Esqueci minha senha</h2><p class="muted">Informe seu e-mail. Se ele estiver cadastrado, você receberá um link para criar uma nova senha.</p>' + f('a-email', 'E-mail', 'email', 'autocomplete="username"') + '<button class="pri">Enviar link</button><p><button type="button" class="link" data-go="login">Voltar para o login</button></p>'
    : kind === 'convite' ? `<h2>Bem-vindo(a), ${esc(info.name)}!</h2><p class="muted">Crie a senha que você vai usar para entrar no Collab de ${esc(info.company)}.</p>` + f('a-pass', 'Senha (mínimo de 8 caracteres)', 'password', 'minlength="8" autocomplete="new-password"') + f('a-pass2', 'Repita a senha', 'password', 'minlength="8" autocomplete="new-password"') + '<button class="pri">Criar senha e entrar</button>'
    : kind === 'password' ? '<h2>Crie sua nova senha</h2><p class="muted">Você entrou com uma senha temporária.</p>' + f('a-current', 'Senha temporária', 'password') + f('a-pass', 'Nova senha (mínimo de 8 caracteres)', 'password', 'minlength="8" autocomplete="new-password"') + '<button class="pri">Salvar senha</button>'
    : '<h2>Primeiro acesso</h2><p class="muted">Crie a conta do administrador. O código de instalação aparece no terminal do servidor.</p>' + f('a-code', 'Código de instalação') + f('a-company', 'Nome da empresa') + f('a-name', 'Seu nome') + f('a-email', 'E-mail', 'email') + teams + f('a-pass', 'Senha (mínimo de 8 caracteres)', 'password', 'minlength="8" autocomplete="new-password"') + '<button class="pri">Criar conta</button>'}</form></div>`;
}
async function load() {
  S.data = await api('GET', '/api/state');
  render();
}
function listen() {
  events?.close();
  events = new EventSource('/api/events');
  let timer;
  events.onmessage = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); };
  events.onopen = () => { clearTimeout(timer); timer = setTimeout(refresh, 250); };
}
const typing = scope => document.activeElement?.matches('input:not([type=checkbox]),textarea,select') && scope.contains(document.activeElement);
let dragging = false;
async function refresh() {
  if (!S.data || dragging) return;
  try {
    S.data = await api('GET', '/api/state');
    // Formulários de conta e configurações não são redesenhados enquanto estão sendo preenchidos.
    if (!typing(root) && !['config', 'conta'].includes(page().kind)) render();
    if (openTask && !O.hidden && !typing(O)) await showTask(openTask.id, true);
  } catch { /* a próxima atualização tenta de novo */ }
}

/* ---------- estrutura ---------- */
function render() {
  if (!S.data?.me || S.data.me.mustChange) return;
  document.body.classList.remove('scroll');
  const p = page(), m = manager();
  const old = $('#view'), x = old?.scrollLeft, y = old?.scrollTop, same = root.dataset.page === location.hash;
  const nav = (hash, icon, label, on, dot) => `<a class="nav${on ? ' on' : ''}" href="#${hash}">${dot ? `<span class="dot" style="background:${dot}"></span>` : `<span>${icon}</span>`}<span>${esc(label)}</span></a>`;
  root.innerHTML = `<div id="app"><aside><div class="brand"><img src="/logo.png" alt="Logo Collab"><b>Collab</b></div><p class="tag">Trabalhe conectado. Evolua juntos.</p>
  ${m ? nav('inicio', '▦', 'Visão geral', p.kind === 'geral' || p.kind === 'pessoa') : ''}${nav('meu', '✓', 'Meu painel', p.kind === 'meu')}${!m && TEAMS[S.data.me.team] ? nav('equipe-' + S.data.me.team, '', 'Equipe ' + TEAMS[S.data.me.team][0], p.kind === 'equipe', TEAMS[S.data.me.team][1]) : ''}
  ${m ? `<div class="lbl">Equipes</div>${Object.entries(TEAMS).map(([k, [n, c]]) => nav('equipe-' + k, '', n, p.team === k, c)).join('')}
  <div class="lbl">Gestão</div>${nav('dashboard', '▥', 'Dashboard', p.kind === 'dashboard')}${nav('whatsapp', '✆', 'Avisos enviados', p.kind === 'whatsapp')}${nav('arquivadas', '▤', 'Arquivadas', p.kind === 'arquivadas')}` : ''}
  ${admin() ? nav('pessoas', '☺', 'Pessoas', p.kind === 'pessoas') + nav('config', '⚙', 'Configurações', p.kind === 'config') : ''}
  <div class="sp"></div>${nav('conta', '○', 'Minha conta', p.kind === 'conta')}<button class="nav" data-a="logout"><span>⏻</span><span>Sair</span></button>
  <div class="status">${esc(S.data.me.name)} · ${ROLES[S.data.me.role]}<br>${esc(S.data.company)}</div></aside>
  <div id="scrim"></div><main><header>${header()}</header><div id="view"></div></main></div>`;
  root.dataset.page = location.hash;
  const view = $('#view');
  if (isTaskPage(p)) view.innerHTML = taskArea(); else PAGES[p.kind](view);
  if (same) { view.scrollLeft = x; view.scrollTop = y; }
}
function renderTasks() { const v = $('#view'), x = v.scrollLeft, y = v.scrollTop; v.innerHTML = taskArea(); v.scrollLeft = x; v.scrollTop = y; }
function route() {
  if (!S.data) return;
  const id = Number(/^#tarefa-(\d+)$/.exec(location.hash)?.[1]);
  render();
  if (id) run(() => showTask(id)).then(ok => { if (!ok) history.replaceState(null, '', '#inicio'); });
  else if (openTask) closeModal();
}

/* ---------- janelas ---------- */
function modal(html, handler, cls = '') { O.innerHTML = `<div class="modal ${cls}" role="dialog" aria-modal="true">${html}</div>`; O.hidden = false; modalHandler = handler; }
function closeModal() {
  O.hidden = true; O.innerHTML = ''; modalHandler = null; openTask = null;
  if (/^#tarefa-/.test(location.hash)) history.replaceState(null, '', lastPage || '#inicio');
  render();
}
function closeAll() { O.hidden = O2.hidden = true; O.innerHTML = O2.innerHTML = ''; openTask = null; modalHandler = null; }
const head = title => `<div class="row"><h2 class="sp">${esc(title)}</h2><button type="button" class="ghost" data-a="close">Fechar</button></div>`;
const field = (label, html) => `<label class="f">${label}${html}</label>`;
const input = (id, label, value = '', type = 'text', extra = '') => field(label, `<input id="${id}" type="${type}" value="${esc(value)}" ${extra}>`);
const confirmTwice = (el, label) => { if (el.dataset.sure) return true; el.dataset.sure = 1; el.textContent = label; return false; };

/* ---------- tarefa ---------- */
const emptyDraft = () => ({ body: '', parent: null, mentions: [], important: false, files: [] });
const drafts = new Map();
async function showTask(id, keep = false) {
  const data = await api('GET', `/api/tasks/${id}`);
  if (keep && openTask?.id !== id) return;
  openTask = { id, tab: openTask?.id === id ? openTask.tab : 'detalhes', data };
  drawTask();
}
function drawTask() {
  const { id, tab, data } = openTask, t = data.task, edit = data.canEdit, own = edit || data.canEditOwn, progress = data.canProgress;
  const scroll = O.scrollTop;
  const draft = drafts.get(id) || (drafts.set(id, emptyDraft()), drafts.get(id));
  const dis = on => on ? '' : ' disabled';
  const b = data.board;
  const boards = S.data.boards.some(x => x.id === b.id) ? S.data.boards : [...S.data.boards, b];
  let body = '';
  const inReview = !t.archived && isReview(b.columns.find(c => c.id === t.colId));
  const reviewBox = inReview ? (manager() ? `<div class="note review"><b>⏳ Esta tarefa está aguardando a sua revisão.</b>
    <textarea id="rv-msg" rows="3" maxlength="5000" placeholder="Se precisar de ajustes, descreva aqui o que deve ser corrigido…"></textarea>
    <div class="row"><button class="danger" data-m="rv-adj">Pedir ajustes</button><span class="sp"></span><button class="pri" data-m="rv-ok">Aprovar</button></div></div>` : '<div class="note review">⏳ Enviada para revisão. O gestor vai aprovar ou pedir ajustes.</div>') : '';
  if (tab === 'detalhes') body = reviewBox + `<div class="fields">
    ${field('Status', `<select id="t-colId" data-k="colId"${dis(progress)}>${b.columns.map(c => opt(c.id, `${c.name}`, t.colId)).join('')}</select>`)}
    ${field('Classificação da demanda', `<select id="t-priority" data-k="priority"${dis(own)}>${opts(Object.fromEntries(Object.entries(PRIO).filter(([k]) => k || t.priority === '')), t.priority)}</select>`)}
    ${field('Prazo de entrega', `<input type="date" id="t-due" data-k="due" value="${esc(t.due)}"${dis(own)}>`)}
    ${field('Quem passou a demanda', `<input id="t-requester" data-k="requester" maxlength="80" list="t-req-list" value="${esc(t.requester)}"${dis(own)}><datalist id="t-req-list">${S.data.users.filter(u => u.active).map(u => `<option value="${esc(u.name)}">`).join('')}</datalist>`)}
    ${field('Repetir (cria a próxima ao concluir)', `<select id="t-repeat" data-k="repeat"${dis(edit)}>${opts(REP, t.repeat)}</select>`)}
    ${field('Início', `<input type="date" id="t-start" data-k="start" value="${esc(t.start)}"${dis(own)}>`)}
    ${field('Equipe e quadro', `<select id="t-boardId" data-k="boardId"${dis(edit)}>${boards.map(x => opt(x.id, `${TEAMS[x.team][0]} · ${x.name}`, t.boardId)).join('')}</select>`)}</div>
    <div><div class="lbl">Responsáveis</div><div class="pick">${S.data.users.filter(u => t.assignees.includes(u.id) || (edit && u.active)).map(u => `<button data-m="assign" data-id="${u.id}" class="${t.assignees.includes(u.id) ? 'on' : ''}" aria-pressed="${t.assignees.includes(u.id)}"${dis(edit)}>${av(u.id)}${esc(u.name)}</button>`).join('') || '<span class="muted">Ninguém atribuído.</span>'}</div></div>
    ${t.participants.length ? `<div><div class="lbl">Participantes (acompanham e comentam)</div><div class="pick">${t.participants.map(u => `<span class="chip">${esc(userName(u))}${edit ? ` <button class="ghost" data-m="unpart" data-id="${u}" aria-label="Remover participante">✕</button>` : ''}</span>`).join('')}</div></div>` : ''}
    <div><div class="lbl">Etiquetas</div><div class="pick">${t.tags.map((x, i) => `<span class="chip tag" style="background:${color(x.c)}">${esc(x.n)}${own ? ` <button type="button" class="x" data-m="deltag" data-id="${i}" aria-label="Remover etiqueta ${esc(x.n)}">×</button>` : ''}</span>`).join('') || '<span class="muted">Nenhuma etiqueta.</span>'}</div>
    ${own && t.tags.length < 10 ? `<form class="li" data-m="addtag"><input type="text" id="t-newtag" placeholder="Nova etiqueta" aria-label="Nova etiqueta" maxlength="30"><select id="t-tagcolor" aria-label="Cor da etiqueta">${TAG_COLORS.map(([c, n]) => opt(c, n, '')).join('')}</select><button>Adicionar</button></form>` : ''}</div>
    ${field('Descrição', `<textarea id="t-description" data-k="description" rows="4" maxlength="10000"${dis(own)}>${esc(t.description)}</textarea>`)}
    <div><div class="lbl">Checklist ${t.checklist.filter(i => i.ok).length}/${t.checklist.length}</div>${t.checklist.map((i, n) => `<div class="li"><input type="checkbox" id="ck${n}" data-k="check" data-n="${n}"${i.ok ? ' checked' : ''}${dis(progress)}><label class="grow" for="ck${n}">${esc(i.t)}</label>${progress ? `<button class="ghost" data-m="delcheck" data-id="${n}" aria-label="Remover item">✕</button>` : ''}</div>`).join('')}
    ${progress ? '<form class="li" data-m="addcheck"><input type="text" id="t-newcheck" placeholder="Novo item" aria-label="Novo item" maxlength="200"><button>Adicionar</button></form>' : ''}</div>
    <p class="muted">Criada por ${esc(userName(t.createdBy))} em ${when(t.createdAt)}${t.completedAt ? ` · concluída em ${when(t.completedAt)}` : ''}</p>
    ${manager() ? `<div class="row">${t.archived ? '<button data-m="restore">Restaurar tarefa</button>' : '<button data-m="dup">Duplicar</button><span class="sp"></span><button class="danger" data-m="archive">Arquivar tarefa</button>'}</div>` : ''}`;
  if (tab === 'comentarios') body = commentsTab(data, draft);
  if (tab === 'anexos') body = `${t.archived ? '' : `<div class="drop" id="drop"><span>Arraste arquivos para cá ou escolha no aparelho (até ${S.data.maxUploadMb} MB cada).</span><input type="file" id="t-files" data-k="files" multiple aria-label="Anexar arquivos"></div>`}
    <div class="stack">${data.files.map(f => fileRow(f, data)).join('') || '<p class="muted">Nenhum arquivo anexado.</p>'}</div>`;
  if (tab === 'historico') body = `<div class="stack">${data.events.map(e => `<div class="thread"><span class="muted">${when(e.at)}</span><p>${esc(e.text)}</p></div>`).join('')}</div>`;
  modal(`<div class="row">${own && tab === 'detalhes' ? `<input class="title" id="t-title" data-k="title" value="${esc(t.title)}" aria-label="Nome da tarefa" maxlength="200">` : `<h2 class="title">${esc(t.title)}</h2>`}<button class="ghost" data-a="close">Fechar</button></div>
  ${t.archived ? '<div class="note">Tarefa arquivada. O histórico continua disponível.</div>' : ''}
  <div class="mtabs">${[['detalhes', 'Detalhes'], ['comentarios', `Comentários (${data.comments.length})`], ['anexos', `Anexos (${data.files.length})`], ['historico', 'Histórico']].map(([k, n]) => `<button class="${tab === k ? 'on' : ''}" data-m="tab" data-id="${k}">${n}</button>`).join('')}</div>${body}`, taskAction);
  O.scrollTop = scroll;
}
function fileRow(f, data, compact = false) {
  const img = /^image\/(png|jpeg|gif|webp|bmp)$/.test(f.mime);
  const canRemove = !data.task.archived && (manager() || (f.userId === S.data.me.id && !f.commentId && data.task.id));
  return `<div class="file">${img ? `<img class="thumb" src="/api/files/${f.id}?inline=1" alt="">` : `<span class="chip">${esc(f.name.split('.').pop().toUpperCase())}</span>`}<span class="grow"><b>${esc(f.name)}</b>${compact ? '' : `<br><span class="muted">${size(f.size)} · ${esc(userName(f.userId))} · ${when(f.createdAt)}${f.commentId ? ' · enviado em comentário' : ''}</span>`}</span>
  <button data-m="view" data-id="${f.id}">Visualizar</button><a class="btn" href="/api/files/${f.id}" download>Baixar</a>${!compact && canRemove ? `<button class="ghost danger" data-m="delfile" data-id="${f.id}">Remover</button>` : ''}</div>`;
}
const richText = c => c.mentions.reduce((html, id) => { const n = '@' + esc(userName(id)); return html.split(n).join(`<span class="mention">${n}</span>`); }, esc(c.body));
function commentsTab(data, draft) {
  const byId = new Map(data.comments.map(c => [c.id, c]));
  const rootOf = c => { while (c.parentId && byId.has(c.parentId)) c = byId.get(c.parentId); return c.id; };
  const item = c => `<div class="thread${c.parentId ? ' reply' : ''}${c.important ? ' imp' : ''}"><b>${esc(userName(c.userId))}</b> <span class="muted">${when(c.createdAt)}${c.important ? ' · atualização importante' : ''}${c.parentId ? ` · em resposta a ${esc(userName(byId.get(c.parentId)?.userId))}` : ''}</span>${c.deleted ? '<p class="muted"><i>Comentário apagado.</i></p>' : openTask.editing === c.id ? `<textarea id="ce-body" rows="3" maxlength="5000">${esc(c.body)}</textarea><div class="row"><button class="pri" data-m="ce-save" data-id="${c.id}">Salvar</button><button class="ghost" data-m="ce-cancel">Cancelar</button></div>` : `<p>${richText(c)}</p>${c.editedAt ? '<span class="muted">(editado)</span>' : ''}`}
    <div class="stack">${data.files.filter(f => f.commentId === c.id).map(f => fileRow(f, data, true)).join('')}</div>${data.task.archived || c.deleted ? '' : `<button class="ghost" data-m="reply" data-id="${c.id}">Responder</button>${c.userId === S.data.me.id ? ` <button class="ghost" data-m="ce-edit" data-id="${c.id}">Editar</button>` : ''}${c.userId === S.data.me.id || manager() ? ` <button class="ghost danger" data-m="ce-del" data-id="${c.id}">Apagar</button>` : ''}`}</div>`;
  const list = data.comments.filter(c => !c.parentId).map(r => data.comments.filter(c => rootOf(c) === r.id).map(item).join('')).join('') || '<p class="muted">Nenhum comentário ainda.</p>';
  if (data.task.archived) return `<div class="stack">${list}</div>`;
  return `<div class="stack">${list}</div><form class="composer" data-m="comment">${draft.parent ? `<div class="row muted">Respondendo a ${esc(userName(byId.get(draft.parent)?.userId))} <button type="button" class="ghost" data-m="noreply">Cancelar resposta</button></div>` : ''}
    <textarea id="c-body" data-d="body" rows="3" maxlength="5000" placeholder="Escreva um comentário. Use @ para mencionar alguém." aria-label="Comentário">${esc(draft.body)}</textarea><div class="suggest" id="suggest"></div>
    <div class="row"><select id="c-mention" data-k="mention" aria-label="Mencionar"><option value="">@ Mencionar…</option>${S.data.users.filter(u => u.active && u.id !== S.data.me.id).map(u => opt(u.id, u.name)).join('')}</select>
    <input type="file" id="c-files" data-k="cfiles" multiple aria-label="Anexar ao comentário">${draft.files.length ? `<span class="muted">${draft.files.map(f => esc(f.name)).join(', ')}</span><button type="button" class="ghost" data-m="nofiles">Remover anexos</button>` : ''}</div>
    <label class="check"><input type="checkbox" id="c-imp" data-d="important"${draft.important ? ' checked' : ''}> Atualização importante (avisa os envolvidos também pelo WhatsApp)</label><div><button class="pri" id="c-send">Enviar comentário</button></div></form>`;
}
async function uploadFiles(taskId, files, commentId) {
  const failed = [];
  for (const f of files) {
    try {
      if (f.size > S.data.maxUploadMb * 1048576) throw new Error(`maior que ${S.data.maxUploadMb} MB`);
      toast(`Enviando ${f.name}…`);
      await api('POST', `/api/tasks/${taskId}/files?name=${encodeURIComponent(f.name)}${commentId ? '&comment=' + commentId : ''}`, f, true);
    } catch (e) { failed.push(`${f.name}: ${e.message}`); }
  }
  toast(failed.length ? 'Não enviados — ' + failed.join(' | ') : files.length === 1 ? 'Arquivo anexado.' : `${files.length} arquivos anexados.`);
}
function insertMention(id) {
  const d = drafts.get(openTask.id), area = $('#c-body'), u = user(id);
  d.body = (/@[^\s@]*$/.test(d.body) ? d.body.replace(/@[^\s@]*$/, '') : d.body + (d.body && !/\s$/.test(d.body) ? ' ' : '')) + '@' + u.name + ' ';
  if (!d.mentions.includes(id)) d.mentions.push(id);
  area.value = d.body; area.focus(); $('#suggest').innerHTML = ''; $('#c-mention').value = '';
}
let sendingComment = false;
async function taskAction(act, el) {
  const { id, data } = openTask, t = data.task, d = drafts.get(id);
  // Se a pessoa já passou a digitar em outro campo, atualiza os dados sem redesenhar a janela.
  const patch = async body => {
    await run(() => api('PATCH', `/api/tasks/${id}`, body));
    await run(async () => {
      if (typing(O) && document.activeElement !== el) { const fresh = await api('GET', `/api/tasks/${id}`); if (openTask?.id === id) openTask.data = fresh; }
      else await showTask(id, true);
    });
    await refresh();
  };
  if (act === 'tab') { openTask.tab = el.dataset.id; return drawTask(); }
  if (act === 'change') {
    const k = el.dataset.k;
    if (k === 'mention') return el.value && insertMention(+el.value);
    if (k === 'cfiles') { d.files = [...el.files]; el.blur(); return drawTask(); }
    if (k === 'files') { const list = [...el.files]; el.blur(); await uploadFiles(id, list); await showTask(id, true); return refresh(); }
    if (!k) return;
    if (k === 'check') return patch({ checkOps: [{ op: 'toggle', t: t.checklist[+el.dataset.n].t, ok: el.checked }] });
    return patch({ [k]: k === 'boardId' ? +el.value : el.value });
  }
  if (act === 'assign') { const u = +el.dataset.id; return patch({ assignees: t.assignees.includes(u) ? t.assignees.filter(x => x !== u) : [...t.assignees, u] }); }
  if (act === 'unpart') return patch({ removeParticipant: +el.dataset.id });
  if (act === 'addcheck') { const v = val('t-newcheck'); if (!v) return; await patch({ checkOps: [{ op: 'add', t: v }] }); return $('#t-newcheck')?.focus(); }
  if (act === 'addtag') { const n = val('t-newtag'); if (!n) return; if (t.tags.some(x => x.n.toLowerCase() === n.toLowerCase())) return toast('Essa etiqueta já existe.'); await patch({ tags: [...t.tags, { n, c: val('t-tagcolor') }] }); return $('#t-newtag')?.focus(); }
  if (act === 'deltag') return patch({ tags: t.tags.filter((_, i) => i !== +el.dataset.id) });
  if (act === 'delcheck') return patch({ checkOps: [{ op: 'del', t: t.checklist[+el.dataset.id].t }] });
  if (act === 'ce-edit') { openTask.editing = +el.dataset.id; drawTask(); return $('#ce-body')?.focus(); }
  if (act === 'ce-cancel') { openTask.editing = null; return drawTask(); }
  if (act === 'ce-save') { if (await run(() => api('PATCH', `/api/tasks/${id}/comments/${el.dataset.id}`, { body: val('ce-body') }))) { openTask.editing = null; await showTask(id, true); refresh(); } return; }
  if (act === 'ce-del') { if (!confirmTwice(el, 'Clique de novo para apagar')) return; if (await run(() => api('DELETE', `/api/tasks/${id}/comments/${el.dataset.id}`))) { await showTask(id, true); refresh(); } return; }
  if (act === 'reply') { d.parent = +el.dataset.id; drawTask(); return $('#c-body').focus(); }
  if (act === 'noreply') { d.parent = null; return drawTask(); }
  if (act === 'nofiles') { d.files = []; return drawTask(); }
  if (act === 'comment') {
    if (sendingComment) return;
    const message = d.body.trim() || (d.files.length ? 'Arquivo anexado.' : '');
    if (!message) return toast('Escreva o comentário.');
    sendingComment = true; $('#c-send').disabled = true;
    try {
      await run(async () => {
        const mentions = d.mentions.filter(m => message.includes('@' + userName(m)));
        const r = await api('POST', `/api/tasks/${id}/comments`, { body: message, parentId: d.parent, mentions, important: d.important });
        const files = d.files; drafts.set(id, emptyDraft());
        if (files.length) await uploadFiles(id, files, r.id);
      });
      document.activeElement?.blur(); await showTask(id, true); refresh();
    } finally { sendingComment = false; }
    return;
  }
  if (act === 'view') return viewFile(data.files.find(f => f.id === +el.dataset.id));
  if (act === 'delfile') { if (!confirmTwice(el, 'Confirmar remoção')) return; await run(() => api('DELETE', `/api/files/${el.dataset.id}`)); return showTask(id, true).then(refresh); }
  if (act === 'rv-ok' || act === 'rv-adj') {
    const message = val('rv-msg');
    if (act === 'rv-adj' && !message) { toast('Escreva o que precisa ser ajustado.'); document.getElementById('rv-msg')?.focus(); return; }
    if (await run(() => api('POST', `/api/tasks/${id}/review`, { action: act === 'rv-ok' ? 'aprovar' : 'ajustes', message }))) {
      toast(act === 'rv-ok' ? 'Tarefa aprovada e concluída.' : 'Ajustes enviados para a equipe.'); await showTask(id, true); refresh();
    }
    return;
  }
  if (act === 'dup') return run(async () => {
    const r = await api('POST', '/api/tasks', { boardId: t.boardId, colId: t.colId, title: `${t.title} (cópia)`.slice(0, 200), description: t.description, priority: t.priority, requester: t.requester, start: t.start, due: t.due, tags: t.tags, checklist: t.checklist.map(i => ({ t: i.t, ok: false })) });
    await refresh(); location.hash = 'tarefa-' + r.id; toast('Cópia criada sem responsáveis, anexos e comentários.');
  });
  if (act === 'archive') { if (!confirmTwice(el, 'Clique de novo para arquivar')) return; if (await run(() => api('DELETE', `/api/tasks/${id}`))) { closeModal(); refresh(); } return; }
  if (act === 'restore') { await run(() => api('POST', `/api/tasks/${id}/restore`)); await showTask(id, true); return refresh(); }
}
async function viewFile(f) {
  const url = `/api/files/${f.id}?inline=1`;
  let body;
  if (/^image\/(png|jpeg|gif|webp|bmp)$/.test(f.mime)) body = `<img src="${url}" alt="${esc(f.name)}">`;
  else if (f.mime === 'application/pdf' || f.mime === 'text/plain') body = `<iframe src="${url}" title="${esc(f.name)}"></iframe><a href="${url}" target="_blank" rel="noopener">Abrir em outra aba</a>`;
  else if (f.mime.startsWith('video/') && f.mime !== 'video/quicktime') body = `<video src="${url}" controls></video>`;
  else if (f.mime.startsWith('audio/')) body = `<audio src="${url}" controls></audio>`;
  else {
    const p = await api('GET', `/api/files/${f.id}/preview`).catch(() => ({ kind: 'none' }));
    body = p.kind === 'text' ? `<p class="muted">Prévia somente do texto. Baixe o arquivo para ver a formatação.</p><div class="com">${esc(p.lines.join('\n') || 'Sem texto.')}</div>`
      : p.kind === 'table' ? '<p class="muted">Prévia simplificada (até 200 linhas). Datas e fórmulas podem aparecer como números.</p>' + p.sheets.map(s => `<h3>${esc(s.name)}</h3><div class="scroll"><table>${s.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`).join('')
      : '<p>Este formato não tem visualização no navegador. Baixe o arquivo para abrir.</p>';
  }
  O2.innerHTML = `<div class="modal preview" role="dialog" aria-modal="true"><div class="row"><h3 class="sp">${esc(f.name)}</h3><a class="btn" href="/api/files/${f.id}" download>Baixar</a><button data-a="close2">Fechar</button></div>${body}</div>`;
  O2.hidden = false;
}

/* ---------- nova tarefa e quadros ---------- */
function newTask(preset = {}) {
  const p = page();
  const team = p.team || (p.kind === 'pessoa' ? user(p.who).team : S.data.me.team);
  const mgr = manager(), chosen = new Set(!mgr ? [S.data.me.id] : p.kind === 'pessoa' && user(p.who).active ? [p.who] : []);
  const myBoards = mgr ? S.data.boards : S.data.boards.filter(b => b.team === S.data.me.team);
  const def = (mgr ? singleBoard()?.id : null) || myBoards.find(b => b.team === team)?.id || myBoards[0]?.id;
  if (!def) return toast('Crie um quadro antes de cadastrar tarefas.');
  const cols = id => board(+id).columns.map(c => opt(c.id, c.name, preset.colId)).join('');
  const names = S.data.users.filter(u => u.active).map(u => u.name);
  modal(`${head('Nova tarefa')}<form data-m="create" class="stack">
  <p class="muted">Campos com * são obrigatórios.</p>
  ${input('n-title', 'Nome da tarefa *', preset.title || '', 'text', 'required maxlength="200" placeholder="Ex.: Enviar proposta ao cliente"')}
  ${field('Descrição da tarefa *', '<textarea id="n-desc" rows="4" maxlength="10000" required placeholder="Explique o que precisa ser feito, com os detalhes necessários."></textarea>')}
  <div class="fields">${field('Classificação da demanda *', `<select id="n-prio" required>${opt('', 'Escolha…', '')}${opt('baixa', 'Baixa', '')}${opt('media', 'Média', '')}${opt('alta', 'Urgente', '')}</select>`)}
  ${input('n-due', 'Data de entrega *', preset.due || '', 'date', 'required')}${field('Repetir', `<select id="n-rep">${opts(REP, '')}</select>`)}
  ${field('Quem passou a demanda *', `<input id="n-req" required maxlength="80" list="n-req-list" autocomplete="off" placeholder="Nome de quem pediu"><datalist id="n-req-list">${names.map(n => `<option value="${esc(n)}">`).join('')}</datalist>`)}</div>
  <div><div class="lbl">${mgr ? 'Responsável pela tarefa * (de qualquer equipe)' : 'Responsável: você'}</div><div class="pick">${S.data.users.filter(u => u.active && (mgr || u.id === S.data.me.id)).map(u => `<button type="button" data-m="pick" data-id="${u.id}" class="${chosen.has(u.id) ? 'on' : ''}" aria-pressed="${chosen.has(u.id)}">${av(u.id)}${esc(u.name)} <span class="muted">· ${teamName(u.team)}</span></button>`).join('')}</div></div>
  <div class="fields">${field('Equipe e quadro', `<select id="n-board" data-k="board">${myBoards.map(b => opt(b.id, `${TEAMS[b.team][0]} · ${b.name}`, def)).join('')}</select>`)}
  ${field('Status inicial', `<select id="n-col">${cols(def)}</select>`)}${input('n-start', 'Início (opcional)', '', 'date')}</div>
  ${field('Anexos (opcional)', '<input type="file" id="n-files" multiple>')}<button class="pri" id="n-send">Criar tarefa</button></form>`, async (act, el) => {
    if (act === 'change' && el.dataset.k === 'board') $('#n-col').innerHTML = cols(el.value);
    if (act === 'pick') { const u = +el.dataset.id; chosen.has(u) ? chosen.delete(u) : chosen.add(u); el.classList.toggle('on'); el.setAttribute('aria-pressed', chosen.has(u)); }
    if (act === 'create') {
      if (!chosen.size) return toast('Escolha pelo menos um responsável pela tarefa.');
      $('#n-send').disabled = true;
      const files = [...$('#n-files').files];
      const ok = await run(async () => {
        const r = await api('POST', '/api/tasks', { boardId: +val('n-board'), colId: val('n-col'), title: val('n-title'), description: val('n-desc'), requester: val('n-req'), due: val('n-due'), start: val('n-start'), priority: val('n-prio'), repeat: val('n-rep'), assignees: [...chosen] });
        closeModal(); toast('Tarefa criada.');
        if (files.length) await uploadFiles(r.id, files);
        await refresh();
      });
      if (!ok && $('#n-send')) $('#n-send').disabled = false;
    }
  });
  $('#n-title').focus();
}
function newBoard() {
  const p = page();
  modal(`${head('Novo quadro')}<form data-m="ok" class="stack">${input('b-name', 'Nome', '', 'text', 'required maxlength="80"')}${field('Equipe', `<select id="b-team">${opts(TEAMS, p.team)}</select>`)}
  ${field('Modelo', `<select id="b-tpl">${['Projeto', 'Vendas', 'Marketing', 'Em branco'].map(t => opt(t, t, 'Projeto')).join('')}</select>`)}<button class="pri">Criar quadro</button></form>`, async act => {
    if (act !== 'ok') return;
    await run(async () => { const team = val('b-team'); const r = await api('POST', '/api/boards', { name: val('b-name'), team, template: val('b-tpl') }); await load(); UI.board[team] = r.id; location.hash = 'equipe-' + team; closeModal(); });
  }, 'small');
}
function boardConfig(boardId) {
  const original = board(boardId);
  const b = structuredClone(original);
  const read = () => { b.name = val('b-name'); b.team = val('b-team'); b.columns.forEach((c, i) => Object.assign(c, { name: val(`k-name${i}`), category: val(`k-cat${i}`), review: document.getElementById(`k-rev${i}`)?.checked || false, color: val(`k-color${i}`), autoPriority: val(`k-prio${i}`), autoAssignee: +val(`k-who${i}`) || null })); };
  const draw = () => modal(`${head('Configurar quadro')}<div class="fields">${input('b-name', 'Nome do quadro', b.name, 'text', 'maxlength="80"')}${field('Equipe', `<select id="b-team">${opts(TEAMS, b.team)}</select>`)}</div>
    <div class="box stack"><h3>Pedidos por link</h3>${b.requestToken ? `<p class="muted">Qualquer pessoa com este link pode enviar um pedido, sem precisar de login. O pedido vira uma tarefa na primeira coluna e os gestores são avisados.</p>
      <input type="text" readonly id="rq-link" value="${esc(location.origin)}/?pedido=${esc(b.requestToken)}" aria-label="Link de pedidos"><div class="row"><button data-m="rq-copy">Copiar link</button><button data-m="rq-renew">Gerar novo link</button><button class="danger" data-m="rq-off">Desligar</button></div>`
      : '<p class="muted">Gere um link para clientes ou outras áreas pedirem trabalho a este quadro sem precisar de login.</p><button data-m="rq-on">Ativar link de pedidos</button>'}</div>
    <p class="muted">As automações valem quando uma tarefa entra na coluna.</p>${b.columns.map((c, i) => `<div class="colrow">${input(`k-name${i}`, 'Coluna', c.name, 'text', 'maxlength="60"')}
    ${field('Conta como', `<select id="k-cat${i}">${opts(CAT, c.category)}</select>`)}${field('Cor', `<select id="k-color${i}">${[['#6d28d9', 'Roxo'], ['#c0149f', 'Magenta'], ['#d9153f', 'Vermelho'], ['#c2580a', 'Laranja'], ['#0b7a55', 'Verde'], ['#1d63d8', 'Azul'], ['#5b6090', 'Cinza']].map(([v, n]) => opt(v, n, c.color)).join('')}</select>`)}
    <label class="li"><input type="checkbox" id="k-rev${i}"${isReview(c) ? ' checked' : ''}> Coluna de revisão (avisa o gestor e libera Aprovar / Pedir ajustes)</label>
    ${field('Definir prioridade', `<select id="k-prio${i}">${opt('', 'Não alterar', c.autoPriority)}${['baixa', 'media', 'alta'].map(k => opt(k, PRIO[k][0], c.autoPriority)).join('')}</select>`)}
    ${field('Atribuir a', `<select id="k-who${i}">${opt('', 'Ninguém', c.autoAssignee)}${S.data.users.filter(u => u.active).map(u => opt(u.id, u.name, c.autoAssignee)).join('')}</select>`)}
    <div class="row"><button data-m="up" data-id="${i}" aria-label="Mover para a esquerda"${i ? '' : ' disabled'}>←</button><button data-m="down" data-id="${i}" aria-label="Mover para a direita"${i < b.columns.length - 1 ? '' : ' disabled'}>→</button><button class="danger" data-m="delcol" data-id="${i}">Excluir</button></div></div>`).join('')}
    <div class="row"><button data-m="addcol">+ Coluna</button><span class="sp"></span><button class="danger" data-m="delboard">Excluir quadro</button><button class="pri" data-m="save">Salvar</button></div>`, async (act, el) => {
      if (act === 'change') return;
      read(); const i = +el.dataset.id;
      if (act.startsWith('rq-')) {
        if (act === 'rq-copy') { try { await navigator.clipboard.writeText($('#rq-link').value); toast('Link copiado.'); } catch { $('#rq-link').select(); toast('Selecione e copie o link.'); } return; }
        if (act === 'rq-renew' && !confirmTwice(el, 'O link antigo deixa de funcionar. Clique de novo')) return;
        try { const r = await api('POST', `/api/boards/${b.id}/request-link`, { action: act.slice(3) }); b.requestToken = r.token; original.requestToken = r.token; draw(); load(); } catch (e) { toast(e.message); }
        return;
      }
      if (act === 'up' || act === 'down') { const j = i + (act === 'up' ? -1 : 1); [b.columns[i], b.columns[j]] = [b.columns[j], b.columns[i]]; return draw(); }
      if (act === 'delcol') { b.columns.splice(i, 1); return draw(); }
      if (act === 'addcol') { b.columns.push({ id: 'n' + Date.now().toString(36), name: 'Nova coluna', category: 'andamento', color: '#5b6090', autoPriority: '', autoAssignee: null }); return draw(); }
      if (act === 'save') await run(async () => { await api('PATCH', `/api/boards/${b.id}`, { name: b.name, team: b.team, columns: b.columns }); await load(); closeModal(); if (b.team !== original.team) location.hash = 'equipe-' + b.team; });
      if (act === 'delboard') { if (!confirmTwice(el, 'Clique de novo para excluir')) return; await run(async () => { await api('DELETE', `/api/boards/${b.id}`); delete UI.board[original.team]; await load(); closeModal(); }); }
    });
  draw();
}
function notices() {
  modal(`${head('Avisos')}${S.data.unread ? '<button data-m="read">Marcar todos como lidos</button>' : ''}<div class="stack">${S.data.notices.map(n => `<button class="thread" style="text-align:left;font-weight:${n.readAt ? 400 : 700}" data-m="go" data-id="${n.taskId || ''}">${esc(n.text)}<br><span class="muted">${when(n.at)}</span></button>`).join('') || '<p class="muted">Nenhum aviso.</p>'}</div>`, async (act, el) => {
    if (act === 'read') { await run(() => api('POST', '/api/notices/read')); await refresh(); notices(); }
    if (act === 'go' && el.dataset.id) { const h = 'tarefa-' + el.dataset.id; closeModal(); location.hash = h; }
  }, 'small');
}

/* ---------- páginas de gestão ---------- */
const dash = { period: '30', from: '', to: '', team: '', user: '', board: '', status: '', priority: '', data: null, seq: 0 };
function dashPage(view) {
  if (dash.data) drawDash(view); else view.innerHTML = '<p class="muted">Calculando indicadores…</p>';
  loadDash();
}
function period() {
  const today = S.data.today, [y, m] = today.split('-').map(Number);
  if (dash.period === 'custom') return [dash.from || addDays(today, -29), dash.to || today];
  if (dash.period === 'mes') return [today.slice(0, 8) + '01', today];
  if (dash.period === 'anterior') return [iso(new Date(y, m - 2, 1)), iso(new Date(y, m - 1, 0))];
  if (dash.period === 'ano') return [`${y}-01-01`, today];
  return [addDays(today, 1 - Number(dash.period)), today];
}
async function loadDash() {
  const [from, to] = period(), seq = ++dash.seq;
  const q = new URLSearchParams({ from, to, team: dash.team, user: dash.user, board: dash.board, status: dash.status, priority: dash.priority });
  await run(async () => {
    const data = await api('GET', '/api/dashboard?' + q);
    if (seq !== dash.seq || page().kind !== 'dashboard') return;
    const changed = JSON.stringify(data) !== JSON.stringify(dash.data);
    dash.data = data; if (changed || !$('#dash')) drawDash($('#view'));
  });
}
function drawDash(view) {
  const d = dash.data, y = view.scrollTop, sel = (k, label, options) => field(label, `<select id="d-${k}" data-c="d-${k}">${options}</select>`);
  const person = dash.user && d.users.find(u => u.id === +dash.user);
  const label = k => d.unit === 'mes' ? k.split('-').reverse().join('/') : fmt(k);
  const max = Math.max(1, ...d.evolution.map(e => e.value));
  const tile = (n, v, cls = '') => `<div class="tile ${cls}"><b>${v}</b>${n}</div>`;
  const history = `<div class="box plain"><h3>Histórico de entregas${person ? ' de ' + esc(person.name) : ''}</h3>${d.history.length ? `<div class="scroll"><table><thead><tr><th>Tarefa</th><th>Equipe</th><th>Responsáveis</th><th>Prazo</th><th>Entrega</th><th>Resultado</th></tr></thead><tbody>${d.history.map(h => `<tr><td><button class="link" data-a="open" data-id="${h.id}">${esc(h.title)}</button></td><td>${TEAMS[h.team][0]}</td><td>${esc(h.assignees.map(userName).join(', ') || '—')}</td><td>${fmtFull(h.due)}</td><td>${fmtFull(h.completed)}</td><td><span class="chip ${h.late ? 'late' : 'ok'}">${!h.due ? 'Sem prazo' : h.late ? 'Com atraso' : 'No prazo'}</span></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nenhuma entrega no período.</p>'}</div>`;
  view.innerHTML = `<div class="page" id="dash"><div class="fields">
  ${sel('period', 'Período', opts({ 7: 'Últimos 7 dias', 30: 'Últimos 30 dias', 90: 'Últimos 90 dias', mes: 'Este mês', anterior: 'Mês anterior', ano: 'Este ano', custom: 'Escolher datas' }, dash.period))}
  ${dash.period === 'custom' ? input('d-from', 'De', period()[0], 'date', 'data-c="d-from"') + input('d-to', 'Até', period()[1], 'date', 'data-c="d-to"') : ''}
  ${sel('team', 'Equipe', opt('', 'Todas', dash.team) + opts(TEAMS, dash.team))}${sel('board', 'Quadro', opt('', 'Todos', dash.board) + S.data.boards.filter(b => !dash.team || b.team === dash.team).map(b => opt(b.id, `${TEAMS[b.team][0]} · ${b.name}`, dash.board)).join(''))}${sel('user', 'Colaborador', opt('', 'Todos', dash.user) + S.data.users.map(u => opt(u.id, u.name, dash.user)).join(''))}
  ${sel('status', 'Status', opt('', 'Todos', dash.status) + opts({ pendente: 'Pendentes', andamento: 'Em andamento', concluida: 'Concluídas', atrasada: 'Atrasadas', proxima: 'Perto do vencimento' }, dash.status))}
  ${sel('priority', 'Prioridade', opt('', 'Todas', dash.priority) + opts({ alta: 'Alta', media: 'Média', baixa: 'Baixa', nenhuma: 'Sem prioridade' }, dash.priority))}</div>
  <p class="muted">Situação em ${fmtFull(d.reference)} das tarefas abertas ou concluídas entre ${fmtFull(d.from)} e ${fmtFull(d.to)}. Equipe, responsáveis e prioridade seguem o cadastro atual.</p>
  <div class="tiles">${tile('Total de tarefas', d.totals.total)}${tile('Pendentes', d.totals.pendente)}${tile('Em andamento', d.totals.andamento)}${tile('Concluídas', d.totals.concluida)}${tile('Atrasadas', d.totals.atrasada, 'warn')}${tile('Perto do vencimento', d.totals.proxima, 'soon')}${tile('Conclusão', d.totals.percent + '%')}${tile('Entregas no prazo', d.delivered ? Math.round(d.onTime / d.delivered * 100) + '%' : '—')}</div>
  ${person ? `<div class="box"><h3>${esc(person.name)}</h3><p>${person.total} atribuídas · ${person.concluida} concluídas · ${person.pendente + person.andamento} pendentes (${person.andamento} em andamento) · ${person.atrasada} atrasadas · ${person.percent}% de conclusão</p></div>` : ''}
  <div class="grid2">${bars('Distribuição de tarefas por equipe', d.teams.map(t => [TEAMS[t.team][0], t.total, TEAMS[t.team][1]]))}
  <div class="box"><h3>Concluídas e pendentes</h3><div class="legend"><span><i style="background:#0e9f6e"></i>Concluídas</span><span><i style="background:#3b82f6"></i>Em aberto</span></div>${d.teams.map(t => { const m = Math.max(1, ...d.teams.flatMap(x => [x.concluida, x.pendente + x.andamento])); return `<div class="lbl">${TEAMS[t.team][0]}</div>${[['Concluídas', t.concluida, '#0e9f6e'], ['Em aberto', t.pendente + t.andamento, '#3b82f6']].map(([n, v, c]) => `<div class="hb" title="${n}: ${v}"><span>${n}</span><span class="bar"><i style="width:${v / m * 100}%;background:${c}"></i></span><span>${v}</span></div>`).join('')}`; }).join('')}</div>
  ${bars('Atrasadas por equipe', d.teams.map(t => [TEAMS[t.team][0], t.atrasada, TEAMS[t.team][1]]))}
  ${bars('Ranking de entregas por colaborador', d.ranking.slice(0, 10).map(r => [r.name, r.value, '#8b5cf6', r.id]))}</div>
  <div class="box"><h3>Evolução das entregas (por ${d.unit === 'mes' ? 'mês' : d.unit})</h3><div class="columns">${d.evolution.map(e => `<div title="${label(e.key)}: ${e.value}" tabindex="0" aria-label="${label(e.key)}: ${e.value} entregas"><span>${e.value || ''}</span><i style="height:${e.value / max * 85}%"></i></div>`).join('')}</div>${d.evolution.length ? `<div class="axis"><span>${label(d.evolution[0].key)}</span><span>${d.delivered} entregas</span><span>${label(d.evolution.at(-1).key)}</span></div>` : ''}</div>
  <div class="box plain"><h3>Por equipe</h3>${summaryTable(d.teams.map(t => ({ ...t, name: TEAMS[t.team][0] })))}</div>
  <div class="box plain"><h3>Por colaborador</h3>${summaryTable(d.users, true)}</div>
  <div class="box"><h3>Atrasadas e perto do vencimento</h3>${attentionRows(d.attention)}</div>${history}</div>`;
  view.scrollTop = y;
}
const summaryTable = (rows, people) => `<div class="scroll"><table><thead><tr><th>${people ? 'Colaborador' : 'Equipe'}</th><th>${people ? 'Atribuídas' : 'Total'}</th><th>Pendentes</th><th>Em andamento</th><th>Concluídas</th><th>Atrasadas</th><th>Perto do vencimento</th><th>Conclusão</th></tr></thead><tbody>${rows.map(r => `<tr><td>${people ? `<button class="link" data-a="dashuser" data-id="${r.id}">${esc(r.name)}</button>` : esc(r.name)}</td><td>${r.total}</td><td>${r.pendente}</td><td>${r.andamento}</td><td>${r.concluida}</td><td>${r.atrasada}</td><td>${r.proxima}</td><td>${r.percent}%</td></tr>`).join('')}</tbody></table></div>`;

const KINDS = { atribuicao: 'Nova tarefa', prazo: 'Prazo alterado', comentario: 'Comentário', mencao: 'Menção', pedido: 'Novo pedido', revisao: 'Aguardando revisão', ajustes: 'Ajustes pedidos', aprovacao: 'Aprovada', lembrete: 'Lembrete', atraso: 'Atraso' };
const WA = { pendente: 'Na fila', enviando: 'Enviando', enviada: 'Enviada', entregue: 'Entregue', lida: 'Lida', falhou: 'Falhou', cancelada: 'Cancelada', sem_consentimento: 'Sem autorização', nao_configurado: 'Não configurado' };
async function whatsappPage(view) {
  await run(async () => {
    const d = await api('GET', '/api/outbox'); if (page().kind !== 'whatsapp') return;
    const without = S.data.users.filter(u => u.active && !u.whatsapp);
    view.innerHTML = `<div class="page">${d.configured ? '' : `<div class="note">O WhatsApp ainda não está configurado, então nenhuma mensagem sai por lá. ${d.mailOn ? 'Os avisos continuam chegando por e-mail e dentro do Collab.' : 'Os avisos aparecem só dentro do Collab.'} Para ativar o WhatsApp, siga o guia docs/WHATSAPP.md.</div>`}${d.mailOn ? '' : '<div class="note">O envio de avisos por e-mail está desligado ou sem configuração (veja Configurações).</div>'}
    <div class="box"><h3>Situação</h3><p>E-mail: <b>${d.mailOn ? 'ativo' : 'desligado'}</b> · WhatsApp: <b>${d.configured ? 'configurado' : 'não configurado'}</b> · Confirmação de entrega (webhook): <b>${d.webhook ? 'configurada' : 'não configurada'}</b></p><p class="muted">Endereço do webhook: ${esc(d.webhookUrl)}</p>${without.length ? `<p class="muted">Ainda sem autorização para receber: ${esc(without.map(u => u.name).join(', '))}. Cada pessoa autoriza em Minha conta.</p>` : ''}</div>
    <div class="box plain"><h3>Últimas mensagens</h3>${d.items.length ? `<div class="scroll"><table><thead><tr><th>Quando</th><th>Para</th><th>Canal</th><th>Tipo</th><th>Tarefa</th><th>Situação</th><th>Detalhe</th></tr></thead><tbody>${d.items.map(m => `<tr><td>${when(m.createdAt)}</td><td>${esc(m.name)}</td><td>${m.channel === 'email' ? 'E-mail' : 'WhatsApp'}</td><td>${KINDS[m.kind] || esc(m.kind)}</td><td><button class="link" data-a="open" data-id="${m.taskId}">${esc(m.title)}</button></td><td><span class="chip ${m.status === 'falhou' ? 'late' : ['entregue', 'lida'].includes(m.status) ? 'ok' : ''}">${WA[m.status] || esc(m.status)}</span></td><td>${esc(m.error || '')}${admin() && (m.channel === 'email' ? d.mailOn : d.configured) && ['falhou', 'sem_consentimento', 'nao_configurado'].includes(m.status) ? ` <button data-a="retry" data-id="${m.id}">Reenviar</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nenhuma mensagem registrada.</p>'}</div></div>`;
  });
}
async function archivedPage(view) {
  await run(async () => {
    const list = await api('GET', '/api/archived'); if (page().kind !== 'arquivadas') return;
    view.innerHTML = `<div class="page"><div class="box">${list.map(t => `<div class="li"><button class="link grow" data-a="open" data-id="${t.id}">${esc(t.title)}</button><span class="chip">${TEAMS[t.team][0]}</span></div>`).join('') || '<p class="muted">Nenhuma tarefa arquivada.</p>'}</div></div>`;
  });
}
function peoplePage(view) {
  view.innerHTML = `<div class="page"><div><button class="pri" data-a="person">Cadastrar pessoa</button></div><div class="plain scroll"><table class="ppl"><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Equipe</th><th>WhatsApp</th><th></th></tr></thead><tbody>${S.data.users.map(u => `<tr><td>${av(u.id)} ${esc(u.name)}${u.active ? '' : ' <span class="chip late">Desativado</span>'}${u.invite === 'pendente' ? ' <span class="chip">Convite pendente</span>' : u.invite === 'expirado' ? ' <span class="chip late">Convite expirado</span>' : ''}</td><td>${esc(u.email)}</td><td>${ROLES[u.role]}</td><td>${teamName(u.team)}</td><td>${esc(u.phone || '—')} ${u.whatsapp ? '<span class="chip ok">Autorizado</span>' : ''}</td><td><button data-a="person" data-id="${u.id}">Editar</button></td></tr>`).join('')}</tbody></table></div></div>`;
}
function personForm(id) {
  const u = user(id) || { role: 'colaborador', team: 'comercial', active: true };
  modal(`${head(id ? 'Editar pessoa' : 'Cadastrar pessoa')}<form data-m="ok" class="stack">${input('p-name', 'Nome', u.name, 'text', 'required maxlength="80"')}${input('p-email', 'E-mail', u.email, 'email', 'required')}
  ${field('Perfil', `<select id="p-role">${opts(ROLES, u.role)}</select>`)}${field('Equipe', `<select id="p-team">${opts(TEAMS, u.team)}<option value="todas"${u.team === 'todas' ? ' selected' : ''}>Todas as equipes (só gestor e administrador)</option></select>`)}${input('p-phone', 'WhatsApp com DDD', u.phone, 'tel')}
  ${id ? `<label class="check"><input type="checkbox" id="p-active"${u.active ? ' checked' : ''}> Conta ativa</label>` : ''}<p class="muted">${id ? '' : (mailOn ? 'A pessoa receberá um e-mail com um link para criar a própria senha. ' : 'O envio de e-mail não está configurado; você receberá o link para enviar à pessoa. ')}A autorização para receber WhatsApp é dada pela própria pessoa, em Minha conta.</p><button class="pri">${id ? 'Salvar' : 'Cadastrar e enviar convite'}</button></form>
  ${id && u.active ? `<div class="box stack"><p class="muted">${u.invite === 'pendente' ? 'Esta pessoa ainda não criou a senha.' : 'Para criar uma nova senha de acesso, envie um novo link.'}</p><button type="button" data-a="reinvite" data-id="${id}">${u.invite ? 'Reenviar convite' : 'Enviar link de nova senha'}</button></div>` : ''}`, async act => {
    if (act !== 'ok') return;
    await run(async () => {
      const body = { name: val('p-name'), email: val('p-email'), role: val('p-role'), team: val('p-team'), phone: val('p-phone') };
      if (id) body.active = checked('p-active');
      const r = await api(id ? 'PATCH' : 'POST', '/api/users' + (id ? '/' + id : ''), body);
      await load(); closeModal();
      if (r.invite) inviteResult(r.invite, body.email); else toast('Cadastro salvo.');
    });
  }, 'small');
}
/** Mostra o resultado do envio. Se o e-mail não saiu, o link fica disponível para o administrador enviar à pessoa. */
function inviteResult(inv, mail) {
  if (inv.sent) return toast(`Convite enviado para ${mail}.`);
  O2.innerHTML = `<div class="modal small" role="dialog" aria-modal="true"><div class="row"><h2 class="sp">Convite criado</h2><button type="button" class="ghost" data-a="close2">Fechar</button></div><div class="stack">
  <p>${mailOn ? 'Não foi possível enviar o e-mail' + (inv.error ? ` (${esc(inv.error)})` : '') + '.' : 'O envio de e-mail ainda não está configurado.'} Envie este link à pessoa por WhatsApp ou outro meio. Ele vale por 7 dias e só pode ser usado uma vez.</p>
  <input id="inv-link" readonly value="${esc(inv.link)}"><button class="pri" type="button" data-a="copylink">Copiar link</button></div></div>`;
  O2.hidden = false;
}
async function configPage(view) {
  await run(async () => {
    const s = await api('GET', '/api/settings'); if (page().kind !== 'config') return;
    view.innerHTML = `<div class="page" style="max-width:640px"><form class="box stack" data-f="settings"><h3>Empresa e lembretes</h3>${input('s-company', 'Nome da empresa', s.company, 'text', 'required maxlength="80"')}
    <label class="check"><input type="checkbox" id="s-email"${s.emailOn ? ' checked' : ''}> Enviar os avisos de tarefas também por e-mail (nova tarefa, prazo alterado, comentários e lembretes)</label>
    <label class="check"><input type="checkbox" id="s-on"${s.remindersOn ? ' checked' : ''}> Enviar lembretes de prazo (2 dias antes, no dia e em caso de atraso)</label>
    <div class="fields">${input('s-hour', 'Enviar a partir de (hora, 0 a 23)', s.reminderHour, 'number', 'min="0" max="23"')}${input('s-repeat', 'Repetir atraso a cada (dias)', s.repeatDays, 'number', 'min="1" max="30"')}${input('s-max', 'Máximo de avisos de atraso (0 = sem limite)', s.maxOverdue, 'number', 'min="0" max="100"')}</div>
    ${field('Comentários por WhatsApp e e-mail', `<select id="s-com">${opts({ importantes: 'Somente menções e atualizações importantes', todos: 'Todos os comentários (custo maior)', nenhum: 'Nenhum' }, s.commentsWa)}</select>`)}<button class="pri">Salvar configurações</button></form>
    <div class="box stack"><h3>Importar da versão anterior</h3><p class="muted">Use o arquivo collab-backup.json. Cadastre antes as pessoas com os mesmos nomes para manter os responsáveis. A importação não envia notificações.</p>
    ${field('Equipe de destino', `<select id="i-team">${opts(TEAMS, 'administrativo')}</select>`)}${field('Arquivo', '<input type="file" id="i-file" accept=".json" data-c="import">')}<p id="i-result"></p></div>
    <div class="box"><h3>Cópia de segurança</h3><p class="muted">No servidor, execute <b>npm run backup</b> para copiar o banco de dados e os anexos. Agende essa cópia diariamente e guarde em outro local.</p></div></div>`;
  });
}
let installEvent = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; if (page().kind === 'conta') render(); });
window.addEventListener('appinstalled', () => { installEvent = null; toast('Collab instalado!'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
const installBox = () => {
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) return '<div class="box"><h3>Aplicativo</h3><p class="muted">✔ O Collab já está instalado neste aparelho.</p></div>';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  return `<div class="box stack"><h3>Instalar no celular</h3><p class="muted">Coloque o Collab na tela inicial para abrir como um aplicativo, com a logo, sem barra do navegador.</p>${installEvent ? '<button class="pri" data-a="install">Instalar aplicativo</button>'
    : ios ? '<p>No iPhone: toque em <b>Compartilhar</b> (o quadrado com a seta) e depois em <b>Adicionar à Tela de Início</b>.</p>'
    : '<p>No Android (Chrome): abra o menu <b>⋮</b> e toque em <b>Instalar aplicativo</b> ou <b>Adicionar à tela inicial</b>.</p>'}</div>`;
};
function accountPage(view) {
  const me = S.data.me;
  view.innerHTML = `<div class="page" style="max-width:560px"><form class="box stack" data-f="wa"><h3>Notificações por WhatsApp</h3>${input('w-phone', 'Número cadastrado pelo administrador', me.phone || 'não cadastrado', 'tel', 'readonly')}<p class="muted">Autorize somente se este número for seu. Para trocar o número, peça ao administrador.</p>
  <label class="check"><input type="checkbox" id="w-optin"${me.optin ? ' checked' : ''}> <span>${esc(S.data.consentText)}</span></label><p class="muted">${me.optin ? 'Autorização ativa.' : 'Você ainda não recebe mensagens pelo WhatsApp.'}</p><button class="pri">Salvar</button></form>
  <form class="box stack" data-f="pass"><h3>Trocar senha</h3>${input('w-cur', 'Senha atual', '', 'password', 'required')}${input('w-new', 'Nova senha', '', 'password', 'required minlength="8"')}<button>Alterar senha</button></form>${installBox()}</div>`;
}
const PAGES = { dashboard: dashPage, whatsapp: whatsappPage, arquivadas: archivedPage, pessoas: peoplePage, config: configPage, conta: accountPage };

/* ---------- eventos ---------- */
let lastPage = '';
window.addEventListener('hashchange', e => { const old = new URL(e.oldURL).hash; if (!/^#tarefa-/.test(old)) lastPage = old || '#inicio'; if (!/^#tarefa-/.test(location.hash) && openTask) { openTask = null; O.hidden = true; } route(); });
document.addEventListener('click', e => {
  if (e.target === O2) { O2.hidden = true; return; }
  if (e.target === O) return closeModal();
  const m = e.target.closest('#overlay [data-m]');
  if (m && m.tagName !== 'FORM') { if (m.tagName === 'BUTTON' && !(m.closest('form[data-m]') && m.type === 'submit')) modalHandler?.(m.dataset.m, m); return; }
  const el = e.target.closest('[data-a]'); if (!el || !S.data) return;
  const { a, id } = el.dataset;
  if (a === 'close') closeModal();
  else if (a === 'close2') { O2.hidden = true; O2.innerHTML = ''; }
  else if (a === 'open') { if (location.hash === '#tarefa-' + id) route(); else { if (!/^#tarefa-/.test(location.hash)) lastPage = location.hash || '#inicio'; history.pushState(null, '', '#tarefa-' + id); run(() => showTask(+id)); } }
  else if (a === 'menu') document.body.classList.toggle('menu');
  else if (a === 'filters') { UI.fopen = !UI.fopen; el.closest('.filters').classList.toggle('fopen', UI.fopen); el.setAttribute('aria-expanded', UI.fopen); }
  else if (a === 'view') { UI.view = id; render(); }
  else if (a === 'tile') { UI.f.status = UI.f.status === id ? '' : id; render(); }
  else if (a === 'month') { const d = UI.month; UI.month = +id ? new Date(d.getFullYear(), d.getMonth() + +id, 1) : new Date(); renderTasks(); }
  else if (a === 'pickboard') { UI.board[page().team] = +id; render(); }
  else if (a === 'newtask') newTask();
  else if (a === 'newboard') newBoard();
  else if (a === 'boardcfg') boardConfig(singleBoard().id);
  else if (a === 'notices') notices();
  else if (a === 'person') personForm(id ? +id : null);
  else if (a === 'dashuser') { dash.user = id; loadDash(); $('#view').scrollTop = 0; }
  else if (a === 'reinvite') run(async () => { const r = await api('POST', `/api/users/${id}/invite`); await load(); inviteResult(r.invite, user(+id)?.email || ''); });
  else if (a === 'copylink') { const i = $('#inv-link'); i.select(); navigator.clipboard?.writeText(i.value).then(() => toast('Link copiado.'), () => toast('Selecione o link e copie.')); }
  else if (a === 'retry') run(() => api('POST', `/api/outbox/${id}/retry`)).then(() => render());
  else if (a === 'install') { installEvent?.prompt(); installEvent = null; }
  else if (a === 'logout') run(() => api('POST', '/api/logout')).then(signedOut);
});
// O endereço #tarefa-N muda via pushState; voltar no navegador fecha a janela.
window.addEventListener('popstate', () => { if (!/^#tarefa-/.test(location.hash) && openTask) closeModal(); });

document.addEventListener('click', e => { if (e.target.closest('aside .nav') || e.target.closest('#scrim')) document.body.classList.remove('menu'); });
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) auth(g.dataset.go); });
document.addEventListener('submit', async e => {
  e.preventDefault(); const f = e.target;
  if (f.dataset.auth) return run(async () => {
    const kind = f.dataset.auth;
    if (kind === 'login') await api('POST', '/api/login', { email: val('a-email'), password: $('#a-pass').value });
    if (kind === 'setup') await api('POST', '/api/setup', { code: val('a-code'), company: val('a-company'), name: val('a-name'), email: val('a-email'), team: val('a-team'), password: $('#a-pass').value });
    if (kind === 'forgot') { await api('POST', '/api/forgot', { email: val('a-email') }); toast('Se o e-mail estiver cadastrado, o link já está a caminho. Verifique também o spam.'); return auth('login'); }
    if (kind === 'convite') {
      if ($('#a-pass').value !== $('#a-pass2').value) throw new Error('As senhas não são iguais.');
      await api('POST', '/api/invite/accept', { token: inviteToken, password: $('#a-pass').value });
      inviteToken = ''; history.replaceState(null, '', '/');
    }
    if (kind === 'password') await api('POST', '/api/password', { current: $('#a-current').value, password: $('#a-pass').value });
    await boot();
  });
  if (f.dataset.m) return modalHandler?.(f.dataset.m, f);
  const k = f.dataset.f;
  if (k === 'quick') {
    const field = f.querySelector('input'), title = field.value.trim(); if (!title || field.disabled) return;
    const p = page(), key = f.dataset.id;
    let b = singleBoard(), colId = key;
    if (key.startsWith('cat-')) {
      const cat = key.slice(4), team = p.team || UI.f.team || (p.kind === 'pessoa' ? user(p.who).team : S.data.me.team);
      b = S.data.boards.find(x => (team === 'todas' || x.team === team) && x.columns.some(c => c.category === cat)); colId = b?.columns.find(c => c.category === cat).id;
    }
    if (!b) return toast('Crie um quadro com essa etapa para a equipe.');
    const assignees = p.kind === 'pessoa' ? [p.who] : p.kind === 'meu' ? [S.data.me.id] : [];
    field.disabled = true;
    await run(async () => { await api('POST', '/api/tasks', { boardId: b.id, colId, title, assignees }); document.activeElement?.blur(); await load(); document.getElementById('add-' + key)?.focus(); });
    field.disabled = false;
  }
  if (k === 'wa') run(async () => { await api('POST', '/api/me/whatsapp', { optin: checked('w-optin') }); document.activeElement?.blur(); await load(); toast('Preferências salvas.'); });
  if (k === 'pass') run(async () => { await api('POST', '/api/password', { current: $('#w-cur').value, password: $('#w-new').value }); f.reset(); listen(); toast('Senha alterada.'); });
  if (k === 'settings') run(async () => { await api('PUT', '/api/settings', { company: val('s-company'), remindersOn: checked('s-on'), emailOn: checked('s-email'), reminderHour: Number(val('s-hour')), repeatDays: Number(val('s-repeat')), maxOverdue: Number(val('s-max')), commentsWa: val('s-com') }); document.activeElement?.blur(); await load(); toast('Configurações salvas.'); });
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.closest('#overlay')) return modalHandler?.('change', el);
  const k = el.dataset.c; if (!k) return;
  if (k.startsWith('f-')) { UI.f[k.slice(2)] = el.value; el.blur(); render(); }
  else if (k === 'board') { UI.board[page().team] = +el.value || null; el.blur(); render(); }
  else if (k === 'person') { el.blur(); location.hash = el.value ? 'pessoa-' + el.value : 'inicio'; }
  else if (k.startsWith('l-')) { const ok = await run(() => api('PATCH', `/api/tasks/${el.dataset.id}`, { [k.slice(2)]: el.value })); el.blur(); await refresh(); if (!ok) render(); }
  else if (k.startsWith('d-')) { dash[k.slice(2)] = el.value; if (k === 'd-team') dash.board = ''; if (k === 'd-period') [dash.from, dash.to] = ['', '']; el.blur(); drawDash($('#view')); loadDash(); }
  else if (k === 'import' && el.files[0]) run(async () => {
    let data; try { data = JSON.parse(await el.files[0].text()); } catch { throw new Error('Arquivo inválido.'); }
    const r = await api('POST', '/api/import', { team: val('i-team'), data });
    $('#i-result').textContent = `${r.boards} quadros e ${r.tasks} tarefas importados.${r.skipped ? ` ${r.skipped} já importados ou inválidos.` : ''}${r.unmatched.length ? ' Sem conta correspondente: ' + r.unmatched.join(', ') + '.' : ''}`;
    el.blur(); S.data = await api('GET', '/api/state');
  });
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'q') { UI.f.q = el.value; renderTasks(); }
  if (el.dataset.d && openTask) {
    const d = drafts.get(openTask.id); d[el.dataset.d] = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.d === 'body') {
      const term = /@([^\s@]*)$/.exec(el.value.slice(0, el.selectionStart))?.[1];
      $('#suggest').innerHTML = term === undefined ? '' : S.data.users.filter(u => u.active && u.id !== S.data.me.id && u.name.toLowerCase().includes(term.toLowerCase())).slice(0, 6).map(u => `<button type="button" data-m="mention" data-id="${u.id}">@${esc(u.name)}</button>`).join('');
    }
  }
});
// Sugestões de menção
O.addEventListener('click', e => { const b = e.target.closest('[data-m="mention"]'); if (b) insertMention(+b.dataset.id); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!O2.hidden) { O2.hidden = true; return; } if (!O.hidden) { document.activeElement?.blur(); closeModal(); } }
  if (e.key === 'Enter' && e.target.matches('article.card')) e.target.click();
});

/* ---------- arrastar ---------- */
let drag = null;
document.addEventListener('dragstart', e => {
  const c = e.target.closest?.('[data-card]'), k = e.target.closest?.('[data-colh]');
  if (!c && !k) return;
  drag = c ? { card: +c.dataset.card } : { col: k.dataset.colh }; dragging = true;
  e.dataTransfer.setData('text/plain', 'collab'); e.dataTransfer.effectAllowed = 'move';
});
const zone = e => drag ? e.target.closest?.(drag.card ? '[data-col],[data-cat],[data-day]' : '[data-col]') : e.dataTransfer?.types.includes('Files') ? e.target.closest?.('#drop') : null;
const clearOver = () => document.querySelectorAll('.over').forEach(x => x.classList.remove('over'));
document.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); const z = zone(e); if (z) { e.preventDefault(); clearOver(); z.classList.add('over'); } });
document.addEventListener('drop', async e => {
  const z = zone(e); clearOver();
  if (e.dataTransfer.types.includes('Files')) {
    e.preventDefault(); if (!z || !openTask) return;
    const id = openTask.id; await uploadFiles(id, [...e.dataTransfer.files]); await showTask(id, true); return refresh();
  }
  if (!z) return; e.preventDefault();
  const d = drag; drag = null; dragging = false;
  if (d.col) {
    const b = singleBoard(), cols = [...b.columns], i = cols.findIndex(c => c.id === d.col), j = cols.findIndex(c => c.id === z.dataset.col);
    if (i >= 0 && j >= 0 && i !== j) { cols.splice(j, 0, ...cols.splice(i, 1)); await run(() => api('PATCH', `/api/boards/${b.id}`, { columns: cols })); }
  } else {
    const t = S.data.tasks.find(x => x.id === d.card); if (!t) return;
    let body = null;
    if (z.dataset.day) { if (manager()) body = { due: z.dataset.day, ...(t.start > z.dataset.day ? { start: z.dataset.day } : {}) }; }
    else if (z.dataset.cat) { if (t.category !== z.dataset.cat) { const c = board(t.boardId).columns.find(c => c.category === z.dataset.cat); if (c) body = { colId: c.id }; else toast('O quadro desta tarefa não tem essa etapa.'); } }
    else body = { colId: z.dataset.col, beforeId: Number(e.target.closest('article[data-card]')?.dataset.card) || null };
    if (body) await run(() => api('PATCH', `/api/tasks/${t.id}`, body));
  }
  await load();
});
document.addEventListener('dragend', () => { drag = null; dragging = false; clearOver(); });
boot();
