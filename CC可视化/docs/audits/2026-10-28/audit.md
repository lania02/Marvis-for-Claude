# 项目进度与交付审计 · 2026-10-28

结论：项目已经形成「Claude 像素办公室 + Mission Control 多供应商观测原型 + 离线 Agent Hub」三个部分。近期主要新增的是 Mission Control 的 P0 代码；可以运行，但尚未满足它自己规定的全部 P0 验收条件，尤其是重启恢复、去重和状态准确性。统一控制、跨供应商一键接力、额度触发自动切换仍未交付。

本次只做审计，未修改产品源码或用户配置，未调用 Claude/Codex/DSH 等模型，未启动或停止既有会话。新增内容仅在本审计目录。HTTP 验证使用动态端口、隔离 TEMP/PID 文件和数据目录；测试服务已回收。

## 1. 目标与近期进度

| 工作线 | 目标 | 当前判断 |
|---|---|---|
| 像素办公室 | 看见 Claude 的主/子 agent、工具活动、会话；支持驻场 Claude 的指令和审批 | 原有实现保留；本次多会话/子 agent 合成 HTTP 冒烟通过。真实模型交互和浏览器动画本次未重验 |
| Mission Control | 一屏回答「谁在做事、谁等我、正在做什么、能执行哪些操作」 | 2026-10-18 文档及代码新增统一事件模型、四类适配器、注意力收件箱、卡片/详情、健康度、事件流、持久化。首版能跑，正确性与部署未收尾 |
| Agent Hub | Claude/Codex/Kimi 共享项目事实和检查点，安全接续同一任务 | 离线基础、文件交接与模拟控制契约已有；完整 V0 退出条件、V1 双供应商托管接力均未完成 |

依据：[Mission Control 方案](../../mission-control-plan.md)、[P0 说明](../../mission-control-p0.md)、[Hub 执行计划](../../agent-hub-execution-plan.md)、[Hub 进度](../../agent-hub-progress.md)。

近期变化的可靠界限：文件及文档显示主要新工作集中在 `server/mission/`、`web/control/`、`integrations/dsh-agent-bridge/` 和 21 个 Mission Control 测试。Hub 进度文件仍更新至 09-26，代码中的原生执行限制仍保留。当前项目目录没有独立 `.git`；父目录 Git 对当前 `CC可视化` 路径的 log/status 查询没有给出条目，因此本审计不将每项变更精确归因给某个作者或提交。

注意两份计划的 P0/P1/P2 编号含义不同：Mission Control 的 P0 是统一观测；Hub 的 P0 是供应商能力探针。不能把前者完成解释为后者的托管接力已完成。

## 2. 已达到和未达到的要求

