# 恢复记录：受控上下文接力通过

时间：2026-09-20T20:36:17+08:00，Asia/Singapore。
工作区：`C:\Users\User\Desktop\CC可视化`。
Git：main，HEAD `b3166a7c8783ef94a1a58bd839c7f0c5693cfd88`。
用户最新输入“已登录”，延续此前已授权的少量合成真实调用，不使用 API 付费兜底。

## 本轮结果与必须保留的界限

Claude 认证恢复，阶段 A 成功。通过 Hub 包完整原文输入，Codex 输出后半段代码建议；控制层审核并通过 apply_patch 原样应用后，原 8 个功能测试全部通过。

**这不是原生文件工具接班通过。** Codex 的 Get-Content 命令被执行策略拒绝，返回 null taskId/code；此失败完整保留。没有改变策略、增加写权限、使用危险绕过或伪造读取成功。改测的安全范围是由已有授权的控制层加载合成文件内容，并作为普通输入交给无工具模型；该路径称 controlled context handoff。

尚未证明：真实限额触发、强制中断后的 native 恢复、任意后台进程树停止、自动写盘、审批迁移、App Server、生产 HTTP/MCP/UI、Kimi 或无人值守切换。P0/P2.7 原生条件仍未勾选完成，P3–P9 未实施。

## 实际执行序列

1. 校验旧 fixture 的 5 个文件与模板一致；保留此前 401/最小 Codex 探针证据。
2. Claude 无工具订阅请求成功，session `a20f4f48-1f6f-48cb-a2ae-bf38a952efe0`，模型返回 `claude-fable-5[1m]`。只有代码，没有模型写的交接总结。
3. 审核并原样应用 normalizeJob；原测试 4/8 通过、4 个预期 TODO 失败。
4. package-stage 将 spec 原文、任务/记忆/来源、控制层进度和实际文件持久化并导出，校验通过。
5. Codex 原生文件读取失败（全部命令 blocked by policy），没有可应用代码。旧 probe 的 accepted=true 仅反映响应结束，不能用作验收。
6. context-input 校验包和当前文件一致，生成 15,297 字节完整原文输入，没有摘要/截断或原 Claude 会话。
7. Codex context-only 订阅请求成功，返回正确任务 ID、共享记忆 audit tag、remainingBefore 和 not_verified 状态；提供 summarizeJobs 建议。
8. 审核并原样应用后半段，verify-stage 验收原 8 项全部通过；先前代码前缀逐字保留，4 个保护文件 SHA-256 不变。

本轮三次原生 CLI 进程都已正常关闭，没有超时。不要凭记录中的旧 PID 做任何回收。没有本轮待处理后台 helper 或模型请求。

## 工作树变化

保留之前所有修改：README.md、README.en.md、package.json、experiment/smoke.mjs；以及未跟踪 docs、hub.mjs、server/hub、server/providers、tests、experiment/live-handoff。
本轮新增 package-stage.mjs、context-input.mjs、verify-stage.mjs、live-handoff-controller.test.mjs、结果产物和文档；修改 probe.mjs 的响应/验收区分及命令观察。
未暂存、提交、stash、切分支、reset 或删除用户文件。未改业务会话、全局 hooks、账号配置、生产服务或办公室 UI。

合成临时项目 jobs.mjs 已完成，且注册了它自己的 Hub；没有将当前产品仓库自动注册为 Hub 项目。

## 证据位置

临时 root（仍保留）：
`C:\Users\User\AppData\Local\Temp\cc-hub-live-ece53e92687f4702884da797def0274c`

- `claude-02515628-60d6-40cc-a2bb-74ba9b4b87d7/result.json`：阶段 A 成功。
- `codex-0a103e02-d190-4120-97a9-acafe4e5294c/result.json`：原生读取被拒。tools 空不代表没尝试，stderr 有被拒记录。
- `codex-e053562f-a5b6-4649-876c-ebf2ff72fd81/result.json`：context-only 代码建议成功。
- `project/`：当前合成源码、原测试、Hub 日志。
- `handoff-stage-a/`：阶段 A 的不可变导出包；它对应修改前状态，不是当前代码的最新快照。
- `stage-a-report.json`、`stage-a-tests.tap`、`stage-b-report.json`、`stage-b-tests.tap`：控制层证据。
- taskId `9c93d23a-6be5-40f3-b7c6-9d01a9ebab14`，checkpointId `ee431693-1247-4ea7-ab5d-a909e0b85e35`。
- 合成项目任务最新 revision=3；核心仍将状态显示 ready（V0 尚无完成命令），完成事实在验收报告和进度记录，不伪造生命周期转换。

持久副本位于本仓库 `experiment/live-handoff/results/20260920/`：jobs.mjs、acceptance.json、acceptance.tap。最终源码 SHA-256 `73cbaad94e2bc401078cf737584e3ee090703a424d62ae8ff201e3b436c89470`，副本已校验匹配。

## 验证

- 合成功能验收：原 8 个测试 8 pass / 0 fail；保护文件和已完成代码检查通过。
- `npm test`：40 pass / 0 fail / 0 skipped，约 5.4 秒。
- 5 个本轮新增/修改模块语法检查通过。
- `git diff --check`：退出 0，只有 LF/CRLF 提示。
- Git status 仍提示无法读沙盒外全局 ignore 文件，不改变其权限。
- 未重跑不相关视觉/生产 HTTP 测试，也未为了复核重复调用模型。

## 下一步

从 [最新验收报告](../validation/2026-09-20-context-handoff.md) 和 [实现进度](../agent-hub-progress.md) 继续。认证不再是阻塞，不要再次要求用户登录。

优先实现 P3 的安全协议、受限上下文入口、持久审批与交接状态机（先 fake provider 验证），再逐项验证原生工具授权。不得为消除 native Get-Content 拒绝而使用权限绕过或无条件增加写入权。

新的 probe 输出中 responseReceived 不是 taskVerified；业务验收必须单独检查。JSONL tools 列表覆盖不全，结合 stderr/验收记录；不要把它当完整审计日志。

重复运行 package-stage/verify-stage 会拒绝现有记录或产生版本冲突。先读取现有报告，不删除/覆盖现场强行重跑。若要新实验，用 prepare.mjs 创建全新合成 root。
