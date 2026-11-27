# Agent Mission Control：本地多 Coding Agent 统一看板方案

> 状态：设计方案（2026-10-18）。本文只讨论方向与架构，不改现有运行逻辑。
> **P0 已实现**：统一观测 + 注意力收件箱，见 [mission-control-p0.md](mission-control-p0.md)。P1/P2 控制面仍待开发。
> 结论：保留「办公室」作为氛围视图，新建一层 **Mission Control（任务控制台）**：
> 先做统一观测，再做注意力提醒，最后才做控制与跨供应商接力。

---

## 0. 一句话结论

现在这个项目已经证明了一件更重要的事：**把 agent 的黑盒执行变成可读的实时状态，是有产品价值的**。  
下一步不是把办公室画得更花，而是把底层从「Claude Code hook 专用归约器」升级成「多供应商事件总线 + 统一状态模型 + 注意力队列」，让看板能在一屏内回答：

1. **谁在干活？**
2. **谁卡住了、在等我？**
3. **它现在具体在做什么？**
4. **我能对它做什么？**

办公室负责「可爱、可感知」，Mission Control 负责「准确、可操作」。两者共用同一份状态。

---

## 1. 我读到的项目

### 1.1 核心目标

从 [README.md](<C:/Users/User/Desktop/前端和交互相关/CC可视化/README.md>) 和代码看，项目真正解决的是：

- 把 Claude Code 的 **会话 / 子 agent / 工具调用** 三层状态实时还原出来；
- 用像素办公室把并发 agent 拟人化，降低「多 agent 黑盒」的认知负担；
- 在这个可视化之上，进一步提供 **驻场会话、派发指令、权限审批、对话全文** 等控制能力；
- 再往远看，通过 [Agent Hub](<C:/Users/User/Desktop/前端和交互相关/CC可视化/docs/agent-hub-v0.md>) 做跨供应商的任务、记忆与交接。

所以它的核心不是「办公室」，而是：**让本地 agent 的工作变得可观测、可理解、可干预**。办公室只是当前最成功的表达层。

### 1.2 现有架构

```text
Claude Code 会话
   │ hooks (type:http, 每个生命周期事件 POST JSON)
   ▼
server/server.mjs
   ├─ /event           采集
   ├─ state.mjs        归约成 session / agent / tool 三层状态
   ├─ /events          SSE 推送全量快照
   ├─ /api/approval/*  驻场会话审批长轮询
   ├─ /api/session     在指定目录 spawn claude -p
   └─ /api/prompt      向驻场会话派发指令
   ▼
web/  ── 办公室（office.js）+ 活动日志 + 对话全文 + 审批卡
```

关键文件：

- [server/server.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/server.mjs>)：HTTP 采集、SSE、静态托管、审批、自管会话。
- [server/state.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/state.mjs>)：事件 → 状态归约，核心是 `agent_id` 归属和多会话楼层。
- [server/managed.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/managed.mjs>)：`claude -p --input-format stream-json` 长驻会话，空闲 30 分钟休眠，`--resume` 唤醒。
- [server/approve-mcp.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/approve-mcp.mjs>)：零依赖 stdio MCP，把权限请求转发到前端。
- [server/runtime/owned-process.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/runtime/owned-process.mjs>)：Windows Job Object 自管进程，安全观察/停止。
- [server/hub/control-state.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/hub/control-state.mjs>)：九阶段交接、审批、停止观察的严格契约，目前是 `simulation-only`、`nativeExecutionAllowed: false`。
- [web/office.js](<C:/Users/User/Desktop/前端和交互相关/CC可视化/web/office.js>)、[web/sprites.js](<C:/Users/User/Desktop/前端和交互相关/CC可视化/web/sprites.js>)：办公室场景与像素 sprite。

### 1.3 已经很强的地方

- **零依赖**：Node 标准库 + 原生前端，安装摩擦极低。
- **SSE 而不是 WebSocket**：服务→浏览器单向推送，正好匹配，Node 原生支持。
- **多会话/多楼层**：按 `cwd` 分组，按 `agent_id` 精确归属子 agent。
- **真实控制闭环**：驻场会话能派指令、能审批、能休眠/唤醒，不是纯看板。
- **安全边界意识**：Origin/Host 校验、argv 白名单、进程 Job Object、Hub 的保守契约。
- **表达力**：像素办公室让「多 agent 并发」一眼可读，这是很多专业看板做不到的。

### 1.4 面向「所有本地 agent」的结构性缺口

| 缺口 | 现状 | 后果 |
|---|---|---|
| 单供应商 | `state.mjs` 的 reducer 只认识 Claude hook 事件 | Codex / DSH / Gemini 无处接入 |
| 无统一身份 | 只有 `session_id` + `cwd` | 跨供应商无法去重、分组、关联子 agent |
| 无注意力语义 | `status` 只有 `idle/running/done` | 无法区分「在跑」和「卡在权限确认」 |
| 无来源/置信度 | 所有状态看起来一样确定 | Codex 日志、Gemini 进程推断会被误当成精确状态 |
| 无持久化 | 内存 `Map`，16 会话上限、ended 10 分钟清理 | 刷新/重启即丢历史，无法做时间线和复盘 |
| 控制面只覆盖 Claude | 其它供应商没有统一控制模型 | 「掌控」只能停在 Claude |
| 信息密度偏低 | 办公室是氛围视图，不是值班视图 | 10 个 agent 时找不到「现在该看谁」 |
| 无适配器健康度 | 不知道某供应商是没装、没跑、还是没接上 | 空看板无法自解释 |

这些缺口不是靠加一个 `provider` 字段能解决的，需要把 **采集层、状态层、表达层** 分开。

另外一个重要的边界：**Agent Hub 不是实时看板**。它是任务、记忆、进度陈述和交接包的离线账本，适合做 P3 的 handoff 后端；不要把它当成每秒钟都在写的实时状态库，也不要把 provider 的工具调用流水灌进 Hub 的事件日志。实时状态走新的 store，Hub 只在「任务/交接」这个维度被引用。

---

## 2. dsh-dafeiyu 的参考价值

