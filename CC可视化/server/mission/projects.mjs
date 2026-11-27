// User-owned grouping metadata. This changes dashboard labels only, never provider sessions or folders.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function text(value, label, max, allowEmpty = false) {
  if (typeof value !== 'string') fail(`${label}必须是文字`);
  const result = value.trim();
  if ((!allowEmpty && !result) || result.length > max || /[\u0000-\u001f]/u.test(result)) fail(`${label}无效（最多 ${max} 字符）`);
  return result;
}
export function normalizedFolder(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const folder = value.trim();
  if (/^[A-Za-z]:[\\/]/.test(folder) || /^\\\\[^\\]+\\[^\\]+/.test(folder)) {
    return path.win32.normalize(folder.replaceAll('/', '\\')).replace(/[\\]+$/, '').toLowerCase();
  }
  if (folder.startsWith('/')) return path.posix.normalize(folder).replace(/\/+$/, '') || '/';
  return null;
}
function folders(input = []) {
  if (!Array.isArray(input) || input.length > 30) fail('一个项目最多关联 30 个文件夹');
  const seen = new Set();
  return input.map(v => text(v, '文件夹路径', 4096)).filter(v => {
    const normalized = normalizedFolder(v);
    if (!normalized) fail('请填写完整的绝对文件夹路径');
    if (seen.has(normalized)) return false;
    seen.add(normalized); return true;
  });
}
function keyText(value) {
  const key = text(value, '会话标识', 512);
  if (!/^(claude|codex|dsh|gemini):.+/.test(key)) fail('会话标识无效');
  return key;
}
export function createProjectCatalog({ dir, onChange = () => {} } = {}) {
  const file = path.join(dir, 'projects.json');
  let data = { version: 1, projects: [], sessions: {} };
  let readError = null;
  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (parsed.version !== 1 || !Array.isArray(parsed.projects) || !parsed.sessions || typeof parsed.sessions !== 'object' || Array.isArray(parsed.sessions)) throw new Error('项目文件格式无效');
      const ids = new Set();
      for (const p of parsed.projects) {
        text(p.id, '项目标识', 128); text(p.name, '项目名', 80);
        if (!Array.isArray(p.paths)) throw new Error('项目缺少文件夹列表');
        p.paths = folders(p.paths);
        if (ids.has(p.id)) throw new Error('项目标识重复');
        ids.add(p.id);
      }
      for (const [key, value] of Object.entries(parsed.sessions)) {
        keyText(key);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('会话分组格式无效');
        if (value.title !== undefined) text(value.title, '会话备注', 160, true);
        if (value.projectId != null && !ids.has(value.projectId)) throw new Error('会话关联的项目不存在');
      }
      data = parsed;
    }
  } catch (e) { readError = `无法读取项目分组：${e.message}。原文件已保留。`; }

  function commit(next) {
    if (readError) fail(readError, 503);
    fs.mkdirSync(dir, { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
      fs.renameSync(temp, file);
    } catch (error) {
      try { fs.unlinkSync(temp); } catch {}
      fail(`项目分组保存失败：${error.message}`, 500);
    }
    data = next;
    onChange();
  }
  function create({ name, paths = [] } = {}) {
    if (data.projects.length >= 200) fail('最多创建 200 个项目');
    const at = new Date().toISOString();
    const project = { id: randomUUID(), name: text(name, '项目名', 80), paths: folders(paths), createdAt: at, updatedAt: at };
    commit({ ...data, projects: [...data.projects, project] });
    return { ...project, paths: [...project.paths] };
  }
  function update({ id, name, paths } = {}) {
    const existing = data.projects.find(p => p.id === id);
    if (!existing) fail('项目不存在', 404);
    const project = { ...existing, name: name === undefined ? existing.name : text(name, '项目名', 80), paths: paths === undefined ? existing.paths : folders(paths), updatedAt: new Date().toISOString() };
    commit({ ...data, projects: data.projects.map(p => p.id === id ? project : p) });
    return { ...project, paths: [...project.paths] };
  }
  function assign({ key, projectId } = {}) {
    key = keyText(key);
    if (projectId === 'auto') {
      const entry = { ...data.sessions[key] };
      delete entry.projectId;
      commit({ ...data, sessions: { ...data.sessions, [key]: entry } });
      return;
    }
    if (projectId !== null && !data.projects.some(p => p.id === projectId)) fail('项目不存在', 404);
    commit({ ...data, sessions: { ...data.sessions, [key]: { ...data.sessions[key], projectId } } });
  }
  function label({ key, title } = {}) {
    key = keyText(key); title = text(title, '会话备注', 160, true);
    commit({ ...data, sessions: { ...data.sessions, [key]: { ...data.sessions[key], title } } });
  }
  function projectFor(session) {
    const custom = data.sessions[session.key];
    if (custom && Object.hasOwn(custom, 'projectId')) return { project: data.projects.find(p => p.id === custom.projectId) || null, source: custom.projectId ? 'manual' : null };
    const folder = normalizedFolder(session.workspace?.path);
    let best = null;
    if (folder) for (const project of data.projects) for (const root of project.paths) {
      const normalized = normalizedFolder(root);
      const separator = normalized?.startsWith('/') ? '/' : '\\';
      if (normalized && (folder === normalized || folder.startsWith(normalized === '/' ? '/' : normalized + separator)) && (!best || normalized.length > best.length)) best = { project, length: normalized.length };
    }
    return { project: best?.project || null, source: best ? 'path' : null };
  }
  function decorate(snap) {
    const byKey = new Map();
    const sessions = (snap.sessions || []).map(session => {
      const { project, source } = projectFor(session);
      const entry = { ...session, displayTitle: data.sessions[session.key]?.title || session.title || session.nativeId, projectId: project?.id || null, projectName: project?.name || null, projectSource: source };
      byKey.set(entry.key, entry); return entry;
    });
    return {
      ...snap, sessions,
      attention: (snap.attention || []).map(a => ({ ...a, title: byKey.get(a.key)?.displayTitle || a.title, projectId: byKey.get(a.key)?.projectId || null })),
      projects: data.projects.map(p => ({ ...p, paths: [...p.paths] })),
      organizer: { error: readError },
    };
  }
  return { create, update, assign, label, decorate, get error() { return readError; } };
}
