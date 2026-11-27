import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, mkdir, writeFile, rm, realpath, symlink, copyFile } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createDarkTideServer, APP_ID, HEALTH_PATH, parsePort } from '../server.mjs';

const executeFile = promisify(execFile);
const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const serverPath = fileURLToPath(new URL('../server.mjs', import.meta.url));
const launcherPath = fileURLToPath(new URL('../Start-Dark-Tide.ps1', import.meta.url));

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return server.address().port;
}

async function close(server) {
  await new Promise(resolve => server.close(resolve));
}

function request(port, requestPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const outgoing = http.request({ hostname: '127.0.0.1', port, path: requestPath, method }, incoming => {
      const chunks = [];
      incoming.on('data', chunk => chunks.push(chunk));
      incoming.on('end', () => resolve({
        status: incoming.statusCode,
        headers: incoming.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
      incoming.on('error', reject);
    });
    outgoing.on('error', reject);
    outgoing.end();
  });
}

test('local server handles Unicode, query strings, methods, and traversal safely', async t => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'dark-tide 中文 test-'));
  const root = path.join(temporary, 'project with spaces');
  await mkdir(root);
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'index.html'), '<h1>暗潮</h1>');
  await writeFile(path.join(root, 'src', 'main.js'), 'export const ready = true;');
  await writeFile(path.join(root, 'style.css'), 'body { margin: 0; }');
  await writeFile(path.join(root, '中文 file.html'), '中文文件');
  await writeFile(path.join(temporary, 'secret.html'), 'outside root');
  await writeFile(path.join(root, '.secret.html'), 'hidden');
  const server = createDarkTideServer(root);
  const port = await listen(server);
  t.after(async () => {
    await close(server);
    await rm(temporary, { recursive: true, force: true });
  });

  await t.test('only listens on IPv4 loopback', () => {
    assert.equal(server.address().address, '127.0.0.1');
  });
  await t.test('serves home, encoded Unicode names, and query strings', async () => {
    const home = await request(port, '/?wallpaper=1');
    assert.equal(home.status, 200);
    assert.equal(home.body, '<h1>暗潮</h1>');
    assert.equal(home.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal((await request(port, `/${encodeURIComponent('中文 file.html')}?x=%ZZ`)).body, '中文文件');
    assert.match((await request(port, '/src/main.js?rev=2')).headers['content-type'], /^text\/javascript/);
    assert.match((await request(port, '/style.css')).headers['content-type'], /^text\/css/);
  });
  await t.test('HEAD preserves GET length without a body, including errors and health', async () => {
    const head = await request(port, '/', 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.body, '');
    assert.equal(Number(head.headers['content-length']), Buffer.byteLength('<h1>暗潮</h1>'));
    const missing = await request(port, '/missing', 'HEAD');
    assert.equal(missing.status, 404);
    assert.equal(missing.body, '');
    assert.equal((await request(port, HEALTH_PATH, 'HEAD')).body, '');
  });
  await t.test('health identifies the exact canonical project', async () => {
    const health = JSON.parse((await request(port, `${HEALTH_PATH}?check=1`)).body);
    assert.deepEqual(health, { app: APP_ID, version: 1, projectPath: await realpath(root), pid: process.pid });
  });
  await t.test('rejects unsupported methods', async () => {
    const result = await request(port, '/', 'POST');
    assert.equal(result.status, 405);
    assert.equal(result.headers.allow, 'GET, HEAD');
  });
  await t.test('blocks raw and encoded traversal, malformed encoding, backslashes, and Windows drive syntax', async () => {
    for (const candidate of ['/../secret.html', '/%2e%2e/secret.html', '/src/%2e%2e/%2e%2e/secret.html', '/%2e%2e%2fsecret.html']) {
      assert.equal((await request(port, candidate)).status, 403, candidate);
    }
    for (const candidate of ['/%ZZ', '/%00', '/..%5csecret.html', '/C%3a/secret.html']) {
      assert.equal((await request(port, candidate)).status, 400, candidate);
    }
    assert.equal((await request(port, '/.secret.html')).status, 404);
    assert.equal((await request(port, '/src/')).status, 404);
  });
  await t.test('blocks a symlink or Windows junction that leads outside the project', async t => {
    try {
      await symlink(temporary, path.join(root, 'outside'), process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      if (error.code === 'EPERM' || error.code === 'EACCES') return t.skip('No permission to create a symlink');
      throw error;
    }
    assert.equal((await request(port, '/outside/secret.html')).status, 403);
  });
});

