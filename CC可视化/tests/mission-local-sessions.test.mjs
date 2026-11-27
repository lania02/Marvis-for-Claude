import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLocalSessionReader, claudeRegistrySummary, dshCacheSummary } from "../server/mission/providers/local-sessions.mjs";
import { createClaudeAdapter } from "../server/mission/providers/claude.mjs";
import { createStore } from "../server/mission/store.mjs";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mission-local-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("local Claude: discovers existing named sessions without hooks and retains exact cwd", t => {
  const root = fixture(t), dir = path.join(root, "sessions"); fs.mkdirSync(dir);
  const record = { sessionId: "live-1", cwd: "C:\\项目甲\\同名", name: "审查支付流程", status: "busy", updatedAt: Date.now(), entrypoint: "claude-desktop" };
  fs.writeFileSync(path.join(dir, "123.json"), JSON.stringify(record));
  const store = createStore(); const adapter = createClaudeAdapter({ emit: store.emit, root });
  adapter.scanOnce(); const s = store.get("claude:live-1");
  assert.equal(s.title, record.name); assert.equal(s.workspace.path, record.cwd);
  assert.equal(s.phase, "thinking"); assert.equal(s.presence, "unknown");
  assert.equal(s.provenance.source, "session-registry");
  const seq = store.snapshot().seq; adapter.scanOnce(); assert.equal(store.snapshot().seq, seq);
});

test("local Claude: history picks explicit title and current path without importing transcript bodies", t => {
  const root = fixture(t), dir = path.join(root, "projects", "encoded"); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "history-1.jsonl");
  const lines = [
    { type: "user", cwd: "C:/first", timestamp: new Date().toISOString(), message: { content: "First task" } },
    { type: "api-request-blob", message: "PRIVATE RAW TRANSCRIPT" },
    { type: "assistant", cwd: "C:/second", timestamp: new Date().toISOString(), message: { model: "model-fixture", stop_reason: "end_turn", content: [{ type: "thinking", thinking: "PRIVATE REASONING" }] } },
    { type: "custom-title", customTitle: "人工命名的任务" },
  ];
  fs.writeFileSync(file, lines.map(JSON.stringify).join("\n") + "\n");
  const events = []; const reader = createLocalSessionReader({ provider: "claude", emit: e => events.push(e), home: root }); reader.scanOnce();
  const upsert = events.find(e => e.type === "session.upsert");
  assert.equal(upsert.data.title, "人工命名的任务"); assert.equal(upsert.data.cwd, "C:/second");
  assert.equal(events.find(e => e.type === "phase.set").data.phase, "done");
  assert.doesNotMatch(JSON.stringify(events), /PRIVATE/);
  assert(events.every(e => e.historicalTimestamp === "record"));
});

test("local DSH: reads saved projection title, actual cwd and turn state; omits blank sessions", t => {
  const root = fixture(t), dir = path.join(root, "storages", "session_projcache", "sessions"); fs.mkdirSync(dir, { recursive: true });
  const raw = { version: 1, record: { identity: { cwd: "C:/old", createdAt: Date.now() }, rows: {
    title: { val: "修复登录" }, workingDirectory: { val: "C:/workspace/current" }, sessionListMetadata: { val: { blank: false } },
    turnBoundary: { val: { openTurnStartSeq: 9 } }, sessionStats: { val: { turns: 4, pendingCalls: { t1: {} } } },
    modelSelection: { val: { lastUsed: { model: "deepseek-fixture" } } },
  } } };
  fs.writeFileSync(path.join(dir, "dsh-one.json"), JSON.stringify(raw));
  fs.writeFileSync(path.join(dir, "blank.json"), JSON.stringify({ ...raw, record: { ...raw.record, rows: { ...raw.record.rows, sessionListMetadata: { val: { blank: true } } } } }));
  const store = createStore(); const reader = createLocalSessionReader({ provider: "dsh", emit: store.emit, home: root }); reader.scanOnce();
  assert.equal(reader.count, 1); const s = store.get("dsh:dsh-one");
  assert.equal(s.title, "修复登录"); assert.equal(s.workspace.path, "C:/workspace/current");
  assert.equal(s.phase, "acting"); assert.equal(s.presence, "unknown"); assert.equal(s.metrics.turns, 4);
  assert.equal(s.model, "deepseek-fixture");
  assert.equal(dshCacheSummary(raw, "dsh-one.json", Date.now()).historicalTimestamp, "mtime");
});

test("local Claude: newer history lifecycle wins while registry name and known path survive", t => {
  const root = fixture(t), historyDir = path.join(root, "projects", "project"), registryDir = path.join(root, "sessions");
  fs.mkdirSync(historyDir, { recursive: true }); fs.mkdirSync(registryDir);
  const now = Date.now();
  fs.writeFileSync(path.join(historyDir, "merge.jsonl"), JSON.stringify({ type: "assistant", cwd: "C:/correct/path", timestamp: new Date(now).toISOString(), message: { model: "fixture-model", stop_reason: "end_turn" } }) + "\n");
  fs.writeFileSync(path.join(registryDir, "42.json"), JSON.stringify({ sessionId: "merge", cwd: "", name: "My named session", status: "busy", statusUpdatedAt: now - 60_000, updatedAt: now + 1000 }));
  const store = createStore(); const adapter = createClaudeAdapter({ root, emit: store.emit }); adapter.scanOnce();
  const s = store.get("claude:merge");
  assert.equal(s.phase, "done"); assert.equal(s.workspace.path, "C:/correct/path");
  assert.equal(s.title, "My named session"); assert.equal(s.model, "fixture-model");
});

test("local metadata: emits historical projections and only the newest configured number", t => {
  const root = fixture(t), dir = path.join(root, "sessions"); fs.mkdirSync(dir);
  const now = Date.now();
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(dir, `${i}.json`), JSON.stringify({ sessionId: String(i), cwd: "C:/fixture", updatedAt: now + i, name: `Session ${i}` }));
  const events = []; const reader = createLocalSessionReader({ provider: "claude", home: root, emit: e => events.push(e), maxFiles: 2 }); reader.scanOnce();
  assert.equal(reader.count, 2); assert(events.every(e => e.historical === true));
  assert.equal(new Set(events.map(e => e.sessionKey)).size, 2);
});

test("local metadata: old or oversized files are skipped and malformed entries do not fabricate sessions", t => {
  const root = fixture(t), dir = path.join(root, "sessions"); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "bad.json"), "{unfinished");
  fs.writeFileSync(path.join(dir, "huge.json"), JSON.stringify({ sessionId: "huge", name: "x".repeat(70_000) }));
  fs.writeFileSync(path.join(dir, "old.json"), JSON.stringify({ sessionId: "old" }));
  fs.utimesSync(path.join(dir, "old.json"), new Date(0), new Date(0));
  const events = []; createLocalSessionReader({ provider: "claude", emit: e => events.push(e), home: root }).scanOnce();
  assert.equal(events.length, 0);
  assert.equal(claudeRegistrySummary({}, Date.now()), null);
  assert.equal(dshCacheSummary({}, "x.json", Date.now()), null);
});

test("Claude hook: existing sessions acquire cwd from later events", () => {
  const store = createStore(); const adapter = createClaudeAdapter({ emit: store.emit, root: "C:/not-used" });
  adapter.handle({ hook_event_name: "UserPromptSubmit", session_id: "existing", cwd: "C:/already-open", prompt: "Continue" });
  assert.equal(store.get("claude:existing").workspace.path, "C:/already-open");
});
