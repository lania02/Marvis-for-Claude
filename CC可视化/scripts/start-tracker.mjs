#!/usr/bin/env node
// Start only our local tracker, or reuse its existing endpoint. Never stop another process.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
const root = fileURLToPath(new URL('../', import.meta.url));
const port = Number(process.env.CC_VIZ_PORT || 4317);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('CC_VIZ_PORT must be an integer between 1024 and 65535');
const url = `http://127.0.0.1:${port}/control`;
async function probe() {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/mission/state`, { signal: AbortSignal.timeout(1500) });
    const data = await res.json().catch(() => null);
    if (data?.app?.id === 'cc-viz-session-tracker') return 'ready';
    return 'occupied';
  } catch (e) { return e?.cause?.code === 'ECONNREFUSED' ? 'absent' : 'unknown'; }
}
let status = await probe();
if (status === 'occupied' || status === 'unknown') throw new Error(`Port ${port} is occupied or not responding. No process was stopped. Check the existing server first.`);
if (status === 'absent') {
  const local = path.join(root, '.local');
  fs.mkdirSync(local, { recursive: true });
  const logFile = path.join(local, 'session-tracker.log');
  const log = fs.openSync(logFile, 'a');
  const child = spawn(process.execPath, [path.join(root, 'server', 'server.mjs')], {
    cwd: root, detached: true, windowsHide: true, stdio: ['ignore', log, log],
    env: { ...process.env, CC_VIZ_HOST: '127.0.0.1', CC_VIZ_PORT: String(port) },
  });
  fs.closeSync(log);
  let spawnError = null;
  child.on('error', e => { spawnError = e; });
  for (let i = 0; i < 100; i++) {
    await new Promise(resolve => setTimeout(resolve, 200));
    if (spawnError || child.exitCode !== null) break;
    if ((await probe()) === 'ready') { status = 'ready'; break; }
  }
  if (status !== 'ready') {
    if (!spawnError && child.exitCode === null) child.kill();
    throw new Error(`Tracker did not become ready. Check ${logFile}${spawnError ? ': ' + spawnError.message : ''}`);
  }
  child.unref();
}
console.log(`Session tracker ready: ${url}`);
if (process.argv.includes('--open')) {
  const opener = process.platform === 'win32'
    ? spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true })
    : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' });
  opener.on('error', () => console.log(`Open ${url} in your browser.`));
  opener.unref();
}
