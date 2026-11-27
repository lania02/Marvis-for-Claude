import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../server/mission/store.mjs";

function ev(store, key, type, data = {}, at = new Date().toISOString()) {
  return store.emit({ v: 1, at, provider: String(key).split(":")[0], sessionKey: key, type, data });
}

test("mission store: claude hooks produce phase, attention and dismiss", () => {
  const store = createStore();
  const key = "claude:s1";
  ev(store, key, "session.upsert", { nativeId: "s1", cwd: "C:/proj", source: "hook", confidence: "exact" });
  ev(store, key, "turn.started", { prompt: "refactor login" });
  ev(store, key, "tool.started", { id: "t1", name: "Read", input: "src/a.js" });
  let snap = store.snapshot();
  assert.equal(snap.sessions.length, 1);
  assert.equal(snap.sessions[0].phase, "acting");
  assert.equal(snap.sessions[0].activity.tool, "Read");
  assert.equal(snap.stats.running, 1);

  ev(store, key, "attention.set", { kind: "approval", summary: "git push", resolvable: true, id: "a1" });
  snap = store.snapshot();
  assert.equal(snap.attention.length, 1);
  assert.equal(snap.attention[0].kind, "approval");
  assert.equal(snap.attention[0].resolvable, true);
  assert.equal(snap.stats.waiting, 1);

  assert.equal(store.dismiss(key), true);
  assert.equal(store.snapshot().attention.length, 0);

  ev(store, key, "tool.finished", { id: "t1", ok: true, durationMs: 120 });
  ev(store, key, "turn.finished", { reason: "completed", message: "done" });
  snap = store.snapshot();
  assert.equal(snap.sessions[0].phase, "done");
  assert.equal(snap.sessions[0].metrics.toolCalls, 1);
});

test("mission store: stalled tool becomes inferred attention and clears on finish", () => {
  const store = createStore({ stalledMs: 10, longToolMs: 10 });
  const key = "claude:s2";
  ev(store, key, "session.upsert", { nativeId: "s2" });
  ev(store, key, "tool.started", { id: "t9", name: "Read" }, new Date(Date.now() - 5000).toISOString());
  store.tick();
  const att = store.snapshot().attention[0];
  assert.equal(att.kind, "stalled");
  assert.equal(att.inferred, true);

  ev(store, key, "tool.finished", { id: "t9", ok: true });
  store.tick();
  assert.equal(store.snapshot().attention.length, 0);
});

test("mission store: approval attention created without prior session", () => {
  const store = createStore();
  assert.equal(store.setAttentionFor("claude:s3", { kind: "approval", summary: "Bash rm", resolvable: true, id: "ap1" }), true);
  const snap = store.snapshot();
  assert.equal(snap.sessions.length, 1);
  assert.equal(snap.attention[0].id, "ap1");
  assert.equal(store.clearAttentionFor("claude:s3", ["approval"]), true);
  assert.equal(store.snapshot().attention.length, 0);
});

test("mission store: codex turn/session shapes are ordered by attention", () => {
  const store = createStore();
  ev(store, "codex:th1", "session.upsert", { nativeId: "th1", cwd: "C:/a", source: "log", confidence: "exact" });
  ev(store, "codex:th1", "turn.started", {});
  ev(store, "claude:s9", "session.upsert", { nativeId: "s9" });
  ev(store, "claude:s9", "attention.set", { kind: "question", summary: "要覆盖吗", resolvable: false });
  const snap = store.snapshot();
  assert.equal(snap.sessions[0].key, "claude:s9");
  assert.equal(snap.attention[0].kind, "question");
});

test("mission store: silence is unknown and fresh Codex activity becomes visible again", () => {
  const store = createStore();
  const now = Date.now();
  ev(store, "codex:resume", "session.upsert", { presence: "online" }, new Date(now).toISOString());
  store.tick(now + 16 * 60_000);
  assert.equal(store.get("codex:resume").presence, "unknown");
  assert.equal(store.get("codex:resume").provenance.stale, true);
  ev(store, "codex:resume", "turn.started", {}, new Date(now + 16 * 60_000 + 1).toISOString());
  ev(store, "codex:resume", "tool.started", { id: "new", name: "exec" }, new Date(now + 16 * 60_000 + 2).toISOString());
  assert.equal(store.get("codex:resume").presence, "online");
  assert.equal(store.get("codex:resume").provenance.stale, false);
  assert.equal(store.snapshot().stats.running, 1);
});

test("mission store: aborted and ended turns close unfinished tools without claiming success", () => {
  for (const type of ["turn.finished", "session.ended"]) {
    const store = createStore({ stalledMs: 1 });
    const key = "codex:aborted";
    const now = Date.now();
    ev(store, key, "turn.started", {}, new Date(now).toISOString());
    ev(store, key, "tool.started", { id: "t", name: "Read" }, new Date(now + 1).toISOString());
    ev(store, key, type, { reason: "aborted" }, new Date(now + 2).toISOString());
    store.tick(now + 100_000);
    assert.equal(store.get(key).tools[0].status, "interrupted");
    assert.equal(store.get(key).attention, null);
  }
});

