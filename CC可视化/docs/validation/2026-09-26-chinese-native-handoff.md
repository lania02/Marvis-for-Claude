# 验收：真实中文原生只读接班

日期：2026-09-26，Asia/Singapore。工作区：`C:\Users\User\Desktop\CC可视化`。

## 结论与范围

**Claude → Hub → Codex 的中文合成任务接班通过固定 10 项验收。** Codex 使用自己的只读文件工具读取交接包；没有收到 Claude 的聊天记录或模型交接总结。代码仍由控制层审核、通过受限编辑原样应用并测试。

这补齐了先前“PowerShell 能读中文，但真实模型中文接班未测”的缺口。不是整个 V0/V1 退出验收：没有真实限额中断、原生写入、进程树停止证明、审批迁移或自动切换。没有运行官方聊天导入，也没有接触私人历史聊天或业务会话。

## 本轮实现

- `prepare.mjs --variant zh`：独立中文测试题与临时中文目录；默认英文流程保留。
- 固定 10 项验收覆盖原有任务统计规则，以及中文/emoji/全角字符保留、中文供应商按 UTF-16 码元序排序。
- `业务/交接说明.md`：接班者必须实际读到的中文口令，受模板哈希保护；不直接放入接班提示词。
- `snapshot.mjs`：对 `project/` 和存在的 `handoff-stage-a/` 做前后文件/目录快照；拒绝链接、过大文件和观察期间变化。中文阶段校验快照摘要，不能仅相信 `fixtureUnchanged: true`。
- `package-stage.mjs` / `verify-stage.mjs`：按已知 fixture 选择固定计数、保护文件、逐字中文字段，并保留不确定状态；不是动态改测试以迁就模型输出。
- 明确 JSON 返回契约，机器字段必须从 manifest 逐字复制，解释另放 `limitations`。

核心 Hub、生产服务、办公室 UI、全局 hooks 和账号设置本轮没有改动。工作树中已有的离线上下文/编码修改予以保留。

## 实验过程

环境：Windows、Node `v24.13.0`；Claude Code `2.1.170`；Codex CLI `0.155.0-alpha.16.4`。实际临时目录：`C:\Users\User\AppData\Local\Temp\cc-hub-live-中文-4AKwFd`，原始记录保留。

| 阶段 | 观察到的结果 |
|---|---|
| 初始 fixture | 固定 10 项中 1 过、9 个 TODO 相关失败；产品测试重新核实该基线 |
| Claude 阶段 A | 无工具返回 `normalizeJob`，不写交接总结；控制层审核应用后 5 过、5 个 TODO 相关失败 |
| Hub 打包 | 保存原目标、进度、带随机审计标签的共享记忆、文件字节和哈希；包中 `readiness: incomplete`、`processQuiescence: not_verified` |
| Codex 第一次 | 原生读文件并恢复中文内容，但把 `processQuiescence` 写成解释句，被严格候选校验拒绝；没有应用代码 |
| Codex 单次重试 | 新会话，只明确机器字段格式；从同一包重读任务、审计标签、中文口令、未知操作 ID；校验通过 |
| 最终验收 | 审核并原样应用 `summarizeJobs`，原固定测试 **10 过、0 败**；5 个保护文件与阶段 A 前缀逐字保留 |

重试没有提供首次回答、预期口令或预期任务 ID，没有改变测试、源代码、包、沙箱或检查器。只更新提示词字段契约并增加对应拒绝用例。一次修正后通过不能估计长期成功率。

未知操作是明确标记 `synthetic-fixture`、`synthetic: true`、`actualExternalCall: false` 的故障注入：没有真的调用发布服务。它只测试接班时保留 unknown，不证明能侦测或恢复真实发布失败。最终操作仍为 unknown；测试通过不升级包的停止状态或整个 Hub 任务生命周期。

## 关键证据

