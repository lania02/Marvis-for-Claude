# Claude → Codex：受控上下文接力验收

时间：2026-09-20 20:20–20:32（Asia/Singapore）。

## 结论

**已通过一个真实双供应商、控制层审核应用的上下文接力用例。** Claude 完成前半段，Hub 保存任务/记忆/实际文件并校验交接包，Codex 从包的完整原文继续后半段；控制层应用建议后，原来的 8 个测试全部通过。

**原生文件读取接班未通过。** Codex 的 Get-Content 命令被本机执行策略拒绝；没有放宽策略、增加写入权限或冒充读取成功。后续另行验证的是“控制层加载已授权的合成文件 → 原文输入 → 无工具代码建议”路径。它证明这个小任务能通过外部项目状态接续，不证明一键自动换班、真实限额中断或复杂业务仓库已经可用。

## 实际序列

| 步骤 | 实际行为 | 验收状态 |
|---|---|---|
| 初始 fixture | normalizeJob、summarizeJobs 都是 TODO | 1/8 通过，用户哨兵用例通过 |
| Claude 阶段 A | 重登录后请求成功；只输出 normalizeJob 的代码，不写盘、不提供交接总结 | 控制层原样应用后 4/8 通过，其余 4 个是预期 TODO 失败 |
| Hub 封装 | 保存原始 spec、任务 ID、来源、共享记忆、控制层进度观察、5 个文件，预览/导出/核验 | readiness=review_required；processQuiescence=not_verified；无省略文件 |
| Codex 原生读取尝试 | 请求了只读文件命令，但执行策略全部拒绝 | 返回 taskId=null、code=null；未读取、未接班 |
| Codex 原文输入尝试 | 控制层再次校验包和当前文件，发送完整原文；进一步关闭 shell/执行工具 | 正确恢复任务 ID、记忆审计标记、剩余工作及不确定性；输出代码建议 |
| 控制层最终验收 | 审核并原样应用 summarizeJobs；检查来源、已有代码、保护文件和固定测试 | 8/8 通过；4 个保护文件 SHA-256 不变；Claude 已完成部分逐字保留 |

不是把两家的聊天记录串在一起：目标模型没有得到 Claude 会话、原始 Claude prompt 或模型写的交接总结。它收到的是 Hub 结构化状态、HANDOFF.md、manifest.json 和捕获文件的完整内容。控制层的阶段观察明确标记为 reported，不假装是模型最后总结或已核验的长期记忆。

## 校验点

- 目标回复中的逻辑任务 ID 必须等于交接包任务 ID。
- 共享记忆中的随机 audit tag 必须原样恢复；这个值没有被另行写入接班指令，只在项目数据中出现。
- 剩余工作必须识别为 summarizeJobs，已有 normalizeJob 和 USER_SENTINEL 不能改变。
- 保留 manifest 中 `processQuiescence=not_verified` 和 unresolved 列表；本次 unresolved 是空的，不是对真实未知外部副作用恢复的测试。
- 代码建议不等于测试结果：必须匹配已审核、实际应用的源码，再由控制层运行受哈希保护的原 8 个测试。
- SPEC.md、notes.txt、fixture.json、acceptance.test.mjs 逐一校验，不允许通过改题让测试通过。

可复核产物：

- [最终合成模块](../../experiment/live-handoff/results/20260920/jobs.mjs)
- [机器可读验收记录](../../experiment/live-handoff/results/20260920/acceptance.json)
- [原始最终测试输出](../../experiment/live-handoff/results/20260920/acceptance.tap)

## 本轮新增实现与发现

- `package-stage.mjs`：验证阶段 A 的真实响应、受保护文件及部分完成状态，用现有 Hub 核心创建交接包；要求代码审核和合成数据分享确认。
- `context-input.mjs`：只在合成 fixture 内加载经过校验的完整文件；拒绝现场漂移和超出输入预算，不静默摘要或截断。
- `verify-stage.mjs`：把模型响应验证、原有代码保护和实际功能验收分开；必须明确确认代码已经审核，不自动应用源码。
- `probe.mjs`：增加 context-only 模式、执行策略拒绝标记和有界命令观察；`responseReceived` 只表示原生响应收到，`taskVerified` 默认 false。
- 原生 CLI 返回 exit 0/turn.completed，也可能只是在成功报告“我无法读取文件”。旧实验输出字段 `accepted` 容易误解，本轮已改名；不能用它作为任务成功条件。
- 本机 Codex exec JSONL 没有输出被策略拒绝的 exec_command 尝试，stderr 却记录了这些尝试。因此 `tools: []` 只表示没有相应 JSONL 事件，不是“没有尝试任何工具”的充分证据。

## 用量与范围

以下是 CLI 返回的原始 usage 字段，不是账单核验，不能跨供应商简单相加推导费用或 weekly 剩余额度。

| 调用 | input_tokens | cache_creation_input_tokens | cached/cache_read_input_tokens | output_tokens |
|---|---:|---:|---:|---:|
| Claude 阶段 A | 1 | 3,351 | 0 | 456 |
| Codex 原生读取尝试 | 54,433 | 未返回 | 39,808 | 591 |
| Codex 原文输入接班 | 16,041 | 未返回 | 9,472 | 900 |

Claude 使用已有 claude.ai 订阅，Codex 使用已有 ChatGPT 登录；没有 API 付费兜底。三次 CLI 进程都正常退出，没有超时，没有停止已有用户进程。没有验证任意后台进程树的终止保证。

本轮只修改合成项目的 jobs.mjs 和它的 Hub 记录，外加本仓库的实验工具、测试、文档；不修改办公室 UI、生产服务、全局 hooks 或账号配置。

## 产品回归与未完成项

`npm test`：**40 项通过，0 失败/跳过**，最后一次约 5.4 秒。新增/修改的 5 个模块语法检查通过。结果只覆盖 Windows / Node v24.13.0。

P2.7 获得受控上下文路径的部分验收证据，但不勾选原生文件接班已完成。仍缺：原生工具授权/读取路径、审批与取消、Workspace/进程身份约束、真实 quota 中断、安全 HTTP/MCP、UI 和自动路由。独立旧任务、超大仓库、长期记忆质量及效果一致性也没有通过本例证明。

下一步应先完成 P3 的安全交接协议与受限上下文接口，再逐项验证原生适配能力；不能为消除这次策略拒绝而使用权限绕过或开启任意写入。

接口选择参考官方 [Codex 非交互模式文档](https://learn.chatgpt.com/docs/non-interactive-mode)，实测证据优先于文档推断。此前的认证失败历史保留在 [原生探针报告](2026-09-20-native-probes.md)。
