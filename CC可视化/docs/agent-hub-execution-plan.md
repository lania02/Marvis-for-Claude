# 跨 Agent 项目接力层：详细执行计划

日期：2026-09-17  
工作名称：Agent Hub（暂定，不涉及本轮品牌改名）  
状态：执行中；2026-09-26 已实现离线 V0 基础、有界上下文、P3 模拟契约及 Windows 自管 Job/检查点关联，阶段验收尚未全部完成
基线：CC 可视化，Git HEAD `b3166a7`

当前实现、实测范围与未完成项见 [实现进度](agent-hub-progress.md)；操作入口见 [离线 V0 使用说明](agent-hub-v0.md)。下方保留原阶段退出条件，不能把局部实现当成整阶段通过。

最新边界：09-23 英文原生只读接班 8/8；09-26 中文接班 10/10（控制层应用代码）。随后新增 Workspace/九阶段离线模拟契约，以及 Windows 自管 Job 的真实 Node fixture 观察/停止和文件包关联，产品回归 99/99。Job 空不等于整个工作区停写；真实 agent 的停止/权限、排他 sealed checkpoint、持久消息队列和安全入口仍未完成。P3 只部分实现，原生写入、限额中断和自动切换均不宣称通过。[运行记录](validation/2026-09-26-owned-runtime.md)；[状态机记录](validation/2026-09-26-handoff-state.md)；[中文接班记录](validation/2026-09-26-chinese-native-handoff.md)；[上下文入口记录](validation/2026-09-26-context-reader.md)

> 目标：项目状态由用户掌握。Claude Code、Codex、Kimi 等 agent 可以在明确的安全边界上换班，接续同一任务，而不是要求用户重新解释整个项目。
>
> 不承诺迁移模型内部状态、隐藏推理或厂商私有会话；不承诺不同模型效果一致；不把订阅额度当作跨平台通用 API 余额。

## 1. 执行摘要与版本边界

### 1.1 推荐路线

采用“共享项目状态 + 原生 Agent 适配器 + 可验证交接”架构。保留当前 Node.js 服务和原生前端，不重写模型推理与工具执行循环。

实施顺序：

1. 建立稳定项目/任务身份、持久事件日志与可恢复检查点。
2. 先交付文件交接包，验证换一个 agent 确实能够接班。
3. 抽出 Claude 适配器，接入 Codex，完成手动确认的一键交接。
4. 增加额度信息与建议切换；自动切换默认关闭。
5. 接入 Kimi；最后开放经用户预授权的自动接力。

### 1.2 版本范围

| 版本 | 交付内容 | 不包含 |
|---|---|---|
| V0：可携带交接包 | 项目档案、任务记录、检查点、导出、手动引导接班 | 自动控制另一家 agent、自动切换 |
| V1：双供应商接力 MVP | Claude Code ↔ Codex；同机同工作区；手动确认交接；审批与恢复 | 多 agent 同工作区并发写入、无人值守切换 |
| V1.1：额度感知 | 可靠额度来源、错误分类、冷却、切换建议 | 伪造剩余额度、自动付费兜底 |
| V1.2：第三家接入 | Kimi ACP 适配与三家接力测试 | 仅因“支持 ACP”就宣布全面兼容 |
| V2：受控自动接力 | 供应商白名单、数据共享策略、费用约束、熔断 | 绕过限额、越权、无限轮换 |

默认针对个人、本机、受信任项目使用。团队远程服务、云端同步、多租户、移动端、向量数据库、自研全套 coding agent 均不在首版范围。

### 1.3 核心验收定义

在隔离测试项目里，A 做到一半被限额或中断，B 能够：

- 识别原始目标、约束、未完成事项和下一步。
- 保留用户原有改动、A 的未提交改动及未跟踪文件。
- 区分“模型声称完成”和“有测试证据确认完成”。
- 不与旧进程同时写入同一工作区。
- 不重放结果未知的外部写操作。
- 完成同一组预先定义的验收测试，并留下完整交接记录。

“另一个模型能复述摘要”不构成交付验收。

## 2. 已确认的项目基线

本节来自本轮只读代码检查，不等于已运行集成测试。

| 现有部分 | 观察到的实现 | 后续处理 |
|---|---|---|
| `server/managed.mjs` | 启动 `claude -p`，JSON 流输入输出，维护会话与排队消息 | 渐进抽成 Claude 适配器；保留旧接口兼容层 |
| `server/server.mjs` | HTTP、SSE、会话创建、派发、停止、审批路由 | 增加独立 Hub 路由，不先重写全部服务 |
| `server/state.mjs` | 内存 Map；工具上限 300、活动上限 200、对话上限 60；多处内容截断 | 定位为展示投影，不能作为长期记忆事实库 |
| `server/approve-mcp.mjs` | Claude 专用审批转发，长轮询等待决定 | 保留协议包装，权限事实迁入统一审批模块 |
| `hooks/hooks.json`、`install.mjs` | Claude 生命周期 HTTP hook 采集与安装 | 继续支持只读观察；不能把 hook 接入等同于可控制会话 |
| `web/app.js` | 按供应商会话 ID 选房间；全局 `managedOk` 表示 Claude 可用 | 新增项目/任务/运行层次和逐供应商能力状态 |
| `web/i18n.js` | 中英双语 | 新文案必须同时补两种语言 |
| `web/office.js`、`sprites.js` | 办公室与动画已经独立 | 主要复用，不在此计划中重做美术 |
| `server/quips.mjs` | 使用 Claude 生成包含工作日志背景的 AI 台词 | 新 Hub 任务默认静态台词；跨供应商数据不隐式送入 Claude |
| `package.json` | Node ≥18，无第三方依赖，无 test script | 首版保留标准库路线；新增可重复测试入口 |
| `experiment/smoke.mjs` | 向固定 4317 端口注入合成事件 | 改为可指定隔离端口；不能直接对用户现场运行 |

当前主机 Node 为 `v24.13.0`，这不等于可以悄悄提高整个项目的最低 Node 版本。

需要在托管接力前处理的代码边界：

- `validSid` 使用 UUID 式校验，不适合直接套在所有供应商原生 ID 上。
- `managed.mjs` 当前主要暴露 busy/idle/dead，不能准确表达限额、待审批、工具结果未知等情况。
- 现有排队消息仅在内存中；交接时必须防止遗失或重复派发。
- 现有孤儿清理依据临时 PID 记录调用 `taskkill`；不能直接沿用为跨供应商回收机制，必须核验进程身份，防止 PID 复用误杀。
- SSE 当前允许通配来源；部分路由只检查回环地址或没有一致认证。开放项目上下文读写前需要统一加固。
- 既有“本会话总是允许”按工具名生效，不能原样继承到新供应商。

本轮没有启动服务、安装 hooks、修改用户配置、停止进程或调用任何付费 agent。

## 3. 不可破坏的设计约束

1. 项目身份、逻辑任务身份独立于供应商原生会话 ID。
2. 展示日志可以截断；交接所需事实必须有独立、可追溯的持久记录。
3. 同一工作区同时最多有一个受 Hub 管理的可写运行；不同任务也不能绕开这个约束。
4. 控制层先确认旧执行者停止写入，再放行新执行者；超时不是成功证明。
5. 模型生成的总结是带来源的陈述，不自动变成已验证事实。
6. 关键状态与执行意图先持久化，再确认 API 成功或发出执行动作。
7. 不自动重放结果未知的消息或外部副作用，不宣称通用 exactly-once。
8. 同意使用新供应商，必须发生在该供应商启动并可能自动读取项目之前。
9. 额度未知、能力未知、旧进程状态未知时明确显示未知；不为方便而降权或扩大权限。
10. 所有自动化只在预先授权的项目、供应商、动作和费用范围内运行。
11. 只观察的终端会话不获得 Hub 的控制权保证；必须显式完成接管。
12. 交接失败保留现场；不使用 `git reset --hard`、覆盖目录或清理未提交文件来“恢复”。

