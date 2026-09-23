import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { HubError, canonical, sha256, uuid, requireThat, initialState, reduce, text } from './core.mjs';
import { safePath, rootOf } from './workspace.mjs';

const MAX_RECORD = 2 * 1024 * 1024;
const HOST = os.hostname();
const clone = value => structuredClone(value);

export async function durableNew(file, content) {
  const h = await fs.open(file, 'wx', 0o600);
  try { await h.writeFile(content); await h.sync(); } finally { await h.close(); }
}

export async function readJournal(directory) {
  const eventsDir = await safePath(directory, 'events', { missing: true });
  const files = (await fs.readdir(eventsDir).catch(e => { if (e.code === 'ENOENT') return []; throw e; }))
    .filter(n => /^\d{6}\.jsonl$/.test(n)).sort();
  let state = initialState(), seq = 0, previous = null, tail = null;
  const requests = new Map();
  for (let f = 0; f < files.length; f++) {
    const file = files[f];
    requireThat(Number(file.slice(0, 6)) === f + 1, 'JOURNAL_CORRUPT', 'Missing journal segment');
    const raw = await fs.readFile(await safePath(directory, `events/${file}`));
    const end = raw.lastIndexOf(10) + 1;
    const complete = raw.subarray(0, end).toString('utf8');
    let first = true;
    for (const line of complete.split('\n').filter(Boolean)) {
      requireThat(Buffer.byteLength(line) <= MAX_RECORD, 'JOURNAL_CORRUPT', 'Oversized journal record');
      let frame;
      try { frame = JSON.parse(line); } catch { throw new HubError('JOURNAL_CORRUPT', 'Invalid JSON before journal tail'); }
      const { payload, hash } = frame;
      requireThat(hash === sha256(canonical(payload)) && payload.version === 1 && payload.seq === seq + 1 && payload.previous === previous,
        'JOURNAL_CORRUPT', 'Journal sequence/hash mismatch');
      if (first && tail) {
        requireThat(canonical(payload.recoveryOf) === canonical(tail), 'JOURNAL_CORRUPT', 'Unacknowledged damaged tail');
        tail = null;
      } else requireThat(!payload.recoveryOf, 'JOURNAL_CORRUPT', 'Unexpected recovery link');
      requireThat(!requests.has(payload.requestId), 'JOURNAL_CORRUPT', 'Duplicate transaction request ID');
      try { for (const event of payload.events) state = reduce(state, event); }
      catch (e) { throw new HubError('JOURNAL_CORRUPT', `Invalid event replay: ${e.message}`); }
      requests.set(payload.requestId, { digest: payload.digest, seq: payload.seq, events: payload.events });
      seq = payload.seq; previous = hash; first = false;
    }
    if (raw.length > end) {
      requireThat(!tail, 'JOURNAL_CORRUPT', 'Multiple unlinked damaged segments');
      tail = { file, sha256: sha256(raw), validBytes: end };
    } else if (first && f !== files.length - 1) {
      throw new HubError('JOURNAL_CORRUPT', 'Empty intermediate segment');
    }
  }
  // An empty final segment can remain after open succeeded but write failed.
  const segment = tail && tail.file === files.at(-1) ? files.length + 1 : Math.max(1, files.length);
  return { state, seq, previous, requests, tail, segment };
}

// No auto-stealing or killing: dead locks require an explicit nonce-matched recovery.
export async function recoverLock(directory, expectedNonce) {
  directory = await rootOf(directory);
  const file = await safePath(directory, 'lock.json');
  const original = await fs.readFile(file, 'utf8');
  const lock = JSON.parse(original);
  requireThat(lock.version === 1 && lock.nonce === expectedNonce && lock.host === HOST &&
    Number.isSafeInteger(lock.pid) && lock.pid > 0, 'LOCK_UNCERTAIN', 'Lock identity mismatch');
  let absent = false;
  try { process.kill(lock.pid, 0); } catch (e) { absent = e.code === 'ESRCH'; }
  requireThat(absent, 'LOCK_UNCERTAIN', 'Owner is live or cannot be verified; not removing lock');
  requireThat((await fs.readFile(await safePath(directory, 'lock.json'), 'utf8')) === original, 'LOCK_UNCERTAIN', 'Lock changed');
  await fs.rename(file, path.join(directory, `lock-recovered-${uuid()}.json`));
}

