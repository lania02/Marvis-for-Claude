// Render only recorded relationships. Graph state stays local to this page.
(() => {
  const collapsed = new Set();
  let scale = 1, model = null, lastOptions = null, signature = '', graphWidth = 0, graphHeight = 0, filterKey = null;
  const widths = { project: 206, folder: 228, session: 252 };
  const nodeHeight = 94, rowGap = 18, columnGap = 298, padding = 28;
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function layout(roots) {
    const nodes = [], edges = [];
    let nextY = 48;
    function visit(node, depth, y) {
      const placed = { node, x: padding + depth * columnGap, y, width: widths[node.kind], height: nodeHeight, depth };
      nodes.push(placed);
      let bottom = y + nodeHeight;
      if (!collapsed.has(node.id)) {
        for (const child of node.children) {
          const childY = bottom === y + nodeHeight && !edges.some(e => e.from === placed) ? y : bottom + rowGap;
          const result = visit(child, depth + 1, childY);
          edges.push({ from: placed, to: result.placed });
          bottom = result.bottom;
        }
      }
      return { placed, bottom };
    }
    for (const root of roots) nextY = visit(root, 0, nextY).bottom + 42;
    return { nodes, edges, width: Math.max(680, ...nodes.map(p => p.x + p.width + padding)), height: Math.max(230, nextY - 14) };
  }

  function eachNode(roots, fn) { for (const n of roots) { fn(n); eachNode(n.children, fn); } }
  function applyScale(next, center = true) {
    const viewport = $('relation-viewport');
    const cx = (viewport.scrollLeft + viewport.clientWidth / 2) / scale;
    const cy = (viewport.scrollTop + viewport.clientHeight / 2) / scale;
    scale = Math.max(.35, Math.min(1.5, next));
    $('relation-canvas').style.transform = `scale(${scale})`;
    $('relation-space').style.width = `${graphWidth * scale}px`;
    $('relation-space').style.height = `${graphHeight * scale}px`;
    $('tree-zoom').textContent = `${Math.round(scale * 100)}%`;
    if (center) { viewport.scrollLeft = cx * scale - viewport.clientWidth / 2; viewport.scrollTop = cy * scale - viewport.clientHeight / 2; }
  }

  function render(options) {
    lastOptions = options;
    if (options.filterKey !== filterKey) { collapsed.clear(); filterKey = options.filterKey; }
    const { sessions, projects, allSessions, selected, statusOf, ago } = options;
    model = globalThis.SessionRelations.buildTree({ sessions, projects, allSessions });
    const byKey = new Map(sessions.map(s => [s.key, s]));
    const activeNodes = new Set();
    function mark(node) {
      const self = node.sessionKey === selected;
      const child = node.children.map(mark).some(Boolean);
      if (self || child) activeNodes.add(node.id);
      return self || child;
    }
    model.roots.forEach(mark);
    const geometry = layout(model.roots);
    graphWidth = geometry.width; graphHeight = geometry.height;
    const { stats } = model;
    $('relation-stats').textContent = `${stats.projects} 组 · ${stats.folders} 个文件夹 · ${stats.sessions} 个会话`;
    if (!sessions.length) {
      $('relation-canvas').innerHTML = '<div class="tree-empty"><span>⑂</span><h2>没有匹配的会话</h2><p>试试切换时间范围、平台或搜索词。</p><button class="btn" data-action="reset-filters">清除筛选</button></div>';
      $('relation-canvas').style.width = `${graphWidth}px`; $('relation-canvas').style.height = `${graphHeight}px`;
      signature = ''; applyScale(scale, false); return;
    }
    const path = edge => {
      const x1 = edge.from.x + edge.from.width, y1 = edge.from.y + nodeHeight / 2;
      const x2 = edge.to.x, y2 = edge.to.y + nodeHeight / 2, mid = x1 + (x2 - x1) / 2;
      if (y1 === y2) return `M${x1},${y1} H${x2}`;
      const bend = Math.min(10, Math.abs(y2 - y1) / 2);
      return `M${x1},${y1} H${mid - bend} Q${mid},${y1} ${mid},${y1 + bend} V${y2 - bend} Q${mid},${y2} ${mid + bend},${y2} H${x2}`;
    };
    const lines = geometry.edges.map(edge => `<path class="tree-edge ${edge.from.node.kind === 'session' ? 'parent-link' : ''} ${activeNodes.has(edge.to.node.id) ? 'selected' : ''}" d="${path(edge)}" />`).join('');
    const columns = Array.from({ length: Math.max(...geometry.nodes.map(p => p.depth)) + 1 }, (_, depth) => `<span class="tree-column" style="left:${padding + depth * columnGap}px">${['01  大项目', '02  工作文件夹', '03  会话'][depth] || '↳  派生会话 / 子 agent'}</span>`).join('');
    const cards = geometry.nodes.map(({ node, x, y, width }) => {
      const session = byKey.get(node.sessionKey);
      const status = session ? statusOf(session) : null;
      const isClosed = collapsed.has(node.id), expandable = node.children.length > 0;
      const providers = { codex: ['X', 'Codex'], claude: ['C', 'Claude Code'], dsh: ['D', 'DSH'] };
      const provider = providers[node.provider] || ['·', node.provider || ''];
      const badge = session ? `<span class="tree-provider ${escape(node.provider)}">${provider[0]}</span><span>${provider[1]}${node.subagent ? ' · 子 agent' : node.relationship === 'parent-session' ? ' · 派生会话' : ''}</span>` : `<span class="tree-kind-icon">${node.kind === 'project' ? '◈' : '▱'}</span><span>${node.kind === 'project' ? node.projectId ? '大项目' : '待整理' : '工作文件夹'}</span>`;
      const footer = session ? `<span class="status ${escape(status.cls)}"><i></i>${escape(status.label)}</span><time data-ago="${escape(session.provenance?.lastEventAt || session.updatedAt || session.createdAt)}">${escape(ago(session.provenance?.lastEventAt || session.updatedAt || session.createdAt))}</time>` : `<span>${node.sessionCount} 个会话</span><span>${isClosed ? '已收起' : node.kind === 'project' ? `${node.children.length} 个文件夹` : '点击收起'}</span>`;
      const context = node.parentContext ? `<span class="tree-context" title="${escape(node.parentContext.label || node.parentContext.key)}">父会话${({ filtered: '不在当前筛选中', missing: '未收录', 'different-folder': '位于其他目录', 'different-project': '位于其他项目', cycle: '关系异常', 'unconfirmed-path': '路径未确认' })[node.parentContext.status] || '未显示'}</span>` : '';
      const action = session ? `data-action="select" data-key="${escape(node.sessionKey)}"` : `data-action="tree-toggle" data-id="${escape(node.id)}" aria-expanded="${!isClosed}"`;
      return `<article class="tree-node ${node.kind} ${activeNodes.has(node.id) ? 'in-selection' : ''} ${node.sessionKey === selected ? 'selected' : ''}" style="left:${x}px;top:${y}px;width:${width}px" data-node-id="${escape(node.id)}"><button class="tree-card" ${action} data-tree-focus="${escape(node.id)}:card" title="${escape([node.label, node.subtitle, node.parentContext?.label].filter(Boolean).join('\n'))}"><span class="tree-card-meta">${badge}</span><strong>${escape(node.label)}</strong>${node.kind === 'folder' ? `<span class="tree-path">${escape(node.path || node.subtitle)}</span>` : context}<span class="tree-card-footer">${footer}</span></button>${expandable ? `<button class="tree-branch-toggle" data-action="tree-toggle" data-id="${escape(node.id)}" data-tree-focus="${escape(node.id)}:toggle" aria-label="${isClosed ? '展开' : '收起'} ${escape(node.label)} 的分支" aria-expanded="${!isClosed}">${isClosed ? '+' : '−'}</button>` : ''}</article>`;
    }).join('');
    const html = `<svg class="tree-connectors" width="${graphWidth}" height="${graphHeight}" aria-hidden="true">${lines}</svg>${columns}${cards}`;
    // Preserve focus and scroll through incoming SSE snapshots; folding and zoom are never reset.
    if (html !== signature) {
      const focusId = document.activeElement?.dataset?.treeFocus;
      const viewport = $('relation-viewport'), left = viewport.scrollLeft, top = viewport.scrollTop;
      $('relation-canvas').innerHTML = html;
      $('relation-canvas').style.width = `${graphWidth}px`; $('relation-canvas').style.height = `${graphHeight}px`;
      applyScale(scale, false);
      viewport.scrollLeft = left; viewport.scrollTop = top;
      if (focusId) Array.from($('relation-canvas').querySelectorAll('[data-tree-focus]')).find(el => el.dataset.treeFocus === focusId)?.focus({ preventScroll: true });
      signature = html;
    }
  }

  globalThis.SessionRelationView = {
    render,
    toggle(id) { if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id); if (lastOptions) render(lastOptions); },
    expand() { collapsed.clear(); if (lastOptions) render(lastOptions); },
    collapse() { if (model) eachNode(model.roots, n => { if (n.kind === 'folder') collapsed.add(n.id); }); if (lastOptions) render(lastOptions); },
    zoom(delta) { applyScale(scale + delta); },
    fit() { applyScale(Math.min(1, ($('relation-viewport').clientWidth - 10) / graphWidth), false); $('relation-viewport').scrollLeft = 0; $('relation-viewport').scrollTop = 0; },
    bindPan() {
      const viewport = $('relation-viewport'); let drag = null;
      viewport.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.target.closest('button') || event.pointerType === 'touch') return;
        drag = { x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
        viewport.setPointerCapture(event.pointerId); viewport.classList.add('panning');
      });
      viewport.addEventListener('pointermove', event => { if (drag) { viewport.scrollLeft = drag.left - event.clientX + drag.x; viewport.scrollTop = drag.top - event.clientY + drag.y; } });
      const end = () => { drag = null; viewport.classList.remove('panning'); };
      viewport.addEventListener('pointerup', end); viewport.addEventListener('pointercancel', end); viewport.addEventListener('lostpointercapture', end);
    },
  };
})();
