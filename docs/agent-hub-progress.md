# Agent Hub 实现进度

更新：2026-09-23。工作区：`C:\Users\User\Desktop\CC可视化`。

**09-23 最新**：Codex 原生只读工具接班通过，8/8。09-20 的读取被拒是探针配置问题（`--ignore-user-config` 丢了 Windows 沙箱），不是能力限制。生产服务同日修复 CSRF/DNS rebinding（main `b3220e2`）。新风险：PowerShell 5.1 读 UTF-8 乱码，中文项目需验证。[验收报告](validation/2026-09-23-native-read-handoff.md)

09-20（20:32）：用户重登录后 Claude 调用成功，受控上下文接力已通过原 8 项功能验收，产品回归 **40 项通过**。Codex 原生文件命令仍被执行策略拒绝；实际通过的是控制层传递完整包原文、审核应用建议的路径，不是原生工具自动换班。[最新验收报告](validation/2026-09-20-context-handoff.md)；[此前认证失败历史](validation/2026-09-20-native-probes.md)

## 当前交付

**离线 V0 基础版可运行；完整 V0 接班验收与 V1 托管接力尚未完成。**

入口是 `hub.mjs`，与生产 HTTP 服务隔离。没有修改办公室 UI、全局 hooks 或账号配置，没有启动/停止生产服务，没有替用户注册当前仓库到 Hub。第一阶段完全离线；第二阶段在合成临时项目中进行了受控真实调用与交接，未接入原有业务会话。

## 与原计划的对应关系

| 阶段/任务 | 当前结果 | 尚缺部分 |
|---|---|---|
| P0 | 两家认证类型及真实回复；原生 ID；Codex 执行策略拒绝证据 | 费用/额度核验、原生读写权限、停止写入、原生审批和文件接班 |
| P1.1 | Project/Task/Run UUID、opaque native IDs；项目根路径核验 | 独立 Workspace 实体、多 worktree、完整生命周期契约 |
| P1.2 | 版本化 JSONL 事务、fsync 后发布、重放、请求 ID 去重、冲突拒绝 | 长期日志容量与重放性能测试、持久快照/压缩 |
| P1.3 | 本地实例锁、显式死锁恢复、租约与 epoch 的纯状态约束 | OS 进程身份核验、租约与真实 writer 集成；不能约束外部 CLI |
| P1.4–P1.5 | 内存快照、结构化错误、node:test、离线 fake fixture | 尚未形成完整 provider transport 契约 |
| P1.6 | smoke 必须显式指定 `CC_VIZ_TEST_BASE`，不默认触碰 4317 | 生产 HTTP/SSE 与浏览器演示未重跑 |
| P2.1–P2.2 | 初始化预览、记忆来源/修订、派生 MD 和手改保护 | 语义冲突合并、记忆核验工作流、自动同步 |
| P2.3 | 工作区/暂存区内容、未跟踪/二进制/删除/重命名证据、忽略规则 | 原始用户改动基线和 agent 归属、完整 Git 历史/恢复 |
| P2.4 | 手动检查点、双扫描稳定性、incomplete、哈希核验 | 真正停止写入后的 sealed checkpoint、自动触发与结果证据采集 |
| P2.5–P2.6 | 按任务上下文预览/导出；保留未知副作用；无最后总结故障用例 | 任务级文件/记忆共享范围、上下文预算、跨原生会话实测 |
| P2.7 | 09-20 受控上下文路径 8/8；**09-23 Codex 原生只读读取交接包路径 8/8** | 原生写入、真实限额中断、中文交接包编码 |
| P3–P9 | 未实施 | 安全服务入口、审批/交接状态机、真实适配器、UI、额度与自动接力 |

不将“生成文件包”标成整个 P2 完成，不将纯状态租约标成已排除真实并发写入。

## 模块位置

- `server/hub/core.mjs`：实体和纯事件 reducer；暂时合并 schema/task/memory/lease 的小规模实现。
- `server/hub/store.mjs`：独占日志写入、耐久事务、重放、损坏尾链接、显式锁恢复。
- `server/hub/projects.mjs`：注册根路径身份和非破坏性初始化。
- `server/hub/workspace.mjs`：路径校验、Git/文件捕获、大小限制与默认省略策略。
- `server/hub/checkpoints.mjs`：交接上下文、本地包、校验与确认导出。
- `server/hub/projections.mjs`：MD 生成及用户改动保护。
- `server/providers/fake.mjs`：无实际网络/工具执行的中断 fixture。
- `tests/*.test.mjs`：确定性持久化/文件/CLI/回归测试。

没有为了匹配最终目录蓝图创建空的适配器、HTTP 路由或 UI 文件。

## 验证记录

以下记录只覆盖列出的环境和用例：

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

1. 原生读取已通过。下一个门槛：中文 fixture 验证编码；原生写入需另行授权 workspace-write，不默认放开。
2. 完成 Workspace 身份、消息/审批事实、停止证据与交接状态机；先用 fake provider 验证崩溃点和未知外部操作。
3. 修订生产入口安全与旧 PID 回收行为后，再接原生适配器；不能直接 import 旧 `server/server.mjs` 做探针，因为它包含启动副作用。
4. 接入双语办公室 UI；最后处理可靠额度来源和受控路由，不默认启用自动轮换。

在这些门槛前，不把 Hub 暴露为开放 HTTP 服务，不让旧 hook 自动获取项目控制权，也不自动向另一个供应商传送上下文。
