# Agent Hub 实现进度

更新：2026-09-26。工作区：`C:\Users\User\Desktop\CC可视化`。

**09-26 最新**：新增 Windows 自管 Job 监督器及真实停止记录与文件检查点的关联；根退出但后代仍活跃不判成功，失联不复用 PID 接管。固定 Node fixture + 全量回归 **99/99**。无供应商调用；Job 只覆盖本次自建进程组，`processQuiescence` 仍为 `not_verified`，不授权原生写入。[运行边界](agent-hub-runtime.md) · [验收](validation/2026-09-26-owned-runtime.md)

**09-26 状态机**：新增工作区目录身份绑定、运行实例/epoch、停止观察、作用域审批和九阶段交接的**离线模拟契约**；取消/失败保留占用，未知副作用与旧 writer 不确定性阻止派发。新增 23 项测试，当轮产品回归 **85/85**。原生写权限仍禁用，没有供应商调用。[状态机验收](validation/2026-09-26-handoff-state.md)

**09-26 中文接班**：真实中文合成任务完成 Claude → Hub → Codex 原生只读接班，固定验收 **10/10**；中文路径、emoji、已有代码及一条合成 unknown 操作保留。新增前后文件快照与严格字段检查，当轮产品回归 **62/62**。首次 Codex 返回字段格式不合格被拒，明确提示格式后单次重试通过；不是一次调用即通过的记录。[中文接班验收](validation/2026-09-26-chinese-native-handoff.md)

**09-26 较早更新**：新增离线 `context` 命令（完整包校验、文件正文选择、字节预算、预览/确认、UTF-8 文件输出）；修复 Hub 新生成 Markdown 在 PowerShell 5.1 下的中文读取，旧包和源文件字节保持兼容。当轮回归 **56/56**，没有真实供应商调用或 UI/HTTP 测试。[上下文入口验收](validation/2026-09-26-context-reader.md)

**09-23**：Codex 原生只读工具接班通过，8/8。09-20 的读取被拒是探针配置问题（`--ignore-user-config` 丢了 Windows 沙箱），不是能力限制。生产服务同日修复 CSRF/DNS rebinding（main `b3220e2`）。[验收报告](validation/2026-09-23-native-read-handoff.md)

09-20 历史（20:32）：用户重登录后 Claude 调用成功，受控上下文接力已通过原 8 项功能验收，产品回归 **40 项通过**。当时 Codex 原生文件命令被执行策略拒绝（此问题已在 09-23 修复）；实际通过的是控制层传递完整包原文、审核应用建议的路径，不是原生工具自动换班。[当轮验收报告](validation/2026-09-20-context-handoff.md)；[此前认证失败历史](validation/2026-09-20-native-probes.md)

## 当前交付

**离线 V0 基础版可运行；完整 V0 接班验收与 V1 托管接力尚未完成。**

入口是 `hub.mjs`，与生产 HTTP 服务隔离。没有修改办公室 UI、全局 hooks 或账号配置，没有启动/停止生产服务，没有替用户注册当前仓库到 Hub。第一阶段完全离线；第二阶段在合成临时项目中进行了受控真实调用与交接，未接入原有业务会话。

## 与原计划的对应关系

