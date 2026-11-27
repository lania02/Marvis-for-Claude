// Bounded, read-only session metadata discovery. Never writes to provider homes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { clip, keyOf, makeEvent } from "../core.mjs";

export const DAY_MS = 86_400_000;
export const digest = (value) => createHash("sha256").update(value).digest("hex");
export const isoAt = (value, fallback = Date.now()) => {
  const n = typeof value === "number" ? value : Date.parse(value || "");
  return new Date(Number.isFinite(n) ? n : fallback).toISOString();
};

export function readRange(file, start, length) {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(Math.max(0, length));
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, length, start));
  } finally { fs.closeSync(fd); }
}

export function readJson(file, maxBytes = 2 * 1024 * 1024) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { return null; }
}

function directoryEntries(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function fileInfo(file) {
  try { const s = fs.statSync(file); return s.isFile() ? { file, size: s.size, mtime: s.mtimeMs } : null; } catch { return null; }
}

// Read only the beginning and end. Callers retain metadata, never raw transcript bodies.
export function boundedJsonlRecords(file, size, windowBytes = 128 * 1024) {
  const windows = size <= windowBytes * 2
    ? [{ start: 0, length: size }]
    : [{ start: 0, length: windowBytes }, { start: size - windowBytes, length: windowBytes }];
  const records = [];
  for (const w of windows) {
    const text = readRange(file, w.start, w.length).toString("utf8");
    const lines = text.split("\n");
    if (w.start) lines.shift();
    if (w.start + w.length < size) lines.pop();
    for (const line of lines) {
      // Only metadata and ordinary user/assistant envelope fields are inspected.
      try { const r = JSON.parse(line); if (r && typeof r === "object") records.push(r); } catch { /* partial/invalid line */ }
    }
  }
  return records;
}

export function defaultClaudeHome() { return process.env.CC_VIZ_CLAUDE_HOME || path.join(os.homedir(), ".claude"); }
export function defaultDshHome() { return process.env.CC_VIZ_DSH_HOME || path.join(os.homedir(), ".dsh"); }

export function claudeHistorySummary(records, file, mtime) {
  const id = path.basename(file, ".jsonl");
  let cwd = "", title = "", fallbackTitle = "", model = null, at = null;
  let phase = "idle", meaningful = false;
  for (const r of records) {
    if (r.cwd) cwd = r.cwd;
    if (r.timestamp && ["user", "assistant", "system"].includes(r.type)) at = r.timestamp;
    if (r.type === "custom-title" && r.customTitle) { title = clip(r.customTitle, 120); meaningful = true; }
    if (r.type === "user") {
      const content = r.message?.content;
      const text = typeof content === "string" ? content : Array.isArray(content) ? content.filter(c => c?.type === "text").map(c => c.text || "").join(" ") : "";
      if (!fallbackTitle && text && !/^\s*(<|# AGENTS|# Working|You are)/.test(text)) fallbackTitle = clip(text, 100);
      if (text) { phase = "thinking"; meaningful = true; }
    }
    if (r.type === "assistant") {
      meaningful = true;
      model = r.message?.model || r.requestedModel || model;
      const stop = r.message?.stop_reason;
      phase = stop === "end_turn" || stop === "stop_sequence" ? "done" : stop === "tool_use" ? "acting" : "thinking";
    }
    if (r.type === "system" && ["turn_duration", "stop_hook_summary"].includes(r.subtype)) phase = "done";
  }
  if (!cwd || !meaningful) return null;
  return { id, cwd, title: title || fallbackTitle || id, model, phase, at: isoAt(at, mtime), historicalTimestamp: Number.isFinite(Date.parse(at || "")) ? "record" : "mtime", presence: "unknown", detail: "本地历史记录；进程状态未核验", source: "log", confidence: "inferred", subagent: false };
}

export function claudeRegistrySummary(record, mtime) {
  if (!record?.sessionId) return null;
  const status = String(record.status || "").toLowerCase();
  const phase = ["busy", "working", "running"].includes(status) ? "thinking" : status === "error" ? "error" : "idle";
  return { id: record.sessionId, cwd: record.cwd || "", title: clip(record.name || record.sessionId, 120), phase, at: isoAt(record.statusUpdatedAt || record.updatedAt || record.startedAt, mtime), historicalTimestamp: record.statusUpdatedAt ? "record" : "mtime", presence: "unknown", detail: `Claude 会话登记 · ${record.entrypoint || record.kind || "local"} · ${status || "unknown"}`, source: "session-registry", confidence: "inferred", subagent: record.kind === "subagent" };
}

export function dshCacheSummary(raw, file, mtime) {
  const identity = raw?.record?.identity;
  const rows = raw?.record?.rows;
  if (!identity || !rows) return null;
  const list = rows.sessionListMetadata?.val || {};
  if (list.blank === true) return null;
  const stats = rows.sessionStats?.val || {};
  const turn = rows.turnBoundary?.val || {};
  if (list.blank !== false && !stats.turns && !list.lastPromptAt && turn.openTurnStartSeq == null) return null;
  const sub = rows.subagent?.val?.identity;
  const active = turn.openTurnStartSeq != null;
  const pending = Object.keys(stats.pendingCalls || {}).length;
  const id = path.basename(file, ".json");
  return {
    id, cwd: rows.workingDirectory?.val || identity.cwd || "",
    title: clip(rows.title?.val || sub?.label || id, 120),
    model: rows.modelSelection?.val?.lastUsed?.model || null,
    phase: active ? (pending ? "acting" : "thinking") : stats.turns ? "done" : "idle",
    at: isoAt(mtime), historicalTimestamp: "mtime", presence: "unknown", source: "local-cache", confidence: "inferred",
    detail: "DSH 本地会话缓存；最后保存状态，不代表进程存活",
    subagent: !!sub,
    metrics: { turns: Number(stats.turns) || 0, llmMs: Number(stats.llmMs) || 0, toolMs: Number(stats.toolMs) || 0 },
  };
}

function publishSummary(emit, provider, summary) {
  const key = keyOf(provider, summary.id);
  const signature = digest(JSON.stringify(summary));
  const rows = [
    ["session.upsert", { nativeId: summary.id, cwd: summary.cwd, title: summary.title, model: summary.model, presence: summary.presence, source: summary.source, confidence: summary.confidence, detail: summary.detail, subagent: summary.subagent }],
    ["phase.set", { phase: summary.phase, turnActive: ["thinking", "acting"].includes(summary.phase), clearActivity: true }],
  ];
  if (summary.metrics) rows.push(["metric.updated", summary.metrics]);
  rows.forEach(([type, data], i) => emit({ ...makeEvent(provider, key, type, data, summary.at), id: `${provider}:metadata:${summary.id}:${signature}:${i}`, historical: true, historicalTimestamp: summary.historicalTimestamp || "mtime" }));
}

export function createLocalSessionReader({ provider, emit, home, maxFiles = 200, maxAgeDays = 30, pollMs = 5000 } = {}) {
  const cache = new Map();
  const published = new Map();
  let timer = null;
  let count = 0;
  let lastError = null;
  function scanOnce() {
    const cutoff = Date.now() - maxAgeDays * DAY_MS;
    try {
      const summaries = new Map();
      let candidates = [];
      if (provider === "claude") {
        const projects = path.join(home, "projects");
        for (const dir of directoryEntries(projects)) {
          if (!dir.isDirectory()) continue;
          for (const file of directoryEntries(path.join(projects, dir.name))) {
            if (!file.isFile() || !file.name.endsWith(".jsonl")) continue;
            const info = fileInfo(path.join(projects, dir.name, file.name));
            if (info && info.mtime >= cutoff) candidates.push(info);
          }
        }
      } else {
        const dir = path.join(home, "storages", "session_projcache", "sessions");
        candidates = directoryEntries(dir).filter(e => e.isFile() && e.name.endsWith(".json")).map(e => fileInfo(path.join(dir, e.name))).filter(i => i && i.mtime >= cutoff);
      }
      candidates.sort((a, b) => b.mtime - a.mtime);
      const seen = new Set();
      for (const info of candidates.slice(0, maxFiles)) {
        seen.add(info.file);
        let cached = cache.get(info.file);
        if (!cached || cached.mtime !== info.mtime || cached.size !== info.size) {
          let summary = null;
          if (provider === "claude") summary = claudeHistorySummary(boundedJsonlRecords(info.file, info.size), info.file, info.mtime);
          else summary = dshCacheSummary(readJson(info.file), info.file, info.mtime);
          cached = { ...info, summary }; cache.set(info.file, cached);
        }
        if (cached.summary) summaries.set(cached.summary.id, cached.summary);
      }
      if (provider === "claude") {
        const dir = path.join(home, "sessions");
        const registryFiles = directoryEntries(dir).filter(entry => entry.isFile() && entry.name.endsWith(".json"))
          .map(entry => fileInfo(path.join(dir, entry.name))).filter(info => info && info.mtime >= cutoff)
          .sort((a, b) => b.mtime - a.mtime).slice(0, maxFiles);
        for (const info of registryFiles) {
          const summary = claudeRegistrySummary(readJson(info.file, 64 * 1024), info.mtime);
          if (summary) {
            const history = summaries.get(summary.id);
            const lifecycle = history && Date.parse(history.at) > Date.parse(summary.at) ? history : summary;
            summaries.set(summary.id, { ...history, ...summary, ...lifecycle, cwd: lifecycle.cwd || history?.cwd || summary.cwd, title: summary.title === summary.id ? history?.title || summary.title : summary.title });
          }
        }
      }
      for (const file of cache.keys()) if (!seen.has(file)) cache.delete(file);
      const selected = [...summaries.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, maxFiles);
      for (const summary of selected) {
        const signature = digest(JSON.stringify(summary));
        if (published.get(summary.id) === signature) continue;
        published.set(summary.id, signature);
        publishSummary(emit, provider, summary);
      }
      count = selected.length; lastError = null;
    } catch (error) { lastError = String(error?.message || error); }
    return count;
  }
  function start() { scanOnce(); if (!timer) { timer = setInterval(scanOnce, pollMs); timer.unref?.(); } }
  function stop() { if (timer) clearInterval(timer); timer = null; }
  return { start, stop, scanOnce, get count() { return count; }, get error() { return lastError; } };
}
