# Agent Hub：Windows 自管进程观察

更新：2026-09-26。范围是 **Hub 本次自行创建的 Windows Job**，不是所有工作区进程，也不是 Claude/Codex/Kimi 托管已完成。

## 本轮用途

此前停止与交接只有 fake/synthetic 控制契约；现在可启动无网络的 Node 测试程序，记录操作系统返回的运行身份，验证整个自管 Job 已空，再把记录关联到实际文件检查点。九阶段状态机仍只认模拟回执，未开放原生 writer。

```powershell
node experiment/owned-runtime.mjs --confirm-owned-fixture
```

演示只在新建临时目录中运行固定 Node fixture，不接受用户项目、供应商、PID 或任意命令参数。主进程生成 detached 子进程/孙进程后自行退出，观察后代仍活跃；再停止本次 Job，生成交接包。所有 fixture 最长运行 20 秒。现场和 `result.json` 保留供审阅，不自动删除。

该命令不需要模型登录，不请求付费 API，不关闭用户终端，不占用 4317，不改变全局 hook/执行策略。

## 运行边界

`server/runtime/owned-process.mjs` 是内部控制接口，不是公开 CLI/HTTP 路由：

- `launchOwnedProcess({ executable, args, cwd, binding, confirmLaunch: true })`：限定 Windows，要求绝对 `.exe` 路径及有界、逐项字面参数；不用 shell 拼接/解析。`binding` 包含 Workspace/run/instance UUID 和 epoch，但它只是关联信息，布尔确认也不是生产身份认证。
- Windows PowerShell 5.1 使用 `-NoProfile -NonInteractive -File`，运行时编译本地 C#。不使用 ExecutionPolicy Bypass；若本机策略禁止则报错，不绕过。
- `CreateProcessW(CREATE_SUSPENDED)` → 分配给新建匿名 Job → 获取实际映像路径/创建时间 → `ResumeThread`。禁止 breakaway；设置 kill-on-job-close；仅继承 NUL 标准输入输出句柄，不继承 Job 或监督协议管道。
- 根进程的 PID、创建 FILETIME 和实际映像路径来自持续持有的进程句柄。可执行文件 SHA-256 标为 `pre-launch-file`，不是对内存映像的签名验证；不宣称消除了可执行文件替换竞态。
- `observe()` 返回根退出状态、Job 活跃/累计进程数、成员 PID 列表。成员列表与 accounting 不是原子快照；成员 PID 仅诊断，不拿来打开或停止进程。
- `stop({ confirmStop: true })` 通过持有的 Job 句柄请求强制终止，等待最多 5 秒。只有根句柄报告退出、活跃数为零且成员列表为空才返回 `stopped`。这是强制终止，不是 agent 的优雅取消协议。
- `dispose()` 关闭监督输入，清理句柄；协议丢失/超时也使本地所有权失效。该路径始终返回 `unknown`，不会把清理意图当停止回执。控制器退出后的稳定心跳只作为测试清理的支持证据。

没有接管已存在进程的接口，没有按 PID 扫描后 `taskkill`，没有重启后从 PID 记录恢复控制权。原有生产 `managed.mjs` 的回收逻辑本轮未迁移。

## 与检查点关联

控制器可调用：

```js
const stopped = await owner.stop({ confirmStop: true });
const checkpoint = await createCheckpoint(root, store, taskId, {
  ownedStopReceipt: stopped,
});
```

传入前需已有显式 Workspace 和 `mode: native-unverified` 的 run 绑定。验证同控制器仍持有的回执、run/task/instance/epoch、目录指纹；文件双扫描前后和包写入后复核所有权。复制的 JSON、其他实例、其他目录和失联控制器均不能提交该回执。

`manifest.runtimeEvidence` 绑定 checkpoint ID、捕获内容指纹、task/policy revision 和停止记录；整个 manifest 仍由包哈希和项目日志中的 manifest hash 关联。期间文件变化仍是 `incomplete`，其他活跃租约和未知操作仍保留。失败后可能保留未提交的包目录作为现场，不自动删除或发布为成功。

这些字段不会改变 run 状态、释放租约、结清未知副作用、推进真实交接或发放原生写权限。`processQuiescence` 仍固定 `not_verified`。这是**带限定范围停止记录的检查点**，不是排除所有外部写入的 sealed checkpoint，也不是覆盖整个捕获期间的排他锁。

导出后仍能验证字节完整性和字段间一致性，但没有签名认证，也没有活的 OS 句柄。上下文明确 `runtimeEvidenceVerification: integrity-only`、`authentication: not-signed`、`nativeExecutionAllowed: false`；读到历史回执不能重建进程控制能力。攻击者若重写所有内容和哈希，普通独立包验证不证明来源可信；本地导出另核对项目日志中的 manifest hash。

## 不覆盖的行为

- Job 不等于文件/网络沙箱；子进程使用当前安全令牌。删除 API key 环境变量不等于禁止读取用户凭据文件。
- 外部服务、代理/调度器代启动、已经存在的进程以及绕开 Hub 的 CLI 不在本次 Job 保证中；因此不能把范围命名为“全工作区/任意进程树已停止”。
- 尚无模型流输入/输出、原生审批、中断协商、持久消息队列、重启重新核验或真实 agent 适配器。本版子进程标准输入输出接 NUL，仅做进程边界验收。
- 仅 Windows / Node v24.13.0 实测；其他系统明确不支持此适配器。没有借此提高整个项目的最低 Node 版本声明。

## 依据与验证

Windows 官方资料：[Job Objects 的继承、限制和清理](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)、[分配 Job](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-assignprocesstojobobject)、[Job accounting](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_accounting_information)、[成员列表](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_process_id_list)、[句柄继承白名单](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)、[终止 Job](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-terminatejobobject)。

官方文档描述 API 契约；[本机验收](validation/2026-09-26-owned-runtime.md) 只证明其中列出的实际测试，不代替 Claude/Codex/Kimi 的真实受控运行验收。