| 阶段/任务 | 当前结果 | 尚缺部分 |
|---|---|---|
| P0 | 两家认证类型及真实回复；原生 ID；Codex 原生只读接班及 Windows 沙箱 A/B 证据 | 费用/额度核验、原生写入权限、停止写入、原生审批 |
| P1.1 | Project/Task/Run UUID、opaque native IDs；显式 Workspace UUID 和本机目录身份复核 | 多 worktree/跨机注册、目录重关联、完整生命周期契约 |
| P1.2 | 版本化 JSONL 事务、fsync 后发布、重放、请求 ID 去重、冲突拒绝 | 长期日志容量与重放性能测试、持久快照/压缩 |
| P1.3 | 本地日志锁、显式死锁恢复；模拟租约/epoch 与修订；Windows 自建 Job 的根句柄身份与全组空观察 | 租约与真实 agent writer 集成、失联恢复；不能约束外部 CLI |
| P1.4–P1.5 | 内存快照、结构化错误、node:test、离线 fake fixture | 尚未形成完整 provider transport 契约 |
| P1.6 | smoke 必须显式指定 `CC_VIZ_TEST_BASE`，不默认触碰 4317 | 生产 HTTP/SSE 与浏览器演示未重跑 |
| P2.1–P2.2 | 初始化预览、记忆来源/修订、派生 MD 和手改保护 | 语义冲突合并、记忆核验工作流、自动同步 |
| P2.3 | 工作区/暂存区内容、未跟踪/二进制/删除/重命名证据、忽略规则 | 原始用户改动基线和 agent 归属、完整 Git 历史/恢复 |
| P2.4 | 手动检查点、双扫描、incomplete、哈希核验；限定范围 Job 停止回执绑定真实包 | 排除所有外部写入的 sealed checkpoint、自动触发与完整结果证据采集 |
| P2.5–P2.6 | 按任务上下文预览/导出；保留未知副作用；无最后总结故障用例；09-26 增加文件正文选择和整份 JSON 字节预算 | 任务级记忆共享范围、真正脱敏导出、基于适配器的 token 预算、自动按需检索 |
| P2.7 | 09-20 受控上下文路径 8/8；09-23 英文原生只读接班 8/8；**09-26 真实中文原生只读接班 10/10**，保留合成 unknown 操作 | 原生写入、真实限额中断、停止证据；不能将正常退出后的受控提案验收当作完整 V0 退出条件 |
| P3（部分） | 九阶段/审批离线模拟契约；故障重放；另有 Windows 自管 Job + 真实文件包关联测试 | 真正 agent 的停止/权限能力、持久消息队列、安全入口、完整恢复与审批；原生状态机未接通，不能勾选整个 P3 |
| P4–P9 | 未实施 | 真实适配器、Hub UI、额度与自动接力 |

不将“生成文件包”标成整个 P2 完成，不将纯状态租约标成已排除真实并发写入。

## 模块位置

- `server/hub/core.mjs`：既有实体的纯事件 reducer、新控制事件分发与兼容性约束。
- `server/hub/schema.mjs`：共用校验与哈希原语；`core.mjs` 保留原导出接口。
- `server/hub/control-state.mjs`：工作区、运行实例、停止观察、审批和交接 reducer；执行权限仅模拟。
- `server/hub/workspaces.mjs`：本机目录身份观察/显式绑定/后续打开时复核；不操作 agent 进程。
- `server/hub/store.mjs`：独占日志写入、耐久事务、重放、损坏尾链接、显式锁恢复。
- `server/hub/projects.mjs`：注册根路径身份和非破坏性初始化。
- `server/hub/workspace.mjs`：路径校验、Git/文件捕获、大小限制与默认省略策略。
- `server/hub/checkpoints.mjs`：交接上下文、本地包、校验与确认导出。
- `server/hub/projections.mjs`：MD 生成及用户改动保护。
- `server/hub/context.mjs`：已校验包的正文选择、UTF-8 上下文预算、预览与本地输出。
- `server/hub/encoding.mjs`：生成 MD 的 UTF-8 BOM、严格 UTF-8 解码；不转码捕获源文件。
- `server/runtime/owned-process.mjs` 与 `windows/{job-host.ps1,OwnedJob.cs}`：Windows 自管 Job 的受控创建、观察、停止及仅同控制器有效的回执；无供应商流传输。
- `server/providers/fake.mjs`：无实际网络/工具执行的中断 fixture。
- `tests/*.test.mjs`：确定性持久化/文件/CLI/回归测试。

没有为了匹配最终目录蓝图创建空的适配器、HTTP 路由或 UI 文件。

## 验证记录

09-26 自管 Job 更新：`npm test` **99 通过，0 失败/跳过**（约 13.25 秒），新增 14 项实际 OS/检查点测试。独立演示根退出时仍有 2 个活跃后代，定向停止后 Job 空；实际文件包保留限定范围记录且拒绝原生 writer。首次两项失败来自未考虑 Windows `conhost.exe` 的测试假设，已用 Job 成员查询定位并改为目标归属断言。无模型调用、执行策略绕过或用户进程停止。[详情](validation/2026-09-26-owned-runtime.md)

