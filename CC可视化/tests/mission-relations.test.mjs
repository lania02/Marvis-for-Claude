import test from 'node:test';
import assert from 'node:assert/strict';
import '../web/control/relations.js';

const { buildTree, normalizePath } = globalThis.SessionRelations;
const s = (key, values = {}) => ({ key, nativeId: key.split(':').slice(1).join(':'), provider: key.split(':')[0], title: key, workspace: { path: 'C:\\work\\shared' }, ...values });
const flatten = roots => roots.flatMap(n => [n, ...flatten(n.children)]);

test('relations: project and exact folder identity group providers without conflating same basenames', () => {
  const sessions = [s('codex:a', { projectId: 'p', displayTitle: '训练' }), s('claude:b', { projectId: 'p', workspace: { path: 'c:/WORK/shared/./' } }), s('dsh:c', { projectId: 'p', workspace: { path: 'D:\\other\\shared' } }), s('codex:d', { projectId: 'q' }), s('dsh:e')];
  const before = JSON.stringify(sessions);
  const tree = buildTree({ sessions, projects: [{ id: 'p', name: '教育 AI' }, { id: 'q', name: '教育 AI' }, { id: 'empty', name: '空项目' }] });
  assert.equal(tree.roots.length, 3);
  assert.equal(tree.roots[0].label, '教育 AI');
  assert.equal(tree.roots[1].label, '教育 AI');
  assert.notEqual(tree.roots[0].id, tree.roots[1].id);
  assert.equal(tree.roots[0].children.length, 2);
  assert.deepEqual(tree.roots[0].children[0].children.map(n => n.sessionKey), ['codex:a', 'claude:b']);
  assert.equal(tree.roots[0].children[0].children[0].label, '训练');
  assert.equal(tree.roots[0].sessionCount, 3);
  assert.equal(tree.roots[2].label, '未归类');
  assert.equal(tree.stats.sessions, 5);
  assert.equal(JSON.stringify(sessions), before);
});

test('relations: Windows drive and UNC normalize safely while POSIX paths preserve case', () => {
  assert.equal(normalizePath('C:\\Work\\a\\..\\shared\\'), 'c:/work/shared');
  assert.equal(normalizePath('c:/work/shared'), 'c:/work/shared');
  assert.equal(normalizePath('\\\\Server\\Share\\A\\..\\B'), '//server/share/b');
  assert.equal(normalizePath('//SERVER/share/B'), '//server/share/b');
  assert.equal(normalizePath('/work/A/../B/'), '/work/B');
  assert.notEqual(normalizePath('/work/B'), normalizePath('/work/b'));
  assert.equal(normalizePath('/'), '/');
  assert.equal(normalizePath('C:relative'), null);
  assert.equal(normalizePath('relative/folder'), null);
});

test('relations: only explicit parent identities create nested links, forks retain their identity', () => {
  const tree = buildTree({ sessions: [s('codex:child', { parentKey: 'codex:parent', subagent: true }), s('codex:parent'), s('claude:similar', { title: 'codex:parent', subagents: [{ id: 'tool-child' }] }), s('codex:fork', { parentKey: 'codex:parent' })] });
  const folder = tree.roots[0].children[0];
  assert.deepEqual(folder.children.map(n => n.sessionKey), ['codex:parent', 'claude:similar']);
  assert.deepEqual(folder.children[0].children.map(n => n.sessionKey), ['codex:child', 'codex:fork']);
  assert.equal(folder.children[0].children[0].relationship, 'subagent');
  assert.equal(folder.children[0].children[1].relationship, 'parent-session');
  assert.equal(folder.children[0].children[1].subagent, false);
  assert.equal(tree.stats.parentLinks, 2);
  assert.equal(tree.stats.subagents, 1);
  assert.equal(flatten(tree.roots).filter(n => n.kind === 'session').length, 4);
});

test('relations: filtered, missing and cross-group parents remain contextual without invented or moved sessions', () => {
  const hidden = s('codex:hidden', { displayTitle: '隐藏父会话' });
  const parent = s('codex:parent');
  const sessions = [parent, s('dsh:filtered', { parentKey: hidden.key }), s('dsh:missing', { parentKey: 'dsh:absent' }), s('codex:folder', { parentKey: parent.key, workspace: { path: 'D:\\other' } }), s('codex:project', { parentKey: parent.key, projectId: 'p' })];
  const tree = buildTree({ sessions, allSessions: [...sessions, hidden] });
  const nodes = new Map(flatten(tree.roots).filter(n => n.kind === 'session').map(n => [n.sessionKey, n]));
  assert.equal(nodes.size, sessions.length);
  assert.deepEqual(nodes.get('dsh:filtered').parentContext, { key: hidden.key, label: '隐藏父会话', status: 'filtered' });
  assert.equal(nodes.get('dsh:missing').parentContext.status, 'missing');
  assert.equal(nodes.get('codex:folder').parentContext.status, 'different-folder');
  assert.equal(nodes.get('codex:project').parentContext.status, 'different-project');
  assert.equal(tree.stats.parentLinks, 0);
  assert.equal(tree.stats.unresolvedParents, 4);
});

test('relations: unconfirmed or missing paths stay separate and do not turn initial paths into current locations', () => {
  const tree = buildTree({ sessions: [s('codex:parent', { workspace: { path: 'C:\\old', pathStatus: 'incomplete', initialPath: 'C:\\old' } }), s('codex:child', { parentKey: 'codex:parent', subagent: true, workspace: { path: '', pathStatus: 'incomplete' } }), s('claude:missing', { workspace: {} }), s('dsh:missing', { workspace: {} })] });
  assert.equal(tree.roots[0].children.length, 4);
  assert.equal(tree.roots[0].children[0].label, '当前路径未确认');
  assert.equal(tree.roots[0].children[0].path, '');
  assert.equal(tree.roots[0].children[1].children[0].parentContext.status, 'unconfirmed-path');
  assert.equal(tree.stats.unconfirmedPaths, 4);
  assert.equal(tree.stats.parentLinks, 0);
});

test('relations: duplicate keys and cyclic parent metadata cannot duplicate or remove visible sessions', () => {
  const sessions = [s('codex:a', { parentKey: 'codex:b' }), s('codex:b', { parentKey: 'codex:a' }), s('codex:self', { parentKey: 'codex:self' }), s('dsh:child', { parentKey: 'codex:a', subagent: true }), s('codex:a', { title: 'duplicate' })];
  const tree = buildTree({ sessions });
  const nodes = flatten(tree.roots).filter(n => n.kind === 'session');
  assert.equal(nodes.length, 4);
  assert.equal(new Set(nodes.map(n => n.sessionKey)).size, 4);
  assert.equal(nodes.find(n => n.sessionKey === 'codex:a').children[0].sessionKey, 'dsh:child');
  assert.equal(tree.stats.parentLinks, 1);
  assert.equal(tree.stats.unresolvedParents, 3);
  assert.equal(tree.warnings.filter(w => w.code === 'parent-cycle').length, 3);
  assert.equal(tree.warnings.filter(w => w.code === 'duplicate-session').length, 1);
  assert.deepEqual(buildTree({ sessions: [] }).roots, []);
});
