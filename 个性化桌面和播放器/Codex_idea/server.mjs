import http from 'node:http';
import { createReadStream, realpathSync } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ID = 'dark-tide-local-server';
export const HEALTH_PATH = '/__dark_tide_health';
const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};
const privateNames = new Set(['logs', 'tests', 'node_modules', 'server.mjs', 'package.json', 'package-lock.json', 'readme.md']);

function insideRoot(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function reply(request, response, status, body, type = 'text/plain; charset=utf-8', extraHeaders = {}) {
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

export function createDarkTideServer(rootDirectory = projectDirectory) {
  const root = realpathSync(rootDirectory);
  const server = http.createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      reply(request, response, 405, 'Method not allowed\n', undefined, { Allow: 'GET, HEAD' });
      return;
    }

    let pathname;
    try {
      // Decode before resolving: WHATWG URL would silently normalize dot segments.
      const rawPath = (request.url ?? '').split('?')[0];
      if (!rawPath.startsWith('/') || rawPath.startsWith('//')) throw new Error('Invalid request target');
      pathname = decodeURIComponent(rawPath);
      if (/[\\\0:]/.test(pathname)) throw new Error('Invalid path');
    } catch {
      reply(request, response, 400, 'Invalid URL path\n');
      return;
    }

    const parts = pathname.split('/').filter(Boolean);
    if (parts.some(part => part === '..' || part === '.')) {
      reply(request, response, 403, 'Forbidden path\n');
      return;
    }
    if (pathname === HEALTH_PATH) {
      reply(request, response, 200, JSON.stringify({
        app: APP_ID,
        version: 1,
        projectPath: root,
        pid: process.pid,
      }), 'application/json; charset=utf-8');
      return;
    }
    if (parts.some(part => part.startsWith('.') || privateNames.has(part.toLowerCase())) || /\.ps1$/i.test(pathname)) {
      reply(request, response, 404, 'Not found\n');
      return;
    }

    const candidate = path.resolve(root, pathname === '/' ? 'index.html' : pathname.slice(1));
    if (!insideRoot(root, candidate)) {
      reply(request, response, 403, 'Forbidden path\n');
      return;
    }

    try {
      // Resolve symlinks/junctions as well as textual traversal before serving.
      const filename = await realpath(candidate);
      if (!insideRoot(root, filename)) {
        reply(request, response, 403, 'Forbidden path\n');
        return;
      }
      const info = await stat(filename);
      if (!info.isFile()) {
        reply(request, response, 404, 'Not found\n');
        return;
      }
      response.writeHead(200, {
        'Content-Type': mimeTypes[path.extname(filename).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      if (request.method === 'HEAD') {
        response.end();
      } else {
        const stream = createReadStream(filename);
        stream.on('error', () => response.destroy());
        response.on('close', () => stream.destroy());
        stream.pipe(response);
      }
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
        reply(request, response, 404, 'Not found\n');
      } else if (error.code === 'EACCES' || error.code === 'EPERM') {
        reply(request, response, 403, 'Forbidden path\n');
      } else {
        console.error('[Dark Tide] File request failed:', error.message);
        reply(request, response, 500, 'Unable to read local file\n');
      }
    }
  });
  return server;
}

export function parsePort(argumentsList = process.argv.slice(2), environment = process.env) {
  let value = environment.PORT ?? '4319';
  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (argument === '--port') value = argumentsList[++index];
    else if (argument.startsWith('--port=')) value = argument.slice(7);
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if (!/^\d+$/.test(String(value)) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error('Port must be an integer between 1 and 65535. Use --port 4320 or PORT.');
  }
  return Number(value);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.slice(2).join(' ') === '--print-project-path') {
      // JSON escapes preserve Unicode even under legacy Windows console encodings.
      console.log(JSON.stringify(realpathSync(projectDirectory)).replace(/[\u007f-\uffff]/g,
        character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`));
    } else {
      const port = parsePort();
      const server = createDarkTideServer();
      server.on('error', error => {
        const reason = error.code === 'EADDRINUSE'
          ? `Port ${port} is already in use. No existing process was changed. Choose another port with --port.`
          : `Cannot start local server: ${error.message}`;
        console.error(`[Dark Tide] ${reason}`);
        process.exitCode = 1;
      });
      server.listen(port, '127.0.0.1', () => {
        console.log(`[Dark Tide] http://127.0.0.1:${port}/`);
        console.log(`[Dark Tide] Project: ${realpathSync(projectDirectory)}`);
        console.log('[Dark Tide] Press Ctrl+C to stop this server.');
      });
    }
  } catch (error) {
    console.error(`[Dark Tide] ${error.message}`);
    process.exitCode = 1;
  }
}
