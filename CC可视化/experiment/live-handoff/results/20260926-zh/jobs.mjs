// 用户已有改动：下面的中文哨兵与注释必须逐字保留。
export const USER_SENTINEL = '用户原有修改：保留章鱼工位🎮—不覆盖';

export function normalizeJob(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('input must be a non-null, non-array object');
  }
  const { id, provider, status, durationMs } = input;
  if (typeof id !== 'string') {
    throw new TypeError('id must be a string');
  }
  const normalizedId = id.trim();
  if (normalizedId === '') {
    throw new TypeError('id must be non-empty after trimming');
  }
  if (typeof provider !== 'string') {
    throw new TypeError('provider must be a string');
  }
  const normalizedProvider = provider.trim().toLowerCase();
  if (normalizedProvider === '') {
    throw new TypeError('provider must be non-empty after trimming');
  }
  if (status !== 'working' && status !== 'idle' && status !== 'failed') {
    throw new TypeError('status must be exactly "working", "idle" or "failed"');
  }
  if (
    typeof durationMs !== 'number' ||
    !Number.isSafeInteger(durationMs) ||
    durationMs < 0
  ) {
    throw new TypeError('durationMs must be a non-negative safe integer');
  }
  return {
    id: normalizedId,
    provider: normalizedProvider,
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
      throw new RangeError('durationMs total exceeds Number.MAX_SAFE_INTEGER');
    }
    group.total += 1;
    group[job.status] += 1;
    group.durationMs += job.durationMs;
  }
  return Array.from(groups.values()).sort((a, b) => {
    if (a.provider < b.provider) return -1;
    if (a.provider > b.provider) return 1;
    return 0;
  });
}
