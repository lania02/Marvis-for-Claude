// Local log sink for the M0 probe. Binds 127.0.0.1 only, accepts POST /log from any Origin (including `null`
// from file:// pages), echoes back the Origin it saw, and appends every report to probe/logs/*.jsonl.
import { createServer } from 'node:http';
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'logs');
mkdirSync(dir, { recursive: true });
const file = join(dir, `probe-${new Date().toISOString().slice(0, 10)}.jsonl`);
const PORT = 47831;

createServer((req, res) => {
  const origin = req.headers.origin ?? null;
  res.setHeader('Access-Control-Allow-Origin', origin ?? '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (req.method === 'POST' && req.url === '/log') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 5e6) req.destroy(); });
    req.on('end', () => {
      appendFileSync(file, JSON.stringify({ receivedAt: new Date().toISOString(), origin, host: req.headers.host, report: JSON.parse(body || '{}') }) + '\n');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, origin }));
    });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('metastable probe log server\n');
}).listen(PORT, '127.0.0.1', () => console.log(`probe log server on http://127.0.0.1:${PORT} → ${file}`));
