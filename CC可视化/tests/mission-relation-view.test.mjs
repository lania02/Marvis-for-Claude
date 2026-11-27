import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const modelSource = fs.readFileSync(new URL('../web/control/relations.js', import.meta.url), 'utf8');
const viewSource = fs.readFileSync(new URL('../web/control/relation-view.js', import.meta.url), 'utf8');

function setup() {
  // Exercise the real model and renderer. This small DOM sink checks rendered
  // actions/state only; browser QA separately covers layout and scrolling.
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, innerHTML: '', textContent: '', scrollLeft: 0, scrollTop: 0,
      clientWidth: 1000, clientHeight: 600, querySelectorAll: () => [],
    });
    return elements.get(id);
  };
  const context = vm.createContext({ document: { getElementById: element, activeElement: null } });
  vm.runInContext(modelSource, context);
  vm.runInContext(viewSource, context);
  return {
    view: context.SessionRelationView,
    canvas: () => element('relation-canvas'),
    zoomLabel: () => element('tree-zoom').textContent,
    canOpen: key => element('relation-canvas').innerHTML.includes(`data-action="select" data-key="${key}"`),
  };
}

test('relation view: a changed filter reveals matches hidden by folding while SSE and selection preserve folding and zoom', () => {
  const ui = setup();
  const target = { key: 'codex:target', provider: 'codex', title: 'Target experiment', workspace: { path: 'C:/work/shared' }, updatedAt: '2026-10-28T04:00:00Z' };
  const other = { key: 'claude:other', provider: 'claude', title: 'Other experiment', workspace: { path: 'C:/work/shared' }, updatedAt: '2026-10-28T03:00:00Z' };
  const options = {
    sessions: [target, other], allSessions: [target, other], projects: [], selected: null,
    filterKey: 'all-platforms|7d|no-search',
    statusOf: () => ({ cls: 'done', label: '本轮已结束' }), ago: () => '刚刚',
  };
  ui.view.render(options);
  assert.equal(ui.canOpen(target.key), true);
  assert.equal(ui.canOpen(other.key), true);

  ui.view.collapse();
  ui.view.zoom(-.2);
  assert.equal(ui.canOpen(target.key), false);
  const zoomTransform = ui.canvas().style.transform;
  const zoomLabel = ui.zoomLabel();

  // A new SSE snapshot and a selection change are not new filter intent.
  const updated = { ...target, updatedAt: '2026-10-28T04:01:00Z', phase: 'acting' };
  ui.view.render({ ...options, sessions: [updated, other], allSessions: [updated, other], selected: target.key });
  assert.equal(ui.canOpen(target.key), false, 'live refresh must not reopen a branch the user folded');
  assert.equal(ui.canOpen(other.key), false);
  assert.equal(ui.canvas().style.transform, zoomTransform);
  assert.equal(ui.zoomLabel(), zoomLabel);

  // Regression: a matching search used to report one result but keep its only
  // session hidden inside the previously folded folder.
  ui.view.render({ ...options, sessions: [updated], allSessions: [updated, other], filterKey: 'all-platforms|7d|Target' });
  assert.equal(ui.canOpen(target.key), true, 'a new filter must reveal its matching session');
  assert.equal(ui.canOpen(other.key), false, 'revealing a match must not restore filtered-out sessions');
  assert.equal(ui.canvas().style.transform, zoomTransform, 'search should retain the user zoom');
  assert.equal(ui.zoomLabel(), zoomLabel);
});
