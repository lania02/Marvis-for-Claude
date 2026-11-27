// Audit HTTP/SSE smoke with isolated TEMP, data, rollout root and a dynamic loopback port.
// Starts only this project server; does not call any model or modify user settings.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const project = fileURLToPath(new URL('../../../', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-viz-http-audit-'));
const reserve = net.createServer();
reserve.listen(0, '127.0.0.1');
await once(reserve, 'listening');
const port = reserve.address().port;
await new Promise(resolve => reserve.close(resolve));
const base = `http://127.0.0.1:${port}`;
fs.mkdirSync(path.join(root, 'codex', 'sessions'), { recursive: true });
const child = spawn(process.execPath, ['server/server.mjs'], {
  cwd: project, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, TEMP: root, TMP: root, CC_VIZ_PORT: String(port), CC_VIZ_HOST: '127.0.0.1', CC_VIZ_DATA: path.join(root, 'data'), CC_VIZ_CODEX_HOME: path.join(root, 'codex'), CC_VIZ_DSH_URL: 'http://127.0.0.1:1' },
});
let log = '';
child.stdout.on('data', b => { log += b; });
child.stderr.on('data', b => { log += b; });
const closed = once(child, 'exit');
const results = {};
const post = (url, value) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value), signal: AbortSignal.timeout(5000) });
try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error(`Server exited: ${log}`);
    try { if ((await fetch(base + '/api/state', { signal: AbortSignal.timeout(500) })).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert(ready, log);
  for (const route of ['/', '/control', '/control/control.js', '/control/control.css']) {
    const r = await fetch(base + route); assert.equal(r.status, 200); results[route] = r.status;
  }
  for (const ev of [
    { hook_event_name: 'SessionStart', cwd: root },
    { hook_event_name: 'UserPromptSubmit', prompt: 'synthetic audit fixture' },
    { hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'synthetic permission' },
  ]) assert.equal((await post('/event', { session_id: 'audit-fixture', ...ev })).status, 200);
  const state = await (await fetch(base + '/api/mission/state')).json();
  assert.equal(state.sessions.find(s => s.nativeId === 'audit-fixture').attention.kind, 'approval');
  results.hookToAttention = 'pass';
  const ac = new AbortController();
  const sse = await fetch(base + '/mission/events', { signal: ac.signal });
  const reader = sse.body.getReader();
  const hello = new TextDecoder().decode((await reader.read()).value);
  assert(hello.includes('"kind":"hello"'));
  ac.abort();
  results.sseHello = 'pass';
  const dsh = await post('/ingest/dsh', { kind: 'event', session: { id: 'audit-dsh', cwd: root }, event: { type: 'tool/call', data: { callId: 'c1', name: 'Read', arguments: 'fixture' } } });
  assert.equal(dsh.status, 200); results.dshIngest = 'pass';
  const blocked = await fetch(base + '/api/mission/state', { headers: { Origin: 'https://untrusted.invalid' } });
  assert.equal(blocked.status, 403); results.crossOriginRejected = 403;
  const missing = await post('/api/approval/decide', { id: 'missing', behavior: 'allow' });
  assert.equal(missing.status, 404); results.unknownApproval = { status: missing.status, body: await missing.json() };
  const smoke = spawn(process.execPath, ['experiment/smoke.mjs'], { cwd: project, windowsHide: true, env: { ...process.env, CC_VIZ_TEST_BASE: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  let smokeLog = ''; smoke.stdout.on('data', b => { smokeLog += b; }); smoke.stderr.on('data', b => { smokeLog += b; });
  const [code] = await once(smoke, 'exit');
  assert.equal(code, 0, smokeLog); results.legacyOfficeSmoke = 'pass';
  console.log(JSON.stringify(results, null, 2));
} finally {
  if (child.exitCode === null) child.kill();
  await closed;
  const verified = fs.realpathSync(root);
  if (path.dirname(verified) !== fs.realpathSync(os.tmpdir()) || !path.basename(verified).startsWith('cc-viz-http-audit-')) throw new Error('Unexpected cleanup target');
  fs.rmSync(verified, { recursive: true, force: true });
}
