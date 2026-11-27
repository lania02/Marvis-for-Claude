import { test } from "node:test";
import assert from "node:assert/strict";
import { clipDeep, createBridge, eventEnvelope, sessionInfo } from "../integrations/dsh-agent-bridge/index.js";

test("bridge plugin: event envelope clips strings and drops encrypted content", () => {
  const env = eventEnvelope(
    { header: { id: "s1", cwd: "C:/x", delegationDepth: 1, origin: "subagent" }, title: "T" },
    {
      type: "tool/call",
      seq: 7,
      time: 1_700_000_000_000,
      data: {
        name: "pwsh",
        arguments: "x".repeat(5000),
        encrypted_content: "should-not-leave-the-host",
        nested: { deep: { deeper: "ok" } },
      },
    },
  );
  assert.equal(env.session.id, "s1");
  assert.equal(env.session.delegationDepth, 1);
  assert.equal(env.event.type, "tool/call");
  assert.ok(env.event.data.arguments.length <= 1501);
  assert.equal(env.event.data.encrypted_content, undefined);
  assert.equal(env.event.data.nested.deep.deeper, "ok");
  assert.equal(eventEnvelope({ header: { id: "s1" } }, { nope: true }), null);
});

test("bridge plugin: sessionInfo tolerates missing headers", () => {
  assert.deepEqual(sessionInfo(null), { id: null, cwd: "", title: "", origin: null, delegationDepth: 0, parentId: null });
  assert.equal(clipDeep({ a: "b" }).a, "b");
});

test("bridge plugin: unreachable hub keeps events buffered", async () => {
  const warnings = [];
  const bridge = createBridge({ hubUrl: "http://127.0.0.1:9", logger: { warn: (m) => warnings.push(m) } });
  bridge.send({ v: 1, kind: "event", session: { id: "s1" }, event: { type: "turn/start", time: Date.now(), data: {} } });
  await bridge.flush().catch(() => {});
  assert.ok(bridge.pending >= 1);
  assert.equal(warnings.length >= 1, true);
  await bridge.stop();
});
