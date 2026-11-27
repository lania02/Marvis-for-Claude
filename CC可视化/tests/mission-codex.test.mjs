import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore } from "../server/mission/store.mjs";
import {
  codexEventsFor,
  createCodexAdapter,
  extractSessionMeta,
  summarizeArgs,
} from "../server/mission/providers/codex.mjs";

const T = (s) => `2026-01-01T00:00:${String(s).padStart(2, "0")}.000Z`;

test("codex: session meta extracts thread tree and cwd", () => {
  const meta = extractSessionMeta(
    JSON.stringify({
      type: "session_meta",
      payload: {
        id: "th1",
        session_id: "parent1",
        parent_thread_id: "parent1",
        cwd: "C:/proj",
        originator: "Codex Desktop",
        cli_version: "0.162.0",
        thread_source: "user",
      },
    }),
    "rollout-2026-01-01T00-00-00-th1.jsonl",
  );
  assert.equal(meta.id, "th1");
  assert.equal(meta.parentKey, "codex:parent1");
  assert.equal(meta.subagent, false);
  assert.equal(meta.cwd, "C:/proj");
  assert.equal(meta.title, "proj · 01-01 00:00");
});

test("codex: CLI/app originators are not subagents unless source explicitly says so", () => {
  for (const originator of ["codex_cli_rs", "Codex Desktop", "codex-app-server"]) {
    assert.equal(extractSessionMeta(JSON.stringify({ type: "session_meta", payload: { id: "main", originator } })).subagent, false);
  }
  assert.equal(extractSessionMeta(JSON.stringify({ type: "session_meta", payload: { id: "child", source: { subagent: { thread_spawn: {} } } } })).subagent, true);
});

test("codex: stable source cursors avoid replay counts; title index is read and UTF-8 split remains intact", t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "mission-codex-repeat-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, "sessions"); fs.mkdirSync(root);
  fs.writeFileSync(path.join(home, "session_index.jsonl"), JSON.stringify({ id: "named", thread_name: "跨项目测试" }) + "\n");
  const file = path.join(root, "rollout-named.jsonl");
  const at = new Date().toISOString();
  const records = [
    { type: "session_meta", timestamp: at, payload: { id: "named", cwd: "C:/真实目录", originator: "codex_cli_rs" } },
    { type: "event_msg", timestamp: at, payload: { type: "task_started", turn_id: "turn" } },
    { type: "response_item", timestamp: at, payload: { type: "function_call", call_id: "tool", name: "Read", arguments: "{}" } },
  ];
  fs.writeFileSync(file, records.map(JSON.stringify).join("\n") + "\n");
  const store = createStore(), events = [], emit = e => { events.push(e); store.emit(e); };
  const adapter = createCodexAdapter({ root, emit }); adapter.scanOnce();
  const initial = store.snapshot().seq;
  createCodexAdapter({ root, emit }).scanOnce();
  assert.equal(store.get("codex:named").metrics.turns, 1); assert.equal(store.get("codex:named").metrics.toolCalls, 1);
  assert.equal(store.snapshot().seq, initial); assert.equal(store.get("codex:named").title, "跨项目测试");
  const cursorEvents = events.filter(e => e.sourceCursor);
  assert(cursorEvents.length > 0); assert(cursorEvents.every(e => Number.isSafeInteger(e.sourceCursor.position)));
  const body = Buffer.from(JSON.stringify({ type: "response_item", timestamp: at, payload: { type: "message", role: "assistant", content: [{ type: "text", text: "中文完成" }] } }) + "\n");
  const split = body.indexOf(Buffer.from("中")) + 1;
  fs.appendFileSync(file, body.subarray(0, split)); adapter.scanOnce();
  fs.appendFileSync(file, body.subarray(split)); adapter.scanOnce();
  assert.equal(store.get("codex:named").lastMessage, "中文完成");
});

test("codex: cold discovery recovers current cwd before a tool output larger than the lifecycle tail", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mission-codex-path-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "rollout-relocated.jsonl");
  const at = new Date().toISOString();
  const records = [
    { type: "session_meta", timestamp: at, payload: { id: "relocated", cwd: "C:/original" } },
    { type: "turn_context", timestamp: at, payload: { cwd: "C:/实际项目/current-folder", model: "current-model" } },
    { type: "response_item", timestamp: at, payload: { type: "custom_tool_call_output", call_id: "large", output: "x".repeat(600_000) } },
    { type: "event_msg", timestamp: at, payload: { type: "task_complete" } },
  ];
  fs.writeFileSync(file, records.map(JSON.stringify).join("\n") + "\n");
  const store = createStore(); createCodexAdapter({ root, emit: store.emit }).scanOnce();
  const s = store.get("codex:relocated");
  assert.equal(s.workspace.path, "C:/实际项目/current-folder");
  assert.equal(s.workspace.name, "current-folder");
  assert.equal(s.workspace.pathStatus, "complete");
  assert.equal(s.workspace.pathSource, "turn_context");
  assert.equal(s.model, "current-model");
});