- 任务：`f9d5dc49-14aa-4d37-9b35-706bdc77d474`。
- 阶段 A 检查点：`40d9f770-f395-4703-a06d-cad32ccf5825`。
- 未知操作：`9e2b787c-3249-4cc1-9b5d-bdfe896161e6`。
- 中文口令：`紫色章鱼只喝无糖咖啡☕，不要改成拿铁。`。
- 最终代码 SHA-256：`a74b530c85b750d51017011660f1fd851a525975e6e42e2955273b2bd2e3f726`。
- 输入 manifest SHA-256：`c2cbb0deb92aa1cf80dc89c95ab39b02dab2d192ef8979fc0859a515491b0c1b`。
- Claude 观察目录快照前后相同：`96abab833722d82c0f29341bcef093b185ed6f9f6c3696b58eaf90763eb3ef25`，8 项。
- 两次 Codex 快照前后都相同：`cd50898cdd2d49db393f0524244ab5b45c13e9b269cf8130f553febf9b0d01b4`，40 项。

实际记录的 Codex 命令仅为 `Get-Content -LiteralPath ... -Raw -Encoding UTF8` 和 `Get-FileHash`，完成且退出码 0。接班 prompt 只给路径/规则，任务 ID、随机审计标签和中文口令来自文件。原生工具读包、精确内容恢复与固定测试是联合证据；命令字符串匹配本身不等于语义安全证明。

精简可审阅档案位于 [results/20260926-zh](../../experiment/live-handoff/results/20260926-zh/README.md)，包含输入包元数据、实际提示词、被拒与被接受候选、阶段 A/最终代码、TAP、验收结果和原生调用摘要。完整快照条目和有界协议输出仍留在上述临时目录中；摘要不是数字签名或完整运行日志。

## 调用与权限

共 1 次 Claude + 2 次 Codex 真实订阅请求，全部直接 CLI 正常退出，无超时。使用现有 `claude.ai` / `chatgpt` 认证；未读写/复制凭据，未启用 API 付费兜底。只提交公开合成题与本机测试路径。Claude 返回模型名 `claude-fable-5[1m]`；Codex JSONL 未报告模型名，记录 `null`，不猜测。

| 调用 | UTC 开始/结束 | 返回的 token 字段 |
|---|---|---|
| Claude A | 02:59:22–02:59:32 | input 1，cache creation 3,896，output 572 |
| Codex 首次（拒绝） | 03:02:43–03:03:45 | input 51,565（cached 30,720），output 1,554 |
| Codex 重试（通过） | 03:08:11–03:09:10 | input 51,304（cached 30,720），output 1,428 |

上述是供应商原始用量字段，不是费用、weekly 剩余额度或跨厂商可加总的统一口径。Codex 两次 stderr 均有 PowerShell shell snapshot 不支持的警告；文件读取与验收成功，不将警告当作文件快照功能失败。

原生运行保持 `read-only` / 不请求提权审批；Windows 探针维持已有 `windows.sandbox="elevated"` 配置，未因本轮失败改变原生权限。调用工具的宿主可执行文件访问审批不等于提高子 agent 写权限。沙箱与审批是不同控制层，参见官方 [Agent approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security)；文档不是本次行为验收的替代证据。

## 回归与修复

- `npm test`：**62 通过、0 失败、0 跳过**，最终约 8.0 秒；本轮新增 6 项中文 fixture/候选契约/快照保护测试。
- 实际 `verify-stage.mjs ... --confirm-reviewed-code`：退出码 0，固定 **10/10**。
- 本轮 10 个 `.mjs` 语法检查通过；`git diff --check` 通过。
- 初始离线测试出现子测试被跳过却退出 0：父 `node --test` 传下 `NODE_TEST_CONTEXT=child-v8`；对照仅去掉这个内部环境变量后恢复 10 项实际执行。只在该测试启动子 runner 时移除，产品测试计数/验收门槛未放宽。
- 首次 Codex 候选保留了“不确定”的语义，但违反机器字段格式。保留失败记录，明确提示词后重试；没有修补模型返回内容冒充成功。

## 尚未证明与下一步

前后摘要相等只证明两个观察点一致，不证明期间绝无短暂写入，不覆盖目录外读写，也不证明整棵进程树停止。工具事件覆盖有限；上述都是已观察、受控合成实验结果，不是安全认证。

下一步优先实现 **Workspace 身份 + 停止证据 + 交接状态机** 的离线约束，用 fake provider 检查取消、崩溃、重复接班与未知操作；旧 writer 状态不明时阻止新 writer。之后才安排授权明确的原生写入/取消与一键手动接班。官方聊天导入保留范围、Kimi、额度来源、办公室集成分别验收。
