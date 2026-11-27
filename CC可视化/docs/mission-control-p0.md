# Mission Control · P0 使用说明

更新：2026-10-18。P0 只做**统一观测**：把 Claude Code、Codex、DSH、Gemini App 的状态汇总到一个本地看板。控制、审批接管、时间线、费用面板排在 P1/P2。

设计背景见 [mission-control-plan.md](mission-control-plan.md)。

---

## 1. 运行

```powershell
# 和办公室同一个服务，同一个端口
node server/server.mjs          # 或 npm start
```

打开：

- 办公室（原有）：`http://127.0.0.1:4317/`
- Mission Control：`http://127.0.0.1:4317/control`

办公室右上角新增 🛰️ 按钮可直接跳转。

**重启服务后生效。** 旧的 `/event`、`/events`、`/api/*`、驻场会话、审批卡行为不变。

---

## 2. 四个 provider 的 P0 能力

| Provider | 数据源 | 能力 | 限制 |
|---|---|---|---|
| Claude Code | `hooks` HTTP 事件 | 会话/工具/子 agent/轮次；`Notification` 带来精确的「等待权限/等待输入」 | 终端会话不能注入 prompt；审批仍走驻场会话卡 |
| Codex | `~/.codex/sessions/**/rollout-*.jsonl` 增量 tail | 轮次、工具调用、子 agent 线程、token、`request_user_input_async` 提问 | 只读；Desktop 会话不可控制；大文件只读首行 + 尾部 |
| DSH | dafeiyu SSE `http://127.0.0.1:58958/plugins/dsh-dafeiyu/events` | 实时粗状态（IDLE/THINKING/WORKING/WAITING/SUCCESS/ERROR）、项目、进度 | dafeiyu 只给「当前最重要会话」的折叠状态，工具计数不可用 |
| DSH（可选） | 自建 `dsh-agent-bridge` 插件 → `POST /ingest/dsh` | 全量 `session/event`：工具、子 agent、todo、审批审计 | 需要在 DSH profile 安装插件（见第 4 节） |
| Gemini App | 进程/窗口探测 | 在场/不在场（presence） | 没有本地会话数据库；状态标 `inferred`，不猜任务内容 |

界面会为每条状态显示 `source` 与 `confidence`：`hook`/`log`/`event-bus` 是 `exact`，`presence` 是 `inferred`。

---

## 3. 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/control` | Mission Control 页面 |
| GET | `/api/mission/state` | 完整快照（sessions / attention / adapters / stats / recent / storage） |
| GET | `/mission/events` | SSE：`hello` 快照 + 每次变化的 `update` |
| POST | `/api/mission/dismiss` | `{ key }` 清掉某会话的注意力 |
| POST | `/ingest/dsh` | DSH bridge 插件推送入口（仅本机） |

Claude 的审批复用现有 `/api/approval/decide`：可解决的审批（驻场会话）会在 Mission Control 里显示「允许一次 / 拒绝」。

---

## 4. 安装 DSH bridge 插件（可选，但推荐）

P0 默认用 dafeiyu SSE，只能看到折叠状态。安装 bridge 后可以看到 DSH 每个会话的完整工具/子 agent/进度事件。

源码在 `integrations/dsh-agent-bridge/`（零依赖，纯 ESM）。

```powershell
# 完全退出 DSH Host 后执行；用官方桌面端自带的 dsh 命令
dsh plugin --profile desktop add "C:\Users\User\Desktop\前端和交互相关\CC可视化\integrations\dsh-agent-bridge"

# 重新打开 DSH。插件默认上报到 http://127.0.0.1:4317
# 如端口不同：启动 DSH 前设置 CC_VIZ_URL=http://127.0.0.1:5000
```

安装后：

- 插件在启动时发送一次 `snapshot`（`ctx.sessions.list()`）；
- 之后订阅 `session/event`、`session/disposed`，每 500ms 批量 `POST /ingest/dsh`；
- hub 不可用时最多缓存 2000 条，指数退避重试；插件异常不会冒泡到 DSH 的共享事件总线。

