import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../web/control/control.js', import.meta.url), 'utf8').split('// UI wiring begins here.')[0];
function setup(fetch = async () => ({ ok: true, json: async () => ({}) })) {
  const context = vm.createContext({ fetch, Date, Intl, console });
  vm.runInContext(`${source}\nglobalThis.ui = {state, recentSessions, reconcileSelection, sessionStatus, requestJson, esc, pathOf, folderOf, missingPathLabel};`, context);
  return context.ui;
}
function session(key, values = {}) {
  return { key, nativeId: key, provider: key.split(':')[0], title: 'source title', workspace: { name: 'shared', path: 'C:\\work\\shared' }, updatedAt: new Date().toISOString(), phase: 'done', presence: 'unknown', ...values };
}

test('session UI: project membership, provider and exact path searches distinguish same folder names', () => {
  const ui = setup();
  const snap = { sessions: [session('codex:a', { projectId: 'project-a', displayTitle: '论文实验', workspace: { name: 'shared', path: 'C:\\research\\shared' } }), session('claude:b', { projectId: 'project-b', workspace: { name: 'shared', path: 'D:\\website\\shared' } }), session('dsh:c', { projectId: 'project-a' })] };
  ui.state.query = 'research';
  assert.deepEqual(Array.from(ui.recentSessions(snap), s => s.key), ['codex:a']);
  ui.state.query = '论文';
  assert.deepEqual(Array.from(ui.recentSessions(snap), s => s.key), ['codex:a']);
  ui.state.query = ''; ui.state.project = 'project-a'; ui.state.provider = 'dsh';
  assert.deepEqual(Array.from(ui.recentSessions(snap), s => s.key), ['dsh:c']);
});

test('session UI: recent horizon excludes old records, subagents opt in, Gemini presence is not a task', () => {
  const ui = setup();
  const snap = { sessions: [session('codex:new'), session('claude:old', { updatedAt: new Date(Date.now() - 10 * 86400000).toISOString() }), session('dsh:child', { subagent: true }), session('gemini:app')] };
  assert.deepEqual(Array.from(ui.recentSessions(snap), s => s.key), ['codex:new']);
  ui.state.time = 'all'; ui.state.subagents = true;
  assert.equal(ui.recentSessions(snap).length, 3);
});

test('session UI: cached or stale execution is not counted as a currently active session', () => {
  const ui = setup();
  assert.equal(ui.sessionStatus(session('codex:a', { phase: 'acting', presence: 'unknown' })).key, 'unknown');
  assert.equal(ui.sessionStatus(session('codex:a', { phase: 'acting', presence: 'online', provenance: { stale: true } })).key, 'stale');
  assert.equal(ui.sessionStatus(session('codex:a', { phase: 'acting', presence: 'online' })).key, 'active');
  assert.equal(ui.sessionStatus(session('codex:a', { attention: { kind: 'approval' }, provenance: { stale: true } })).label, '等待审批');
});

test('session UI: HTTP approval errors and malformed responses reject instead of reporting success', async () => {
  const ui = setup(async () => ({ ok: false, status: 404, json: async () => ({ error: 'unknown_approval' }) }));
  await assert.rejects(ui.requestJson('/api/approval/decide'), /审批已失效/);
  const invalid = setup(async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError(); } }));
  await assert.rejects(invalid.requestJson('/api/approval/decide'), /无效响应/);
});

test('session UI: filtering out the selected session clears detail selection without choosing another', () => {
  const ui = setup();
  const snap = { sessions: [session('dsh:selected'), session('claude:other', { title: 'evaluation' })] };
  ui.state.selected = 'dsh:selected';
  assert.equal(ui.reconcileSelection(ui.recentSessions(snap)), false);
  ui.state.query = 'evaluation';
  assert.equal(ui.reconcileSelection(ui.recentSessions(snap)), true);
  assert.equal(ui.state.selected, null);
  ui.state.query = '';
  assert.equal(ui.reconcileSelection(ui.recentSessions(snap)), false);
  assert.equal(ui.state.selected, null);
});

test('session UI: an unconfirmed current cwd is distinct from a missing path', () => {
  const ui = setup();
  const incomplete = session('codex:large', { workspace: { path: '', name: 'old-folder', pathStatus: 'incomplete' } });
  assert.equal(ui.folderOf(incomplete), '当前路径未确认');
  assert.equal(ui.missingPathLabel(incomplete), '当前路径未确认');
  assert.equal(ui.missingPathLabel(session('dsh:missing', { workspace: {} })), '记录未提供路径');
});
