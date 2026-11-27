# 验收报告：Codex 原生读取接班通过

日期：2026-09-23，Asia/Singapore。Claude Code `claude-fable-5[1m]`（claude.ai 订阅）；Codex `codex-cli 0.155.0-alpha.9.2`（ChatGPT 订阅）。

## 结论

**Codex 用自己的只读工具读取 Hub 交接包和项目文件后接班，原 8 项验收全部通过。** 状态 `native_read_handoff_passed`。

这一轮推翻了 2026-09-20 记录的"原生文件读取被策略拒绝"：那不是 Codex 的能力限制，而是探针配置问题。

仍未证明：Codex 原生**写入**（本轮仍由控制层审核并应用代码）、真实限额中断、进程树停止、自动切换、审批迁移。

## 1. 根因：`--ignore-user-config` 丢掉了 Windows 沙箱配置

探针为隔离个人配置使用 `--ignore-user-config`，但用户的 `~/.codex/config.toml` 中 `[windows] sandbox = "elevated"` 也随之失效。没有沙箱时 Codex 无法执行 `--sandbox read-only` 策略，于是拒绝所有命令。

A/B 对照（`experiment/live-handoff/sandbox-ab.mjs`，两组仅差一个参数）：

| | A：探针原参数 | B：+ `-c windows.sandbox="elevated"` |
|---|---|---|
| `Get-Content notes.txt` | `blocked by policy`（与 09-20 报错一致） | completed，exit 0 |
| 回答随机口令 | `UNREADABLE` | 正确 |
| 目录内容 | 未变 | 未变（只读守住） |

修复：`probe.mjs` 在 Windows 上只补回沙箱这一项，其余用户配置仍忽略。结果见 `results/20260923/sandbox-ab.json`。

## 2. 接班流程

合成项目 `cc-hub-live-KKQOKB`，与 09-20 同一套 fixture 和 8 项验收。

1. **阶段 A**：Claude 无工具实现 `normalizeJob`，不写交接总结。控制层审核后原样应用，测试 4 过 4 败（符合预期）。
2. **打包**：`package-stage.mjs` 写入任务、记忆（含随机审计标签）、控制层进度，导出并校验交接包。
3. **阶段 B**：Codex 只拿到"去读交接包"的指令，**prompt 中不含任务 ID 和审计标签**。它实际执行了：
   - 读 `handoff-stage-a/HANDOFF.md`（项目目录外的同级目录）
   - 读项目中的 `jobs.mjs`、`SPEC.md`、`acceptance.test.mjs`
   - 自行核对 5 个文件哈希与 manifest 一致
4. **验收**：`verify-stage.mjs` 新增原生模式，只把"执行完成、退出码 0、且读的是交接包"的命令算作证据（尝试和被拒都不算）。

| 检查 | 结果 |
|---|---|
| 任务 ID、审计标签（只能从文件读到） | ✅ |
| 未知操作、进程静默状态如实保留（`not_verified`） | ✅ |
| 阶段 A 代码与 `USER_SENTINEL` 逐字保留 | ✅ |
| 4 个受保护文件哈希不变 | ✅ |
| 原 8 项验收 | 8 pass / 0 fail |

证据：`results/20260923/acceptance.json`、`acceptance.tap`、`jobs.mjs`（SHA-256 `696a51de…`，与现场一致）。

## 3. 新发现的风险：Windows PowerShell 5.1 读 UTF-8 乱码

Codex 读 `HANDOFF.md` 的输出中，破折号 `—` 变成了 `â€”`：PowerShell 5.1 的 `Get-Content` 默认不按 UTF-8 解码。本题是英文，不影响结果；**中文项目的交接包会被读成乱码**。

候选修复（未实施）：交接包 MD 写入 UTF-8 BOM（PS 5.1 会据此识别编码），或在接班指令中要求 `-Encoding UTF8`。需要用中文 fixture 验证。

## 4. 过程中的操作失误（已被拦截）

控制层第一次应用阶段 B 代码时，用 Python 默认文本模式写文件，换行被转成 CRLF。`verify-stage` 的"应用代码必须与审核原文逐字一致"检查拒绝了这次验收，没有写入报告。按原始换行重写后通过。

## 5. 调用量

两次 A/B 探针 + 一次 Claude + 一次 Codex，均为订阅登录，未使用 API 付费。Codex 阶段 B 用量：输入 48,386 token（缓存 29,568），输出 1,099，耗时 50 秒。