test("codex: capped metadata scan does not claim initial cwd as current; new context restores path", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mission-codex-path-cap-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "rollout-capped.jsonl"), at = new Date().toISOString();
  const records = [
    { type: "session_meta", timestamp: at, payload: { id: "capped", cwd: "C:/initial-only" } },
    { type: "turn_context", timestamp: at, payload: { cwd: "C:/previously-changed" } },
    { type: "response_item", timestamp: at, payload: { type: "custom_tool_call_output", output: "x".repeat(4000) } },
    { type: "event_msg", timestamp: at, payload: { type: "task_complete" } },
  ];
  fs.writeFileSync(file, records.map(JSON.stringify).join("\n") + "\n");
  const store = createStore(); const adapter = createCodexAdapter({ root, emit: store.emit, metadataBytes: 1024, tailBytes: 512 }); adapter.scanOnce();
  const s = store.get("codex:capped");
  assert.equal(s.workspace.path, ""); assert.equal(s.workspace.pathStatus, "incomplete");
  assert.equal(s.workspace.initialPath, "C:/initial-only"); assert.equal(s.provenance.confidence, "inferred");
  fs.appendFileSync(file, JSON.stringify({ type: "turn_context", timestamp: at, payload: { cwd: "C:/now-known" } }) + "\n");
  adapter.scanOnce();
  assert.equal(s.workspace.path, "C:/now-known"); assert.equal(s.workspace.pathStatus, "complete");
});

test("codex: rollout records map to turn/tool/question events", () => {
  const meta = { id: "th1", cwd: "C:/proj", parentKey: null, subagent: false };
  const started = codexEventsFor(meta, {
    type: "event_msg",
    timestamp: T(1),
    payload: { type: "task_started", turn_id: "t1" },
  });
  assert.equal(started[0].type, "turn.started");

  const call = codexEventsFor(meta, {
    type: "response_item",
    timestamp: T(2),
    payload: {
      type: "function_call",
      name: "request_user_input_async",
      call_id: "c1",
      arguments: JSON.stringify({ questions: [{ title: "选哪个方案？" }] }),
    },
  });
  assert.ok(call.some((e) => e.type === "attention.set" && e.data.kind === "question"));
  const tool = call.find((e) => e.type === "tool.started");
  assert.equal(tool.data.name, "request_user_input_async");
  assert.match(tool.data.input, /选哪个方案/);

  const tokens = codexEventsFor(meta, {
    type: "event_msg",
    timestamp: T(3),
    payload: { type: "token_count", info: { total_token_usage: { input_tokens: 120, output_tokens: 30 } } },
  });
  assert.equal(tokens[0].type, "metric.updated");
  assert.equal(tokens[0].data.tokensIn, 120);
  assert.equal(tokens[0].data.tokensOut, 30);

  const done = codexEventsFor(meta, {
    type: "event_msg",
    timestamp: T(4),
    payload: { type: "task_complete", last_agent_message: "完成" },
  });
  assert.equal(done[0].type, "turn.finished");
  assert.equal(done[0].data.reason, "completed");
});

test("codex: summarizeArgs prefers readable fields over raw code", () => {
  assert.match(summarizeArgs("shell_command", JSON.stringify({ command: "npm test" })), /npm test/);
  assert.match(summarizeArgs("exec", "const x = await tools.exec_command({cmd:'ls'})"), /exec_command/);
});

test("codex: adapter scans a fixture rollout and tails it once", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-viz-codex-"));
  const file = path.join(dir, "rollout-2026-01-01T00-00-00-th1.jsonl");
  const lines = [
    { type: "session_meta", timestamp: T(0), payload: { id: "th1", cwd: "C:/proj", thread_source: "user" } },
    { type: "event_msg", timestamp: T(1), payload: { type: "task_started", turn_id: "t1" } },
    {
      type: "response_item",
      timestamp: T(2),
      payload: { type: "custom_tool_call", name: "exec", call_id: "c1", input: "await tools.exec_command({cmd:'ls'})" },
    },
    {
      type: "response_item",
      timestamp: T(3),
      payload: { type: "custom_tool_call_output", call_id: "c1", output: [{ type: "input_text", text: "ok" }] },
    },
    { type: "event_msg", timestamp: T(4), payload: { type: "task_complete", last_agent_message: "done" } },
  ];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

  const collected = [];
  const adapter = createCodexAdapter({
    emit: (e) => collected.push(e),
    root: dir,
    maxFiles: 5,
    maxAgeDays: 3650,
    pollMs: 100000,
  });
  adapter.scanOnce();
  adapter.stop();

  const types = collected.map((e) => e.type);
  assert.ok(types.includes("session.upsert"));
  assert.ok(types.includes("turn.started"));
  assert.ok(types.includes("tool.started"));
  assert.ok(types.includes("tool.finished"));
  assert.ok(types.includes("turn.finished"));
  assert.equal(collected[0].sessionKey, "codex:th1");

  fs.rmSync(dir, { recursive: true, force: true });
});
