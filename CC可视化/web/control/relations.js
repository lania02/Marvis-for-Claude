// Pure relationship model shared by the diagram and its tests. No inferred semantic links.
(function (root) {
  'use strict';

  function normalizePath(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    const raw = value.trim();
    let prefix, parts, windows = false;
    if (/^[a-z]:[\\/]/i.test(raw)) {
      windows = true;
      prefix = raw.slice(0, 2).toLowerCase() + '/';
      parts = raw.slice(3).split(/[\\/]+/);
    } else if (/^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/.test(raw)) {
      windows = true;
      const unc = raw.replace(/\\/g, '/').replace(/^\/+/, '').split(/\/+/);
      prefix = '//' + unc.shift().toLowerCase() + '/' + unc.shift().toLowerCase() + '/';
      parts = unc;
    } else if (raw.startsWith('/')) {
      prefix = '/';
      parts = raw.slice(1).split(/\/+/);
    } else return null;
    const clean = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') clean.pop();
      else clean.push(windows ? part.toLowerCase() : part);
    }
    return prefix + clean.join('/');
  }

  function titleOf(session) {
    return String(session.displayTitle || session.title || session.nativeId || session.key || '未命名会话');
  }

  function pathInfo(session) {
    const raw = typeof session.workspace?.path === 'string' ? session.workspace.path.trim() : '';
    const incomplete = session.workspace?.pathStatus === 'incomplete';
    const normalized = incomplete ? null : normalizePath(raw);
    return {
      path: normalized ? raw : '', normalizedPath: normalized,
      pathStatus: normalized ? 'complete' : incomplete || raw ? 'incomplete' : 'missing',
      label: normalized ? raw.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || raw : incomplete || raw ? '当前路径未确认' : '路径未记录',
    };
  }

  function buildTree({ sessions = [], projects = [], allSessions = sessions } = {}) {
    const warnings = [], visible = new Map(), all = new Map();
    for (const s of Array.isArray(allSessions) ? allSessions : []) {
      if (s && typeof s.key === 'string' && s.key && !all.has(s.key)) all.set(s.key, s);
    }
    for (const s of Array.isArray(sessions) ? sessions : []) {
      if (!s || typeof s.key !== 'string' || !s.key) { warnings.push({ code: 'invalid-session' }); continue; }
      if (visible.has(s.key)) { warnings.push({ code: 'duplicate-session', sessionKey: s.key }); continue; }
      visible.set(s.key, s);
      all.set(s.key, s);
    }
    const projectNames = new Map((Array.isArray(projects) ? projects : []).filter(p => p && typeof p.id === 'string').map(p => [p.id, p.name]));
    const groups = new Map(), nodes = new Map(), locations = new Map();
    const stats = { projects: 0, folders: 0, sessions: visible.size, subagents: 0, parentLinks: 0, unresolvedParents: 0, unconfirmedPaths: 0 };
    for (const s of visible.values()) {
      const projectId = typeof s.projectId === 'string' && s.projectId ? s.projectId : null;
      const projectKey = JSON.stringify(projectId);
      let group = groups.get(projectKey);
      if (!group) {
        group = { id: 'project:' + projectKey, kind: 'project', projectId, label: projectId ? String(projectNames.get(projectId) || s.projectName || '未命名项目') : '未归类', subtitle: '', children: [], sessionCount: 0 };
        groups.set(projectKey, group);
      }
      const info = pathInfo(s);
      const folderId = 'folder:' + JSON.stringify([projectId, info.normalizedPath ? ['path', info.normalizedPath] : ['unknown', s.key]]);
      let folder = nodes.get(folderId);
      if (!folder) {
        folder = { id: folderId, kind: 'folder', label: info.label, subtitle: info.path || '目录未确认，暂不与其他会话合并', path: info.path, normalizedPath: info.normalizedPath, pathStatus: info.pathStatus, children: [], sessionCount: 0 };
        nodes.set(folderId, folder); group.children.push(folder); stats.folders++;
      }
      const parentKey = typeof s.parentKey === 'string' && s.parentKey ? s.parentKey : null;
      const node = { id: 'session:' + s.key, kind: 'session', label: titleOf(s), subtitle: '', sessionKey: s.key, provider: s.provider || '', subagent: !!s.subagent, parentKey, parentContext: null, relationship: parentKey ? s.subagent ? 'subagent' : 'parent-session' : null, children: [], sessionCount: 1 };
      nodes.set(node.id, node);
      locations.set(s.key, { projectKey, folderId, normalizedPath: info.normalizedPath });
      if (node.subagent) stats.subagents++;
      if (!info.normalizedPath) stats.unconfirmedPaths++;
    }

    // Candidate edges only use explicit provider parent identities. Group membership wins
    // when a parent lives elsewhere; retain a contextual link without relocating sessions.
    const parents = new Map();
    function context(node, reason) {
      const parent = all.get(node.parentKey);
      node.parentContext = { key: node.parentKey, label: parent ? titleOf(parent) : node.parentKey || '父会话未记录', status: reason };
    }
    for (const s of visible.values()) {
      const node = nodes.get('session:' + s.key), own = locations.get(s.key);
      if (!node.parentKey) { if (node.subagent) context(node, 'missing'); continue; }
      if (!visible.has(node.parentKey)) { context(node, all.has(node.parentKey) ? 'filtered' : 'missing'); continue; }
      const parent = locations.get(node.parentKey);
      if (parent.projectKey !== own.projectKey) { context(node, 'different-project'); continue; }
      if (!own.normalizedPath || !parent.normalizedPath) { context(node, 'unconfirmed-path'); continue; }
      if (parent.folderId !== own.folderId) { context(node, 'different-folder'); continue; }
      parents.set(s.key, node.parentKey);
    }
    // Remove every edge in a cycle; descendants may still attach to these now-root nodes.
    const cyclic = new Set();
    for (const key of parents.keys()) {
      const walked = [], indices = new Map();
      let current = key;
      while (parents.has(current)) {
        if (indices.has(current)) { for (const member of walked.slice(indices.get(current))) cyclic.add(member); break; }
        indices.set(current, walked.length); walked.push(current); current = parents.get(current);
      }
    }
    for (const key of cyclic) {
      parents.delete(key); context(nodes.get('session:' + key), 'cycle');
      warnings.push({ code: 'parent-cycle', sessionKey: key });
    }
    for (const s of visible.values()) {
      const node = nodes.get('session:' + s.key);
      const target = parents.has(s.key) ? nodes.get('session:' + parents.get(s.key)) : nodes.get(locations.get(s.key).folderId);
      target.children.push(node);
      if (node.parentContext) stats.unresolvedParents++;
    }
    function count(node) {
      node.sessionCount = (node.kind === 'session' ? 1 : 0) + node.children.reduce((n, child) => n + count(child), 0);
      return node.sessionCount;
    }
    const roots = [...groups.values()];
    for (const group of roots) { count(group); group.subtitle = `${group.children.length} 个文件夹 · ${group.sessionCount} 个会话`; }
    stats.projects = roots.length;
    stats.parentLinks = parents.size;
    return { roots, stats, warnings };
  }

  root.SessionRelations = Object.freeze({ buildTree, normalizePath });
})(globalThis);