卸载：`dsh plugin --profile desktop remove dsh-agent-bridge`（或按 DSH 插件页操作）。

---

## 5. 配置

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `CC_VIZ_PORT` | `4317` | 服务端口（原有） |
| `CC_VIZ_DATA` | `~/.cc-viz/mission` | Mission Control 事件日志与快照目录 |
| `CC_VIZ_DSH_URL` | `DSH_WEB_URL` 或 `http://127.0.0.1:58958` | dafeiyu SSE 地址 |
| `CC_VIZ_CODEX_HOME` | `~/.codex` | Codex 数据目录（读 `<home>/sessions`） |
| `CC_VIZ_URL` | `http://127.0.0.1:4317` | bridge 插件上报地址 |
| `CC_VIZ_TOKEN` | 空 | 预留：bridge 上报 token（P1 起启用校验） |

存储：`events-YYYY-MM-DD.jsonl` 追加写 + `snapshot.json` 每 5 秒（有变化时）写一次；启动时先读快照，再重放快照之后的事件。默认保留 7 天。transcript 不落盘，只存摘要。

---

## 6. Claude `Notification` hook

P0 里「等待权限确认」最准的来源是 Claude Code 的 `Notification` hook（`permission_prompt` / `idle_prompt` / `agent_needs_input`）。它只观测，不接管终端权限弹窗。

仓库模板 [hooks/hooks.json](../hooks/hooks.json) 和 [install.mjs](../install.mjs) 已包含 `Notification` 与 `StopFailure`。重新执行一次即可写入你的 `~/.claude/settings.json`：

```powershell
node install.mjs
```

不装也能用：看板会用「有工具运行超过 90 秒」推断成 `stalled`（标 `inferred`），但不如 `Notification` 精确。

---

## 7. 测试

```powershell
npm test
```

P0 新增 21 个测试，覆盖：状态归约/注意力/卡住推断、Codex rollout 解析、DSH dafeiyu 与 bridge 事件、持久化重放、bridge 插件裁剪与失败缓存、Gemini presence 降级。

本机正常环境下全套应为 120 通过。在受限沙箱里，依赖 `spawn` 的既有测试（git、PowerShell、owned-process、runtime-checkpoint）会以 `EPERM` 失败，这是沙箱限制，不是 P0 回归。

---

## 8. 已知限制（P0 明确不做）

- 不控制任何非自管 agent：不向终端 Claude/Codex/DSH 注入 prompt。
- 不接管 Claude 终端审批：`PermissionRequest` 的 allow/deny 长轮询排在 P1。
- DSH 的 prompt/cancel/rename（`sessionController`）与 approval answerer 排在 P2。
- Codex Desktop 会话只读；自管 Codex（app-server）排在 P2。
- Gemini 只有 presence；UIA 读取是 P3 的 opt-in。
- 没有时间线和费用面板（P3）；`recent` 只有最近 120 条事件。
- 没有桌面通知（P1）。

---

## 9. 文件清单

```text
server/mission/
  index.mjs                 门面：组装 store / persist / adapters / registry
  core.mjs                  AgentEvent → SessionView 的纯 reducer + 注意力权重
  store.mjs                 内存状态、索引、订阅、卡住/离线巡检
  persist.mjs               JSONL 事件 + 快照 + 冷启动回放
  registry.mjs              适配器健康度
  providers/claude.mjs      hook → 事件（含 Notification / PermissionRequest）
  providers/codex.mjs       rollout 扫描 + 增量 tail
  providers/dsh.mjs         dafeiyu SSE + bridge 事件归一化
  providers/gemini.mjs      进程/窗口 presence
web/control/                Mission Control 前端（HTML/CSS/JS）
integrations/dsh-agent-bridge/  DSH 侧 bridge 插件
tests/mission-*.test.mjs    P0 测试
```
