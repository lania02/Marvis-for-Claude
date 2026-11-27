import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const project = fileURLToPath(new URL('../', import.meta.url));
async function freePort() {
  const server = net.createServer(); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port;
}
async function start(root) {
  const port = await freePort(); const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/server.mjs'], { cwd: project, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env, TEMP: root, TMP: root, CC_VIZ_PORT: String(port), CC_VIZ_HOST: '127.0.0.1', CC_VIZ_DATA: path.join(root, 'data'),
    CC_VIZ_CODEX_HOME: path.join(root, 'codex'), CC_VIZ_CLAUDE_HOME: path.join(root, 'claude'), CC_VIZ_DSH_HOME: path.join(root, 'dsh'), CC_VIZ_DSH_URL: 'http://127.0.0.1:1',
  } });
  let output = ''; child.stdout.on('data', d => { output += d; }); child.stderr.on('data', d => { output += d; });
  const stop = async () => { if (child.exitCode === null) { const done = once(child, 'exit'); child.kill(); await done; } };
  try {
    for (let n = 0; n < 100; n++) {
      if (child.exitCode !== null) throw new Error(output);
      try { const r = await fetch(base + '/api/mission/state', { signal: AbortSignal.timeout(500) }); if (r.ok) return { base, stop }; } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Server did not start: ' + output);
  } catch (e) { await stop(); throw e; }
}
async function post(base, route, body, expected = 200) {
  const r = await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
  const result = await r.json(); assert.equal(r.status, expected, JSON.stringify(result)); return result;
}
test('session tracker HTTP: project grouping, labels and restart durability; rejected requests do not succeed', { timeout: 30000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mission-http-'));
  fs.mkdirSync(path.join(root, 'codex', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(root, 'claude'), { recursive: true });
  fs.mkdirSync(path.join(root, 'dsh'), { recursive: true });
  let server = await start(root);
  t.after(async () => { await server.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  for (const route of ['/control', '/control/control.js', '/control/control.css', '/control/relations.js', '/control/relation-view.js', '/control/relation-view.css']) assert.equal((await fetch(server.base + route)).status, 200);
  await post(server.base, '/event', { hook_event_name: 'SessionStart', session_id: 'mvp-fixture', cwd: 'C:\\Mvp\\research\\one', model: 'fixture' });
  const { project: p } = await post(server.base, '/api/mission/projects', { name: '研究大项目', paths: ['C:\\Mvp\\research'] });
  await post(server.base, '/api/mission/session-label', { key: 'claude:mvp-fixture', title: '论文改稿' });
  await post(server.base, '/api/mission/projects/update', { id: p.id, name: '长期研究' });
  let snap = await (await fetch(server.base + '/api/mission/state')).json();
  let session = snap.sessions.find(s => s.key === 'claude:mvp-fixture');
  assert.equal(session.projectId, p.id); assert.equal(session.projectSource, 'path'); assert.equal(session.displayTitle, '论文改稿');
  assert.equal(session.workspace.path, 'C:\\Mvp\\research\\one');
  await post(server.base, '/api/mission/assign', { key: session.key, projectId: 'missing' }, 404);
  await post(server.base, '/api/mission/assign', { key: 'claude:missing', projectId: p.id }, 404);
  await post(server.base, '/api/mission/projects', { name: '', paths: [] }, 400);
  assert.equal((await fetch(server.base + '/api/mission/state', { headers: { Origin: 'https://untrusted.invalid' } })).status, 403);
  const controller = new AbortController();
  const response = await fetch(server.base + '/mission/events', { signal: controller.signal });
  const reader = response.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /"kind":"hello"/);
  await post(server.base, '/api/mission/assign', { key: session.key, projectId: null });
  let update = '';
  for (let i = 0; i < 5 && !update.includes('"projectId":null'); i++) update += new TextDecoder().decode((await reader.read()).value);
  controller.abort();
  assert.match(update, /"kind":"update"/);
  assert.match(update, /"projectId":null/);
  await post(server.base, '/api/mission/assign', { key: session.key, projectId: p.id });
  await server.stop(); server = await start(root);
  snap = await (await fetch(server.base + '/api/mission/state')).json();
  session = snap.sessions.find(s => s.key === 'claude:mvp-fixture');
  assert.equal(session.projectName, '长期研究'); assert.equal(session.projectSource, 'manual'); assert.equal(session.displayTitle, '论文改稿');
  assert.equal(snap.projects.length, 1);
});
