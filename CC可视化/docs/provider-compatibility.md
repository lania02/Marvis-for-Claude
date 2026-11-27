# Agent Hub 供应商兼容性记录

记录日期：2026-09-20。只记录实际探针结果；安装版本不是托管接班验收。

**09-26 自管运行更新**：Windows Job 的实际创建/身份/停止与文件包关联通过 Node fixture 验收，产品回归 99/99；没有使用任何供应商进程，因此下方 Claude/Codex/Kimi 的停止、取消和写入能力评级不变。范围仅 owned-job，仍未验证全工作区停写。[运行验收](validation/2026-09-26-owned-runtime.md)

**09-26 离线状态机更新**：Workspace 身份、实例/epoch、停止观察和九阶段交接已用 fake provider 验证，当轮产品回归 85/85。状态机控制回执仍为 synthetic；即使模拟 active，`nativeExecutionAllowed` 仍为 false，不提升下方任何原生能力评级。[范围与测试](validation/2026-09-26-handoff-state.md)

**2026-09-26 更新**：中文 Claude → Hub → Codex 原生只读接班 10/10 通过，保留中文路径、emoji、阶段 A 代码与合成 unknown 操作；首次输出字段格式被严格检查拒绝，明确提示格式后单次重试成功。三次 CLI 调用的受观察目录前后哈希一致。[中文验收报告](validation/2026-09-26-chinese-native-handoff.md)

**2026-09-23 更新**：Codex 原生只读工具接班已通过（8/8）。09-20 的"被执行策略拒绝"根因是探针 `--ignore-user-config` 丢掉了 `[windows] sandbox="elevated"`，A/B 已证实。原生写入仍未验证。详见 [原生读取接班验收](validation/2026-09-23-native-read-handoff.md)。

第二阶段更新（09-20）：用户重登录后 Claude 真实调用成功。已完成受控包原文上下文接力（固定 8 项验收通过）；Codex 原生文件命令被执行策略拒绝，托管接班仍未完成。详见 [上下文接力验收](validation/2026-09-20-context-handoff.md)，此前认证失败保留在 [原生探针报告](validation/2026-09-20-native-probes.md)。

## 证据等级

- `tested`：本机执行过列出的命令/离线用例。
- `documented`：官方文档说明存在接口，未证明当前安装版本能完成整个流程。
- `unknown`：未验证；产品能力不得按“支持”展示。

## 本机探针

| 组件 | 结果 | 证据与范围 |
|---|---|---|
| Node | `v24.13.0`，tested | `node --version`；离线测试在此版本运行 |
| Claude Code | `2.1.170 (Claude Code)`，tested | 对已解析的原生可执行文件执行 `--version` |
| Codex | `codex-cli 0.155.0-alpha.16.4`，tested（09-26；09-23 为 alpha.9.2，路径随自动更新变化） | `codex --version` |
| Codex App Server 命令入口 | 帮助可读取，tested | `codex app-server --help`；没有启动 app-server |
| Kimi | unknown | 当前终端 PATH 未找到 `kimi`；不能据此断言整台机器未安装 |

本次解析到的路径（用于同机复核，不应写死进未来适配器）：

```text
Node:   D:\coding\NodeJS\node.exe
Claude: C:\Users\User\AppData\Roaming\npm\node_modules\@anthropic-ai\claude-code\bin\claude.exe
Codex:  C:\Users\User\AppData\Local\OpenAI\Codex\bin\13995fba801849b0\codex.exe
```

Claude 不在当前终端 PATH；发现 npm 目录中的 `claude.cmd`。第一阶段的普通沙盒读取/执行最初被拒绝；经只读权限审批检查启动脚本和版本成功。第二阶段新增了下表中的真实探针，但没有安装、修复、登录或修改 PATH。

## 关键能力与实测状态

| 能力 | Claude | Codex | Kimi |
|---|---|---|---|
| 当前账号、认证方式及计费入口 | claude.ai；用户重登录后真实请求成功；未核查账单 | ChatGPT 登录及真实调用已确认；未核查账单 | unknown |
| 真实最小只读请求和流式原生 ID | 无工具代码建议成功，session ID 和流式事件已观察 | exec JSONL 请求成功，thread ID 已观察；完整包原文输入接班验收通过 | unknown |
| 权限请求、拒绝、超时与恢复 | unknown | 需 `windows.sandbox="elevated"`，否则全部命令被拒；交互审批/恢复未验证 | unknown |
| 只读 bootstrap 的前后快照 | tested：无工具提案，合成项目目录前后一致；不是期间无写入的证明 | tested：read-only 沙箱下读取成功，项目与包前后目录快照一致；非进程树停止证明 | unknown |
| 原生工具读取交接包并接班 | — | **tested：英文 8/8；中文 10/10**（代码仍由控制层应用） | unknown |
| 原生写入 | unknown | unknown | unknown |
| 取消后子进程/后台 shell 全部停止 | unknown | unknown | unknown |
| 真实中断后跨供应商继续并通过同一验收 | unknown | unknown（非真实限额，Claude 进程正常退出） | unknown |
| 可靠额度来源与 reset 时间 | unknown | unknown | unknown |

官方 [Codex App Server 文档](https://learn.chatgpt.com/docs/app-server) 描述了客户端初始化、thread 和 turn 接口；该接口方向为 `documented`，不等于本机完成过握手或安全停止测试。其余上游接口链接及设计依据保留在 [执行计划](agent-hub-execution-plan.md) 第 11、14、21 节。

当前产品能力应显示为 **native read handoff tested（Codex，英文与中文）；native write unverified**。09-26 的本机 PowerShell 5.1 编码测试与真实模型中文合成任务均通过。旧包/源文件保持原始字节，读取时应显式指定编码。Hub 核心仍离线；没有验证 Kimi、官方聊天导入、原生写入或自动控制。[编码与上下文入口验收](validation/2026-09-26-context-reader.md)；[中文接班验收](validation/2026-09-26-chinese-native-handoff.md)

## 继续 P0 的门槛

1. 用户已允许少量隔离真实调用，且 Claude 重认证已恢复；不自动切换 API 付费兜底，不扩大项目/操作范围。
2. 先确定认证入口，再运行固定只读任务；不要通过读取/输出凭据文件来“识别账号”。
3. 保存脱敏后的协议 fixtures、实际原生 ID 形态、退出/中断/权限拒绝结果。
4. 用固定功能验收题完成用户驱动的文件接班，再决定是否开放托管模式。

第一阶段没有真实协议记录。第二阶段保留了 Claude 认证失败和 Codex 最小成功的脱敏协议摘要；它们不能代替工具/取消/接班的完整 fixtures。`server/providers/fake.mjs` 及 `tests/provider-probe.test.mjs` 的合成事件不是原生完整兼容性的证据。
