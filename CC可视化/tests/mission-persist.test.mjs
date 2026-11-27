import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPersistence } from "../server/mission/persist.mjs";
import { createStore } from "../server/mission/store.mjs";

test("persist: events rebuild state across store instances", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-viz-persist-"));
  const persist = createPersistence({ dir, retentionDays: 7 });
  const key = "dsh:s1";

  persist.append({ v: 1, at: "2026-01-01T00:00:00.000Z", provider: "dsh", sessionKey: key, type: "session.upsert", data: { nativeId: "s1", title: "task" } });
  persist.append({ v: 1, at: "2026-01-01T00:00:01.000Z", provider: "dsh", sessionKey: key, type: "phase.set", data: { phase: "acting" } });

  const storeA = createStore();
  const loadedA = persist.load();
  const restoredA = storeA.hydrate(loadedA);
  assert.equal(restoredA.replayed, 2);
  assert.equal(storeA.snapshot().sessions[0].phase, "acting");

  persist.saveSnapshot(storeA.snapshot());
  persist.append({ v: 1, at: "2026-01-01T00:00:02.000Z", provider: "dsh", sessionKey: key, type: "phase.set", data: { phase: "done" } });

  const storeB = createStore();
  const loadedB = persist.load();
  const restoredB = storeB.hydrate(loadedB);
  assert.equal(restoredB.restored, 1);
  assert.equal(restoredB.replayed, 1);
  assert.equal(storeB.snapshot().sessions[0].phase, "done");
  assert.equal(persist.info().files >= 2, true);

  fs.rmSync(dir, { recursive: true, force: true });
});

test("persist: corrupt lines are skipped without losing the rest", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-viz-persist-"));
  const persist = createPersistence({ dir });
  persist.append({ v: 1, at: "2026-01-01T00:00:00.000Z", provider: "codex", sessionKey: "codex:t1", type: "session.upsert", data: { nativeId: "t1" } });
  fs.appendFileSync(persist.fileFor(new Date()), "{ this is not json }\n");
  persist.append({ v: 1, at: "2026-01-01T00:00:01.000Z", provider: "codex", sessionKey: "codex:t1", type: "turn.started", data: {} });
  const loaded = persist.load();
  assert.equal(loaded.events.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-viz-recovery-"));
  const resolved = fs.realpathSync(dir);
  assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
  t.after(() => fs.rmSync(resolved, { recursive: true, force: true }));
  return createPersistence({ dir });
}

function event(type, data = {}, overrides = {}) {
  return { v: 1, provider: "codex", sessionKey: "codex:s1", at: "2026-10-28T00:00:00.000Z", type, data, ...overrides };
}

test("persist: recovery keeps 50 sessions, nested tools/subagents and active turn", t => {
  const persist = fixture(t);
  const a = createStore({ persist });
  for (let i = 0; i < 50; i++) a.emit(event("session.upsert", { nativeId: `s${i}` }, { sessionKey: `codex:s${i}` }));
  a.emit(event("turn.started"));
  for (let i = 0; i < 20; i++) a.emit(event("tool.started", { id: `tool-${i}`, name: "Read" }));
  a.emit(event("subagent.started", { id: "child", type: "Explore" }));
  assert.equal(persist.saveSnapshot(a.recoverySnapshot()), true);
  const b = createStore();
  const result = b.hydrate(persist.load());
  assert.equal(result.replayed, 0);
  assert.equal(b.size, 50);
  assert.equal(b.get("codex:s1").tools.length, 20);
  assert.equal(b.get("codex:s1").subagents[0].id, "child");
  assert.equal(b.get("codex:s1").turnActive, true);
  assert.deepEqual(b.get("codex:s1").metrics, a.get("codex:s1").metrics);
});

test("persist: physical journal cursor replays later records with equal or older provider times", t => {
  const persist = fixture(t);
  const a = createStore({ persist });
  a.emit(event("session.upsert"));
  assert.equal(persist.saveSnapshot(a.recoverySnapshot()), true);
  persist.append(event("turn.started", {}, { sessionKey: "codex:equal" }));
  persist.append(event("turn.started", {}, { sessionKey: "codex:older", at: "2026-10-27T00:00:00.000Z" }));
  const b = createStore();
  const result = b.hydrate(persist.load());
  assert.equal(result.replayed, 2);
  assert.equal(b.get("codex:equal").turnActive, true);
  assert.equal(b.get("codex:older").turnActive, true);
  assert.equal(b.snapshot().lastEventAt, "2026-10-28T00:00:00.000Z");
});

test("persist: stable source positions remain idempotent after restart and ID-cache eviction", t => {
  const persist = fixture(t);
  const a = createStore({ persist, maxSeenEventIds: 2 });
  const events = Array.from({ length: 8 }, (_, i) => event("turn.started", {}, {
    id: `record-${i}`, sourceCursor: { source: "fixture-log", position: i },
  }));
  for (const e of events) a.emit(e);
  assert.equal(persist.saveSnapshot(a.recoverySnapshot()), true);
  const b = createStore({ persist, maxSeenEventIds: 2 });
  b.hydrate(persist.load());
  for (const e of events) assert.equal(b.emit(e), false);
  assert.equal(b.get("codex:s1").metrics.turns, 8);
  b.emit(event("turn.started", {}, { id: "record-8", sourceCursor: { source: "fixture-log", position: 8 } }));
  assert.equal(b.get("codex:s1").metrics.turns, 9);
  assert.equal("seenEventIds" in b.snapshot(), false);
});

test("persist: legacy snapshot still restores and replays newer events", () => {
  const a = createStore();
  a.emit(event("turn.started"));
  const legacy = JSON.parse(JSON.stringify(a.snapshot()));
  const b = createStore();
  const result = b.hydrate({ snapshot: legacy, events: [event("turn.started"), event("turn.finished", {}, { at: "2026-10-28T00:00:01.000Z" })] });
  assert.equal(result.replayed, 1);
  assert.equal(b.get("codex:s1").phase, "done");
  assert.equal(b.get("codex:s1").metrics.turns, 1);
});