export async function openStore(directory, { beforeSync } = {}) {
  directory = path.resolve(directory);
  await fs.mkdir(directory, { recursive: true });
  directory = await rootOf(directory);
  await fs.mkdir(await safePath(directory, 'events', { missing: true }), { recursive: true });
  const lock = { version: 1, host: HOST, pid: process.pid, nonce: uuid(), at: new Date().toISOString() };
  const lockPath = path.join(directory, 'lock.json');
  try { await durableNew(lockPath, JSON.stringify(lock)); }
  catch (e) {
    if (e.code === 'EEXIST') throw new HubError('STORE_LOCKED', 'Store already locked; inspect owner, never kill by PID alone');
    throw e;
  }
  let loaded;
  try { loaded = await readJournal(directory); }
  catch (e) { await fs.unlink(lockPath); throw e; }
  let { state, seq, previous, requests, tail, segment } = loaded;
  let queue = Promise.resolve(), closing = false, poisoned = false;
  function transact(requestId, events) {
    text(requestId, 'requestId', 128);
    const frozen = clone(events);
    requireThat(Array.isArray(frozen) && frozen.length > 0 && frozen.length <= 100, 'INVALID_INPUT', 'Expected 1–100 events');
    const digest = sha256(canonical(frozen));
    requireThat(!closing, 'STORE_CLOSED', 'Store is closing');
    const work = queue.then(async () => {
      requireThat(!poisoned, 'STORAGE_UNAVAILABLE', 'Previous write outcome uncertain; close and reopen');
      const existing = requests.get(requestId);
      if (existing) {
        requireThat(existing.digest === digest, 'IDEMPOTENCY_CONFLICT', 'requestId reused with a different payload');
        return clone(existing);
      }
      const next = clone(state);
      for (const event of frozen) reduce(next, event);
      const payload = { version: 1, seq: seq + 1, previous, requestId, digest, events: frozen, recoveryOf: tail };
      const hash = sha256(canonical(payload));
      const bytes = Buffer.from(JSON.stringify({ payload, hash }) + '\n');
      requireThat(bytes.length <= MAX_RECORD, 'INPUT_TOO_LARGE', 'Transaction exceeds journal record limit');
      let h;
      try {
        h = await fs.open(await safePath(directory, `events/${String(segment).padStart(6, '0')}.jsonl`, { missing: true }), 'a', 0o600);
        await h.writeFile(bytes);
        if (beforeSync) await beforeSync(); // deterministic IO fault injection in offline tests
        await h.sync();
      } catch (e) {
        poisoned = true;
        throw new HubError('STORAGE_UNAVAILABLE', `Write outcome uncertain: ${e.code || e.message}`);
      } finally { await h?.close(); }
      state = next; seq++; previous = hash; tail = null;
      const receipt = { digest, seq, events: frozen };
      requests.set(requestId, receipt);
      return clone(receipt);
    });
    queue = work.catch(() => {});
    return work;
  }
  return {
    directory, transact,
    snapshot: () => clone(state),
    info: () => ({ seq, hash: previous, recoveredTail: tail, poisoned }),
    async close() {
      if (closing) return queue;
      closing = true; await queue;
      // Lock deletion is narrowly scoped to the exact lock this instance owns.
      const current = JSON.parse(await fs.readFile(lockPath, 'utf8'));
      requireThat(current.nonce === lock.nonce, 'LOCK_UNCERTAIN', 'Store lock was replaced');
      await fs.unlink(lockPath);
    },
  };
}
