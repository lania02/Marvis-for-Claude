# 验收：工作区身份与离线交接状态机

日期：2026-09-26，Asia/Singapore。工作区：`C:\Users\User\Desktop\CC可视化`。

## 结论

完成下一步的**离线控制内核**：独立 Workspace 身份、运行实例/epoch、停止观察、审批作用域、九阶段交接以及失败/取消后的保守占用。

`npm test` **85/85 通过**，本轮新增 23 项；全套约 6.6 秒。没有供应商调用、真实 agent 启停、生产服务变更、hooks 安装或当前业务项目注册。此前中文真实只读 10/10 是另一次验收，本轮没有重跑它。

## 实现与验证对应

| 改动 | 本机观察 |
|---|---|
| Workspace UUID + 实际目录指纹 | CLI 预览不注册；重复绑定/Windows junction 别名返回已有 ID；同路径换目录并复制 Hub 后身份校验失败，写锁正确关闭 |
| 旧接口隔离 | 注册后路径别名 lease、布尔 stopConfirmed、未绑定 run 的新操作不能绕过约束；原旧 V0 回归仍通过 |
| 单模拟 writer | 不同 Task 不能抢同一 Workspace；旧 epoch 失效；任务/策略修订变化冻结新派发 |
| 停止观察 | 错实例/epoch、旧时间拒绝；reported、只停直接子进程、running、unknown 不能推进；全树 synthetic stopped 才满足模拟条件 |
| 审批 | 分享同意绑定目标/任务/策略/checkpoint/hash 并检查到期；动作审批不能被新 run 或不同 action 继承；冻结期间可取消而不能批准旧执行 |
| 九阶段 | 每阶段提交后 `readJournal` 状态与内存一致；不能跳阶；激活同时替换 owner 和 epoch，Task 不因此变成 completed |
| 不确定外部结果 | pending 审批、write/external intent 或 unknown 阻止激活；未知 ID 必须准确保留，不能省略或重复 |
| 现场/能力变化 | 错只读模式、实例、任务/策略修订、Workspace/内容指纹拒绝；最新停止证据变化不被旧快照遮盖 |
| 后继 writer 安全 | 交接后旧 writer 又被观察为运行或未知时，后继 writer 的新增操作被阻断 |
| 失败/取消 | 旧租约/预约持续保留；可能启动过的目标须有停止回执才可清理；清理不恢复旧 writer |
| 幂等/退出 | 相同激活 request ID 返回原回执，不重复提升 epoch；实际 Node 子进程在 bootstrap 提交后直接退出，恢复后保留原目标与预约，不自动重启 |

工作区/停止/审批/交接 reducer 是本地可信控制器内部接口，不是面向任意客户端的鉴权 API。所有推进使用 fake provider 合成回执；测试中的“进程树”不是实际 Claude/Codex 的进程树。目录身份验证是实际文件系统检查，但不是恶意目录替换竞态的隔离证明。

## 确切检查

- `npm test`：85 tests，85 pass，0 fail / cancelled / skipped。
- `node --test tests/hub-handoff.test.mjs`：22 项阶段测试通过；随后增加任务/策略修订冻结用例，最终全部 23 项纳入上面的全量 85 项通过结果。
- 10 个新增/修改 `.mjs` 执行 `node --check`；CLI `node hub.mjs --help` 与 `git diff --check` 通过。
- `node experiment/handoff-state.mjs`：退出码 0，`callsMade: 0`、`nativeExecutionAllowed: false`。
- 环境为 Windows、Node `v24.13.0`；原有 PowerShell 5.1 编码回归仍通过。不宣称其他 Node 版本或 Linux/macOS 实测。

初次新测试的 17 项中 15 项在 after-hook 清理时报 `ENOENT ... journal/lock.json`：测试先删除临时目录再关闭 store。修正为同一个清理回调先关闭所有 store，再删测试自己创建的目录；未改变产品锁处理或失败门槛，之后 17/17 通过。随后补充代码审查发现的后继 writer 冻结边界及相邻用例，最终 85/85。

## 演示证据

最终演示时间：`2026-09-26T03:49:25.751Z`。
原始目录：`C:\Users\User\AppData\Local\Temp\hub-handoff-demo-8kHtnk`。
审阅副本：[20260926-handoff-state.json](../../experiment/results/20260926-handoff-state.json)。

- 正常场景 Handoff `4c0ab945-2835-4570-80c1-e22f6bd50f45`：9 个阶段，`active`，模拟 epoch 2。
- 未知操作场景 Handoff `df238828-aa0b-4bfc-b58d-c3ac3e856793`：停在 `ready_to_activate`，`HANDOFF_BLOCKED`，预约仍在，旧 epoch 1。
- 两者均明确 `authority: simulation-only`，没有实际模型进程、发布操作或外部写入。

早一次演示目录 `C:\Users\User\AppData\Local\Temp\hub-handoff-demo-jB2Xji` 也保留，未覆盖或删除。测试只清理自身 mkdtemp 目录，未移除原有数据。

## 仍缺什么

尚无 OS 级原生 run 身份/进程树控制、native stop/readonly/activation receipt 验证器、真实 sealed checkpoint 绑定、持久消息队列、原生审批生命周期、完整认证入口、生产路由或办公室集成。记录 synthetic snapshot ID 不证明真实包已封存；状态机 `active` 不授权原生写入。

因此只把 P3 标为**部分实现**，不勾选 P3.3–P3.5 整体退出条件。下一步是受控的真实运行观测/停止证据适配层与真实 checkpoint 绑定，仍需单独验证并明确原生写入权限。

接口、错误边界和操作说明见 [离线交接契约](../agent-hub-control.md)。