本地已安装：[dsh-dafeiyu 0.1.18](https://github.com/QCYTSN/dsh-dafeiyu)，源码在  
`C:\Users\User\.dsh\profiles\desktop\node_modules\dsh-dafeiyu`。  
它对本项目最大的价值不是「桌宠」，而是**证明 DSH 的会话事件流可以被外部消费者稳定归约**。

### 2.1 它做对了什么

1. **全局监听所有 DSH 会话**  
   `ctx.on('session/event', ..., { global: true })`，不局限于当前 UI 会话。对应源码  
   [src/plugin.js](<C:/Users/User/.dsh/profiles/desktop/node_modules/dsh-dafeiyu/src/plugin.js>)。
2. **事件 → 归一化状态的 reducer**  
   [src/companion-reducer.js](<C:/Users/User/.dsh/profiles/desktop/node_modules/dsh-dafeiyu/src/companion-reducer.js>) 把 `turn/start`、`tool/call`、`tool/result`、`todo/write`、`turn/end`、`approval/asked` 等归约成 `IDLE / THINKING / WORKING / WAITING / SUCCESS / ERROR`，并维护多会话优先级。
3. **本地 SSE 端点 + 快照重放**  
   `/plugins/dsh-dafeiyu/events` 是 local-only 的 SSE；新客户端连上先收到 `hello`、`state`、`tasks`、`balance` 快照，再收增量。这个模式可以直接复用到统一看板。
4. **状态优先级明确**  
   `WAITING(60) > ERROR(50) > WORKING(30) > THINKING(20) > IDLE(0)`，保证「等人」永远不会被「在跑」淹没。
5. **插件化打包**  
   profile `package.json` 的 `dsh.profile.bundles` 里加一行即可安装；配置用 Schema 声明，支持设置页热更新。
6. **本地优先安全**  
   所有 HTTP 端点做 loopback + Host/Origin 校验；不读取屏幕；凭据不进事件流。

### 2.2 不能直接照搬的部分

- 它最终只输出**一个**「当前最重要」的宠物状态，不是全量看板；多会话被折叠成 `tasks` 摘要。
- 它的状态是**面向宠物表演**的，不包含完整的工具调用、耗时、token、审批详情。
- 它没有持久化，DSH 重启后历史丢失。
- 它的原生 Helper（Qt/Swift/Windows 窗口）是为桌宠服务的，本项目不需要。
- 它只覆盖 DSH，不解决 Claude/Codex/Gemini。

### 2.3 可复用清单

| 可复用 | 用法 |
|---|---|
| `session/event` 全局订阅 | DSH bridge 插件的采集入口 |
| 事件 → 状态 reducer 的分层 | 统一状态模型的参考词汇 |
| 状态优先级 | 注意力队列排序 |
| local-only SSE + 快照重放 | 统一看板的推送协议 |
| DSH 插件打包方式 | `dsh-agent-bridge` 的发布形态 |
| `settings` + `webServer` 注入 | 插件配置与本地端点 |

**结论**：把 dsh-dafeiyu 当作「DSH 适配器的参考实现」，而不是「看板本身」。

---

## 3. 目标产品：从「办公室」到「任务控制台」

### 3.1 四个必须回答的问题

| 问题 | 对应的 UI | 关键数据 |
|---|---|---|
| 谁在干活？ | 顶部总览 + agent 卡片 | presence、phase、lastEventAt |
| 谁在等我？ | **Attention Inbox（注意力收件箱）** | approval / question / error / stalled |
| 它在做什么？ | 当前动作 + 时间线 + 详情抽屉 | tool、target、progress、subagents |
| 我能做什么？ | 卡片/抽屉上的动作 | capability matrix + 控制结果 |

看板的默认排序不应该是「最近活跃」，而应该是：

```text
需要我拍板 > 出错 > 可能卡住 > 正在跑 > 空闲 > 离线
```

### 3.2 信息架构

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ 顶栏：全局状态  [3 在跑] [1 等我] [1 离线]  Token/耗时  适配器健康  ⌘K 搜索  │
├───────────────┬──────────────────────────────────────────────┬───────────────┤
│ 左：Workspace │ 中：Attention Inbox                          │ 右：详情抽屉  │
│  / Session    │  ┌────────────────────────────────────────┐  │  Now          │
│               │  │ ⚠ Codex 请求执行 git push（等 2m）     │  │  Transcript   │
│  CC可视化     │  │   [允许] [拒绝] [查看命令]              │  │  Tools        │
│   ├ Claude …  │  └────────────────────────────────────────┘  │  Subagents    │
│   ├ DSH …     │  ┌────────────────────────────────────────┐  │  Files        │
│   └ Codex …   │  │ ? Claude 提问：要覆盖旧文件吗？         │  │  Controls     │
│               │  └────────────────────────────────────────┘  │  Provenance   │
│  AISG         │                                              │               │
│   ├ Codex …   │  Agent 卡片网格（按 provider/项目）           │               │
│   └ Gemini …  │  ┌─────────┐ ┌─────────┐ ┌─────────┐        │               │
│               │  │ Claude  │ │  DSH    │ │ Codex   │        │               │
│               │  │ 编辑中  │ │ 思考中  │ │ 等审批  │        │               │
│               │  └─────────┘ └─────────┘ └─────────┘        │               │
│               │                                              │               │
│               │  时间线（最近 30 分钟，泳道 = agent）          │               │
│               │  Claude  ████ Read ███ Edit ███ Bash          │               │
│               │  DSH     ██████ think ███ tool ███            │               │
│               │  Codex   ████ exec ████████ wait              │               │
├───────────────┴──────────────────────────────────────────────┴───────────────┤
│ 底栏：事件吞吐 / 最后同步 / 存储保留 / 适配器版本                            │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 3.3 线框图

```text
┌─────────────────────────────────────────────────────────────────────────────┐
│  ● Mission Control       3 在跑 · 1 等我 · 1 离线      ⌘K    ⏸ 全部暂停     │
├──────────────┬──────────────────────────────────────────────┬───────────────┤
│ WORKSPACES   │  ⚠ 需要你拍板（1）                           │ DSH · CC可视化│
│              │  ┌────────────────────────────────────────┐  │ ───────────── │
│ ▾ CC可视化   │  │ Codex · 请求执行 git push origin main  │  │ 状态 编辑中    │
│   ● Claude   │  │ 等待 2m 14s · 风险：远端写               │  │ 工具 Edit     │
│   ◐ DSH      │  │ [允许一次] [拒绝] [看完整命令]           │  │ 文件 app.js   │
│   ○ Codex    │  └────────────────────────────────────────┘  │ 进度 4/7      │
│              │                                              │ 子 agent 2    │
│ ▾ AISG       │  活跃（3）                                    │ 模型 deepseek │
│   ● Codex    │  ┌──────────────┐ ┌──────────────┐           │ 来源 event-bus│
│   ○ Gemini   │  │ Claude       │ │ DSH          │           │ 最后事件 1.2s │
│              │  │ 编辑 login.ts│ │ 跑测试       │           │               │
│ 适配器健康    │  │ 12m · 34 工具 │ │ 4/7 步       │           │ [派发指令]    │
│ Claude  ✓ 8ms│  └──────────────┘ └──────────────┘           │ [停止本轮]    │
│ Codex   ✓ 2s │                                              │ [打开窗口]    │
│ DSH     ✓ 80ms│  时间线 30m                                  │               │
│ Gemini  ◐ 推断│  Claude ████ Read ███ Edit ███ Bash          │               │
│              │  DSH    ██████ think ███ tool ███             │               │
└──────────────┴──────────────────────────────────────────────┴───────────────┘
```

### 3.4 交互

- **Attention Inbox 是主角**：待审批、待回答、报错、疑似卡住，全部置顶；每条都能就地处理。
- **键盘优先**：`J/K` 切换会话，`A` 允许，`D` 拒绝，`S` 停止，`F` 聚焦窗口，`⌘K` 全局搜索/跳转。
- **卡片点击 → 右侧抽屉**：不离开当前上下文就能看 transcript / tools / subagents / files。
- **多选与批量**：批量停止、批量忽略已完成；破坏性操作二次确认。
- **通知**：只有「需要你」才弹桌面通知；完成通知可关；同一会话去重。
- **空状态要能自解释**：不是「暂无数据」，而是「Codex 已安装但最近 24h 无会话」「Gemini 进程在跑但无结构化接口」。

### 3.5 Office 视图的定位

保留现有办公室，但降级为 **Ambient / Fun View**：

- 顶部切换：`Mission Control` / `Office` / `Timeline` / `Costs` / `Handoffs`。
- Office 继续用 `agent_id` 驱动章鱼；Mission Control 用统一 `SessionView` 驱动。
- 两者共享同一个 SSE 状态源，不各自维护一套。
- 办公室里也可以显示「等待审批」的红色气泡；点击气泡跳到 Mission Control 的对应卡片。

---

## 4. 统一状态模型

### 4.1 正交状态轴（关键设计）

不要把「在跑 / 空闲 / 等人 / 出错」塞进一个 `status` 字符串。拆成四个正交维度：

| 维度 | 取值 | 含义 |
|---|---|---|
| `presence` | `online / offline / unknown` | 进程/会话是否存在 |
| `phase` | `idle / thinking / acting / done / error` | 本轮在做什么 |
| `attention` | `null / approval / question / error / stalled / quota` | 是否需要人 |
| `freshness` | `live / stale / unknown` | 数据是否可信、是否过期 |

再加一个 **`provenance`**：

| 字段 | 取值 | 例子 |
|---|---|---|
| `source` | `hook / event-bus / log / presence / uia` | Claude hook、DSH session/event、Codex rollout、Gemini 进程 |
| `confidence` | `exact / inferred / unknown` | Codex 日志是 exact，Gemini 前台是 inferred |
| `lastEventAt` | ISO 时间 | 用来判断 stale |

这样 UI 可以诚实地显示：

- `Claude · acting · exact · 1.2s前`
- `Codex · acting · exact(log) · 4s前`
- `Gemini · idle · inferred · 进程在跑，无结构化状态`

### 4.2 SessionView

```ts
type ProviderId = 'claude' | 'codex' | 'dsh' | 'gemini';

interface SessionView {
  key: string;                 // `${provider}:${nativeId}`，稳定主键
  provider: ProviderId;
  nativeId: string;
  parentKey?: string;          // 子 agent 指向父会话
  workspace: { path: string; name: string; repo?: string };
  title: string;               // 会话标题/首条 prompt 摘要
  model?: string;

  presence: 'online' | 'offline' | 'unknown';
  phase: 'idle' | 'thinking' | 'acting' | 'done' | 'error';
  attention?: {
    kind: 'approval' | 'question' | 'error' | 'stalled' | 'quota';
    since: string;
    summary: string;
    risk?: 'read' | 'write' | 'external';
  };

  activity?: {
    tool: string;
    target?: string;           // 文件/命令/URL
    summary: string;           // 一句话
    startedAt: string;
  };
  progress?: { completed: number; total: number; label?: string };
  subagents?: { key: string; type: string; status: string }[];
  metrics?: {
    toolCalls?: number;
    turns?: number;
    tokensIn?: number;
    tokensOut?: number;
    llmMs?: number;
    toolMs?: number;
    costUsd?: number;
  };

  capabilities: {
    prompt: boolean;           // 能否派发新指令
    approve: boolean;          // 能否在外部拍板
    stop: boolean;             // 能否停止当前轮
    focus: boolean;            // 能否把窗口带到前台
    resume: boolean;           // 能否恢复历史会话
    open: boolean;             // 能否打开原生客户端
  };

  provenance: {
    source: 'hook' | 'event-bus' | 'log' | 'presence' | 'uia';
    confidence: 'exact' | 'inferred' | 'unknown';
    seq?: number;
    lastEventAt: string;
  };
  updatedAt: string;
}
```

### 4.3 事件信封

所有 provider 的事件先归一化成同一种信封，再进入 store：

```ts
interface AgentEvent {
  v: 1;
  id: string;                  // 幂等键，推荐 `${provider}:${sessionKey}:${seq}`
  seq: number;                 // 每个 provider 单调递增（可用本地序号）
  at: string;                  // ISO
  provider: ProviderId;
  sessionKey: string;
  type:
    | 'session.upsert' | 'session.started' | 'session.ended'
    | 'turn.started' | 'turn.finished'
    | 'message.user' | 'message.assistant'
    | 'tool.started' | 'tool.finished'
    | 'approval.requested' | 'approval.resolved'
    | 'question.requested' | 'question.answered'
    | 'todo.updated'
    | 'metric.updated'
    | 'presence.changed'
    | 'heartbeat';
  data: Record<string, unknown>;
  rawRef?: string;             // 可选：原始日志文件 + offset，不存全文
}
```

**原则**：

- 先归一化，再归约；不要把 provider 字段塞进 `SessionView`。
- 原始事件保留 `rawRef` 指针，便于排错；不默认存完整 transcript。
- 所有 reducer 必须是纯函数，方便回放测试。

### 4.4 注意力队列

```text
attentionScore =
  kindWeight(approval=100, question=90, error=80, quota=70, stalled=60)
  + waitMinutes(capped)
  + riskBonus(external=10, write=5)
```

- `approval`：阻塞执行，最高优先级。
- `question`：agent 明确在等人回答（Claude `Notification` 的 `agent_needs_input`、Codex `request_user_input_async`）。
- `error`：`StopFailure`、`turn/end` reason=error、`turn_aborted`。
- `stalled`：有 open tool 超过阈值（默认 90s，长任务工具除外），标 `inferred`。
- `quota`：429 / usage limit / 余额不足。

### 4.5 身份与去重

| Provider | 原生 ID | 统一 key | 备注 |
|---|---|---|---|
| Claude | `session_id` | `claude:<session_id>` | 子 agent 用 `agent_id` 做 child |
| Codex | thread id（rollout 文件名/`session_meta.id`） | `codex:<thread_id>` | `parent_thread_id` 建树 |
| DSH | `session-...` | `dsh:<session_id>` | `delegationDepth`/origin 建树 |
| Gemini | 无 | `gemini:app` | 单例 presence；未来 CLI 再细化 |

去重规则：

- 同一 `provider + nativeId` 只保留一个 SessionView。
- 既有 push 又有 log 的 provider（DSH），以 **push 为主、log 为 backfill**；用 `seq` 去重，冲突时保留 push。
- 重启后从持久化事件重放；provider 的 native ID 不变时状态连续。

---

## 5. Provider 接入矩阵

### 5.1 Claude Code

**已有**：hooks 已全局安装到 `~/.claude/settings.json`，指向 `http://127.0.0.1:4317/event`；驻场会话支持 prompt/approve/stop。

**还缺三块**：

1. **`Notification` hook**  
   这是当前最大的盲点。Claude Code 的 `Notification` 支持 `permission_prompt`、`idle_prompt`、`agent_needs_input`、`agent_completed` 等 matcher。装上它，终端里「卡在权限确认」的会话就能立刻进入 Attention Inbox，而且不需要接管终端 UI。  
   参考：[Claude Code Hooks reference](https://code.claude.com/docs/en/hooks)（Notification 的 matcher 表）。
2. **`PermissionRequest` hook（可选、显式开启）**  
   `PermissionRequest` 支持返回 `decision.behavior = allow | deny`。这意味着终端会话也能在看板里审批，而不只是驻场会话。  
   **但默认不要开**：它会绕过终端里的原生权限弹窗，改变用户预期。建议做成 per-session 的「接管审批」开关，或只对 dashboard 启动的会话启用。
3. **更多生命周期事件**  
   `StopFailure`（区分 rate_limit / auth / server_error）、`PostToolBatch`、`TaskCreated/Completed`、`CwdChanged`、`SubagentStart/Stop`、`SessionEnd` 的 `reason`。这些能让状态更准、进度更细。

**控制能力**：

- 驻场会话：prompt / approve / stop（已有）。
- 终端会话：只读 + 通知；开启 `PermissionRequest` 后可审批，但仍不能注入 prompt。
- `SessionStart` 支持 `sessionTitle` 和 `initialUserMessage`，可用于在看板里重命名会话；不要在未确认时自动注入首条消息。

### 5.2 Codex

本机实测：Codex CLI `0.162.0-alpha.17.2`，路径  
`C:\Users\User\AppData\Local\OpenAI\Codex\bin\9614f1d9b40d9c4f\codex.exe`，并且 `codex app-server` 可用（含 `daemon/proxy/generate-json-schema`）。

**数据源 A：rollout JSONL（读-only，P0 首选）**

- 路径：`C:\Users\User\.codex\sessions\YYYY\MM\DD\rollout-*.jsonl`
- 实测 31 个 rollout，事件类型非常丰富：
  - `session_meta`：thread id、cwd、`parent_thread_id`、`originator: Codex Desktop`、`thread_source`、model provider。
  - `event_msg.task_started / task_complete / turn_aborted`：轮次边界。
  - `response_item.custom_tool_call / function_call / *_output`：工具调用与结果。
  - `event_msg.item_completed`：`CommandExecution`、`FileChange`、`SubAgentActivity`、`McpToolCall`、`WebSearch`、`CollabAgentToolCall` 等结构化条目。
  - `token_usage_record` / `event_msg.token_count`：token 统计。
  - `turn_context`：`approval_policy`、`approvals_reviewer`、sandbox 信息。
- 工具名实例：`exec`、`shell_command`、`apply_patch`、`spawn_agent`、`send_message`、`wait_agent`、`request_user_input_async`、`update_plan`。
- `request_user_input_async` 可以直接映射成 `question` 注意力；`turn_aborted` 映射成 `error/aborted`。
- 实现：文件 offset 增量 tail + 轮次状态机；启动时扫描最近 N 天，运行中 `fs.watch` + 2s 轮询兜底；处理半行、文件轮转、重复事件。

**数据源 B：`codex app-server`（控制，P1/P2）**

- stdio JSON-RPC，支持 thread/turn 生命周期与审批；可用 `codex app-server generate-json-schema` 固化协议版本。
- 适合 **dashboard 自管的 Codex 会话**：新建 thread、发 turn、interrupt、审批。
- 不适合直接控制已在 Codex Desktop 里跑的会话（除非 Desktop 也走同一个 daemon；需要 spike 验证）。

**数据源 C：`notify`（便宜但不够）**

- `~/.codex/config.toml` 里的 `notify = [..., "turn-ended"]` 只能在轮次结束时通知，无法做工具级状态。可作为完成提醒的补充，不作为主数据源。

**控制能力**：

- 观测：read-only，exact（log）。
- 自管：app-server 全控制（prompt / interrupt / approve）。
- 桌面端：只能 focus / open，不能注入。

### 5.3 DSH

**数据源 A：DSH bridge 插件（推荐，P0）**

DSH 的插件 API 已经提供了完整的观测与控制 seam：

- `ctx.sessions.list()` / `get(id)`：枚举所有 live 会话；`session.snapshotEvents()` 可回放。
- `ctx.on('session/event', ..., { global: true })`：所有会话的实时事件。
- `ctx.on('session/disposed')`：会话销毁。
- `ctx.sessionController`：create / resume / prompt / cancel / rename / queue 等控制能力。
- `ctx.approval` 的 `approval/request` waterfall：注册一个 answerer 就能接管审批；`approval/asked` / `approval/decided` 会写入审计日志。
- `sessionStats` 投影：turns、steps、llmMs、toolMs、ttft、decode tokens。

事件词汇实测（当前会话 282 条、158 个 zstd frame）：

```text
session, permission/preset, sandbox/mode, approval/policy, model/selection,
turn/start, step/start, system/message, user/message, assistant/message,
request/header, request/context, session/title, tool/call, tool/result,
todo/write, job/registered, job/settled, step/end, turn/end,
approval/asked, approval/decided, session/disposed
```

**bridge 插件形态**：

```text
dsh-agent-bridge/
  package.json          # dsh bundle，profile 里加一行
  src/index.js          # inject: ['sessions'] (+ sessionController/approval)
  src/normalize.js      # DSH event → AgentEvent
  src/transport.js      # POST 到 hub，失败时内存缓冲 + 退避重试
  src/control.js        # hub → 插件本地端点 → sessionController
```

- **采集**：`session/event` → 归一化 → `POST http://127.0.0.1:4317/ingest/dsh`（带本地 token）。
- **回填**：启动时 `sessions.list()` + `snapshotEvents()` 发一遍 `session.upsert` 快照。
- **审批**：注册 `approval/request` answerer，把请求发给 hub 并在看板里等待决定；超时/无 answerer 时 fail-closed（拒绝），与 DSH 自身语义一致。
- **控制**：hub 调插件本地端点，插件调 `ctx.sessionController.prompt/cancel/rename`；所有调用返回原生结果，不伪造。
- **失败隔离**：插件里的异常绝不能冒泡到 DSH 的 `session/event` 总线；用 try/catch 包住，必要时降级为只读。

**数据源 B：session 日志（backfill / 兜底）**

- 路径：`C:\Users\User\.dsh\sessions\<workspace>\session-*\session.v4.jsonl.zstd`
- 关键坑：它是 **多个 zstd frame 连续拼接**，`zstdDecompressSync` 只解第一帧（只得到 session header）。必须逐帧解压（扫描 `28 B5 2F FD` magic）或用 streaming decompressor。
- 当前会话实测：291 KB、158 帧、282 条事件。这个日志可以做历史回放、断线补课。

**数据源 C：dsh-dafeiyu SSE（最快 PoC）**

- `GET http://127.0.0.1:58958/plugins/dsh-dafeiyu/events` 已实测可用，返回 `hello/state/tasks/balance/config/ping`。
- 优点：零开发就能让 DSH 出现在看板里。
- 缺点：只有「当前最重要会话」的折叠状态，不是全量；且依赖 dafeiyu 安装。适合 P0 临时卡片，P1 换成自己的 bridge。

**控制能力**：

- 观测：exact（event-bus + log）。
- 控制：prompt / cancel / rename（通过 `sessionController`）。
- 审批：可接管（approval waterfall）。

### 5.4 Gemini App

本机实测：Google Gemini `1.15.0`，路径  
`C:\Users\User\AppData\Local\Google\Gemini\app-1.15.0\Gemini.exe`，3 个进程常驻，但 `MainWindowHandle = 0`（后台/隐藏），用户目录只有 Chromium 缓存与 `settings.json`，**没有本地会话数据库**。

这意味着：

- **没有 turn/tool 级结构化事件**。对话内容在 Google 服务端，本地看不到。
- 能做的最多是 **presence**：进程是否存在、窗口是否可见、是否前台、前台时长。
- 可选 **UIA（Windows UI Automation）**：窗口可见时读 accessibility tree，检测「Stop response」按钮、最后一条回复、是否有输入框等待。但这是：
  - 推断，不是 exact；
  - 依赖语言/版本/窗口结构；
  - 需要 opt-in，且默认不读屏幕内容；
  - 只能做「在生成 / 可能完成 / 空闲」这类粗状态。

**建议**：

| 层级 | 能力 | 优先级 |
|---|---|---|
| L0 | 进程 presence、启动/聚焦 | P0 |
| L1 | 窗口可见/前台、最后活跃时间 | P0/P1 |
| L2 | UIA 读取「正在生成」和最后回复（opt-in） | P3 |
| L3 | 注入 prompt / 新建对话 | 不做（除非用户明确要求且接受脆弱性） |

如果用户也使用 Gemini CLI 或 `gemini.google.com` 网页版，未来可以加一个 CLI adapter 或浏览器扩展，拿到接近 Claude 的事件质量。但 **Gemini 桌面 App 本身不适合作为深度控制目标**，看板必须诚实标注 `inferred`。

### 5.5 汇总矩阵

| 能力 | Claude Code | Codex | DSH | Gemini App |
|---|---|---|---|---|
| 发现会话 | hooks + `~/.claude/projects` + 进程 | rollout 扫描 + 进程 | `sessions.list()` + 日志 | 进程 |
| 实时 turn/tool | exact（hook） | exact（log） | exact（event-bus） | 无 |
| 子 agent 树 | `agent_id` / SubagentStart | `parent_thread_id` / `spawn_agent` | delegationDepth / origin | 无 |
| 注意力 | **Notification + PermissionRequest** | `request_user_input_async` / `turn_aborted`；审批需 managed app-server | `approval/asked` + approval waterfall | 无（UIA 推断） |
| 派发指令 | 驻场会话 | app-server managed | `sessionController.prompt` | 无 |
| 审批 | 驻场会话 + 可选终端接管 | managed app-server | approval answerer | 无 |
| 停止 | 驻场 stop；终端不可 | app-server interrupt / owned process | `sessionController.cancel` | 关闭/聚焦 only |
| 聚焦/打开 | 部分（终端/IDE） | open Codex | `dsh://open` / 窗口 | 启动/聚焦 |
| 数据置信度 | exact | exact(log) | exact | inferred |
| 主要风险 | hook 版本变化；终端接管需 opt-in | alpha 协议漂移；Desktop 不可控 | 插件 API 版本 | 根本无结构化接口 |

### 5.6 本机探测记录（2026-10-18）

| 组件 | 结果 |
|---|---|
| Node | `v24.13.0`；`zlib.zstdDecompressSync`、`node:sqlite` 可用 |
| Claude Code | `2.1.170`；hooks 已在 `~/.claude/settings.json` 指向 4317 |
| Codex | `0.162.0-alpha.17.2`；`~/.codex/sessions` 有 31 个 rollout；`codex app-server` 可用 |
| DSH | 桌面端运行中（127.0.0.1:58958）；dsh-dafeiyu `0.1.18` 的 SSE 已实测 |
| Gemini | `1.15.0`，3 进程常驻，无可见窗口，无本地会话 DB |

> 这些是「本机当前状态」，不要写死进适配器。实现时用探测 + 降级，而不是假设路径。

---

## 6. 服务端改造

### 6.1 分层

```text
┌────────────────────────────────────────────────────────────┐
│  Providers（采集）                                          │
│  claude/hooks  claude/managed  codex/rollout  codex/appserver│
│  dsh/bridge    gemini/presence                              │
└───────────────────────┬────────────────────────────────────┘
                        │ AgentEvent（统一信封）
┌───────────────────────▼────────────────────────────────────┐
│  Core（归约/存储/查询）                                     │
│  normalize → store → indexes → attention → persistence      │
└───────────────────────┬────────────────────────────────────┘
                        │ SessionView / delta
┌───────────────────────▼────────────────────────────────────┐
│  API（HTTP/SSE）                                            │
│  /api/state  /events  /ingest/:provider  /control  /health   │
└───────────────────────┬────────────────────────────────────┘
                        │
┌───────────────────────▼────────────────────────────────────┐
│  Web（Mission Control / Office / Timeline / Costs）          │
└────────────────────────────────────────────────────────────┘
```

适配器接口建议：

```ts
interface ProviderAdapter {
  id: 'claude' | 'codex' | 'dsh' | 'gemini';

  // 安装/运行/版本/能力探测；失败要给出可展示的原因
  probe(): Promise<AdapterHealth>;

  // 启动采集：hook 注册、文件 tail、SSE 订阅、进程轮询
  start(emit: (event: AgentEvent) => void): Promise<void>;

  // 停采；不负责关闭用户的 agent
  stop(): Promise<void>;

  // 冷启动快照：从日志/会话列表回填，不伪造 live 状态
  snapshot(): Promise<SessionView[]>;

  // 可选控制；没有能力就不要实现
  control?(action: ControlAction, payload: unknown): Promise<ControlResult>;
}
```

### 6.2 目录建议

```text
server/
  main.mjs                    # 组装 server；保留 4317 兼容
  core/
    events.mjs                # AgentEvent 定义 + 校验
    store.mjs                 # 内存状态 + 索引
    reduce.mjs                # 纯 reducer（session/turn/tool/approval）
    attention.mjs             # 注意力打分
    persist.mjs               # JSONL append + snapshot + replay
    bus.mjs                   # SSE 广播
  providers/
    registry.mjs              # 探测/注册/健康度
    claude/
      hooks.mjs               # /ingest/claude
      managed.mjs             # 复用现有 managed.mjs
      transcripts.mjs         # 模型名/标题补全
    codex/
      rollout.mjs             # JSONL tail
      app-server.mjs          # 自管会话（P2）
    dsh/
      bridge.mjs              # bridge 插件推送的 ingest
      logs.mjs                # zstd 多帧回放
    gemini/
      presence.mjs            # 进程/窗口探测
  control/
    router.mjs                # 统一控制入口 + capability 检查
    audit.mjs                 # 控制审计日志
  api/
    routes.mjs                # /api/* /events /ingest
```

保留 `server/state.mjs` 作为 Claude 适配器内部的旧 reducer，或逐步迁移到 `core/reduce.mjs`。不要一次性重写，先让新看板与旧办公室并行跑。

### 6.3 持久化

当前是纯内存，刷新/重启即丢。建议：

- **事件日志**：`~/.cc-viz/events/YYYY-MM-DD.jsonl`，追加写；每行一个 `AgentEvent`。
- **快照**：`~/.cc-viz/state/latest.json`，每 5 秒或变更后 500ms 防抖写一次；启动时先读快照，再回放当天日志。
- **保留**：默认 7 天；可配置。transcript 不默认存，只存摘要和 `rawRef`。
- **零依赖**：JSONL + 原子 rename 足够；`node:sqlite` 是可选项，但会把 Node 最低版本抬到 22.5+。
- **恢复语义**：重启后，provider 仍存在的会话标 `online`，不存在的标 `offline`；不要假装它们还在跑。

### 6.4 统一审批总线

```text
Claude PermissionRequest hook ──┐
Claude managed MCP ─────────────┤
DSH approval/request ───────────┼──> ApprovalBus
Codex app-server approval ──────┘         │
                                          ├─ 生成 approval 对象（provider/session/tool/risk/summary）
                                          ├─ SSE 推送
                                          ├─ 等待决定（长轮询/事件）
                                          └─ 路由回原 provider，记录结果
```

规则：

- **一次授权只对一次请求有效**；不要默认「本会话总是允许」，除非用户明确点。
- **超时 fail-closed**：没有决定就拒绝，与 DSH/Claude 的默认安全语义一致。
- **幂等**：同一 approval id 重复决定返回同一结果。
- **审计**：谁、何时、对哪个会话/工具、允许/拒绝、结果如何。
- **风险分级**：`read / write / external`；external（push、网络写、删除）默认更高风险，UI 上更醒目。

### 6.5 控制面与安全

控制不是「再多几个按钮」，而是要有明确的能力矩阵和失败语义：

| 动作 | 语义 | 失败时 |
|---|---|---|
| `focus` | 把窗口带到前台 | 返回 `unsupported`，不重试 |
| `open` | 打开原生客户端/项目 | 返回 deep link 错误 |
| `prompt` | 向自管会话派发指令 | 队列满/进程死 → 明确错误 |
| `approve/deny` | 对一次审批拍板 | 超时/已被处理 → 幂等或 `stale` |
| `stop` | 停止当前轮 | 区分「已停止」「未知」「不支持」 |
| `interrupt` | 中断 agent 当前动作 | 同上 |
| `close` | 关闭自管会话 | 必须 owned process，不能杀别人的进程 |

安全基线：

- 仅 `127.0.0.1`；Host/Origin 校验沿用现有实现。
- 控制端点需要 **本地 token**（启动时生成，写入用户配置）；不要只靠 loopback。
- UI 传来的命令/路径必须走 **白名单 + argv 数组**，绝不拼 shell 字符串。
- 自管进程复用 [server/runtime/owned-process.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/runtime/owned-process.mjs>) 的 Job Object；停止前确认 PID/创建时间归属。
- 破坏性动作（停止全部、拒绝、关闭）二次确认；审计日志不可静默删除。
- 不把 transcript 发给任何模型做「台词生成」，除非用户显式开启且只发脱敏摘要。

---

## 7. 前端改造

### 7.1 视图

| 视图 | 作用 | 优先级 |
|---|---|---|
| **Mission Control** | 默认值班视图：注意力 + 活跃卡片 + 时间线 | P0 |
| **Office** | 现有像素办公室，氛围/演示 | 保留 |
| **Timeline** | 跨 agent 的甘特/事件流，支持缩放 | P1 |
| **Costs** | token、耗时、轮次、工具分布；标注数据来源 | P2 |
| **Handoffs** | Agent Hub 的任务/记忆/交接包状态 | P2 |

### 7.2 组件

```text
web/control/
  shell.js          # 顶栏、路由、快捷键、命令面板
  inbox.js          # Attention Inbox
  agent-grid.js     # SessionView 卡片
  timeline.js       # 泳道/甘特
  detail.js         # 抽屉：Now/Transcript/Tools/Subagents/Files/Controls
  adapters.js       # 适配器健康度
  format.js         # 时间/耗时/token/风险格式化
  styles.css        # 控制台视觉（与 office 视觉隔离）
```

复用：

- `web/i18n.js` 双语。
- `web/app.js` 的 SSE 订阅/缓存思路，但不要复用它的 DOM 结构。
- `web/office.js` 只在 Office 视图加载，避免拖慢值班视图。

### 7.3 SSE 协议

建议从「全量 state」升级为「快照 + 增量」：

```ts
// 连接建立
{ kind: 'hello', seq, sessions: SessionView[], indexes, adapters, attention }

// 增量
{ kind: 'session.upsert', session: SessionView }
{ kind: 'session.remove', key }
{ kind: 'attention.upsert', item }
{ kind: 'attention.remove', id }
{ kind: 'adapter.health', provider, status, latencyMs, detail }
{ kind: 'control.result', requestId, ok, result }
```

- 每个事件带 `seq`；客户端发现缺口就重新拉 `/api/state`。
- 服务端保留最近 N 条增量，支持 `Last-Event-ID` 重放；SSE `id:` 字段可用。
- 前端只渲染变化的部分；卡片用 keyed diff。

### 7.4 设计规范

- **状态色**：working=蓝、waiting=琥珀、error=红、done=绿、offline=灰；provider 色只做标识，不承载状态。
- **来源徽标**：`hook` / `log` / `event` / `presence`，hover 解释。
- **置信度**：exact=实心点，inferred=空心点，unknown=问号；不要用同一套视觉假装一样可靠。
- **时间**：所有相对时间每秒刷新；stale > 30s 变灰。
- **空状态**：解释「为什么空」+ 提供修复动作（安装/启动/检查 hook/查看日志）。
- **可访问性**：键盘可达、焦点可见、颜色不是唯一信息载体。
- **响应式**：<1200px 隐藏右侧抽屉为覆盖层；<900px 左栏折叠。

---

## 8. 路线图

### P0 · 看得全（3–4 天）

目标：打开一个页面，能看到四类 agent 的「谁在、在干什么」，只读，不控制。

- [ ] 抽出 `AgentEvent` + `SessionView` + `core/reduce.mjs`；Claude 现有行为不变。
- [ ] `providers/registry.mjs`：探测 claude/codex/dsh/gemini 的安装、运行、版本、能力。
- [ ] `providers/codex/rollout.mjs`：扫描 + tail + 轮次状态机（`task_started/task_complete/turn_aborted`、工具调用、token）。
- [ ] `providers/dsh/`：先接 dafeiyu SSE 做临时卡片；同时写 `dsh-agent-bridge` 插件（全量事件）。
- [ ] `providers/gemini/presence.mjs`：进程 + 窗口可见性。
- [ ] `persist.mjs`：JSONL + 快照 + 启动回放。
- [ ] `web/control/` 第一版：顶栏、左栏、agent 卡片、Attention Inbox（先只接 Claude Notification + Codex question）。
- [ ] Office 视图保留，共用状态源。

**验收**：

- 四类 agent 在 5 秒内出现在列表；没有安装/没运行的显示「离线/未检测到」并给出原因。
- Codex 新 rollout 2 秒内出现；DSH `tool/call` 到看板 < 500ms（本机）。
- 重启服务后最近 24h 会话可恢复；不重复、不乱序。
- 不出现「明明在等人却显示工作中」的 exact 状态错误。

### P1 · 看得准（2–3 天）

- [ ] Claude `Notification` hook（permission_prompt / idle_prompt / agent_needs_input / agent_completed）。
- [ ] 注意力队列 + 风险分级 + stale/stalled 推断（明确标 inferred）。
- [ ] 来源/置信度/最后事件时间全量展示。
- [ ] 适配器健康度面板：延迟、最后事件、错误、版本。
- [ ] 桌面通知（只在需要人时）。
- [ ] 会话标题：Claude `sessionTitle` / DSH `session/title` / Codex 首条消息。

**验收**：

- 终端 Claude 一出现权限弹窗，看板 1 秒内出现审批/等待卡片。
- 关闭服务再打开，未处理审批不丢（至少在 TTL 内）。
- 每个卡片都能回答「这个状态从哪来、多久没更新」。

### P2 · 管得住（4–6 天）

- [ ] 统一 ApprovalBus：Claude managed + 可选终端 PermissionRequest + DSH approval + Codex managed app-server。
- [ ] 控制路由 + capability 检查 + 审计日志。
- [ ] dashboard 自管 Codex 会话（app-server 或 `codex exec --json`）。
- [ ] 自管进程统一走 owned-process/Job Object。
- [ ] 批量停止/忽略/聚焦；破坏性操作二次确认。
- [ ] 控制结果回执：成功/失败/未知，绝不含糊。

**验收**：

- 从看板批准 Claude/DSH 的请求，原生侧继续执行；拒绝则安全终止该操作。
- 停止自管会话后，Job Object 观察为已停止；不误杀其它进程。
- 所有控制动作有审计记录；重复点击幂等。
- 失败时 UI 显示「未知」而不是「已停止」。

### P3 · 串得起来（1–2 周）

- [ ] Timeline 跨 agent 甘特 + 事件搜索。
- [ ] Costs：token/耗时/轮次；标注哪些是上报值、哪些是估算。
- [ ] Agent Hub 集成：任务、进度、记忆、交接包状态；看板里发起/审查交接。
- [ ] 跨供应商接力仍走 Hub 的九阶段契约，不绕过 `nativeExecutionAllowed` 的门槛。
- [ ] Gemini UIA（opt-in）/ Gemini CLI 适配器（如果安装）。
- [ ] 移动端只读 / 远程只读（可选）。

### 工作量与风险

| 工作 | 估算 | 风险 |
|---|---|---|
| 统一状态层 + Claude 迁移 | 2–3 天 | 中：不能破坏现有办公室 |
| Codex rollout 适配 | 1–2 天 | 低：格式稳定但字段多 |
| Codex app-server 控制 | 3–5 天 | 高：alpha 协议、审批语义 |
| DSH bridge + 控制 | 2–3 天 | 中：插件 API 版本 |
| Gemini presence | 0.5 天 | 低 |
| Gemini UIA | 3–5 天 | 高：脆弱、语言相关 |
| Mission Control UI | 3–5 天 | 中：信息密度/交互 |
| 持久化 + 回放 | 1–2 天 | 低 |

---

## 9. 风险与边界

### 9.1 数据真实性

- **不要把推断当事实**。Gemini 的「在生成」是推断；Codex rollout 的「最后事件」不等于「进程还活着」。
- **不要用「最近活跃」掩盖「在等人」**。注意力优先于活跃度。
- **不要跨 provider 猜测同一任务**。除非有显式 task id 或用户关联，否则只按 workspace 分组。

### 9.2 版本漂移

- Codex 是 alpha，rollout 事件和 app-server 协议都可能变；适配器要版本探测 + 失败降级。
- DSH 是 rc/快速迭代，插件 API 可能变；bridge 要 try/catch + 只读降级。
- Claude hooks 在 2.1.x 已支持 Notification/PermissionRequest，但旧版本可能没有；安装时探测版本，失败不影响会话。

### 9.3 隐私

- transcript 可能含密钥、客户数据；默认不落盘全文、不上传、不喂给 LLM。
- Gemini UIA 会读屏幕文本，必须 opt-in、本地处理、不存截图。
- 导出/分享（Hub bundle）仍走现有的显式确认流程。

### 9.4 控制安全

- 监控进程 ≠ 拥有进程。只能对 owned process 执行 stop/kill。
- 「未知结果」必须如实显示；不要自动重试有副作用的操作。
- 审批只能一次性；「总是允许」要显式、可撤销、按会话/工具粒度。
- 所有控制动作写审计日志；日志不静默删除。

### 9.5 性能

- 当前 16 会话上限适合演示，不适合全天值班；新 store 要有界（例如 500 会话/7 天），按需分页。
- Codex rollout 可能很大（单文件数 MB）；只读增量，不整文件反复 parse。
- DSH zstd 日志是多帧；回放时逐帧解压，避免一次性吃满内存。
- SSE 增量而不是每次全量；卡片 keyed diff。

---

## 10. 先做的 6 件事（不需要大重构）

1. **给 Claude 加 `Notification` hook**  
   只增加观测，不改变终端行为；立刻让「卡在权限确认」可见。更新 [hooks/hooks.json](<C:/Users/User/Desktop/前端和交互相关/CC可视化/hooks/hooks.json>) 和 `install.mjs`。
2. **在当前 UI 增加 `waiting` 状态与注意力徽标**  
   先用现有 `state.mjs` 推断：有 open tool 超过 90s + 最近 `Notification` → waiting。小改动，大体验。
3. **Codex rollout 只读适配器 MVP**  
   150–250 行：扫描最近 7 天、tail、映射 `task_started/task_complete/turn_aborted/tool_call/token_count`；先只读。
4. **DSH 临时卡片**  
   订阅 `http://127.0.0.1:58958/plugins/dsh-dafeiyu/events`，把 `state/tasks` 显示成一张 DSH 卡片；同时启动 bridge 插件开发。
5. **持久化快照**  
   每 5 秒把当前 `store` 写 `latest.json`；启动时恢复。先不做完整事件回放。
6. **适配器健康度**  
   顶栏显示每个 provider 的 `未安装 / 未运行 / 已连接 / 延迟 / 最后事件`，让空看板能自解释。

---

## 11. 需要你拍板的 5 个问题

1. **主入口**：你希望它是浏览器标签页、桌面常驻小窗，还是托盘/菜单栏 + 按需展开？  
   这决定 UI 是第一屏信息密度，还是「注意力条 + 弹出面板」。
2. **控制深度**：只做「看 + 审批 + 停止」，还是也要在看板里直接给 Claude/Codex/DSH 派发新指令？  
   建议先做前者；后者只对 dashboard 自管会话开放。
3. **Gemini 的定位**：接受「只有 presence，深度状态标 inferred」，还是愿意装 Gemini CLI / 用网页版 + 扩展来换更高质量？  
   桌面 App 没有本地会话 API，这是硬限制。
4. **是否接受新增一个本地服务/插件**：统一 hub 需要常驻；DSH bridge 需要装一个插件。  
   如果你希望「零安装」，那就只能先做 Claude + Codex + dafeiyu SSE 的轻量版。
5. **历史保留**：默认 7 天、只存摘要不存 transcript，可以吗？  
   这会决定存储设计和隐私边界。

---

## 12. 参考与证据

- 项目 README：[README.md](<C:/Users/User/Desktop/前端和交互相关/CC可视化/README.md>)
- 当前状态归约：[server/state.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/state.mjs>)
- 当前服务入口：[server/server.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/server.mjs>)
- Claude 驻场会话：[server/managed.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/managed.mjs>)
- 自管进程：[server/runtime/owned-process.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/runtime/owned-process.mjs>)
- Agent Hub 控制契约：[server/hub/control-state.mjs](<C:/Users/User/Desktop/前端和交互相关/CC可视化/server/hub/control-state.mjs>)
- 供应商兼容性记录：[docs/provider-compatibility.md](<C:/Users/User/Desktop/前端和交互相关/CC可视化/docs/provider-compatibility.md>)
- dsh-dafeiyu：[GitHub](https://github.com/QCYTSN/dsh-dafeiyu) / 本地 `src/plugin.js`、`src/companion-reducer.js`
- Claude Code Hooks 参考：[code.claude.com/docs/en/hooks](https://code.claude.com/docs/en/hooks)（Notification matcher、PermissionRequest decision）
- Codex App Server 文档：[learn.chatgpt.com/docs/app-server](https://learn.chatgpt.com/docs/app-server)
- DSH 包文档（本机 asar 内）：`@deepseek-ai/dsh-session`、`@deepseek-ai/dsh-api-session-controller`、`@deepseek-ai/dsh-user-approval`、`@deepseek-ai/dsh-session-stats`

---

## 13. 一句话路线

> **先把「谁在等我」做准，再把「我能做什么」做稳，最后才做「跨供应商自动接力」。**

办公室让人愿意看；Mission Control 让人敢把多个 agent 同时放出去跑。