| 要求 | 已有证据 | 尚缺内容 / 限制 |
|---|---|---|
| Claude 办公室与多会话工具归属 | 原有代码、legacy 单测、隔离 HTTP smoke 通过 | 浏览器视觉、新版本真实 Claude 驻场指令/审批未复验 |
| 统一多供应商事件与卡片 | 四类 adapter、store/reducer、`/control`、SSE、详情抽屉均存在；静态资源和快照端点通过 | 四家同时在真实环境中的端到端验收；Codex 默认只扫描最近 3 天最新 12 个 rollout，不能解释成全部历史 |
| Claude 等待权限/输入提醒 | Notification/StopFailure 模板、解析器、合成 hook → attention 验证通过 | 本机全局 hook 尚未安装这两个新增事件；已完成的终端审批仍可能留在收件箱 |
| Codex 观测 | rollout 扫描、增量读取、工具/轮次/token/提问解析；相关单测通过 | 重启重复计数、离线后恢复状态错误；不是 Codex 控制接口 |
| DSH 观测 | dafeiyu SSE 适配、自建 bridge、事件归一化和接收端点；合成 ingest 通过 | 默认 desktop profile 未注册 bridge；未实测真实 DSH 插件事件链路和延迟 |
| Gemini 在场探测 | Windows 进程/窗口 probe，明确标 inferred | 无任务内容；稳定运行超过一分钟后可能被误判离线，见 F4 |
| 持久化恢复 | JSONL、快照、重放代码，现有两项持久化测试通过 | 当前快照丢会话/工具/子 agent/turnActive；Codex 重放不幂等，未满足 P0 的不丢、不重要求 |
| 统一状态源 | 两个界面共用服务及 Claude hook 入口 | `server/server.mjs:37,42` 仍分别维护旧 store 与 mission store；办公室未统一迁到 SessionView，两个视图可能出现不同状态 |
| Hub 文件交接 | UUID、JSONL 耐久日志、记忆/进度、工作区身份、文件包/哈希/预算/中文编码、unknown 操作保留等测试通过 | 多 worktree/跨机、原始修改归属、sealed checkpoint、完整恢复、语义记忆核验、长期日志管理等仍未完成 |
| 真实接班证据 | 仓库保留 09-23 英文 8/8、09-26 中文 10/10 历史合成验收档案 | 是原生只读接班、控制层审核应用代码；本次没有重跑模型；不是真实限额中断后的自动写入换班 |
| 安全停进程 | 独立 Windows Job Object 模块和测试存在 | 本机脚本签名策略阻止 13 项相关测试；旧 managed 服务尚未迁入这一机制 |
| 统一控制与审批 | 旧 Claude managed 指令/审批路由；新看板复用审批入口 | 统一 ApprovalBus、DSH sessionController、Codex app-server、持久消息队列、原生中断/恢复未交付 |
| 跨供应商接力与审查 | Hub 有九阶段模拟契约；`nativeExecutionAllowed: false` | Hub UI、真实 writer 切换、可靠额度感知、Kimi、自动接力、Codex → Claude 一键交叉审查仍无完整可用路径 |
| 后续产品功能 | 文档中有路线图 | 桌面通知、Timeline、费用面板、全局搜索/批量控制等尚未完成；新控制台也未接入原有双语 i18n |

## 3. 本机接入状态

以下为本次检查时观察到的状态，不推断服务从未在其他环境运行：

- 默认 `127.0.0.1:4317` 无法连接，正常权限下返回 connection refused；监听检查未找到 4317。
- 默认 `~/.cc-viz/mission` 不存在。可能使用过自定义目录，本次没有证据确认。
- `~/.claude/settings.json` 有 9 个指向 `127.0.0.1:4317/event` 的既有事件，不包含新增 `Notification`、`StopFailure`。
- 默认 DSH desktop profile 的 package/cordis 配置中有 `dsh-dafeiyu 0.1.18`，未找到 `dsh-agent-bridge` 注册。

因此「源码实现了适配器」与「本机已接入、可稳定使用」应分别记录。尚缺的实际部署步骤包括启动服务、安装新增 hook、如需全量 DSH 事件则注册 bridge，以及逐供应商验收；本次未擅自执行这些配置修改。

## 4. 可复现问题与优先级

以下 F1–F5 来自合成输入最小复现；结果保存在 [reproductions-unsandboxed.json](reproductions-unsandboxed.json)，脚本为 [reproduce.mjs](reproduce.mjs)。没有用真实会话做故障注入。

### F1 · 高：快照恢复会丢失状态

- 复现：50 个会话 → 保存快照 → 重启 hydrate，恢复后只剩 **40** 个。
- 同一复现中，工具列表 **1 → 0**，子 agent **1 → 0**，`turnActive` **true → false**；日志重放数为 0。
- 原因：`server/mission/persist.mjs:18–20` 的通用 sanitize 对所有数组截到 40，并在深度 4 丢弃对象；它也用于完整快照。`maxSnapshotSessions=200` 因此实际不生效。`publicSession` 又没有导出 `turnActive`。
- `server/mission/store.mjs:290–295` 按快照时间跳过旧事件，故丢掉的历史不会自动补回来。
- 影响：重启后历史和当前工具状态不完整，后续工具完成、卡住推断和子 agent 详情失真。
- 修复方向：使用完整且版本化的恢复快照 schema；区分展示裁剪与恢复状态；重放依据耐久序号/游标而非供应商时间戳。加入 >40 会话、在途工具、子 agent、乱序时间戳等恢复验收。

### F2 · 高：Codex 每次重启重复统计旧调用

