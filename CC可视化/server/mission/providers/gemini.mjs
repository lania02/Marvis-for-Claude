// Gemini App 适配器（P0 只读）：本机没有会话数据库，只能做进程/窗口在场感知。
// 状态一律标记 presence + inferred，绝不伪装成结构化事件。
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { keyOf, makeEvent, nowISO } from "../core.mjs";

const KEY = keyOf("gemini", "app");

const PS_PROBE = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$procs = @(Get-Process Gemini -ErrorAction SilentlyContinue)",
  "$visible = @($procs | Where-Object { $_.MainWindowHandle -ne 0 }).Count",
  "[pscustomobject]@{ count = $procs.Count; visible = $visible } | ConvertTo-Json -Compress",
].join("\n");

export function geminiInstallDir(env = process.env) {
  const local = env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(local, "Google", "Gemini");
}

export function geminiInstalledVersion(dir = geminiInstallDir()) {
  try {
    const versions = fs
      .readdirSync(dir)
      .filter((n) => /^app-/.test(n))
      .map((n) => n.replace(/^app-/, ""))
      .sort();
    return versions[versions.length - 1] || null;
  } catch {
    return null;
  }
}

export function probeGemini({ platform = process.platform, timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    const dir = geminiInstallDir();
    const installed = fs.existsSync(dir);
    const version = geminiInstalledVersion(dir);
    if (platform !== "win32") {
      resolve({ installed, version, running: null, visible: null, error: "仅 Windows 支持进程探测" });
      return;
    }
    try {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", PS_PROBE],
        { timeout: timeoutMs, windowsHide: true },
        (error, stdout) => {
          if (error) {
            resolve({
              installed,
              version,
              running: null,
              visible: null,
              error: String(error.message || error).split("\n")[0],
            });
            return;
          }
          let parsed = null;
          try {
            parsed = JSON.parse(String(stdout).trim());
          } catch {
            parsed = null;
          }
          resolve({
            installed,
            version,
            running: Number.isFinite(parsed?.count) ? parsed.count : null,
            visible: Number.isFinite(parsed?.visible) ? parsed.visible : null,
            error: null,
          });
        },
      );
    } catch (error) {
      resolve({ installed, version, running: null, visible: null, error: String(error?.message || error) });
    }
  });
}

function describe(result) {
  if (result.error) return `进程探测不可用：${result.error}`;
  if (!result.installed) return "未安装 Gemini 桌面端";
  if (!result.running) return `已安装 ${result.version ? `v${result.version}` : ""} · 未运行`;
  return `运行中 ${result.running} 进程 · ${result.visible > 0 ? "窗口可见" : "窗口隐藏"} · 无结构化接口`;
}

export function createGeminiAdapter({ emit, intervalMs = 15_000, probeFn = probeGemini } = {}) {
  let timer = null;
  let lastResult = null;
  let lastSignature = null;
  let lastEventAt = null;

  function apply(result) {
    const signature = JSON.stringify(result);
    const unchanged = signature === lastSignature;
    lastSignature = signature;
    lastResult = result;
    lastEventAt = nowISO();
    const running = Number(result.running) > 0;
    const presence = result.error || result.running == null ? "unknown" : running ? "online" : "offline";
    if (unchanged) {
      emit(makeEvent("gemini", KEY, "heartbeat", { presence }));
      return false;
    }
    emit(
      makeEvent("gemini", KEY, "session.upsert", {
        nativeId: "app",
        title: "Gemini 桌面端",
        detail: describe(result),
        source: "presence",
        confidence: "inferred",
        presence,
        capabilities: { prompt: false, approve: false, stop: false, focus: false, resume: false, open: false },
      }),
    );
    emit(makeEvent("gemini", KEY, "phase.set", { phase: "idle", turnActive: false, clearActivity: true }));
    return true;
  }

  async function refresh() {
    try {
      const result = await probeFn();
      apply(result);
    } catch (error) {
      apply({ installed: false, version: null, running: null, visible: null, error: String(error?.message || error) });
    }
  }

  function start() {
    void refresh();
    if (!timer) {
      timer = setInterval(() => void refresh(), intervalMs);
      timer.unref?.();
    }
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  async function probe() {
    const result = lastResult || (await probeFn().catch((error) => ({ installed: false, error: String(error?.message || error) })));
    const running = Number(result.running) > 0;
    return {
      id: "gemini",
      status: result.error || result.running == null ? "unknown" : result.installed ? (running ? "running" : "available") : "not_found",
      detail: describe(result),
      lastEventAt,
      version: result.version || null,
    };
  }

  return {
    id: "gemini",
    start,
    stop,
    probe,
    refresh,
    get result() {
      return lastResult;
    },
    capabilities: { prompt: false, approve: false, stop: false, focus: false, resume: false, open: false },
  };
}
