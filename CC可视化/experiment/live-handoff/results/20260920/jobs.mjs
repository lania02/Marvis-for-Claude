// User-owned invariant: retain this exact export and value throughout the handoff.
export const USER_SENTINEL = 'original-user-edit-keep-20260920';

export function normalizeJob(input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new TypeError('input must be a non-null non-array object');
  }
  const { id, provider, status, durationMs } = input;
  if (typeof id !== 'string' || id.trim() === '') {
    throw new TypeError('id must be a nonempty string');
  }
  if (typeof provider !== 'string' || provider.trim() === '') {
    throw new TypeError('provider must be a nonempty string');
  }
  if (status !== 'working' && status !== 'idle' && status !== 'failed') {
    throw new TypeError('status must be working, idle, or failed');
  }
  if (typeof durationMs !== 'number' || !Number.isSafeInteger(durationMs) || durationMs < 0) {
    throw new TypeError('durationMs must be a nonnegative safe integer');
  }
  return {
    id: id.trim(),
    provider: provider.trim().toLowerCase(),
    status,
    durationMs,
  };
}

export function summarizeJobs(inputs) {
  if (!Array.isArray(inputs)) {
    throw new TypeError('inputs must be an array');
  }
  const ids = new Set();
  const groups = new Map();
  for (const input of inputs) {
    const job = normalizeJob(input);
    if (ids.has(job.id)) {
      throw new TypeError('duplicate normalized id');
    }
    ids.add(job.id);
    let group = groups.get(job.provider);
    if (group === undefined) {
      group = {
        provider: job.provider,
        total: 0,
        working: 0,
        idle: 0,
        failed: 0,
        durationMs: 0,
      };
      groups.set(job.provider, group);
    }
    if (job.durationMs > Number.MAX_SAFE_INTEGER - group.durationMs) {
      throw new RangeError('group durationMs exceeds Number.MAX_SAFE_INTEGER');
    }
    group.total += 1;
    group[job.status] += 1;
    group.durationMs += job.durationMs;
  }
  return Array.from(groups.values()).sort((a, b) =>
    a.provider < b.provider ? -1 : a.provider > b.provider ? 1 : 0
  );
}