test('port configuration is explicit and rejects invalid input', () => {
  assert.equal(parsePort([], {}), 4319);
  assert.equal(parsePort([], { PORT: '4321' }), 4321);
  assert.equal(parsePort(['--port', '4322'], { PORT: '4321' }), 4322);
  assert.equal(parsePort(['--port=4323'], {}), 4323);
  for (const argumentsList of [['--port'], ['--port=0'], ['--port=-1'], ['--port=65536'], ['--port=1.5'], ['--wrong']]) {
    assert.throws(() => parsePort(argumentsList, {}));
  }
});

test('CLI fails clearly on an occupied port and leaves the existing server intact', async t => {
  const sentinel = http.createServer((_request, response) => response.end('existing server'));
  const port = await listen(sentinel);
  t.after(() => close(sentinel));
  await assert.rejects(executeFile(process.execPath, [serverPath, '--port', String(port)]), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /already in use/);
    return true;
  });
  assert.equal((await request(port, '/')).body, 'existing server');
});

test('Windows launcher reuses only the verified project and rejects an unrelated service', { skip: process.platform !== 'win32' }, async t => {
  const command = ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', launcherPath, '-NoBrowser'];
  const ownServer = createDarkTideServer(projectRoot);
  const ownPort = await listen(ownServer);
  t.after(() => close(ownServer));
  const reused = await executeFile('powershell.exe', [...command, '-Port', String(ownPort)], { windowsHide: true });
  assert.match(reused.stdout, /Reusing Dark Tide/);
  assert.equal(JSON.parse((await request(ownPort, HEALTH_PATH)).body).pid, process.pid);

  const unrelated = http.createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ app: APP_ID, version: 1, projectPath: 'C:\\some other project', pid: process.pid }));
  });
  const unrelatedPort = await listen(unrelated);
  t.after(() => close(unrelated));
  await assert.rejects(executeFile('powershell.exe', [...command, '-Port', String(unrelatedPort)], { windowsHide: true }), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /different or\s+unverified service/);
    return true;
  });
  assert.equal((await request(unrelatedPort, '/')).status, 200);
});

test('Windows launcher starts its own hidden server from a Unicode path with spaces', { skip: process.platform !== 'win32' }, async t => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'dark-tide 启动 test-'));
  await copyFile(serverPath, path.join(temporary, 'server.mjs'));
  await copyFile(launcherPath, path.join(temporary, 'Start-Dark-Tide.ps1'));
  await writeFile(path.join(temporary, 'index.html'), 'launcher fixture');
  const reservation = http.createServer();
  const port = await listen(reservation);
  await close(reservation);
  const canonicalRoot = await realpath(temporary);
  let ownedPid;
  t.after(async () => {
    // Only this test's newly created server can match its unique temporary root.
    try {
      const health = JSON.parse((await request(port, HEALTH_PATH)).body);
      if (health.app === APP_ID && health.projectPath === canonicalRoot && health.pid !== process.pid) {
        ownedPid = health.pid;
      }
    } catch { /* It may already have exited. */ }
    if (ownedPid) {
      try { process.kill(ownedPid); } catch (error) { if (error.code !== 'ESRCH') throw error; }
      for (let attempt = 0; attempt < 30; attempt += 1) {
        try { process.kill(ownedPid, 0); } catch { break; }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  // Avoid pipe inheritance from the deliberately persistent background process.
  const exitCode = await new Promise((resolve, reject) => {
    const launcher = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(temporary, 'Start-Dark-Tide.ps1'), '-NoBrowser', '-Port', String(port),
    ], { windowsHide: true, stdio: 'ignore', signal: AbortSignal.timeout(20_000) });
    launcher.once('error', reject);
    launcher.once('exit', resolve);
  });
  assert.equal(exitCode, 0);
  const health = JSON.parse((await request(port, HEALTH_PATH)).body);
  assert.equal(health.projectPath, canonicalRoot);
  assert.equal(health.app, APP_ID);
  ownedPid = health.pid;
  assert.equal((await request(port, '/')).body, 'launcher fixture');
});
