import { test } from "node:test";
import assert from "node:assert/strict";
import { bridgePayloadToEvents, dafeiyuMessagesToEvents } from "../server/mission/providers/dsh.mjs";

test("dsh: dafeiyu WAITING maps to a non-resolvable question", () => {
  const events = dafeiyuMessagesToEvents({
    kind: "state",
    sessionId: "s1",
    state: "WAITING",
    message: "需要你确认",
    project: "proj",
    timestamp: 1_700_000_000_000,
  });
  const types = events.map((e) => e.type);
  assert.ok(types.includes("session.upsert"));
  assert.ok(types.includes("attention.set"));
  const att = events.find((e) => e.type === "attention.set");
  assert.equal(att.data.kind, "question");
  assert.equal(att.data.resolvable, false);
  assert.equal(events[0].sessionKey, "dsh:s1");
});

test("dsh: dafeiyu WORKING and SUCCESS map to phase changes", () => {
  const working = dafeiyuMessagesToEvents({ kind: "state", sessionId: "s2", state: "WORKING", toolName: "pwsh", message: "跑测试" });
  const phase = working.find((e) => e.type === "phase.set");
  assert.equal(phase.data.phase, "acting");
  assert.equal(phase.data.activity.tool, "pwsh");

  const done = dafeiyuMessagesToEvents({ kind: "state", sessionId: "s2", state: "SUCCESS", message: "完成" });
  assert.ok(done.some((e) => e.type === "phase.set" && e.data.phase === "done"));
  assert.ok(done.some((e) => e.type === "attention.clear"));
});

test("dsh: tasks payload yields one upsert per session", () => {
  const events = dafeiyuMessagesToEvents({
    kind: "tasks",
    tasks: [
      { sessionId: "a", state: "WORKING", project: "P1", task: "改代码" },
      { sessionId: "b", state: "WAITING", project: "P2", message: "等确认" },
    ],
  });
  const upserts = events.filter((e) => e.type === "session.upsert");
  assert.equal(upserts.length, 2);
  assert.ok(events.some((e) => e.type === "attention.set" && e.sessionKey === "dsh:b"));
});

test("dsh: bridge event normalizes tool call/result and session tree", () => {
  const started = bridgePayloadToEvents({
    kind: "event",
    session: { id: "s1", cwd: "C:/x", title: "T", delegationDepth: 1 },
    event: { type: "tool/call", seq: 3, time: 1_700_000_000_000, data: { callId: "c1", name: "pwsh", arguments: '{"command":"npm test"}' } },
  });
  const upsert = started.find((e) => e.type === "session.upsert");
  assert.equal(upsert.data.subagent, true);
  assert.ok(started.some((e) => e.type === "tool.started" && e.data.name === "pwsh"));

  const finished = bridgePayloadToEvents({
    kind: "event",
    session: { id: "s1" },
    event: {
      type: "tool/result",
      seq: 4,
      time: 1_700_000_000_100,
      data: { toolCallId: "c1", message: { isError: false, content: [{ type: "text", text: "ok" }] } },
    },
  });
  const fin = finished.find((e) => e.type === "tool.finished");
  assert.equal(fin.data.ok, true);
  assert.equal(fin.data.id, "c1");
});

test("dsh: bridge snapshot and batch payloads both work", () => {
  const snap = bridgePayloadToEvents({ kind: "snapshot", sessions: [{ id: "s1" }, { id: "s2", cwd: "C:/y" }] });
  assert.equal(snap.filter((e) => e.type === "session.upsert").length, 2);

  const batch = bridgePayloadToEvents({
    kind: "batch",
    items: [
      { kind: "event", session: { id: "s1" }, event: { type: "turn/start", time: 1, data: {} } },
      { kind: "event", session: { id: "s1" }, event: { type: "turn/end", time: 2, data: { reason: { kind: "aborted" } } } },
    ],
  });
  assert.ok(batch.some((e) => e.type === "turn.started"));
  const end = batch.find((e) => e.type === "turn.finished");
  assert.equal(end.data.reason, "aborted");
});
