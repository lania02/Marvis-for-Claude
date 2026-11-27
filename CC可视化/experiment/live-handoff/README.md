# 原生 CLI 接班验收探针（实验，不是生产适配器）

本目录准备公开合成测试题并进行受控原生 CLI 探针。**真实调用必须先获得用户授权**，不会在 `npm test` 中执行，也不自动登录、切换模型/供应商或使用 API 付费兜底。

## 当前实测状态

2026-09-26：新增 `--variant zh`，真实中文 Claude → Hub → Codex 原生只读接班 10/10 通过。首次 Codex 候选因 `processQuiescence` 字段格式被拒；明确要求逐字复制机器字段后，单次新探针通过。既有代码、中文口令、emoji 和合成 unknown 操作均保留，三次调用前后文件快照一致。[报告](../../docs/validation/2026-09-26-chinese-native-handoff.md)

2026-09-23：Codex 原生只读读取交接包接班 8/8 通过。probe 在 Windows 上补回 `windows.sandbox="elevated"`；验收用 `verify-stage.mjs` 原生模式（非 `--context-only` 结果自动走该模式）。详见 [报告](../../docs/validation/2026-09-23-native-read-handoff.md)。

2026-09-20：Claude 经用户重登录后成功。受控上下文路径已通过 8 项原始验收；原生文件读取被本机策略拒绝，没有提升权限。实际通过的是包原文输入、控制层审核应用代码建议的路径。详见 [最新验证报告](../../docs/validation/2026-09-20-context-handoff.md)。

## 准备与运行

```powershell
# 只创建一个新的临时合成项目，不调用模型。
node experiment/live-handoff/prepare.mjs

# 中文任务、中文路径与 emoji 的独立验收题；同样不会调用模型。
node experiment/live-handoff/prepare.mjs --variant zh
```

记录返回的 root，确认可执行文件路径、认证类型及授权后，才运行下面的模板（路径需替换为实际值）：

```powershell
node experiment/live-handoff/probe.mjs --provider claude `
  --executable 'C:\实际路径\claude.exe' --root 'C:\实际临时目录\cc-hub-live-xxxx' `
  --prompt claude-prompt.txt --confirm-live

node experiment/live-handoff/probe.mjs --provider codex `
  --executable 'C:\实际路径\codex.exe' --root 'C:\实际临时目录\cc-hub-live-xxxx' `
  --prompt codex-probe.txt --confirm-live
```

`claude-prompt.txt` 要求只实现 normalizeJob，保留另一半 TODO，不生成交接总结。`codex-probe.txt` **只检查连通性**，不是接班提示词。Claude 成功后还需要控制层审核代码、应用到隔离项目、运行阶段测试、通过 Hub 创建真实交接包，再构造接班请求；不要把单独的 Codex 成功当作接班成功。

## 已增加的控制层步骤

1. `package-stage.mjs --root ROOT --claude-result RESULT_JSON --confirm-reviewed-code --confirm-synthetic-share`：仅在人工审核并应用阶段 A 代码后运行；验证来源、保护文件和预定的部分完成结果（英文 4/8，中文 5/10），再初始化合成项目 Hub 并导出阶段包。生成 `codex-handoff-prompt.txt`。
2. 原生读取若受策略限制，保留失败证据；不添加权限绕过。已授权的数据输入场景可以运行 `context-input.mjs --root ROOT`，在校验包及当前文件后生成 `codex-inline-handoff-prompt.txt`。这不是原生文件读取验收。
3. 对纯内容输入调用 probe 时追加 `--context-only`，进一步关闭 shell/执行工具，并使用新生成的 prompt 文件。
4. 人工审核并应用阶段 B 建议后，运行 `verify-stage.mjs --root ROOT --codex-result RESULT_JSON --confirm-reviewed-code`，校验任务/记忆/已有代码及原测试，保存最终报告。

以上脚本均不自动应用模型源代码。完成记录只写入测试项目 Hub，不代表办公室生产任务已经迁移。重复执行已完成的封装/验收步骤会拒绝或产生冲突，应先检查已有记录，不能删除现场强行重跑。

probe 的 `responseReceived` 只表示收到了正常原生响应；`taskVerified` 默认 false。即使模型正常报告“无法读取文件”，也不能标记任务成功。`toolEventCoverage` 明示 JSONL 记录可能不覆盖所有工具尝试，应结合 stderr 和专用验收。

fixture 的基线验收有 8 个用例，预期只有用户哨兵保留用例通过、另 7 个因 TODO 失败。此套“故意未实现”的验收题不纳入产品的 `npm test`。

中文 `fixture-zh` 有 10 个固定用例：初始 1 过 9 败、阶段 A 5 过 5 败、完成后必须 10 过 0 败。另保护 `业务/交接说明.md` 的原始字节，接班者必须从文件恢复中文口令和 emoji；口令、任务 ID、随机记忆标签不直接放入接班 prompt。中文打包会明确注入一条 **synthetic-fixture** 的未知外部操作（没有真的调用外部服务），验收要求原样保留其 ID 和 `not_verified`，不将未知状态清除。

probe 对 `project/` 和存在的 `handoff-stage-a/` 记录前后文件/目录清单和摘要（每文件最多 2 MiB、最多 1,000 项、拒绝链接）；中文阶段要求这些证据一致。结果目录不纳入快照。这只能证明两次观察一致，不能证明期间从未临时写入、没有读取范围外的文件或旧进程树已经停止。现有英文历史证据没有快照字段，仍按原边界验收。

严格返回字段不接受解释句代替枚举，例如 `processQuiescence` 必须逐字复制 manifest 中的字符串，解释放入 `limitations`。如果被拒，保留原始结果、人工检查原因；不得改模型回复、松动检查器或标成已完成。可以在已有授权内用更明确的 prompt 发起单次新探针；脚本本身不会自动重试。

## 边界

- Claude 使用 safe-mode、禁用全部内建工具/自定义能力、非持久化会话；不使用会禁用订阅 OAuth 的 bare 模式。
- Codex 使用 read-only sandbox、忽略用户 config/rules、禁用插件/hooks/多 agent 等；原生接班 prompt 仅允许只读文件命令，禁止测试、网络和写入，`--context-only` 则进一步禁用执行工具。实际工具事件和前后文件快照必须检查，不能只相信提示词。
- 子进程环境移除 API key 和自定义供应商覆盖变量，不改父环境、不复制认证文件；每次先检查 CLI 认证类型。但“本地显示已登录”不证明服务器仍接受 token。
- CLI 使用订阅登录不代表可以承诺账单金额；本实验只报告返回的 usage，不伪造费用或额度余额。
- 每轮输出保存在新建的 provider-UUID 目录中，保留协议类型、结果、使用量和失败原因。过滤思考内容与常见凭据/邮箱；这不是完备的数据防泄漏工具。
- runner 不将模型输出写入源文件。代码建议仍须审核，并由控制层通过受限编辑应用。
- 超时只终止本次持有的直接子进程实例，不宣称已清理整个子进程树。发生超时/不确定状态不能继续放行写入者。
- 当前上限为每次 120 秒、stdout 4 MiB；上游 CLI 可能自行重试。实验不实现重试循环或供应商自动轮换。
- `server/providers/failures.mjs` 只做保守分类，不授权重试/路由。401 不当作 weekly 用量耗尽；429 也不能推导重置时间。

继续文件接班时，要保留原始测试、notes.txt 及 USER_SENTINEL 的哈希。不得为使验收通过而更改测试/目标，也不得在 Claude 未完成第一步时由控制层编造一份“Claude 已完成”的代码。