- 复现：一个 rollout 含一轮任务和一次工具调用，初始 `turns=1, toolCalls=1`；快照恢复后新建 adapter 再扫描同一未变文件，均变为 **2**。
- 原因：`server/mission/providers/codex.mjs:318,359` 的文件 offset 仅在内存中，重启重新发现文件；生成新随机事件 ID。`store.emit` / `applyEvent` 对轮次和调用没有去重。
- 影响：统计、工具记录和事件流重复。文件退出最新 12 个后再进入，也有再次发现/重读风险。
- 修复方向：稳定的来源身份和读取游标，或从来源重建后替换投影；避免将同一历史同时作为恢复数据和新事件追加。

### F3 · 高：Codex 恢复工作后仍被算作离线

- 复现：online → 无事件 16 分钟 → tick 判 offline → 新 turn/tool 事件。结果为 **presence=offline、phase=acting、running=0、stale=false**。
- 原因：`store.mjs:123–126` 会设 offline，但 `core.mjs:224` 的 turn.started 及 tool.started 不恢复 presence。Codex 只在首次发现文件时做 session.upsert。
- 影响：最核心的「谁正在干活」回答错误，卡片与总览遗漏运行中的 Codex。
- 修复方向：明确原生事件证明的活跃度、进程在场和数据 freshness 的独立规则；新活动须能解除基于超时的离线判断。

### F4 · 中：Gemini 稳定运行一分钟后被误判离线

- 复现：probe 连续返回同样的 3 个进程/可见窗口；tick 到 61 秒后，卡片 **offline**，adapter health 仍 **running**。
- 原因：`providers/gemini.mjs:97` 对未变化结果提前返回，不刷新观测时间；store 对 Gemini 的离线阈值为 60 秒。
- 影响：同一界面出现互相冲突的在场状态。另一个边界是 probe 失败目前映射 offline，而不是 unknown，现有测试也接受了这一行为。
- 修复方向：每次成功探测刷新 freshness/heartbeat；只有观察到未运行才判 offline，探测失败保留 unknown。

### F5 · 中：结束/批准后仍残留需要处理的提醒

两种已复现输入：

1. Codex 工具开始后 turn_aborted：工具仍 running，100 秒后出现 stalled，尽管该轮已结束。
2. Claude Notification(permission_prompt) 后工具开始并成功完成：会话 phase=thinking、工具 ok，但注意力仍为 approval。

位置：`server/mission/core.mjs:235,300,435`，以及 Claude Notification 映射。轮次终止未关闭在途工具，tool.finished 只明确清除 stalled，不解除已被后续事件证伪的审批等待。

影响：Attention Inbox 持续要求用户处理已经结束的事项。修复需关联具体轮次/工具/审批身份，避免简单清空时误删另一条真正未决审批。

### F6 · 高：审批失败时界面仍提示成功（静态代码证据 + HTTP 错误响应验证）

`web/control/control.js:441–447` 不检查 `res.ok`；475–476 行无条件显示「已允许一次 / 已拒绝」。隔离 HTTP 验证确认不存在的 approval ID 返回 **404 unknown_approval**，前端路径仍会显示成功 toast。

影响：用户可能误以为已完成授权，而原生 agent 仍在等待。需区分成功、失败和未知，并处理网络异常、过期请求与已失效审批。此项没有做真实浏览器点击或模型审批试验。

### F7 · 高：旧驻场会话回收仍只信任 PID（静态识别的遗留风险）

`server/managed.mjs:20,41–45` 从临时 JSON 读取裸 PID，启动时直接 `taskkill /pid ... /T /F`；`server/server.mjs:123` 无条件调用。未核对创建时间、可执行文件或 Job 身份。若 PID 已复用或另一个实例仍在使用同一 PID 文件，可能停止错误进程。

独立 owned-process/Job 模块并未接入这条生产路径。此项在旧 Hub 进度中已列为待处理，本次确认仍存在；没有实际触发误杀验证。应在扩展托管能力前迁移至可证明所有权的控制方式。

## 5. 本次验证结果与边界

环境：Windows，Node v24.13.0；另有测试输出确认 Windows PowerShell 5.1.26100.9711。

