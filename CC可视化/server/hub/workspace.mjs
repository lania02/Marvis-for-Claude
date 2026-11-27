import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { requireThat, sha256, canonical } from './core.mjs';

const exec = promisify(execFile);
export const LIMITS = { fileBytes: 1024 * 1024, totalBytes: 32 * 1024 * 1024, entries: 5000 };
const SKIP_DIR = new Set(['.git', '.agent-hub', 'node_modules', '.claude', '.codex', '.kimi', '.gstack']);
export function normalized(file) { return process.platform === 'win32' ? file.toLowerCase() : file; }
export async function rootOf(root) {
  const real = await fs.realpath(path.resolve(root));
  requireThat((await fs.stat(real)).isDirectory(), 'INVALID_ROOT', 'Project root must be a directory');
  return real;
}
export function relativePath(rel) {
  requireThat(typeof rel === 'string' && rel && !path.isAbsolute(rel) && !/^[a-z]:/i.test(rel) && !rel.includes('\\') &&
    rel.split('/').every(s => s && s !== '.' && s !== '..' && !/[<>:"|?*\x00-\x1f]/.test(s) &&
      !/[. ]$/.test(s) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])($|\.)/i.test(s)),
  'PATH_NOT_ALLOWED', 'Expected a safe project-relative path');
  return rel;
}
export async function safePath(root, rel, { missing = false } = {}) {
  relativePath(rel);
  let current = root;
  for (const part of rel.split('/')) {
    current = path.join(current, part);
    try {
      const stat = await fs.lstat(current);
      requireThat(!stat.isSymbolicLink(), 'PATH_NOT_ALLOWED', 'Links/junctions are not allowed');
      const actual = await fs.realpath(current);
      const within = path.relative(root, actual);
      requireThat(!within.startsWith('..' + path.sep) && within !== '..' && !path.isAbsolute(within),
        'PATH_NOT_ALLOWED', 'Path escaped registered root');
    } catch (e) { if (missing && e.code === 'ENOENT') continue; throw e; }
  }
  return current;
}
export function excluded(rel) {
  const parts = rel.split('/');
  if (parts.some(p => SKIP_DIR.has(p.toLowerCase()))) return 'private-or-generated-directory';
  const base = parts.at(-1).toLowerCase();
  if (/^\.env($|\.)/.test(base) || /\.(pem|key|p12|pfx|log)$/.test(base) ||
      /^(id_rsa|id_ed25519|credentials.*|secrets.*|auth\.json|token.*)$/.test(base)) return 'sensitive-file-name';
  return null;
}
export function containsSecret(bytes) {
  const s = bytes.toString('utf8');
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk|ghp|github_pat)-?[A-Za-z0-9_]{24,}|(?:api[_-]?key|access[_-]?token|password)\s*[=:]\s*["']?[A-Za-z0-9_\-/+]{20,}/i.test(s);
}
async function readFile(root, rel, limits) {
  const file = await safePath(root, rel);
  const a = await fs.lstat(file);
  requireThat(a.isFile() && a.size <= limits.fileBytes, 'FILE_TOO_LARGE', 'Not a regular small file');
  const h = await fs.open(file, 'r');
  try {
    const stat = await h.stat();
    requireThat(stat.size <= limits.fileBytes, 'FILE_TOO_LARGE', 'File grew during capture');
    const bytes = Buffer.alloc(stat.size + 1);
    let used = 0;
    while (used < bytes.length) {
      const { bytesRead } = await h.read(bytes, used, bytes.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    const b = await h.stat();
    requireThat(used === stat.size && a.ino === stat.ino && a.size === b.size && a.mtimeMs === b.mtimeMs,
      'WORKSPACE_CHANGED', 'File changed during capture');
    await safePath(root, rel);
    return { bytes: bytes.subarray(0, used), mode: stat.mode };
  } finally { await h.close(); }
}
async function git(root, args) {
  const { stdout } = await exec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args],
    { cwd: root, windowsHide: true, encoding: 'buffer', maxBuffer: 8 * 1024 * 1024, timeout: 15000 });
  return stdout;
}
async function gitInfo(root) {
  try {
    const top = (await git(root, ['rev-parse', '--show-toplevel'])).toString().trim();
    if (normalized(await rootOf(top)) !== normalized(root)) return { kind: 'nested', limitation: 'Register the repository root to capture the index' };
    const head = await git(root, ['rev-parse', '--verify', 'HEAD']).then(x => x.toString().trim()).catch(() => null);
    const status = (await git(root, ['status', '--porcelain=v2', '-z', '--untracked-files=all'])).toString('utf8');
    const index = (await git(root, ['ls-files', '--stage', '-z'])).toString('utf8');
    const ignored = (await git(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'])).toString('utf8');
    return { kind: 'git', head, status, index, ignored };
  } catch (e) {
    // Not-a-repository is distinguished from IO/command failures: never claim a complete Git snapshot on failure.
    if (/not a git repository/i.test(String(e.stderr || ''))) return { kind: 'none' };
    return { kind: 'unavailable', limitation: 'Git metadata could not be read' };
  }
}

export async function captureWorkspace(inputRoot, customLimits = {}) {
  const root = await rootOf(inputRoot), limits = { ...LIMITS, ...customLimits };
  const files = [], omitted = [], contents = new Map();
  let ignored = [];
  let total = 0, count = 0;
  async function add(rel, content, mode, area = 'files') {
    if (content.length > limits.fileBytes || total + content.length > limits.totalBytes) {
      omitted.push({ path: rel, area, reason: 'size-limit' }); return;
    }
    if (containsSecret(content)) { omitted.push({ path: rel, area, reason: 'possible-secret' }); return; }
    total += content.length;
    const name = `${area}/${rel}`;
    files.push({ path: rel, area, sha256: sha256(content), size: content.length, mode });
    contents.set(name, content);
  }
  async function walk(dir, prefix = '') {
    const entries = (await fs.readdir(dir, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      const rel = prefix + entry.name;
      requireThat(++count <= limits.entries, 'WORKSPACE_TOO_LARGE', 'Entry limit reached; narrow the workspace');
      const reason = excluded(rel);
      if (reason) { if (entry.name !== '.agent-hub' && entry.name !== '.git') omitted.push({ path: rel, reason }); continue; }
      if (ignored.some(p => p.endsWith('/') ? (rel + '/').startsWith(p) : p === rel)) {
        omitted.push({ path: rel, reason: 'git-ignored' }); continue;
      }
      if (entry.isSymbolicLink()) { omitted.push({ path: rel, reason: 'link' }); continue; }
      try {
        const file = await safePath(root, rel);
        if (entry.isDirectory()) await walk(file, rel + '/');
        else if (entry.isFile()) { const data = await readFile(root, rel, limits); await add(rel, data.bytes, data.mode); }
        else omitted.push({ path: rel, reason: 'special-file' });
      } catch (e) {
        if (['PATH_NOT_ALLOWED','FILE_TOO_LARGE','ENOENT','EACCES','WORKSPACE_CHANGED'].includes(e.code)) omitted.push({ path: rel, reason: e.code });
        else throw e;
      }
    }
  }
  const before = await gitInfo(root);
  if (before.kind === 'git') ignored = before.ignored.split('\0').filter(Boolean);
  await walk(root);
  if (before.kind === 'git') {
    for (const item of before.index.split('\0').filter(Boolean)) {
      const tab = item.indexOf('\t');
      const [mode, oid, stage] = item.slice(0, tab).split(' '), rel = item.slice(tab + 1);
      relativePath(rel);
      if (excluded(rel)) { omitted.push({ path: rel, area: 'index', reason: excluded(rel) }); continue; }
      if (stage !== '0' || !/^100[0-7]{3}$/.test(mode)) {
        omitted.push({ path: rel, area: 'index', reason: 'unmerged-link-or-submodule' }); continue;
      }
      requireThat(/^[0-9a-f]{40,64}$/.test(oid), 'GIT_INVALID', 'Invalid Git object ID');
      const size = Number((await git(root, ['cat-file', '-s', oid])).toString());
      if (size > limits.fileBytes || size + total > limits.totalBytes) { omitted.push({ path: rel, area: 'index', reason: 'size-limit' }); continue; }
      await add(rel, await git(root, ['cat-file', 'blob', oid]), parseInt(mode, 8), 'index');
    }
  }
  const after = await gitInfo(root);
  const gitStable = canonical(before) === canonical(after);
  const metadata = { root, git: after, files, omitted, totalBytes: total, gitStable };
  return { ...metadata, fingerprint: sha256(canonical(metadata)), contents };
}
