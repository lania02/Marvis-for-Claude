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
  throw new Error('TODO summarizeJobs');
}