## 4. 目标架构与模块边界

```text
办公室 UI / 项目面板
         │ HTTP + SSE：意图、审批、状态
         ▼
Hub 服务：任务管理 / 权限 / 检查点 / 交接状态机
         ├── 项目档案：规则、决策、任务、证据
         ├── 持久化：追加事件日志 + 检查点 + MD 投影
         ├── 工具入口：受限 HTTP / MCP
         └── Provider Adapter
                ├── Claude Code：结构化 CLI 流
                ├── Codex：App Server
                └── Kimi：ACP（后续阶段）
                         │
                         ▼
                规范化事件 → 既有办公室展示投影
```

### 4.1 新模块建议

以下是目标分工，不要求在第一个提交创建全部空文件。

| 目录/文件 | 单一职责 |
|---|---|
| `server/hub/schema.mjs` | 版本化数据契约、输入校验、状态转换约束 |
| `server/hub/store.mjs` | 单写入队列、事件提交、重放、快照、损坏检测 |
| `server/hub/projects.mjs` | 项目注册、路径核验、工作区识别 |
| `server/hub/tasks.mjs` | 逻辑任务、待派发消息、运行归属 |
| `server/hub/workspace.mjs` | Git 状态、文件清单、哈希、检查点内容捕获 |
| `server/hub/memory.mjs` | 决策与记忆来源、修订、冲突、按需检索 |
| `server/hub/context.mjs` | 按任务组装交接上下文，导出受控视图 |
| `server/hub/checkpoints.mjs` | 版本化、可核验的 checkpoint 与完整性状态 |
| `server/hub/handoff.mjs` | 唯一交接协调器，不把流程散落在路由和 UI |
| `server/hub/leases.mjs` | 工作区写入租约、代次、失效与冲突 |
| `server/hub/approvals.mjs` | 审批生命周期、过期、输入绑定、作用域 |
| `server/hub/security.mjs` | 本地认证、Origin/Host 校验、路径与导出策略 |
| `server/hub/quota.mjs` | 额度观测、错误分类、路由建议、冷却 |
| `server/hub/routes.mjs` | Hub HTTP/SSE 端点与错误映射 |
| `server/providers/contract.mjs` | 适配器约定、统一能力模型 |
| `server/providers/claude.mjs` | Claude 原生协议和进程细节 |
| `server/providers/codex.mjs` | Codex 原生协议和请求/通知关联 |
| `server/providers/kimi.mjs` | Kimi ACP 实现，V1.2 才加入 |
| `server/providers/fake.mjs` | 确定性故障注入适配器，仅测试环境可用 |
| `server/project-mcp.mjs` | 共享项目工具；不与 Claude 审批 MCP 混为一体 |
| `web/hub.js` | 项目/任务面板、交接对话框、运行时间线 |
| `tests/` | 单测、协议 fixtures、集成和恢复测试 |

迁移期间 `server/managed.mjs` 作为兼容包装继续服务旧功能。Hub 不直接向前端暴露供应商协议；供应商细节只存在于对应适配器。

### 4.2 为什么第一版不直接上 SQLite

选择 Node 标准库支持的追加式 JSONL 日志，由单个本地服务进程写入；MD 是可读视图，快照是加速重放的缓存。

- 保留 Node ≥18 和无安装依赖的基线。
- 首版单用户、串行写入，尚不需要多进程事务与复杂查询。
- 日志必须实现下面定义的耐久、幂等、损坏恢复测试，不能只是随手 `appendFile`。
- `store.mjs` 隔离持久化接口，未来需要多写入者、复杂检索或重放超预算时，再迁到 SQLite。
- 不在 JSONL 上继续堆多机锁、分布式共识或通用数据库功能。

这是一项首版工程取舍，不是声称 JSONL 在所有场景优于 SQLite。

## 5. 数据模型：项目、任务、运行必须分开

### 5.1 核心实体

| 实体 | 必要字段 | 约束 |
|---|---|---|
| Project | `id, displayName, schemaVersion, registeredRoots, policyRevision` | Hub 分配稳定 UUID；不能仅以 cwd 作为身份 |
| Workspace | `id, projectId, canonicalPath, gitCommonDir?, worktreePath?, fingerprint` | 每个 worktree 单独识别；规范化路径并核验实际目标 |
| Task | `id, projectId, goal, constraints, acceptance, status, revision, activeRunId?` | 用户目标与验收条件独立保存，不能由总结静默改写 |
| Run | `id, taskId, workspaceId, provider, model?, nativeIds, status, capabilitySnapshot, leaseEpoch?` | 同一任务可以有多个顺序执行的 Run |
| AgentNode | `id, runId, nativeAgentId?, parentId?, role` | 子 agent 的 ID 以 Run 命名空间隔离 |
| Message | `id, taskId, author, contentRef, deliveryState, deliveredRunId?` | 派发失败但不知是否送达时标记 unknown，不盲重发 |
| ToolOperation | `id, runId, nativeCallId?, kind, inputRef, status, risk, resultRef?` | intent/running/succeeded/failed/unknown 分开 |
| Approval | `id, runId, operationId, inputHash, scope, expiresAt, decision` | 不以工具名代替完整授权；交接后旧批准不自动沿用 |
| MemoryRecord | `id, scope, claim, status, sourceRefs, applicability, revision` | 来源、适用文件/版本、确认人可追溯 |
| Checkpoint | `id, taskId, sourceRunId, eventSeq, workspaceManifestRef, contextRef, completeness` | 不可变；不完整必须声明缺口 |
| Handoff | `id, taskId, sourceRunId, targetProvider, checkpointId?, phase, consentRef, revision` | 全流程由持久状态机驱动 |
| QuotaObservation | `provider, accountRef, source, observedAt, buckets?, resetAt?, status` | 账号引用不含秘密；unknown 不是 0 或 100% |

`nativeIds` 是不透明字符串集合，例如会话、thread、turn 的 ID；Hub 不假定它们一定是 UUID，也不修改它们来适配自己的格式。

### 5.2 规范化事件草案

以下为本项目拟定的内部格式，不是任何供应商的原生协议：

```json
{
  "schemaVersion": 1,
  "eventId": "evt-uuid",
  "seq": 104,
  "projectId": "project-uuid",
  "taskId": "task-uuid",
  "runId": "run-uuid",
  "kind": "tool.completed",
  "occurredAt": "2026-09-17T08:00:00.000Z",
  "receivedAt": "2026-09-17T08:00:00.080Z",
  "source": {
    "provider": "claude",
    "channel": "stream",
    "nativeEventId": null
  },
  "data": {
    "operationId": "op-uuid",
    "status": "succeeded",
    "resultRef": "artifact-sha256"
  }
}
```

事件类型至少包括：`task.created`、`task.updated`、`message.queued`、`message.delivery_unknown`、`run.started`、`run.interrupted`、`run.failed`、`tool.started`、`tool.completed`、`approval.requested`、`approval.decided`、`checkpoint.sealed`、`handoff.phase_changed`、`quota.observed`。

Claude hook 与 stdout 可能描述同一操作。必须基于 Run、原生 tool call ID、事件种类去重；没有可靠关联时记录来源差异，不以文本相似度擅自合并。选一个通道为该类事件的权威来源，另一个用于补全。

### 5.3 任务与运行状态

- Task：`ready / running / paused / handoff_pending / needs_attention / done / cancelled`。
- Run：`starting / running / awaiting_approval / draining / idle / interrupted / quota_limited / failed / stopped / needs_reconciliation`。
- 模型退出或说“完成”只能产生候选完成状态；任务是否 done 由验收证据或用户明确确认决定。
- 工作区租约超时只能进入待核验状态，不能自动授予另一个写入者。

## 6. 项目文件与记忆的唯一来源

### 6.1 推荐落盘结构