test("mission store: terminal tool completion clears observed approval but never a managed decision", () => {
  const store = createStore();
  const key = "claude:approval";
  ev(store, key, "turn.started");
  ev(store, key, "tool.started", { id: "t", name: "Bash" });
  ev(store, key, "attention.set", { kind: "approval", summary: "permission", resolvable: false });
  ev(store, key, "tool.finished", { id: "t", ok: true });
  assert.equal(store.get(key).attention, null);
  ev(store, key, "tool.started", { id: "u", name: "Bash" });
  ev(store, key, "attention.set", { kind: "approval", id: "managed-request", summary: "permission", resolvable: true });
  ev(store, key, "tool.finished", { id: "u", ok: true });
  assert.equal(store.get(key).attention.id, "managed-request");
});

test("mission store: historical events cannot rewind a newer live lifecycle", () => {
  const store = createStore();
  const key = "claude:ordered";
  ev(store, key, "turn.started", {}, "2026-10-28T01:00:00Z");
  ev(store, key, "tool.started", { id: "live", name: "Read" }, "2026-10-28T01:00:01Z");
  ev(store, key, "turn.finished", {}, "2026-10-28T00:59:59Z");
  assert.equal(store.get(key).phase, "acting");
  assert.equal(store.get(key).tools[0].status, "running");
  assert.equal(store.get(key).updatedAt, "2026-10-28T01:00:01Z");
});

test("mission store: cached metadata enriches a live session without replacing live state or provenance", () => {
  const store = createStore();
  const key = "claude:mixed";
  const now = Date.now();
  const directAt = new Date(now).toISOString();
  ev(store, key, "session.upsert", { cwd: "C:/live", source: "hook", confidence: "exact", presence: "online" }, directAt);
  ev(store, key, "turn.started", {}, directAt);
  const historical = (type, data) => store.emit({ provider: "claude", sessionKey: key, type, data, historical: true, historicalTimestamp: "mtime", at: new Date(now + 10 * 60_000).toISOString() });
  historical("session.upsert", { title: "Named task", cwd: "C:/cached", presence: "unknown", source: "local-cache", confidence: "inferred" });
  historical("phase.set", { phase: "done", turnActive: false });
  const s = store.get(key);
  assert.equal(s.title, "Named task");
  assert.equal(s.workspace.path, "C:/live");
  assert.equal(s.phase, "thinking");
  assert.equal(s.presence, "online");
  assert.equal(s.provenance.source, "hook");
  assert.equal(s.updatedAt, directAt);
});

test("mission store: newer cached evidence refreshes missed activity after tracker restart", () => {
  const key = "claude:missed";
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  const today = new Date(Date.now() - 60_000).toISOString();
  const a = createStore();
  ev(a, key, "session.upsert", { cwd: "C:/old", source: "hook", confidence: "exact", presence: "online" }, yesterday);
  ev(a, key, "turn.started", {}, yesterday);
  ev(a, key, "tool.started", { id: "missed-result", name: "Read" }, yesterday);
  const b = createStore();
  b.hydrate({ snapshot: a.recoverySnapshot() });
  for (const [type, data] of [
    ["session.upsert", { cwd: "C:/new", source: "session-registry", confidence: "inferred", presence: "unknown" }],
    ["phase.set", { phase: "done", turnActive: false, clearActivity: true }],
  ]) b.emit({ provider: "claude", sessionKey: key, type, data, historical: true, historicalTimestamp: "mtime", at: today });
  const s = b.get(key);
  assert.equal(s.workspace.path, "C:/new");
  assert.equal(s.phase, "done");
  assert.equal(s.turnActive, false);
  assert.equal(s.presence, "unknown");
  assert.equal(s.provenance.source, "session-registry");
  assert.equal(s.provenance.confidence, "inferred");
  assert.equal(s.provenance.lastDirectEventAt, yesterday);
  assert.equal(s.tools[0].status, "unknown");
  b.emit({ provider: "claude", sessionKey: key, type: "session.upsert", data: { cwd: "C:/older-cache", source: "local-cache", confidence: "inferred", presence: "unknown" }, historical: true, historicalTimestamp: "mtime", at: new Date(Date.parse(today) - 60_000).toISOString() });
  assert.equal(s.workspace.path, "C:/new");
  assert.equal(s.provenance.source, "session-registry");
});

test("mission store: newer lifecycle record wins promptly but older cache cannot rewind it", () => {
  const store = createStore();
  const key = "claude:record";
  const now = Date.now();
  const directAt = new Date(now - 1000).toISOString();
  const endAt = new Date(now).toISOString();
  ev(store, key, "session.upsert", { cwd: "C:/live", source: "hook", confidence: "exact", presence: "online" }, directAt);
  ev(store, key, "turn.started", {}, directAt);
  store.emit({ provider: "claude", sessionKey: key, type: "phase.set", data: { phase: "done", turnActive: false }, historical: true, historicalTimestamp: "record", at: endAt });
  assert.equal(store.get(key).phase, "done");
  assert.equal(store.get(key).presence, "unknown");
  store.emit({ provider: "claude", sessionKey: key, type: "phase.set", data: { phase: "thinking" }, historical: true, historicalTimestamp: "record", at: directAt });
  assert.equal(store.get(key).phase, "done");
});

test("mission store: first direct event supersedes cache mtime and invalid timestamps are rejected", () => {
  const store = createStore();
  store.emit({ provider: "dsh", sessionKey: "dsh:cached", type: "phase.set", data: { phase: "done" }, historical: true, at: "2026-10-28T01:10:00Z" });
  ev(store, "dsh:cached", "turn.started", {}, "2026-10-28T01:00:00Z");
  assert.equal(store.get("dsh:cached").phase, "thinking");
  assert.equal(ev(store, "dsh:cached", "session.upsert", { presence: "online" }, "invalid timestamp"), false);
});
