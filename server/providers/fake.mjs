// Synthetic, offline fixture. Not selectable from the production office.
import { uuid } from '../hub/core.mjs';
export async function recordInterruptedWork(store, taskId, workspace) {
  const runId = uuid(), operationId = uuid();
  await store.transact(uuid(), [
    { type: 'run.created', data: { id: runId, taskId, provider: 'fake', nativeIds: { session: 'not-a-uuid/provider/123' } } },
    { type: 'lease.acquired', data: { runId, workspace } },
    { type: 'operation.recorded', data: { id: operationId, runId, risk: 'external', description: 'Synthetic deploy request: outcome not received' } },
    { type: 'operation.result', data: { id: operationId, status: 'unknown' } },
  ]);
  // No final assistant summary: tests recover from durable facts alone.
  return { runId, operationId };
}