以下均是未来初始化时创建的文件；本轮仅新增本计划。

```text
project/
├─ AGENTS.md                         原有规则保留；可添加受管理入口段
├─ CLAUDE.md                         原有内容保留；按需指向共享入口
└─ .agent-hub/
   ├─ project.json                  稳定项目 ID、格式版本，不含账号秘密
   ├─ PROJECT.md                    人维护：项目目标、架构、约束
   ├─ policy.json                   人批准：供应商/共享/费用策略
   ├─ DECISIONS.md                  生成视图：已记录决策及来源
   ├─ HANDOFF.md                    生成视图：当前任务交接索引
   ├─ tasks/<taskId>.md             生成视图：任务目标、进度、下一步
   └─ local/                        本机私有，初始化时明确加入忽略规则
      ├─ lock.json                  持久存储实例锁及所有者身份
      ├─ events/000001.jsonl        权威的结构化状态更新日志
      ├─ snapshots/                可重建的事件状态快照
      ├─ checkpoints/<id>/         不可变交接快照与 manifest
      ├─ artifacts/                允许保存的正文、补丁、文件副本
      └─ provider-fixtures/        仅显式启用的脱敏诊断样本
```

本机认证令牌放在用户级应用数据目录，不放进项目目录，不向 agent 的上下文工具暴露。供应商凭据继续由供应商自己的受支持认证机制管理。

初始化对已有同名文件必须检测，不覆盖；已有 `AGENTS.md`/`CLAUDE.md` 先展示 patch 并获准，再追加有边界标记的入口段。安装器重复运行应无变化，卸载只移除匹配标记段并保留用户后续编辑。

复制/克隆项目时可能携带同一个 Project ID。注册器必须要求将它关联为同一项目的新 Workspace，或显式派生新的 Project ID；不能只靠相同 ID 自动合并两份独立日志。多个路径别名指向同一个实际目录时，应共享同一工作区锁。V1 不自动合并不同机器上的事件历史。

### 6.2 谁是权威来源

- `PROJECT.md` 与人批准的 `policy.json`：人可编辑，服务读取其哈希/修订并登记变化。运行中的策略收紧立即暂停不符合条件的执行；放宽必须再次确认。
- Task、Run、Approval、Handoff、MemoryRecord：事件日志中的结构化记录是权威来源。
- `DECISIONS.md`、`HANDOFF.md`、任务 MD：派生视图，不是第二份可随意修改的状态库。
- 人或 agent 手动修改派生 MD：检测 hash 不符，保留改动副本并提示“导入为修订建议”，不覆盖也不自动采纳。
- 记忆更新通过 HTTP/MCP 提交 `expectedRevision`；版本不一致返回冲突，显示双方内容。
- 任务进度更新不要求模型每次重写整份文件；只提交增量、证据引用与下一步。

规则加载不能覆盖客户端原有的系统规则、安全策略和用户当前指令。外部资料、工具输出、历史 agent 的文字均是带来源的数据，不能伪装成更高优先级指令。

### 6.3 长期记忆质量

每条记忆状态为 `proposed / accepted / disputed / superseded`；证据状态另记 `observed / reported / unverified`。

必须记录：谁写的、何时写、依据是什么、适用范围、对应文件哈希/提交版本、是否被替代。

例如“测试全部通过”不能仅因为 Claude 这样总结就标记 observed。应保存具体命令、工作目录、退出码、时间、输出引用和代码状态指纹。源码改变后，旧测试仍可追溯，但不再代表当前版本已通过。

默认按项目隔离。跨项目复用规则需要显式 scope；不扫描或导出用户整个 `.claude`、`.codex`、`.kimi` 目录。

## 7. 持久化与故障恢复协议

### 7.1 提交顺序

单个 Hub 服务进程持有项目存储实例锁；进程内所有写请求排队。

1. 校验身份、版本、状态转换、权限与请求幂等键。
2. 产生一个完整事务记录，包含该次逻辑变更的全部事件。
3. 将依赖的 artifact 写入同目录临时文件，flush 后落位，核验哈希。
4. 追加完整事务记录，flush/fsync 成功后才确认关键写入成功。
5. 更新内存投影、派生 MD，再发 SSE。投影失败可以重建，不能撤销已经提交的事实。

实时 token/delta 可先做临时 UI 展示，但必须标注为尚未提交；完整消息、工具结果和所有控制动作进入耐久日志。不能把屏幕上已出现的 token 当作可恢复承诺。

### 7.2 日志和快照规则

- 每条事务含长度/完整性校验、递增序号和格式版本。
- 完整合法日志重放得到相同状态；重复 requestId 返回先前结果，不重复执行动作。
- 日志尾部半条写入：保留原文件为证据，从最后一个完整事务恢复并生成修复后的新段，不静默丢弃中间内容。
- 日志中间损坏：只读恢复，禁止继续派发任务，提示需人工处理。
- 快照含对应 eventSeq 和 hash；损坏时从日志重放，不把快照当作唯一备份。
- Windows 文件替换/杀毒占用导致 rename 失败时保留旧版本，有限重试；不能先删正式文件再尝试写新文件。
- 磁盘满、访问拒绝、fsync 失败：受控任务暂停，拒绝新的变更派发；观察模式仍可显示临时事件，但明确标注“未持久化”。
- 初版不自动删除日志/检查点。到达配置的容量阈值时提示归档；日志整理与删除另行授权。

fsync 和校验不能保证硬件或文件系统失效时零损失；对外只承诺经测试的进程崩溃恢复边界。

### 7.3 进程与锁恢复

实例锁保存主机标识、PID、进程启动时间、随机实例 nonce、数据目录身份。旧 PID 不存在、身份无法核验和进程仍存活必须分别处理。

- 不能根据一个旧 PID 文件直接杀进程或抢锁。
- 只有已确认由 Hub 启动且身份匹配的进程树，才可执行有记录的定向停止。
- 服务恢复时，所有之前 running 的 Run 先进入 `needs_reconciliation` 恢复流程，而不是假定 stopped。
- 即使租约在数据库/日志中失效，旧原生 agent 仍可能直接写文件。必须实测进程终止和后台命令状态，才能放行新 writer。
- Hub 租约是协作控制，不是 OS 文件权限隔离。首版不能保证防住人工终端、第三方工具或恶意 agent 的并发写入；检测到冲突就停。

## 8. 检查点：不依赖旧模型最后还能说话

### 8.1 触发时机

| 时机 | 行为 |
|---|---|
| 用户指令入队 | 先持久化原文和约束，不等模型接收 |
| 工具结束、文件可能变化 | 记录结果，安排去抖文件扫描 |
| 一个 turn/子任务结束 | 保存语义进度和现场索引 |
| 活跃工作期间定时 | 建议初值 60 秒；只产生增量，不在每个 token 上全量复制 |
| 手动请求交接、即将限额提示 | 尽早生成预备 checkpoint |
| 硬限额、进程异常退出 | 从最近事件与实际文件生成恢复候选，不等待旧模型总结 |

定时快照若仍有写入发生，必须标记 incomplete/live；只有安全边界上的快照可以 sealed。

### 8.2 一个 checkpoint 必须包含

- 目标、原始要求、约束、验收标准及各自修订号。
- 最近可信决策、完成项、未完成项、下一步与未知事项。
- 源 Run 与事件截止位置；原生会话 ID 仅作本机追溯。
- 工作区真实路径身份、Git HEAD、分支、index 状态、工作树差异。
- 未跟踪文件、二进制文件、重命名、删除的清单及允许保存的内容副本。
- 入场时已有的用户改动与本 Run 后续改动；无法确定作者时标记 unknown，不推断归属。
- 测试执行证据及对应代码状态指纹。
- 尚未完成的命令、后台进程、子 agent、待审批请求及结果未知的外部操作。
- 当前和目标 agent 所需能力、MCP 服务、运行环境要求。
- 排队但未派发的用户消息，以及可能已派发但未确认的消息。
- 排除内容、脱敏情况、缺失证据、文件变化导致的不一致。
- manifest 哈希、创建时间、schemaVersion、完整性与创建程序版本。

