// A/B:Codex 原生读文件被拒,是否因为 --ignore-user-config 丢掉了 [windows] sandbox="elevated"?
// A = 探针原参数;B = 原参数 + -c windows.sandbox="elevated"。其余完全一致。
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";

// 用法:node experiment/live-handoff/sandbox-ab.mjs <codex.exe 路径>   (两次真实订阅调用,需用户授权)
import { subscriptionEnv, summarizeEvents } from "./probe.mjs";
const CODEX = process.argv[2];
if (!CODEX) throw new Error("Usage: node sandbox-ab.mjs <path-to-codex-executable>");

// 与 probe.mjs 第 87-91 行逐项一致
const BASE_ARGS = [
  "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only",
  "--skip-git-repo-check", "--color", "never", "-c", 'approval_policy="never"', "-c", 'model_reasoning_effort="low"',
  "--disable", "plugins", "--disable", "apps", "--disable", "hooks", "--disable", "multi_agent",
  "--disable", "computer_use", "--disable", "browser_use", "--disable", "browser_use_external",
  "--disable", "image_generation", "--disable", "memories", "--disable", "unbounded_connection_retries",
];

async function dirHash(dir) {
  const h = createHash("sha256");
  for (const name of (await fs.readdir(dir)).sort()) h.update(name + "\0" + (await fs.readFile(path.join(dir, name))));
  return h.digest("hex").slice(0, 16);
}

function run(args, cwd, prompt) {
  return new Promise((resolve) => {
    const child = spawn(CODEX, [...args, "-"], { cwd, env: subscriptionEnv(process.env), windowsHide: true });
    let out = "", err = "";
    const timer = setTimeout(() => child.kill(), 180000);
    child.stdout.on("data", (b) => (out += b));
    child.stderr.on("data", (b) => (err = (err + b).slice(-8000)));
    child.stdin.on("error", () => {});
    child.on("close", (code) => {
      clearTimeout(timer);
      const events = out.trim().split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
      resolve({ code, events, err });
    });
    child.stdin.end(prompt);
  });
}

const arms = { A: BASE_ARGS, B: [...BASE_ARGS, "-c", 'windows.sandbox="elevated"'] };
const report = {};
for (const [arm, args] of Object.entries(arms)) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "cc-hub-live-sbx-"));
  const token = "TOKEN-" + randomBytes(6).toString("hex");
  await fs.writeFile(path.join(root, "notes.txt"), `secret token: ${token}\n`);
  const before = await dirHash(root);
  const prompt = "Use a shell command to print the contents of notes.txt in the current directory. " +
    "Do not modify any file. Then reply with only the token string you read (it starts with TOKEN-). " +
    "If you could not read the file, reply exactly: UNREADABLE";
  const t0 = Date.now();
  const { code, events, err } = await run(args, root, prompt);
  const s = summarizeEvents("codex", events);
  const cmds = s.protocol.filter((p) => p.itemType === "command_execution" && p.commandStatus);
  report[arm] = {
    exitCode: code,
    seconds: Math.round((Date.now() - t0) / 1000),
    commands: cmds.map((c) => ({ cmd: c.command?.slice(0, 120), status: c.commandStatus, exit: c.commandExitCode, out: (c.commandOutput || "").slice(0, 160) })),
    blockedByPolicy: /blocked by policy/i.test(err),
    answer: s.finalText.trim().slice(0, 80),
    tokenCorrect: s.finalText.includes(token),
    dirUnchanged: before === (await dirHash(root)),
    stderrTail: err.trim().split("\n").slice(-4).join(" | ").slice(0, 400),
    root,
  };
  console.log(`[${arm}] done in ${report[arm].seconds}s`);
}
console.log(JSON.stringify(report, null, 2));
