// Synthetic, offline fixture. Not selectable from the production office.
import { uuid, sha256 } from '../hub/core.mjs';
import { HANDOFF_STAGES } from '../hub/control-state.mjs';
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

// These receipts describe an imaginary runtime. They cannot authorize a real adapter.
export async function createSimulatedPair(store, workspaceId) {
  const taskId = uuid(), sourceRunId = uuid(), targetRunId = uuid();
  await store.transact(uuid(), [
    { type: 'task.created', data: { id: taskId, goal: '合成接班：保留旧改动', acceptance: '状态约束成立；不启动实际 agent', constraints: 'simulation only' } },
    ...[sourceRunId, targetRunId].map(id => ({ type: 'run.bound', data: { id, taskId, workspaceId, instanceId: uuid(), provider: 'fake', mode: 'simulation' } })),
    { type: 'writer.acquired', data: { runId: sourceRunId, expectedEpoch: 0 } },
  ]);
  return { taskId, sourceRunId, targetRunId, workspaceId };
}
export function fakeStopEvent(state, runId, at, changes = {}) {
  const r = state.runs[runId];
  return { type: 'run.stop-observed', at, data: { id: uuid(), runId, expectedRevision: r.revision, instanceId: r.instanceId,
    leaseEpoch: r.leaseEpoch, scope: 'process-tree', outcome: 'stopped', evidenceClass: 'synthetic', detail: 'Fake provider fixture, no OS process was inspected', ...changes } };
}
export function fakeAdvanceEvent(state, handoffId, at) {
  const h = state.handoffs[handoffId], w = state.workspaces[h.workspaceId], target = state.runs[h.targetRunId];
  const to = HANDOFF_STAGES[HANDOFF_STAGES.indexOf(h.stage) + 1];
  const extra = {
    review_required: { checkpointId: uuid(), manifestHash: sha256('fake manifest'), contentFingerprint: sha256('fake workspace bytes'),
      workspaceFingerprint: w.fingerprint, evidenceClass: 'synthetic', complete: true },
    preflighting: { targetRunId: target.id, checkpointId: h.snapshot?.checkpointId, manifestHash: h.snapshot?.manifestHash,
      taskRevision: h.taskRevision, policyRevision: h.policyRevision, confirmShare: true, expiresAt: new Date(Date.parse(at) + 60000).toISOString() },
    bootstrapping: { evidenceClass: 'synthetic', readOnlyCapable: true },
    verifying: { instanceId: target.instanceId, evidenceClass: 'synthetic', observedMode: 'read-only' },
    ready_to_activate: { checkpointId: h.snapshot?.checkpointId, manifestHash: h.snapshot?.manifestHash, taskRevision: h.taskRevision,
      unknownOperationIds: Object.values(state.operations).filter(o => state.runs[o.runId]?.workspaceId === w.id && ['intent','unknown'].includes(o.status)).map(o => o.id),
      missingCapabilities: [], contradictions: [], firstAction: '核对工作区后继续合成任务，不重放未知操作' },
    active: { instanceId: target.instanceId, workspaceFingerprint: w.fingerprint, contentFingerprint: h.snapshot?.contentFingerprint, evidenceClass: 'synthetic' },
  }[to] || {};
  return { type: 'handoff.advanced', at, data: { id: h.id, expectedRevision: h.revision, to, ...extra } };
}