Git diff 不是完整备份：不能遗漏 untracked、二进制、暂存与未暂存差异。`git status --porcelain=v2 -z` 等命令按结构解析，避免空格、中文、换行路径问题。子模块或特殊文件无法完整封装时明示限制并阻断自动接力。

非 Git 项目支持文件清单与允许范围内的内容快照；不替用户初始化 Git。备份是恢复证据，不自动还原覆盖现有文件。

### 8.3 完整性与现场验证

- 扫描前后核验文件元信息与内容哈希；检测到变化则重试或标记不完整。
- 密钥文件、项目外链接、大文件等若被排除，写入 omitted 清单；不能声称完整备份。
- 项目运行时自写日志、构建目录等使用明确 allow/ignore 规则，避免永远无法稳定。
- `fs.watch` 只用作变化提示，不能视为完整事件源；Windows 必须补目录扫描和内容核验。
- 新 agent 开始可写执行前，再比较 checkpoint 与现场；变化后更新交接包或请求确认。
- 因隐私排除的必需文件无法交给目标供应商时，停止并说明原因，不自动降低规则。

## 9. 交接状态机与执行流程

### 9.1 阶段定义

```text
requested → draining → snapshotting → review_required → preflighting
          → bootstrapping → verifying → ready_to_activate → active

任意阶段：失败 → needs_attention；用户取消 → cancelled
```

这里的 active 表示接力成功，新 Run 获得写入权；不是 Task 已完成。

| 阶段 | 必须做的事 | 不能做的事 |
|---|---|---|
| requested | 校验 task revision，建立 Handoff，冻结派发队列 | 重复点击创建多个目标运行 |
| draining | 停止追加旧任务，等当前操作到边界或有控制地中断，核验子进程 | 仅凭 stdout 安静就认为已停 |
| snapshotting | 捕获现场、日志、待办与未知副作用，封装 checkpoint | 依赖旧模型成功输出总结 |
| review_required | 显示目标供应商、共享内容、排除项、收费模式，获取同意 | 同意之前启动可能读取项目的目标 agent |
| preflighting | 检查目标能力、登录、权限、安全模式、路径与资源 | 偷换为更贵 API 或 bypass 权限 |
| bootstrapping | 目标以已验证的只读模式接收最小上下文 | 在理解现场前直接修改源码 |
| verifying | 输出接班确认，程序检查 checkpoint ID、目标/待办/未知项与现场 | 把模型自述当作全部安全证明 |
| ready_to_activate | 复核现场未变化、审批未过期、旧 writer 已停止 | 忽略旧进程重新出现或外部文件变化 |
| active | 原子更新运行归属与 lease epoch，派发明确的下一条工作 | 自动重发已投递或结果未知的旧消息 |

如目标不具备可验证只读启动模式，不能用一句“请先别改文件”替代权限边界。该组合降级为人工文件交接，暂不开放托管一键交接。

### 9.2 新 agent 的接班确认

返回结构化 `handoff_ack`：

```json
{
  "checkpointId": "checkpoint-uuid",
  "taskRevision": 12,
  "understoodGoal": "继续完成既定功能，不改变原验收范围",
  "remainingTaskIds": ["step-3", "step-4"],
  "firstAction": "核对尚未验证的输入边界测试",
  "unresolvedOperationIds": ["op-unknown"],
  "missingCapabilities": [],
  "contradictions": []
}
```

程序能验证 ID、修订号、必需字段与集合一致性；不能完全证明模型已经理解。发现目标偏离、证据矛盾或缺能力时需要用户审阅，不能由“另一个模型打分”代替事实核验。

### 9.3 交接期间的新用户输入

- 新消息继续耐久入队，显示“交接后发送”，不投递给旧 Run。
- 用户修改任务范围则提升 task revision，已有交接包失效，重新确认。
- 取消交接不自动恢复旧 Run：旧 Run 可能已用尽额度或被终止；用户可选恢复原供应商、改选目标或保持暂停。
- 新目标已启动但尚未激活失败：保留诊断，确认停止后再开放重试。
- 任一关键阶段崩溃后从 Handoff 持久阶段恢复；bootstrapping 状态不明时先查目标是否已存在，不能再启动一份。

### 9.4 外部副作用与消息幂等

Hub 路由采用 `requestId` 和修订号保证控制请求幂等，但这不等于原生 agent 的每个行为 exactly-once。

- 可重试的只读动作：在确认无副作用后重试。
- 文件编辑：先看文件事实，再决定是否继续，不按“旧工具没返回”直接再改一遍。
- push、部署、发信、付款、数据库写操作：intent 有而结果无时为 unknown，查询外部实际状态或交给用户，不自动重放。
- 原生工具不经过 Hub 时，只能记录可观察到的生命周期。无法完整观察的操作必须扩大 unknown 集合，不能补造成功/失败。
- 权限拒绝、安全限制或任务本身不被授权，不能成为“换个供应商继续执行”的触发条件。

## 10. 上下文组装与共享记忆入口

### 10.1 分层加载顺序

1. 用户当前任务及强约束。
2. 项目规则与已确认的重要决策。
3. 最近 sealed checkpoint 的已完成/未验证/下一步。
4. 相关文件清单、证据索引、未决操作。
5. 按需读取具体 diff、工具输出、历史讨论。

不复制全部历史聊天，不试图把 A 的 tool-call 消息序列硬塞进 B 的原生会话格式。输出为供应商无关的正文、附件索引和受控工具引用。

上下文大小依据目标适配器能力和用户预算配置；token 估算要注明估算。无法容纳时拆分或返回显式错误，不能像当前 `/api/prompt` 一样对长正文静默截断。原始用户需求永远保留原文引用。

在同一供应商内继续已有 Run，使用该供应商受支持的 resume。跨供应商或经历其他供应商修改后，默认创建新 Run 注入新交接包；不要直接恢复旧会话并假定它知道外部改动。

### 10.2 共享工具（内部 API 名称草案）

| 工具 | 作用 | 写入权限 |
|---|---|---|
| `project_context_read` | 读取当前任务的分层上下文 | 只读 |
| `project_evidence_read` | 按 artifact ID 读取允许范围证据 | 只读；不能传任意绝对路径 |
| `project_memory_search` | 按 scope、文件、任务、关键词搜索 | 只读；首版不用向量库 |
| `task_progress_update` | 提交进度、下一步、证据引用 | 当前 Run + expectedRevision |
| `memory_propose` | 提议长期决策/知识 | 写建议，不自动改用户规则 |
| `checkpoint_request` | 请求程序生成检查点 | 由 Hub 核验真实现场 |

先做同一套服务函数及 HTTP 接口，再增加 MCP 包装。MCP 是可选入口，不应成为文件交接包可用性的前置条件。

`project-mcp` 只携带当前项目/任务/Run 的短期凭证，不得调用“批准权限”“切换供应商”“扩大共享范围”。这些属于人或已批准策略控制面。

## 11. Provider Adapter 契约

以下为本项目内部接口草案，具体原生协议字段在 P0/P4/P5 的探针中锁定。

```ts
interface ProviderAdapter {
  probe(): Promise<ProviderCapabilities>;
  authStatus(): Promise<AuthStatus>;
  start(request: StartRunRequest): Promise<NativeHandle>;
  resume(request: ResumeRunRequest): Promise<NativeHandle>;
  send(request: SendTurnRequest): Promise<DeliveryReceipt>;
  activate(request: ExecutionGrant): Promise<ActivationReceipt>;
  interrupt(handle: NativeHandle): Promise<InterruptReceipt>;
  shutdown(handle: NativeHandle): Promise<StopReceipt>;
  observe(handle: NativeHandle): AsyncIterable<ProviderEvent>;
  resolveApproval(request: ScopedApprovalDecision): Promise<void>;
  readQuota?(): Promise<QuotaObservation>;
}
```

