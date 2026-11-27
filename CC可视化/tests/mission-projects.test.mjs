import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProjectCatalog } from '../server/mission/projects.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mission-projects-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const session = (key, cwd) => ({ key, title: 'original title', workspace: { path: cwd } });
test('projects persist names, multiple folder roots and individual overrides without changing source sessions', t => {
  const dir = fixture(t); let changes = 0;
  let catalog = createProjectCatalog({ dir, onChange: () => changes++ });
  const a = catalog.create({ name: '大项目', paths: ['C:\\Research', 'D:\\Other'] });
  const b = catalog.create({ name: '子项目', paths: ['C:/Research/special'] });
  const source = [session('codex:a', 'c:/research/one'), session('claude:b', 'C:\\Research\\special\\src'), session('dsh:c', 'D:/Other'), session('codex:d', 'C:/ResearchElsewhere')];
  assert.deepEqual(catalog.decorate({ sessions: source }).sessions.map(s => s.projectId), [a.id, b.id, a.id, null]);
  catalog.assign({ key: 'claude:b', projectId: a.id });
  catalog.assign({ key: 'dsh:c', projectId: null });
  catalog.label({ key: 'codex:a', title: '数据清洗' });
  catalog.update({ id: a.id, name: '博士研究' });
  catalog = createProjectCatalog({ dir });
  const snap = catalog.decorate({ sessions: source, attention: [{ key: 'codex:a', title: 'old' }] });
  assert.deepEqual(snap.sessions.map(s => s.projectId), [a.id, a.id, null, null]);
  assert.equal(snap.sessions[0].displayTitle, '数据清洗');
  assert.equal(snap.sessions[0].projectName, '博士研究');
  assert.equal(snap.attention[0].title, '数据清洗');
  assert.equal(source[0].title, 'original title');
  assert.equal(changes, 6);
  catalog.assign({ key: 'dsh:c', projectId: 'auto' });
  assert.equal(catalog.decorate({ sessions: source }).sessions[2].projectId, a.id);
});
test('project validation and failed writes do not mutate prior committed grouping', t => {
  const dir = fixture(t); const c = createProjectCatalog({ dir });
  assert.throws(() => c.create({ name: '', paths: [] }));
  assert.throws(() => c.create({ name: 'x', paths: ['relative/path'] }));
  const p = c.create({ name: '原名', paths: [] });
  assert.throws(() => c.assign({ key: 'codex:a', projectId: 'missing' }));
  fs.mkdirSync(path.join(dir, 'blocked'));
  fs.renameSync(path.join(dir, 'projects.json'), path.join(dir, 'saved.json'));
  fs.mkdirSync(path.join(dir, 'projects.json'));
  assert.throws(() => c.update({ id: p.id, name: '不应保存' }), /保存失败/);
  assert.equal(c.decorate({}).projects[0].name, '原名');
});
test('corrupt project metadata is preserved and cannot be silently overwritten', t => {
  const dir = fixture(t); const file = path.join(dir, 'projects.json');
  fs.writeFileSync(file, '{broken');
  const c = createProjectCatalog({ dir });
  assert.match(c.error, /原文件已保留/);
  assert.throws(() => c.create({ name: 'new' }), /原文件已保留/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});
