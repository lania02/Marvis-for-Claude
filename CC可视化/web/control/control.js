// Local session tracker. Project metadata persists on the server; filters stay in this page.
const $ = (selector) => document.querySelector(selector);
const PROVIDERS = { codex: { label: 'Codex', badge: 'X' }, claude: { label: 'Claude Code', badge: 'C' }, dsh: { label: 'DSH', badge: 'D' }, gemini: { label: 'Gemini', badge: 'G' } };
const ATTENTION = { approval: '等待审批', question: '等待回答', error: '出错', quota: '额度提醒', stalled: '可能卡住' };
const state = { snap: null, selected: null, project: 'all', query: '', provider: 'all', time: '7d', status: 'all', subagents: false, view: 'list', connected: false, editingProject: null, projectSession: null, labelingSession: null };
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function titleOf(s) { return s.displayTitle || s.title || s.nativeId || '未命名会话'; }
function pathOf(s) { return s.workspace?.path || ''; }
function missingPathLabel(s) { return s.workspace?.pathStatus === 'incomplete' ? '当前路径未确认' : '记录未提供路径'; }
function folderOf(s) { return !pathOf(s) && s.workspace?.pathStatus === 'incomplete' ? missingPathLabel(s) : s.workspace?.name || pathOf(s).split(/[\\/]/).filter(Boolean).pop() || '路径未记录'; }
function activityAt(s) { return s.provenance?.lastEventAt || s.updatedAt || s.createdAt; }
function timeOf(s) { return Date.parse(activityAt(s)) || 0; }
function fmtAgo(iso) {
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (!Number.isFinite(seconds)) return '时间未知';
  if (seconds < 10) return '刚刚';
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  return `${Math.floor(seconds / 86400)} 天前`;
}
function fmtDate(iso) { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleString('zh-CN', { hour12: false }) : '未知'; }
function fmtNum(n) { return Number.isFinite(n) ? new Intl.NumberFormat('zh-CN').format(n) : '—'; }
function fmtMs(n) { return !Number.isFinite(n) ? '—' : n >= 60000 ? `${(n / 60000).toFixed(1)}m` : `${(n / 1000).toFixed(1)}s`; }
function sessionStatus(s) {
  if (s.attention) return { key: 'attention', cls: ['error', 'approval'].includes(s.attention.kind) ? 'error' : 'waiting', label: ATTENTION[s.attention.kind] || '需要处理' };
  if (s.provenance?.stale) return { key: 'stale', cls: 'muted', label: '状态未更新' };
  if (s.phase === 'done') return { key: 'done', cls: 'done', label: '本轮已结束' };
  if (s.presence === 'offline') return { key: 'offline', cls: 'muted', label: '会话已离线' };
  if (s.presence === 'unknown') return { key: 'unknown', cls: 'muted', label: s.phase === 'acting' ? '记录：执行中' : s.phase === 'thinking' ? '记录：思考中' : '最近有记录' };
  if (s.phase === 'error') return { key: 'error', cls: 'error', label: '最近报错' };
  if (s.phase === 'acting') return { key: 'active', cls: 'active', label: '最近在执行' };
  if (s.phase === 'thinking') return { key: 'active', cls: 'active', label: '最近在思考' };
  return { key: 'idle', cls: 'muted', label: '等待下一轮' };
}
function recentSessions(snap, { ignoreProject = false, ignoreSearch = false } = {}) {
  const cutoff = state.time === '24h' ? Date.now() - 86400000 : state.time === '7d' ? Date.now() - 7 * 86400000 : -Infinity;
  return (snap?.sessions || []).filter(s => {
    if (!['codex', 'claude', 'dsh'].includes(s.provider)) return false;
    if (!state.subagents && s.subagent) return false;
    if (timeOf(s) < cutoff) return false;
    if (state.provider !== 'all' && s.provider !== state.provider) return false;
    if (!ignoreProject && state.project !== 'all' && (state.project === 'unassigned' ? !!s.projectId : s.projectId !== state.project)) return false;
    if (state.status === 'attention' && !s.attention) return false;
    if (state.status === 'active' && sessionStatus(s).key !== 'active') return false;
    if (!ignoreSearch && state.query) {
      const text = [titleOf(s), s.title, s.nativeId, pathOf(s), folderOf(s), s.projectName, PROVIDERS[s.provider]?.label, s.model].join(' ').toLocaleLowerCase();
      if (!text.includes(state.query.toLocaleLowerCase())) return false;
    }
    return true;
  }).sort((a, b) => timeOf(b) - timeOf(a) || a.key.localeCompare(b.key));
}
function reconcileSelection(list) {
  if (state.selected && !list.some(s => s.key === state.selected)) {
    state.selected = null;
    return true;
  }
  return false;
}
function renderProjects(snap) {
  const projects = snap.projects || [];
  if (!['all', 'unassigned'].includes(state.project) && !projects.some(p => p.id === state.project)) state.project = 'all';
  const eligible = recentSessions(snap, { ignoreProject: true, ignoreSearch: true });
  const nav = (id, title, count, icon) => `<button class="project-link ${state.project === id ? 'selected' : ''}" data-action="project" data-id="${esc(id)}" aria-current="${state.project === id ? 'page' : 'false'}"><span class="project-icon">${icon}</span><span class="project-name">${esc(title)}</span><span class="project-count">${count}</span></button>`;
  $('#project-list').innerHTML = nav('all', '全部会话', eligible.length, '▦') + nav('unassigned', '未归类', eligible.filter(s => !s.projectId).length, '◌') + (projects.length ? '<div class="nav-divider"></div>' : '') + projects.map(p => nav(p.id, p.name, eligible.filter(s => s.projectId === p.id).length, '▱')).join('');
  const selected = projects.find(p => p.id === state.project);
  $('#view-title').textContent = selected?.name || (state.project === 'unassigned' ? '未归类的会话' : state.view === 'relations' ? '会话关系' : '最近的会话');
  $('#view-description').textContent = selected ? `${selected.paths?.length || 0} 个关联文件夹 · 查看这个项目下不同平台的任务` : state.view === 'relations' ? '从大项目到工作目录，看清不同平台的任务如何归属。' : state.project === 'unassigned' ? '选择一个会话，将它归入你的大项目。' : '任务在哪个窗口、哪个文件夹，从这里找到。';
  $('#edit-project').hidden = !selected;
}
function renderAdapters(snap) {
  const names = { available: '可读取', connected: '已连接', running: '已发现', empty: '暂无记录', not_found: '未找到', unknown: '待探测', error: '连接异常', degraded: '部分可用' };
  const adapters = (snap.adapters || []).filter(a => a.id !== 'gemini');
  $('#source-count').textContent = `${adapters.length} 个平台`;
  $('#adapters').innerHTML = adapters.map(a => `<div class="adapter"><div class="adapter-title"><i class="source-dot ${esc(a.status)}"></i><strong>${esc(PROVIDERS[a.id]?.label || a.id)}</strong><span>${esc(names[a.status] || a.status)}</span></div><p>${esc(a.detail || '等待事件')}</p></div>`).join('');
}
function renderSessions(list) {
  $('#result-count').textContent = `${list.length} 个会话`;
  if (!list.length) {
    const hasAny = (state.snap?.sessions || []).some(s => s.provider !== 'gemini');
    $('#sessions').innerHTML = `<div class="empty-state"><span class="empty-symbol">${hasAny ? '⌕' : '◈'}</span><h2>${hasAny ? '没有匹配的会话' : '还没有读到会话'}</h2><p>${hasAny ? '试试更换时间范围、平台或搜索词。项目归类不会移动原来的会话。' : '工作台会读取最近的本机会话记录。查看左侧数据来源，确认相应应用的记录或 hook 已接入。'}</p>${hasAny ? '<button class="btn" data-action="reset-filters">清除筛选</button>' : ''}</div>`;
    return;
  }
  $('#sessions').innerHTML = list.map(s => {
    const p = PROVIDERS[s.provider], status = sessionStatus(s), fullPath = pathOf(s);
    const action = s.activity?.summary || s.activity?.target || s.lastUserMessage || s.detail || '';
    return `<article class="session-row ${state.selected === s.key ? 'selected' : ''}" data-action="select" data-key="${esc(s.key)}">
      <span class="provider-badge ${s.provider}" title="${p.label}" aria-label="${p.label}">${p.badge}</span>
      <div class="session-body"><div class="session-title-line"><button class="session-title" data-action="select" data-key="${esc(s.key)}" title="${esc(titleOf(s))}">${esc(titleOf(s))}</button>${s.subagent ? '<span class="subagent-tag">子 agent</span>' : ''}</div>
        <div class="session-meta"><span class="provider-name">${p.label}</span><span class="separator">/</span><span class="folder-name" title="${esc(fullPath)}">${esc(folderOf(s))}</span>${s.projectName ? `<span class="project-tag">${esc(s.projectName)}</span>` : '<span class="unassigned-tag">未归类</span>'}</div>
        <div class="path-line"><code title="${esc(fullPath)}">${esc(fullPath || missingPathLabel(s))}</code>${fullPath ? `<button class="copy-btn" data-action="copy-path" data-key="${esc(s.key)}" aria-label="复制 ${esc(folderOf(s))} 的完整路径" title="复制完整路径">⧉</button>` : ''}</div>
        ${action ? `<div class="session-preview">${s.activity?.tool ? `<span>${esc(s.activity.tool)}</span>` : ''}${esc(action)}</div>` : ''}
      </div><div class="session-end"><span class="status ${status.cls}"><i></i>${status.label}</span><time title="${esc(fmtDate(activityAt(s)))}" data-ago="${esc(activityAt(s))}">${esc(fmtAgo(activityAt(s)))}</time><span class="session-short-id" title="${esc(s.nativeId)}">${esc(String(s.nativeId || '').slice(0, 8))}</span></div>
    </article>`;
  }).join('');
}
function renderInbox(list) {
  const attention = list.filter(s => s.attention);
  $('#attention-section').hidden = !attention.length; $('#attention-count').textContent = attention.length;
  $('#inbox').innerHTML = attention.slice(0, 5).map(s => {
    const a = s.attention;
    return `<article class="alert"><div><button class="alert-title" data-action="select" data-key="${esc(s.key)}">${esc(titleOf(s))}</button><p><span>${esc(ATTENTION[a.kind] || a.kind)}</span> · ${esc(a.summary || '')}${a.inferred ? '（推断）' : ''}</p>${a.kind === 'approval' && !a.resolvable ? '<small>请在原应用中处理</small>' : ''}</div><div class="alert-actions">${a.kind === 'approval' && a.resolvable && a.id ? `<button class="btn compact" data-action="deny" data-id="${esc(a.id)}">拒绝</button><button class="btn primary compact" data-action="approve" data-id="${esc(a.id)}">允许一次</button>` : ''}<button class="btn compact" data-action="dismiss" data-key="${esc(s.key)}">忽略</button></div></article>`;
  }).join('') + (attention.length > 5 ? `<div class="more-attention">另有 ${attention.length - 5} 个提醒，可用「需要我」筛选查看。</div>` : '');
}
function renderDrawer(snap) {
  const s = (snap.sessions || []).find(s => s.key === state.selected);
  if (!s) { $('#drawer-content').innerHTML = '<div class="drawer-empty"><span>↖</span><p>选择一个会话<br />查看完整路径与项目归属</p></div>'; return; }
  // Do not replace a focused select during SSE updates.
  if (document.activeElement?.id === 'session-project') return;
  const status = sessionStatus(s), p = PROVIDERS[s.provider] || { label: s.provider, badge: '?' };
  const sources = { log: '本地会话记录', hook: '实时 hook', 'event-bus': '应用事件', presence: '进程探测', history: '本地会话记录', metadata: '本地会话信息' };
  const source = sources[s.provenance?.source] || s.provenance?.source || '未知来源';
  const conf = s.provenance?.confidence === 'inferred' ? '推断状态' : s.provenance?.confidence === 'exact' ? '记录中的状态' : '状态待确认';
  $('#drawer-content').innerHTML = `<div class="detail-identity"><div class="provider-label"><span class="provider-badge ${esc(s.provider)}">${esc(p.badge)}</span>${esc(p.label)}<span class="status ${status.cls}"><i></i>${status.label}</span></div><h2>${esc(titleOf(s))}</h2><button class="text-btn" data-action="rename-session" data-key="${esc(s.key)}">命名会话 ↗</button></div>
    <section class="detail-section"><h3>所在文件夹</h3><strong class="detail-folder">${esc(folderOf(s))}</strong><div class="detail-path"><code>${esc(pathOf(s) || missingPathLabel(s))}</code></div>${pathOf(s) ? `<button class="btn compact" data-action="copy-path" data-key="${esc(s.key)}">⧉ 复制完整路径</button>` : ''}</section>
    <section class="detail-section"><label for="session-project" class="detail-label">归属项目</label><select id="session-project" data-key="${esc(s.key)}"><option value="auto" ${s.projectSource !== 'manual' ? 'selected' : ''}>按文件夹自动归组</option><option value="" ${s.projectSource === 'manual' && !s.projectId ? 'selected' : ''}>不归入项目</option>${(snap.projects || []).map(project => `<option value="${esc(project.id)}" ${s.projectSource === 'manual' && s.projectId === project.id ? 'selected' : ''}>${esc(project.name)}</option>`).join('')}</select><p class="detail-hint">${s.projectSource === 'path' ? `根据文件夹归入「${esc(s.projectName)}」` : s.projectSource === 'manual' ? '此会话已单独指定归属' : '将不同平台的会话放在同一个项目里'}</p><button class="text-btn" data-action="new-project" data-key="${esc(s.key)}">＋ 新建项目并归入</button></section>
    <section class="detail-section"><h3>最近活动</h3><div class="activity"><span class="activity-tool">${esc(s.activity?.tool || status.label)}</span><p>${esc(s.activity?.summary || s.activity?.target || s.lastMessage || s.lastUserMessage || '暂无活动摘要')}</p><time>${esc(fmtDate(activityAt(s)))}</time></div>${s.progress?.total ? `<p class="detail-hint">任务进度 ${Number(s.progress.completed) || 0} / ${Number(s.progress.total) || 0}</p>` : ''}</section>
    <section class="detail-section"><h3>会话信息</h3><dl class="detail-kv"><dt>会话 ID</dt><dd class="mono">${esc(s.nativeId)}</dd><dt>模型</dt><dd>${esc(s.model || '记录未提供')}</dd><dt>工具 / 轮次</dt><dd>${fmtNum(s.metrics?.toolCalls || 0)} / ${fmtNum(s.metrics?.turns || 0)}</dd><dt>来源</dt><dd>${esc(source)} · ${esc(conf)}</dd></dl><p class="detail-hint">这里显示最后观测到的活动，不代表进程此刻一定在线。</p><button class="text-btn" data-action="copy-id" data-key="${esc(s.key)}">复制会话 ID</button></section>
    ${(s.tools || []).length ? `<details class="detail-section tool-details"><summary>最近工具（${s.tools.length}）</summary>${s.tools.slice(-8).reverse().map(t => `<div class="tool-row"><span>${esc(t.name)}</span><small>${esc(t.status === 'running' ? '执行记录' : t.status)} · ${fmtMs(t.durationMs)}</small><code>${esc(t.target || t.input || '')}</code></div>`).join('')}</details>` : ''}
    ${s.provider === 'claude' ? '<a class="btn detail-office" href="/">在像素办公室查看 ↗</a>' : ''}`;
}
function renderFeed(snap, list) {
  const keys = new Set(list.map(s => s.key));
  const recent = (snap.recent || []).filter(r => keys.has(r.key)).slice(0, 12);
  $('#event-count').textContent = `${recent.length} 条`;
  $('#feed').innerHTML = recent.map(r => `<div class="feed-row"><time data-ago="${esc(r.at)}">${esc(fmtAgo(r.at))}</time><span>${esc(PROVIDERS[r.provider]?.label || r.provider)}</span><p>${esc(r.text)}</p></div>`).join('') || '<p class="detail-hint">当前筛选范围内没有新事件。</p>';
}
function renderFooter(snap) {
  $('#footer-sync').textContent = state.connected ? `实时连接 · 最近同步 ${fmtAgo(snap.updatedAt)}` : '连接中断，正在重试 · 当前显示已获取的记录';
  $('#footer-storage').textContent = snap.storage?.writeError ? '本机保存异常，请检查数据目录' : `${(snap.sessions || []).filter(s => s.provider !== 'gemini').length} 个已收录会话`;
}
function renderRelations(list) {
  if (state.view !== 'relations') return;
  SessionRelationView.render({ sessions: list, projects: state.snap.projects || [], allSessions: state.snap.sessions || [], selected: state.selected, statusOf: sessionStatus, ago: fmtAgo, filterKey: JSON.stringify([state.project, state.query, state.provider, state.time, state.status, state.subagents]) });
}
function setView(view, updateUrl = true) {
  state.view = view === 'relations' ? 'relations' : 'list';
  document.body.classList.toggle('relations-mode', state.view === 'relations');
  document.body.classList.remove('detail-open'); $('#drawer-backdrop').hidden = true;
  $('#list-section').hidden = state.view !== 'list'; $('#relation-section').hidden = state.view !== 'relations';
  document.querySelectorAll('[data-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === state.view)));
  if (updateUrl) {
    const url = new URL(location.href);
    if (state.view === 'relations') url.searchParams.set('view', 'relations'); else url.searchParams.delete('view');
    history.replaceState(history.state, '', url);
  }
  renderAll();
}
function renderAll() {
  if (!state.snap) return;
  const organizerError = state.snap.organizer?.error;
  $('#organizer-error').hidden = !organizerError;
  $('#organizer-error').textContent = organizerError ? `项目归类记录读取异常：${organizerError.message || organizerError}。现有会话仍可查看，请先处理保存错误。` : '';
  renderProjects(state.snap); const list = recentSessions(state.snap);
  if (reconcileSelection(list)) { document.body.classList.remove('detail-open'); $('#drawer-backdrop').hidden = true; }
  renderSessions(list); renderRelations(list); renderInbox(list); renderDrawer(state.snap); renderFeed(state.snap, list); renderAdapters(state.snap); renderFooter(state.snap);
}
function toast(message, error = false) {
  const el = $('#toast'); el.textContent = message; el.classList.toggle('error', error); el.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), error ? 6000 : 2800);
}
async function requestJson(url, options = {}) {
  const res = await fetch(url, options); let data;
  try { data = await res.json(); } catch { throw new Error(`服务器返回了无效响应（${res.status}）`); }
  if (!res.ok || data?.ok === false || data?.error) {
    const errors = { unknown_approval: '这条审批已失效，请在原应用中确认当前请求', forbidden_origin: '请求来源未获允许', unknown_project: '这个项目已不存在，请刷新后重试', unknown_session: '找不到这个会话，请刷新后重试' };
    throw new Error(errors[data?.error] || data?.message || data?.error || `操作失败（${res.status}）`);
  }
  return data;
}
function postJson(url, body) { return requestJson(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
async function loadOnce(showToast = false) {
  try { state.snap = await requestJson('/api/mission/state'); renderAll(); if (showToast) toast('会话已刷新'); }
  catch (error) { if (showToast || !state.snap) toast(`读取失败：${error.message}`, true); }
}
function setConnection(connected) {
  state.connected = connected; $('#connection').dataset.on = String(connected); $('#connection span').textContent = connected ? '实时连接' : '重连中';
  if (state.snap) renderFooter(state.snap);
}
function connect() {
  if (typeof EventSource === 'undefined') { void loadOnce(); setInterval(() => void loadOnce(), 5000); return; }
  const es = new EventSource('/mission/events'); es.onopen = () => setConnection(true);
  es.onmessage = event => { try { const msg = JSON.parse(event.data); if (['hello', 'update'].includes(msg.kind)) { state.snap = msg; setConnection(true); renderAll(); } } catch {} };
  es.onerror = () => { setConnection(false); es.close(); setTimeout(connect, 4000); };
}
async function copyText(text) {
  if (!text) throw new Error('这条记录没有可复制的内容');
  if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return; }
  const input = document.createElement('textarea'); input.value = text; input.style.position = 'fixed'; input.style.opacity = '0'; document.body.appendChild(input); input.select();
  const ok = document.execCommand('copy'); input.remove(); if (!ok) throw new Error('无法访问剪贴板，请在详情中手动选择路径');
}
function openProjectDialog(projectId = null, sessionKey = null) {
  const project = (state.snap?.projects || []).find(p => p.id === projectId), session = (state.snap?.sessions || []).find(s => s.key === sessionKey);
  state.editingProject = project?.id || null; state.projectSession = session?.key || null;
  $('#project-dialog-title').textContent = project ? '编辑项目' : '新建项目'; $('#project-save').textContent = project ? '保存项目' : '创建项目';
  $('#project-name').value = project?.name || ''; $('#project-paths').value = project ? (project.paths || []).join('\n') : session ? pathOf(session) : '';
  $('#project-error').hidden = true; $('#project-dialog').showModal(); $('#project-name').focus();
}
function openLabelDialog(key) {
  const s = (state.snap?.sessions || []).find(s => s.key === key); if (!s) return;
  state.labelingSession = key; $('#session-title').value = titleOf(s); $('#label-error').hidden = true; $('#label-dialog').showModal(); $('#session-title').focus(); $('#session-title').select();
}
function resetFilters() {
  state.project = 'all'; state.query = ''; state.provider = 'all'; state.time = 'all'; state.status = 'all'; state.subagents = false;
  $('#search').value = ''; $('#provider-filter').value = 'all'; $('#time-filter').value = 'all'; $('#show-subagents').checked = false; updateStatusButtons(); renderAll();
}
function updateStatusButtons() { document.querySelectorAll('[data-status]').forEach(b => { b.classList.toggle('active', b.dataset.status === state.status); b.setAttribute('aria-pressed', String(b.dataset.status === state.status)); }); }

// UI wiring begins here. Pure projection helpers above can be exercised without a browser.
document.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]'); if (!target) return; const action = target.dataset.action;
  if (action === 'view') { setView(target.dataset.view); return; }
  if (action === 'tree-toggle') { SessionRelationView.toggle(target.dataset.id); return; }
  if (action === 'tree-expand') { SessionRelationView.expand(); return; }
  if (action === 'tree-collapse') { SessionRelationView.collapse(); return; }
  if (action === 'tree-zoom-in' || action === 'tree-zoom-out') { SessionRelationView.zoom(action === 'tree-zoom-in' ? .1 : -.1); return; }
  if (action === 'tree-fit') { SessionRelationView.fit(); return; }
  if (action === 'select') { state.selected = target.dataset.key; document.body.classList.add('detail-open'); $('#drawer-backdrop').hidden = false; renderAll(); return; }
  if (action === 'close-drawer') { document.body.classList.remove('detail-open'); $('#drawer-backdrop').hidden = true; return; }
  if (action === 'project') { state.project = target.dataset.id; renderAll(); return; }
  if (action === 'new-project') { openProjectDialog(null, target.dataset.key); return; }
  if (action === 'edit-project') { openProjectDialog(state.project); return; }
  if (action === 'rename-session') { openLabelDialog(target.dataset.key); return; }
  if (action === 'close-dialog') { target.closest('dialog')?.close(); return; }
  if (action === 'reset-filters') { resetFilters(); return; }
  target.disabled = true;
  try {
    const s = (state.snap?.sessions || []).find(s => s.key === target.dataset.key);
    if (action === 'copy-path' || action === 'copy-id') { await copyText(action === 'copy-path' ? pathOf(s || {}) : s?.nativeId); toast(action === 'copy-path' ? '完整路径已复制' : '会话 ID 已复制'); }
    if (action === 'dismiss') { await postJson('/api/mission/dismiss', { key: target.dataset.key }); toast('已忽略提醒'); await loadOnce(); }
    if (action === 'approve' || action === 'deny') { await postJson('/api/approval/decide', { id: target.dataset.id, behavior: action === 'approve' ? 'allow' : 'deny', always: false }); toast(action === 'approve' ? '已允许一次' : '已拒绝'); await loadOnce(); }
  } catch (error) { toast(error.message || '操作失败，请重试', true); } finally { target.disabled = false; }
});
document.addEventListener('change', async event => {
  if (event.target.id !== 'session-project') return; const target = event.target; target.disabled = true;
  try { await postJson('/api/mission/assign', { key: target.dataset.key, projectId: target.value || null }); target.blur(); await loadOnce(); toast('项目归属已保存'); }
  catch (error) { target.blur(); renderDrawer(state.snap); toast(error.message, true); } finally { target.disabled = false; }
});
$('#project-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = $('#project-save'); button.disabled = true; $('#project-error').hidden = true;
  try {
    const body = { name: $('#project-name').value.trim(), paths: $('#project-paths').value.split(/\r?\n/).map(p => p.trim()).filter(Boolean) };
    if (state.editingProject) body.id = state.editingProject;
    const response = await postJson(state.editingProject ? '/api/mission/projects/update' : '/api/mission/projects', body);
    // If assignment fails after creation, retry updates the saved project instead of creating a duplicate.
    if (response.project?.id) { state.editingProject = response.project.id; $('#project-save').textContent = '保存项目'; $('#project-dialog-title').textContent = '编辑项目'; }
    if (state.projectSession && response.project?.id) await postJson('/api/mission/assign', { key: state.projectSession, projectId: response.project.id });
    state.project = response.project?.id || state.editingProject || state.project; $('#project-dialog').close(); await loadOnce(); toast('项目已保存');
  } catch (error) { $('#project-error').textContent = error.message; $('#project-error').hidden = false; } finally { button.disabled = false; }
});
$('#label-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.currentTarget.querySelector('[type="submit"]'); button.disabled = true; $('#label-error').hidden = true;
  try { await postJson('/api/mission/session-label', { key: state.labelingSession, title: $('#session-title').value.trim() }); $('#label-dialog').close(); await loadOnce(); toast('会话名称已保存'); }
  catch (error) { $('#label-error').textContent = error.message; $('#label-error').hidden = false; } finally { button.disabled = false; }
});
$('#search').addEventListener('input', event => { state.query = event.target.value.trim(); renderAll(); });
$('#provider-filter').addEventListener('change', event => { state.provider = event.target.value; renderAll(); });
$('#time-filter').addEventListener('change', event => { state.time = event.target.value; renderAll(); });
$('#show-subagents').addEventListener('change', event => { state.subagents = event.target.checked; renderAll(); });
$('#status-filters').addEventListener('click', event => { const button = event.target.closest('[data-status]'); if (!button) return; state.status = button.dataset.status; updateStatusButtons(); renderAll(); });
$('#btn-refresh').addEventListener('click', () => void loadOnce(true));
document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) && !document.querySelector('dialog[open]')) { event.preventDefault(); $('#search').focus(); }
  if (event.key === 'Escape' && !document.querySelector('dialog[open]')) { document.body.classList.remove('detail-open'); $('#drawer-backdrop').hidden = true; }
});
setInterval(() => { document.querySelectorAll('[data-ago]').forEach(el => { el.textContent = fmtAgo(el.dataset.ago); }); if (state.snap) renderFooter(state.snap); }, 5000);
SessionRelationView.bindPan();
setView(new URL(location.href).searchParams.get('view'), false);
void loadOnce(); connect();