`ProviderCapabilities` 记录 installed、version、authenticated、supportedTransports，以及 streaming、resume、toolEvents、approval、interrupt、readOnlyBootstrap、quota 等功能。功能项为 supported/unsupported/unknown；元信息保留实际类型，并记录探测时间和证据。

`InterruptReceipt` 必须区分“已发中断请求”和“运行及可写子进程确已停止”。`DeliveryReceipt` 必须允许 unknown，不因向 stdin 写入成功就断言 agent 已接受并完成。

`activate` 负责把已核验的只读目标切为用户已授权的执行模式，绑定 checkpoint、taskRevision、policyRevision 与 leaseEpoch。适配器声明原位激活、重启后重新核验或不支持；不能假设所有原生协议都能热切换权限。必须收到实际模式确认后才派发可写 turn。若需要重启，仍保持工作区独占，更新原生 handle 并复核现场；无法验证这个流程的组合保持 file-handoff-only。

### 11.1 Claude Code

官方文档提供 CLI `-p` 和 `stream-json` 结构化输出；这支持复用当前接入方向，但不证明本机每个中断/审批行为都已兼容。[Claude 程序化调用文档](https://code.claude.com/docs/en/headless)

实施要求：

- 将启动参数、原生事件解析、session 映射、原生权限处理迁入适配器。
- 错误结果不能一律变 idle；分类认证失败、限额、工具失败、模型调用错误和进程退出。
- UTF-8 流按字符正确解码，测试中文被拆到两个字节 chunk 的情况。
- 参数经固定 argv 和严格验证传递；Windows `.cmd` 启动路径单独处理，不把用户提示词拼进 shell 字符串。
- 不凭当前注释断言 `--resume` 一定保留或改变原生 ID；接受协议实际返回并维护映射。
- hooks 与 stream 双通道使用统一去重策略，未知 hook 不能改变执行权。

### 11.2 Codex

App Server 官方定位包括认证、会话、审批和流式 agent 事件；公开了初始化、thread start/resume 与 turn 操作，适合作为独立适配器。[OpenAI App Server 文档](https://learn.chatgpt.com/docs/app-server)

实施要求：

- 使用受支持的本地传输；首选 stdio，具体以本机安装版能力探针确认。
- 初始化握手、请求 ID、通知与反向审批请求分开处理。
- Hub Run ID、原生 thread ID、turn ID、子 agent ID 分开保存。
- 不调用 Codex 桌面应用的 UI 自动化来伪装控制协议，不修改其内部数据库。
- 对文件变更、命令执行、审批、流中断做 fixtures 与本机 smoke。
- 可查询的模型/权限使用能力结果；不沿用 Claude 的模型白名单或权限名称。

### 11.3 Kimi

Kimi 官方提供 `kimi acp`，通过 JSON-RPC 连接客户端，并有会话和权限相关能力说明。是否可用于本机版本仍需实际握手确认。[Kimi ACP 文档](https://moonshotai.github.io/kimi-code/en/reference/kimi-acp)

先对接该供应商实际实现的 ACP 子集，不先写“支持所有 ACP agent”的通用引擎。未知消息保留诊断并安全降级；不支持所需能力时不进入可写接力。

### 11.4 订阅与认证门槛

Codex 区分 ChatGPT 订阅登录与 API key 按用量访问，不能混为一种额度。[OpenAI 认证说明](https://learn.chatgpt.com/docs/auth)

Anthropic 当前 Agent SDK 文档对第三方产品提供 claude.ai 登录/额度有明确限制。因此本地 CLI 可运行不等于可对外包装为“共享订阅额度平台”。[Claude Agent SDK 说明](https://code.claude.com/docs/en/agent-sdk/overview)

P0 必须把计划使用的产品入口、版本、认证方式与计费边界记清楚。如果目标接入方式不支持用户期望的订阅用量，报告限制，提供人工接力/原生客户端路线；不自动换成付费 API。发布第三方产品前另做认证许可和品牌核验。

## 12. HTTP、MCP 与 SSE 接口计划

新增端点使用 `/api/hub/v1`，旧 `/event`、`/events`、`/api/session` 等保持可用；旧端点进入 Hub 模式时必须走同一调度与安全检查，不能成为绕过租约的后门。

| 方法与路径 | 用途 |
|---|---|
| `GET /providers` | 返回能力、版本、认证状态；不返回秘密 |
| `POST /projects` | 预览/确认注册项目，核验路径与现有文件 |
| `GET /projects/:id` | 项目概要与工作区列表 |
| `POST /projects/:id/tasks` | 建立逻辑任务、约束和验收条件 |
| `POST /tasks/:id/messages` | 原文持久入队，由调度器决定目标 Run |
| `POST /tasks/:id/runs` | 启动运行；检查工作区租约与共享授权 |
| `POST /tasks/:id/checkpoints` | 生成检查点，返回 job ID |
| `GET /tasks/:id/context` | 返回受权限约束的分层上下文 |
| `POST /tasks/:id/handoffs` | 创建交接请求，返回 Handoff ID |
| `GET /handoffs/:id` | 读取阶段、共享预览、阻塞原因 |
| `POST /handoffs/:id/confirm` | 对 checkpoint、目标和共享清单的版本化确认 |
| `POST /handoffs/:id/cancel` | 停在安全边界，保持任务暂停 |
| `POST /approvals/:id/decide` | 对绑定输入的审批作决定 |
| `GET /providers/:id/quota` | 返回额度来源、观测时间、未知字段 |
| `GET /events` | Hub SSE 事件，支持事件序号恢复或快照重同步 |

所有修改请求包含 `requestId`；版本化资源包含 `expectedRevision`。响应返回 `revision`、`lastCommittedSeq`。长流程返回 202 和资源 ID，不把整个 handoff 塞进一个长 HTTP 请求。

错误统一为 `{ code, message, retryable, recoveryAction, resourceId? }`。至少覆盖：`REVISION_CONFLICT`、`WORKSPACE_BUSY`、`NATIVE_RUN_UNCERTAIN`、`CAPABILITY_MISSING`、`SHARING_NOT_APPROVED`、`CHECKPOINT_INCOMPLETE`、`STORAGE_UNAVAILABLE`、`PROVIDER_AUTH_REQUIRED`。

SSE 只负责 UI 同步，不承担事实保存。每个持久事件有 id；客户端断线重连后按 lastEventId 恢复，过旧时返回 snapshot + cursor；重复事件不重复弹审批或启动动作。

## 13. 安全、隐私与权限

### 13.1 本机服务仍需认证

- 默认绑定回环；远程模式不在 V1 支持范围。
- 浏览器敏感读写与 SSE 都要认证，校验 Origin、Host 和 CSRF；不能以“请求来自 127.0.0.1”代表可信用户。
- 移除敏感事件流的通配 CORS，拒绝非本机 UI 来源读取项目内容。
- 浏览器、受控进程、hook 采集使用不同 scope 的凭据。
- 旧无认证 hook 可保留为兼容观察通道，但不能提交权威任务完成、审批或交接状态。
- 限制请求正文、单行协议消息、队列长度、超时与并发；流处理使用背压。
- 路径使用真实路径及目录边界核验，处理 Windows 大小写、UNC、junction/symlink；不能只做字符串 startsWith。
- 静态服务器只提供 web 资源，不把 `.agent-hub/local` 挂成静态目录。

### 13.2 数据共享不是“把所有日志发给下一家”

默认只导出当前任务允许的文件和最小证据。拒绝 `.env`、私钥、token、凭据目录、用户全局记忆和项目外路径；敏感匹配和 allowlist 都要做，但不能宣称扫描器一定发现全部秘密。

分享预览必须列出目标供应商、目标认证模式、文件/摘要范围、排除项和可能的计费变化。provider/model/账号或 checkpoint 内容实质变化后，需要重新核验授权。

重要限制：即使交接包做了脱敏，原生 agent 启动后仍可能读取工作区其他文件。只有经验证的 sandbox/访问策略才能限制这些后续读取；如果目标无法强制执行用户要求的数据边界，使用隔离的允许文件副本或拒绝该接力模式，不能靠一句提示词宣称“不会外传”。

原始 transcript 和完整工具输出默认不批量导出；日志正文按项目策略最小化保存。哈希用于完整性，不等于加密；本地目录也不能宣传为加密保险箱。

### 13.3 审批作用域

- 审批绑定 Run、operation、输入哈希、资源范围及过期时间。
- 新供应商不继承“上一会话总是允许”。
- Hub 重启后旧待审批请求若无法重新绑定原生操作，标记 stale 并拒绝旧决定。
- 审批卡不能先从前端永久消失再忽略失败；网络失败时保留可重试状态。
- 未知工具和未映射权限采取保守策略；不为了跑通切成 bypass。
- AI 台词不访问 Hub 敏感摘要；新任务默认关闭 AI 即兴台词，以免后台消耗额度或跨供应商共享上下文。

## 14. 额度感知与自动路由

### 14.1 观测来源

Codex App Server 文档列出 `account/rateLimits/read` 与更新通知。按实际 bucket、窗口长度和 reset 时间展示，不硬编码所有窗口都是 weekly。[官方限额接口](https://learn.chatgpt.com/docs/app-server)

其他供应商仅使用官方可用接口或明确的结构化限额错误。没有可靠数值就显示 unknown，并记录观测时间；不抓取私有 token 请求隐藏接口，不用累计 token 伪造订阅剩余百分比。

### 14.2 错误分类与行为

| 情况 | 默认行为 |
|---|---|
| 明确 quota exhausted | 保存 checkpoint，建议已授权目标 |
| 临时 rate limit | 按 Retry-After/退避等待，未必换供应商 |
| 认证过期 | 提示登录，不伪装为额度不足 |
| 余额/计费问题 | 暂停，明确费用变化；不自动启用 API |
| 网络中断、服务 5xx | 有限重试和熔断，送达状态不明则先核验 |
| 测试失败、工具报错 | 正常工作问题，不默认触发换班 |
| 安全拒绝、权限拒绝 | 保持限制，不通过切换规避 |

### 14.3 V2 自动切换条件

必须同时满足：

1. 用户已为该项目开启自动接力，并指定 provider/auth 模式白名单。
2. 目标的数据边界、权限能力与任务所需工具满足要求。
3. 最近 sealed checkpoint 完整，旧 writer 确已停止，无未决高风险副作用。
4. 费用与模型选择不超出预授权；无法可靠硬限价的模式不承诺硬预算。
5. 未进入切换冷却，未超过该任务最大尝试次数。

建议初始配置：同一任务 30 分钟内最多自动切换 2 次、失败后冷却 10 分钟；这些是待调优的产品默认值，不是供应商限制。手动切换可以请求覆盖冷却，但不能覆盖写入安全与隐私边界。

额度恢复不自动把正在工作的 agent 换回来；避免 Claude → Codex → Claude 来回抖动。

## 15. UI 与办公室整合

保留现有像素办公室的轻松风格，信息层改为“项目 → 任务 → 历次运行”。

- 新建任务时选择 provider、模型、权限模式；缺能力的选项给出原因。
- 当前任务显示实际执行者、检查点时间、最近成功交接、未知/过期额度状态。
- “交接给…”按钮进入共享预览与确认流程；显示阶段和可取消边界。
- 原会话保留历史且可查看，不因换班变成一个完全无关的新房间。
- 同一任务卡内显示 Claude → Codex → Kimi 时间线；office actor ID 使用 Run + agent 命名空间，避免同名 root 混淆。
- 停止、限额、待审批、交接中不能只用“空闲摸鱼”表达；头像上有真实状态徽章。
- 动画不参与真实执行状态机，不因移动完成才派发或批准任务。
- 详情卡展示“已验证／未验证／结果未知”，并能展开证据。
- 旧“清空”只清展示/演示数据，不能删除 Hub 任务记忆或检查点；删除项目另做显式确认。
- 所有新文案补中英双语；切换语言不重启任务。

## 16. 分阶段执行清单

复用下面的任务编号追踪工作。每阶段通过退出条件后再推进依赖项，不以代码行数或模型自评作为完成标准。

### P0：兼容性探针与边界确认

依赖：无。目标：先证明接入路径，避免实现一半才发现订阅/协议不兼容。

- [ ] P0.1 在单独测试目录记录 Node、Claude、Codex 的可执行文件和版本；探测不得打印凭据。
- [ ] P0.2 为两家验证最小只读请求、流式回复、原生 ID、正常结束、取消、审批拒绝。
- [ ] P0.3 确认账号/认证模式和实际计费入口，不创建付费调用来“试试看”；需真实调用时先明确费用授权。
- [ ] P0.4 验证只读 bootstrap、进程树停止与后台 shell 行为；不能满足则标记 file-handoff-only。
- [ ] P0.5 保存脱敏 fixtures 与 `docs/provider-compatibility.md`，区分 documented/tested/unknown。
- [ ] P0.6 记录初始工作树和旧功能基线；确定隔离测试端口，避免占用用户 4317。

退出条件：Claude/Codex 至少具备可验证的文件接力入口；若托管控制能力不足，可交付 V0，但不能宣称 V1 自动控制已可行。

### P1：身份、契约与持久化底座

依赖：P0。主要文件：`hub/schema.mjs`、`store.mjs`、`projects.mjs`、`tasks.mjs`、`leases.mjs`。

- [ ] P1.1 实现 Project/Workspace/Task/Run ID 及原生 ID 映射。
- [x] P1.2 实现版本校验、请求幂等、单写队列、事务日志和重放。
- [ ] P1.3 实现实例锁、工作区租约与代次；失联不自动抢写。
- [x] P1.4 实现内存快照和结构化错误，不连接真实 agent。
- [x] P1.5 加入 `node:test` 单测与 fake provider；新增模块 import 不启动服务或回收进程。
- [x] P1.6 将旧 smoke 改为指定 BASE/隔离端口运行（HTTP 演示回归尚未执行）。

退出条件：正常提交重放一致；半条尾记录、重复请求、并发冲突、磁盘失败的测试通过；旧办公室演示路径仍可用。

### P2：项目记忆与可携带交接包（V0）

依赖：P1。主要文件：`workspace.mjs`、`memory.mjs`、`context.mjs`、`checkpoints.mjs`。

- [x] P2.1 实现非破坏性初始化预览，不覆盖原有 AGENTS/CLAUDE/PROJECT 文件。
- [x] P2.2 实现带来源的记忆提议、修订冲突、派生 MD 生成及手改检测。
- [ ] P2.3 捕获 tracked/untracked/staged/binary/delete/rename 状态及内容引用。
- [ ] P2.4 实现安全边界 checkpoint、活跃态 incomplete 快照、哈希核验。
- [ ] P2.5 实现按任务组装/预览/导出，包含 omitted、unknown 和原文引用。
- [x] P2.6 用 fake provider 模拟突然中断，没有最后总结也能生成恢复包（未模拟真实配额协议）。
- [ ] P2.7 在隔离真实项目做一次用户驱动的 Claude → Codex 文件交接，使用固定验收题。

退出条件：交接包可独立阅读；接班者能从实际文件和证据继续任务；文档冲突、秘密文件、断电式中断不会被包装成“完整成功”。

V0 已有实际用途：用户可在原生客户端中打开项目、加载交接入口继续，不依赖平台控制全部 agent。

### P3：安全入口、审批与交接状态机

依赖：P2。主要文件：`security.mjs`、`approvals.mjs`、`handoff.mjs`、`routes.mjs`。

- [ ] P3.1 为敏感 HTTP/SSE 加认证、Origin/Host/CSRF、容量限制和路径边界。
- [ ] P3.2 区分浏览器控制、受控 Run、观察 hook 的权限。
- [ ] P3.3 审批持久化并绑定输入与作用域；restart/timeout/stale 决定安全失败。
- [ ] P3.4 实现全部交接阶段、恢复、取消、消息队列冻结和 target 幂等创建。
- [ ] P3.5 用 fake provider 覆盖每个阶段崩溃、旧 writer 未退出、待审批切换、目标启动失败。
- [ ] P3.6 修订 PID 回收与子进程归属核验；未知进程不强杀。
- [ ] P3.7 兼容旧路由但禁止绕开 Hub 工作区租约，默认禁用新任务的 AI 即兴台词。

退出条件：无需真实模型即可重复验证安全交接；未授权网页/观察 hook/旧审批不能改变执行权；失败后现场可继续恢复。

### P4：Claude 适配器与现有功能迁移

依赖：P0、P3。主要文件：`providers/claude.mjs`、`managed.mjs`、`approve-mcp.mjs`、`state.mjs`。

- [ ] P4.1 迁移原生协议解析，保留旧 manager 外观与旧观察入口。
- [ ] P4.2 hooks/stream 去重；保留完整受控事件，再生成有界展示日志。
- [ ] P4.3 分类错误与运行状态，验证真正的 interrupt/stop，而不是写一个 dead 标志。
- [ ] P4.4 为完整 prompt 使用受支持输入通道；过大显式拒绝，不截断。
- [ ] P4.5 升级审批映射，测试拒绝、超时、重连、重复点击和会话别名。
- [ ] P4.6 在隔离端口验证旧会话创建、子 agent 归属、楼层、对话、模型徽章、动画不回归。

退出条件：Claude 的一次完整任务由 Hub 记录；异常退出后有可核验 checkpoint；原生会话 ID 变化不造成任务丢失。

### P5：Codex 适配器与双向接力

依赖：P4。主要文件：`providers/codex.mjs`、协议 fixtures、适配器 contract tests。

- [ ] P5.1 初始化、thread/turn、流事件、审批、恢复和停止映射。
- [ ] P5.2 记录真实能力矩阵和必要的权限模式映射，禁用不支持的组合。
- [ ] P5.3 实现只读接班确认、现场重核验与写入激活。
- [ ] P5.4 Claude → Codex、Codex → Claude 各运行同一套 fixture 任务。
- [ ] P5.5 验证“原生会话恢复”与“跨供应商交接”是不同路径。
- [ ] P5.6 验证反复交接不会丢掉原始要求、重复消息、扩大权限或重新执行外部动作。

退出条件：两个方向均有可重复的确定性测试；至少一组经授权的真实集成结果含代码 diff、测试命令、退出码和交接记录。不可用的能力仍标 unknown/unsupported。

### P6：面板交接体验与 V1 发布

依赖：P5；纯 UI 草图可在 P3 后并行，但真实执行按钮须等安全门完成。

- [ ] P6.1 项目/任务/运行导航与 provider 选择，兼容只读终端房间。
- [ ] P6.2 交接预览、共享同意、检查点状态、阶段进度、取消与恢复。
- [ ] P6.3 审批卡可靠提交，额度未知提示，历史运行时间线。
- [ ] P6.4 复用办公室和 Clawd，不让动画状态决定任务状态；补中英双语。
- [ ] P6.5 更新 README 中英文和故障恢复手册，说明费用、隐私、只读观察边界。
- [ ] P6.6 在测试工作区做浏览器回归，不污染用户实际任务。

退出条件：用户不用复制粘贴整段历史即可完成一次经确认的换班；能看懂失败原因并恢复；开关关闭后旧单 Claude 模式仍可使用。

### P7：额度感知（V1.1）

依赖：P6。

- [ ] P7.1 统一 quota observation、来源/时间/窗口展示；缺失字段不补零。
- [ ] P7.2 接入经验证的 Codex 限额来源；其他 provider 按能力降级。
- [ ] P7.3 明确额度不足、临时限流、登录失败、网络失败和安全拒绝。
- [ ] P7.4 预先 checkpoint、给出切换建议，但保持人工确认。
- [ ] P7.5 测试过期观测、两家同时限额、reset 时间变动、恢复后不自动切回。

退出条件：所有建议有来源和原因；没有捏造 weekly 数值；任何 API 费用切换都必须有明确授权。

### P8：Kimi 接入（V1.2）

依赖：P6。可与 P7 并行，二者不互相阻塞。

- [ ] P8.1 核验本机 Kimi ACP 版本、认证、只读模式、审批、中断和会话能力。
- [ ] P8.2 实现适配器，不修改共享任务/检查点契约来迁就单个原生字段。
- [ ] P8.3 执行三家之间的两两有向交接测试；不支持的路径明确禁用。
- [ ] P8.4 验证 MCP 能力差异、工具缺失与中文长上下文的降级。

退出条件：新增 provider 主要落在适配器和测试，不需重写核心交接状态机；各方向结果如实列入兼容矩阵。

### P9：受控自动接力（V2）

依赖：P7，且对应目标 provider 已通过 P5/P8。

- [ ] P9.1 每项目明确供应商/auth/共享/费用策略，默认关闭。
- [ ] P9.2 实现限额触发、冷却、尝试上限、双限额熔断和显式暂停。
- [ ] P9.3 工具、安全拒绝、认证失败等非额度情形不得被自动路由掩盖。
- [ ] P9.4 模拟所有候选不可用、用户中途改规则、额度恢复、服务重启。
- [ ] P9.5 在选定的低风险测试项目灰度开启，保留一键停用。

退出条件：所有自动换班都有策略版本、触发证据和 checkpoint；无人值守情况下也不会无限启动进程、扩大共享或绕过审批。

## 17. 测试与验收矩阵

### 17.1 测试分层

1. 单元测试：纯 reducer、输入校验、版本冲突、来源归并、路径边界。
2. 持久化故障测试：临时目录、半写入、磁盘失败模拟、旧锁、日志重放。
3. 适配器 contract tests：fake 和脱敏 fixtures；不需要联网、不消耗额度。
4. 服务集成：隔离数据目录和临时端口，测试 HTTP/SSE、进程启动、重启。
5. 真实 provider smoke：显式 opt-in，经授权使用测试项目；记录版本、账号模式和真实结果。
6. 浏览器验证：任务切换、预览、审批、断连恢复、语言切换、窄屏。

计划新增 `npm test`（默认离线）、`npm run test:integration`（本地 fake）、`npm run test:providers`（显式真实调用）。这些命令当前尚未实现，不能在本计划交付时声称已通过。

V0 在认证路由完成前仅通过本地文件/离线测试入口导出，不提前暴露未认证的项目读写 HTTP 端点。测试模式必须显式关闭生产 PID 回收、真实 provider 自动发现/启动以及 AI 台词调用；任何 fixture 不得写入用户全局配置或实际项目数据。

### 17.2 必须覆盖的场景

| 编号 | 场景 | 通过条件 |
|---|---|---|
| T01 | 正常 Claude → Codex | 目标/约束一致，保持未提交改动，完成固定验收 |
| T02 | 正常 Codex → Claude | 不依赖 Claude 专有摘要格式 |
| T03 | 硬限额，旧模型无最终回复 | 从持久事实构建恢复包，缺语义明确标注 |
| T04 | 旧 shell 或子 agent 仍在写 | 新 writer 不激活，清晰提示阻塞 |
| T05 | Git staged/unstaged/untracked/binary 混合 | 全部登记，允许范围内容可核验，用户原改动不丢 |
| T06 | 非 Git 项目、中文/空格路径 | 不要求 init Git，不因路径解析误读或越界 |
| T07 | checkpoint 时文件变化 | 不发布伪 sealed 快照 |
| T08 | 重复交接点击或请求重传 | 同一个 Handoff，不创建两个目标运行 |
| T09 | 两任务同时申请同一工作区 | 只有一个可写租约 |
| T10 | 交接各阶段服务崩溃 | 重启后恢复阶段或安全待核验，不盲启动 |
| T11 | 日志尾部半条/中段损坏 | 分别可恢复/只读阻断，原始证据保留 |
| T12 | MD 手改与并发修订 | 保留冲突版本，不静默覆盖 |
| T13 | 模型声称测试通过但无证据 | 显示 reported/unverified，不标已验证 |
| T14 | 测试后源码改变 | 旧测试证据不被当作当前版本通过 |
| T15 | 工具权限拒绝后请求换家 | 不绕过原限制 |
| T16 | 外部操作已发出但无结果 | unknown 并要求核验，不重放 |
| T17 | 待审批期间交接/重启 | 旧卡不能批准新动作，过期请求安全拒绝 |
| T18 | 隐私文件/项目外 symlink/伪造 artifact ID | 不进入导出；不可读越界内容 |
| T19 | 恶意网页访问本机 API/SSE | 读写与审批被认证/来源检查拒绝 |
| T20 | hook 与流重复、乱序、失联 | 不重复工具计数或完成状态；记录采集缺口 |
| T21 | SSE 重连与浏览器刷新 | 快照与事件 cursor 一致，不重复决策 |
| T22 | quota unknown/陈旧/临时 429 | 不伪造 weekly耗尽，不误触发切换 |
| T23 | 目标缺工具或不能只读 bootstrap | 明确降级/阻断，不悄悄扩大权限 |
| T24 | 队列消息送达未知 | 保留状态，不重复执行同一用户命令 |
| T25 | 两家限额、目标登录过期 | 有限尝试后暂停，不无限轮换 |
| T26 | 旧功能回归 | demo、楼层、子 agent、详情、游戏/漫游、中英文仍工作 |
| T27 | PID 被其他进程复用 | 不杀无关程序 |
| T28 | 清空展示/关闭 Hub 功能 | 不删除长期档案，不自动恢复旧运行 |
| T29 | 脱敏后目标仍尝试读取受限文件 | runtime 策略阻断或接力模式不可用，不依赖提示词 |

### 17.3 质量记录方式

每次真实接力保存：任务 fixture 版本、provider/CLI 版本、权限配置、checkpoint ID、接力前后文件指纹、测试结果、是否人工介入、失败原因、已知缺口。

确定性安全测试必须全部通过；真实模型样例只证明被测试版本与场景，不能外推“任何任务都无缝”。记录接班遗漏、重复工作与额外消耗，不用一次成功截图代替覆盖率。

性能记录包括事件确认延迟、checkpoint耗时、重启重放时间、首条可执行接班动作时间和 UI 响应。P0 建立固定大小的测试仓库，再设预算；不预先许诺所有真实项目都在固定几秒内接班。

## 18. 上线、迁移与回滚

### 18.1 渐进上线

1. 新能力由 `CC_VIZ_HUB_ENABLED` 控制，初始默认关闭；配置命名为本项目拟定。
2. 单元/集成测试全部使用临时目录、隔离端口与 fake provider。
3. 先在新建测试项目启用 V0，再在选定小项目验证 V1。
4. 旧观察会话不自动导入为完整档案。若用户导入，标明是“截断历史观察”，并要求核验现场。
5. 现有 hooks 保持可用；新增受认证 hook 或入口文件变更必须可预览、备份、幂等安装。
6. 版本升级先备份数据、校验 schema；不在原文件上直接进行不可逆迁移。

### 18.2 回滚

- 停止新派发，在安全边界暂停/停止 Hub 自管运行并核验进程。
- 关闭 Hub 开关，使用旧单 Claude 观察/管理入口；冲突工作区未释放时旧入口也不能启动写入。
- 保留 `.agent-hub` 数据和证据，不自动清理；旧程序不能写入不认识的新 schema。
- 将代码回退与用户业务文件恢复分开。业务文件仅按用户批准的 manifest/patch 恢复，不强制 reset。
- 原生会话历史仍归原生客户端保管；Hub 不删除供应商历史来完成回滚。

## 19. 风险、决策门与延后事项

| 风险/未知 | 应对 | 阻断哪个交付 |
|---|---|---|
| 当前订阅不支持目标程序化入口 | P0 查明确切入口；人工文件交接或获准的认证方式 | 托管执行，不阻断 V0 |
| 原生中断不能确认后台子进程停止 | 保持 needs_attention；使用可靠进程边界或人工核验 | 一键可写接力 |
| 无可强制只读/数据范围约束 | 只提供文件包或隔离允许文件副本 | 相关 provider 的托管交接 |
| 日志摘要遗漏语义 | 原始目标与证据保留、模型总结不作唯一来源 | 自动激活 |
| MD/程序状态分叉 | 单一来源、修订号、手改检测与冲突导入 | 冲突任务继续写入 |
| 大仓库/大型二进制快照成本高 | 明确边界、增量清单、后台扫描、缺口可见 | 对该任务宣称完整 checkpoint |
| 供应商 CLI 协议变化 | 能力探测、固定 fixtures、版本兼容矩阵 | 未验证组合的自动接力 |
| 额度数据不可获得 | unknown、结构化错误建议、手动切换 | 精确进度条，不阻断手动接力 |
| 日志含敏感数据 | 最小化保存、导出清单、runtime 约束 | 向新供应商启动运行 |
| 团队/商业发布的认证或品牌条件不同 | 发布前单独复核；不把个人可用当作商用许可 | 对外发布 |

本计划已决定：本机优先、原生 agent、首版单工作区单 writer、Claude+Codex 优先、标准库持久化、手动确认优先、自动切换关闭。

执行前必须核验但不需要现在凭空选择：实际安装版能力、用户账号允许的入口、项目是否有敏感数据、可用权限模式和真实验证调用的预算。

延后：多机同步、多人协作、多工作区自动合并、共享向量检索、跨项目个人记忆、所有 ACP agent 通用适配、API 自研 agent、模型质量自动排名、自动购买额度。不得在 P1/P2 顺手扩展。

## 20. 第一批可直接领取的实施任务

推荐从以下四个可独立验收的交付开始，不先重做 UI：

1. `P0`：只读能力探针和脱敏 fixture，交付真实兼容矩阵；阻塞时保留 file-handoff 路线。
2. `P1.1–P1.2`：Project/Task/Run 契约、事件 reducer、耐久日志与重放测试。
3. `P1.3–P1.6`：工作区租约、fake provider、隔离测试端口和旧功能基线。
4. `P2`：可携带交接包，完成一个真实小任务的人工接班验收。

完成这四项再进入托管一键接力。每个阶段交付代码 diff、实际运行的测试结果、未解决边界及下一步；不得仅依据“计划项勾选”宣布完成。

## 21. 官方接口依据与证据状态

截至本计划日期已查阅：

- Claude CLI 结构化运行依据见第 11.1 节链接；本机高级中断/审批能力仍需 P0 实测。
- Codex App Server、认证和额度依据见第 11.2、11.4、14.1 节链接；不直接等同于所有安装版本可用。
- Kimi ACP 依据见第 11.3 节链接；本轮没有安装、登录或启动 Kimi。
- ACP 解决客户端与 agent 通信标准化，不定义跨供应商项目记忆迁移。[ACP 官方介绍](https://agentclientprotocol.com/get-started/introduction)
- MCP 用于连接外部工具与数据，本计划仅用它包装共享项目工具，不把 MCP 本身当记忆数据库。[MCP 官方介绍](https://modelcontextprotocol.io/docs/getting-started/intro)

本计划中的目录、HTTP 路由、事件 schema、状态机、阶段编号和产品默认值，均为本项目拟定设计，不是对上游已经实现功能的陈述。
