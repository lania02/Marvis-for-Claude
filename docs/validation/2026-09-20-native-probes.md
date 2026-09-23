# 第二阶段验证记录：原生 CLI 探针

时间：2026-09-20 20:03–20:09（Asia/Singapore）。
结论：**Codex 最小真实调用成功；Claude 因 OAuth token 过期失败；跨供应商文件接班尚未完成。**

用户在上一轮明确提示会使用少量真实调用后，要求“开始执行下一阶段”。本轮使用合成测试项目，不接触业务项目内容、不修改全局配置、不登录、不使用 API 密钥或付费兜底。

## 1. 认证检查

| 检查 | 实际结果 | 判断边界 |
|---|---|---|
| Claude `auth status --json` | loggedIn=true、authMethod=claude.ai、apiProvider=firstParty、subscriptionType=pro | 缓存元数据，不是 token 有效性证明 |
| Codex `login status`（沙盒） | Not logged in | 沙盒访问限制导致的结果，不能直接指导用户重新登录 |
| Codex `login status`（正常用户权限） | Logged in using ChatGPT | 认证入口确认，随后才做最小模型请求 |
| 相关 API key/OAuth 覆盖环境变量 | 本次检查的 5 个变量均未设置 | 未读取或打印任何凭据值 |

## 2. Claude 实际请求

- 场景：只从提供的合成代码文本实现 normalizeJob，不允许工具、不生成交接总结、不应用源文件修改。
- 隔离：safe-mode、tools 空列表、dontAsk、no-session-persistence、disable-slash-commands、no-chrome；未使用 bare 或 bypassPermissions。
- 服务器结果：`Failed to authenticate. API Error: 401 OAuth access token has expired. Re-authenticate to continue.`
- CLI exit code：1；解析错误：0；tools：空；获得了原生 session ID，但这不代表产生过成功模型回复。
- 返回 usage：input_tokens=0，output_tokens=0；不是独立账单核验。
- 原生事件出现 system/init、status、api_retry、assistant、result。result 的 subtype 单独显示 success 也不能判定成功；必须检查错误标志、进程退出码及结果内容。本轮已加入针对这一歧义的合成协议回归用例。
- 处理：归类 auth_required，保留证据，不当作额度耗尽，不自动重试/换供应商继续原任务，不修改登录态。

## 3. Codex 独立最小调用

- 提示词：只回复固定字符串，不读文件、不运行命令、不委派工作。
- 认证：ChatGPT；read-only sandbox；忽略用户配置/规则，禁用插件、hooks、apps、多 agent、浏览器、计算机工具等。
- 实际最终文本：`HUB_CODEX_PROBE_OK`。
- exit code=0、success=true、tools=空、parseErrors=0；获得 thread ID，观察到 thread.started、turn.started、item.completed、turn.completed。
- 返回 usage：input_tokens=12,821、output_tokens=11、cached_input_tokens=0、reasoning_output_tokens=0。输入包含客户端系统上下文，不能用用户提示词长度代替实际用量。
- stderr 有 PowerShell shell snapshot 尚不支持的 warning；本次没有调用 shell，不影响最小文本响应验证。
- 这次走的是 `codex exec --json`，**不是 App Server 握手/审批/停止测试，也不是读取交接包后继续实现的证据**。输出未带模型名称，记录为未知。

## 4. 本轮实现和离线检查

- 新增可复用 `experiment/live-handoff/prepare.mjs`、`probe.mjs`、合成题目/源码/8 项验收测试。
- probe 只接受专用临时 fixture、明确 live opt-in、订阅认证入口；先过滤子进程 API/provider 覆盖，不改父环境。
- 新增 `server/providers/failures.mjs`：认证、权限、速率、传输、超时、协议和未知错误的保守分类，不做自动路由。
- 新增 6 项回归测试；`npm test` 共 **33 项通过，0 失败/跳过**，最后一次约 5 秒。
- 4 个本轮 `.mjs` 模块语法检查通过；`git diff --check` 通过，仅有原有 LF/CRLF 提示。
- fixture 基线：8 个测试，1 通过、7 个预期 TODO 失败；没有假装这些是产品回归失败或已经完成的交接验收。
- prepare 脚本已单独执行，创建新临时 fixture，callsMade=0。
- 真实探针前后合成项目仍只有原先 5 个文件，逐一 SHA-256 与保存的原始 fixture 相同。这只证明本次无文件变化，不代替主动写入拒绝/子进程隔离测试。
- 最后补上流式 UTF-8 解码后，probe 的 6 项针对性测试再次通过；未为复核重复消耗模型调用。

## 5. 仍未确认的关键能力

Claude 正常模型回复、文件接班、工具审批拒绝、取消/后台进程停止、真正限额触发、额度查询、App Server、原生写入隔离、生产 HTTP/SSE/UI 回归均未通过本轮验证。P0 和 P2.7 保持未完成；P3–P9 不因此自动放行。

下一步是用户在本机重新执行订阅登录（`auth login --claudeai`），然后只重跑 Claude 的失败步骤。若成功，再应用经审核的阶段 A 建议并制作 Hub 包，让 Codex 基于包和实际文件继续，通过原来同一组测试。不要改动尚未完成的验收标准。

## 官方依据

Codex 非交互 CLI 支持 JSONL 输出、显式 sandbox 和复用现有认证；本次只据此选择探针方式，不把文档能力当本机验收结果。[Non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)

订阅登录与 API key 登录是不同入口；本实验保留已有订阅认证，不复制认证缓存。[Authentication](https://learn.chatgpt.com/docs/auth)

Claude 使用本机 `--help`/`auth login --help` 实际列出的选项，并对照官方 CLI 参考；不采用裸模式绕过 OAuth，不启用权限绕过。[Claude CLI reference](https://code.claude.com/docs/en/cli-reference)