09-26 状态机更新：`npm test` **85 通过，0 失败/跳过**（约 6.6 秒）；本轮新增 23 项，包含九阶段逐次耐久重放和 bootstrap 后实际 Node 子进程退出/恢复。离线演示正常路径 epoch 1 → 2；unknown 路径返回 `HANDOFF_BLOCKED`，保留 epoch 1。所有运行与停止回执均为 fake；没有真实 Claude/Codex/Kimi 写入或进程停止验收。[详情](validation/2026-09-26-handoff-state.md)

09-26 中文接班更新：Claude Code `2.1.170` / Codex `0.155.0-alpha.16.4`，共 1 次 Claude + 2 次 Codex 订阅请求（含 1 次被拒候选）。全部直接 CLI 正常退出；受观察目录前后快照一致。固定验收从 1/10 → 5/10 → 10/10；新增 6 项产品测试，`npm test` **62 通过，0 失败/跳过**（约 8.0 秒）。不涉及真实业务会话、历史聊天导入、HTTP/SSE/UI 或原生写入。[详情与失败证据](validation/2026-09-26-chinese-native-handoff.md)

09-26 较早上下文更新：Node `v24.13.0` / Windows，`npm test` **56 通过，0 失败/跳过**（约 9.8 秒）；新增 15 项上下文/编码测试全部通过；实测 PowerShell `5.1.26100.9444`。8 个修改/新增 `.mjs` 的语法检查、CLI 帮助和 `git diff --check` 通过。[详情](validation/2026-09-26-context-reader.md)。

以下是 09-20 初始离线 V0 的历史记录，只覆盖列出的环境和用例：

- `npm test`：27 项测试通过，0 失败、0 跳过，最终运行约 8.7 秒。
- `node --check`：12 个新增 `.mjs` 模块全部通过；`node hub.mjs --help` 成功。
- `git diff --check`：退出码 0；Git 提示 LF/CRLF 转换，不是差异格式错误。当前沙盒无法读取全局 Git ignore 文件，该限制已保留在命令输出中。
- 持久化：重放一致、重复请求、不同 payload 冲突、同 revision 并发竞争、整笔非法事务拒绝、坏尾保留恢复、空恢复段、真实子进程突然退出、模拟 fsync 失败、活动写锁拒绝。
- 文件：中文/空格路径，Git 暂存/未暂存/未跟踪/二进制/删除/重命名，ignored 内容与常见秘密文件省略，双扫描期间变化，路径穿越/Windows junction/特殊路径拒绝。
- 交接：无最后模型回复仍保留 unknown operation，预览不写出，导出确认、目标不覆盖、manifest/入口/文件哈希校验、额外文件拒绝。
- 记忆：原始目标不被进度覆盖，修订冲突、手改 MD 保留，陈述不自动提升为已核验事实。
- 旧逻辑：只测试 `server/state.mjs` 的多会话工具归属；不等于已做浏览器视觉或 HTTP/SSE 集成回归。
- CLI：帮助命令，以及测试隔离目录中的 progress → checkpoint → export → verify 路径。

测试清理仅移除每个用例自行创建的临时目录。故障注入不是实机断电、配额封顶或上游服务中断的证据。Node 18、Linux/macOS 未实测。

## 下一步

1. 在已验证的 Windows Job 边界上补有界供应商流传输、原生只读启动与中断协议；真实调用前明确供应商/合成目录/订阅成本和停止范围。当前 NUL 输入输出不能直接跑模型协议。另补持久消息队列、审批超时与恢复，不能把 owned-job 或 synthetic 记录升级成全工作区停写。
2. 官方历史导入另做隔离合成会话的保留范围验收，不与已通过的文件接班混为一谈；不扫描/迁移用户全部私人聊天。原生写入需明确授权，不默认扩大权限。
3. 生产 Host/Origin 修复已存在，但 Hub 独立认证、范围授权和旧 PID 回收约束尚待完成，再接 HTTP/MCP 与原生适配器；不能直接 import `server/server.mjs` 做探针，因为它包含启动副作用。
4. 接入办公室 Hub 任务/交接状态；最后处理可靠额度来源和受控路由，不默认启用自动轮换。现有双语办公室与 Hub 集成是不同事项。

在这些门槛前，不把 Hub 暴露为开放 HTTP 服务，不让旧 hook 自动获取项目控制权，也不自动向另一个供应商传送上下文。