| 检查 | 结果 | 解释 |
|---|---|---|
| 受限环境 `npm test` | 93/120 通过，27 失败 | 有文件重命名/junction 权限及 PowerShell 问题；不作为最终产品回归结果 |
| 正常权限 `npm test` | **107/120 通过，13 失败，0 跳过** | 新增 21 项 Mission Control 全通过；13 项均集中 owned-process/runtime-checkpoint |
| 13 项失败诊断 | `job-host.ps1 is not digitally signed` | 正常权限下仍失败；当前用户/本机执行策略为 RemoteSigned。未修改策略或绕过签名检查，不能宣布当前全套通过 |
| 六组额外状态复现 | 均复现了 F1–F5 所述缺陷 | 现有通过测试没有覆盖这些恢复与生命周期路径 |
| 隔离 HTTP/SSE smoke | 通过 | `/`、`/control`、JS/CSS 200；hook→attention、SSE hello、DSH ingest、跨站 Origin 403、无效审批 404 |
| 原办公室合成 HTTP smoke | 通过 | 执行 `experiment/smoke.mjs` 指向隔离端口，验证多会话楼层/子 agent 归属 |
| 语法检查 | 40/40 通过 | server/web/integrations、CLI/安装器及审计脚本；见 `syntax-check.json` |
| 真实四家模型、额度中断、原生换班 | 未执行 | 本次不产生模型费用，不操作现有会话 |
| 浏览器视觉、点击交互、四家实时延迟、长时运行 | 未执行 | HTML/JS 端点 200 和 reducer 测试不替代这些验收 |

日志：[正常权限测试](npm-test-unsandboxed.log)、[受限环境测试](npm-test.log)、[HTTP 结果](http-smoke.json)。HTTP 复现脚本：[http-smoke.mjs](http-smoke.mjs)。

`reproductions.json` 是最早受限环境探针输出：该环境快照 rename 未成功，退回了事件重放，因此不用于 F1 的结论。最终使用 `reproductions-unsandboxed.json`；脚本已补 saveSnapshot 成功断言，防止再把该路径误作快照恢复。

文档中的「正常环境下应 120 全通过」不是当前实测结果。也不能把上述 13 项环境阻断解释成 13 个已证实的业务逻辑 bug；但独立复现的 F1–F5 是明确的代码行为缺陷。

## 6. 对里程碑的判定

Mission Control 计划 `mission-control-plan.md:773–779` 的 P0 验收要求包括：四家可见、特定延迟、重启 24h 会话不丢不重、不错误显示等待状态。

- 首版代码与合成接口链路：达到。
- 真实四家可见与延迟验收：未验收，本机接入未齐。
- 重启恢复不丢不重：未达到，F1/F2 直接反例。
- 状态准确性：未达到，F3–F5 直接反例。
- 因此建议状态写为 **「P0 原型已实现，验收未完成；部分 P1 提醒功能提前实现」**。

Hub 仍应保持 **「离线 V0 基础 + 只读合成接班历史证据 + 部分 P3 模拟契约」**。Mission Control 的只读 provider adapter 不等于 Hub 具备真实启动、停止、权限转移和恢复的 provider transport。

目前文档还存在状态漂移：README 仍写「最新 99/99」；P0 说明写「应 120 通过」；方案顶部写「P0 已实现」，下方 checklist 仍全未勾。旧路径、阶段编号和验证边界应统一更新，避免下一个开发者误判。

## 7. 建议下一轮工作顺序

1. **收尾 P0 正确性**：修 F1–F6，补恢复/去重/生命周期/失败响应验收。先让看板可信。
2. **完成本机接入验收**：在部署前核查旧 PID 回收，安装新增 Claude hooks；需要完整 DSH 事件时安装 bridge；逐家确认实际事件与状态一致，再测重启与持续运行。保存证据和环境条件。
3. **打通最小控制闭环**：先选择一个供应商完成请求→审批→执行→停止→确认结果；接入 owned Job、作用域授权和审计，不同时扩展所有供应商。
4. **再接 Hub 手动交接**：验证旧 writer 停止、文件证据、unknown 副作用保留、接班确认、失败恢复。达到 V1 后再处理可靠额度来源、Kimi 和自动路由。
5. **更新唯一进度表**：分开「实现 / 单测 / 合成集成 / 真实接入 / 运行验收」，链接证据；不以文件数量或单元测试通过率估算产品完成百分比。

本次审计没有发现近期工作已经转化为完整跨供应商控制或自动接力的证据。最值得继续投入的是先把已写出的观测层验收完成，再扩展控制面。
