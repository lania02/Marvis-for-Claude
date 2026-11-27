# Agent Hub：离线交接契约

更新：2026-09-26。**仅为模拟控制协议，不是原生进程托管功能。**

目标是防止控制层因为“旧进程好像停了”“新模型说读懂了”就交出工作区。当前只对 `provider: fake`、`mode: simulation` 发放 `authority: simulation-only`，所有可消费回执都明确 `nativeExecutionAllowed: false`。没有可启动真实 writer 的 CLI、HTTP 或 MCP 入口。

## 快速演示

```powershell
node experiment/handoff-state.mjs
```

无参数，只新建 `os.tmpdir()` 下的 `hub-handoff-demo-*`，不接受真实项目路径，不使用模型、凭据或生产服务。保留两个合成 Hub 及 `result.json`：

- `happy-path`：走完九阶段；原子将模拟租约从旧 run / epoch 1 换成新 run / epoch 2。
- `unknown-operation`：有一条合成的未知外部操作，停在 `ready_to_activate`，返回 `HANDOFF_BLOCKED`，旧租约和占用不变。

这是内核协议演示，不是两个真实 agent 的接力。演示文件不会自动删除；本轮结果见 [归档 JSON](../experiment/results/20260926-handoff-state.json)。

## 身份、租约与兼容性

`node hub.mjs workspace --project PATH` 预览；追加 `--apply` 显式注册。PATH 必须是已初始化 Hub 的项目根目录。

Workspace 使用独立 UUID，并记录规范化实际路径、主机、设备号、目录标识、创建时间及其 SHA-256。路径别名指向同一真实目录时返回同一 UUID；重新打开项目时会复核身份。同一路径被换成另一目录时拒绝打开，不会自动重关联。这里只支持一台机器、一个项目根目录；多个 Git worktree/不同文件系统/跨机复制尚未实现。

目录指纹不是内容快照、身份签名或恶意路径竞态隔离。后续真实适配器还必须在启动、封存、激活边界再次观察并绑定实际事实。

注册前如果仍有旧租约或未决操作会拒绝。未注册的旧 V0 日志不隐式迁移，既有事件回放保留原边界；注册后，旧的 `lease.acquired/released` 路径接口及 `stopConfirmed: true` 不能控制新 Workspace。新的受控运行必须使用 `run.bound`，绑定 Workspace、逻辑 Task 和唯一运行实例 ID。

每个模拟租约绑定 run、epoch、任务修订、策略修订。不同任务不能绕过同一个工作区的占用；过期 epoch 不能派发；任务/策略变化会冻结新操作，直到重新审查。注册会追加新事件；旧版程序不识别这些事件，不能直接降级读取，亦不可删改日志来恢复兼容。

## 九阶段

```text
requested → draining → snapshotting → review_required → preflighting
          → bootstrapping → verifying → ready_to_activate → active
```

本版本中的 `active` 只表示**模拟租约切换完成**，不表示 Task 完成，也不授权真实编辑。

| 阶段边界 | 当前强制条件 |
|---|---|
| requested | 绑定源/目标 run、任务/策略修订、源 epoch；独占预约 Workspace；拒绝旧 run 新增操作 |
| draining → snapshotting | 最新停止观察匹配 run 实例与 epoch，且是完整模拟进程树的 stopped；直接子进程退出、reported、unknown 均不够 |
| snapshotting → review_required | 完整 synthetic 快照回执：checkpoint ID、manifest/content/Workspace 指纹；**不是真实 sealed checkpoint** |
| review_required → preflighting | 显式分享同意绑定目标 run、任务/策略修订、checkpoint 与 manifest，带有效期限 |
| preflighting → bootstrapping | synthetic 只读能力检查；先耐久保留目标启动预约，不因控制层重启创建第二份 |
| bootstrapping → verifying | 独立的、匹配目标实例的只读模式观察；能力声明不能代替实际模式回执 |
| verifying → ready_to_activate | 确认绑定 checkpoint/manifest/任务修订、未知操作 ID 集合一致，无缺能力或矛盾，给出第一步动作 |
| ready_to_activate → active | 同意未过期，源停止观察未变化，目标仍为只读，无待审批或未决高风险操作；最终 Workspace/内容观察匹配，原子提升 epoch |

`handoff.advanced` 不能跳过阶段；每次更新校验 Handoff revision；整个事务仍由既有 JSONL/fsync 日志原子提交。相同 request ID 与相同 payload 可重放回执；不同 payload 拒绝。重新生成 ID 不是幂等重试。

## 停止、审批与未知操作

- 停止观察是不可覆盖的记录，包含 Workspace/run/实例/epoch、观察时间、范围、结果与证据类别。运行引用最新记录；旧时间、错实例、错 epoch 拒绝。新的负面观察会阻断已有接班或后继 writer 的新操作。
- 目前只认 fake 的 `synthetic` 全树停止为模拟验证，`reported` 永不自动提升为验证。原生 `native-unverified` run 不能取得模拟租约；也不接受客户端自报 `os-verified` 作为通行证。
- 动作审批绑定 run/实例/epoch、任务/策略修订、action hash 和作用域。冻结期间不能批准旧运行的新执行；可以明确拒绝/取消。旧审批不可被另一 run、另一 action 或不同 scope 继承。当前不是完整原生审批系统，尚无自动过期回收/原生恢复协议。
- 分享同意和动作审批是不同记录；前者到期后不能继续 bootstrap 或激活。Reducer 的时间来自控制事件，仅模拟确定性检查；未来生产控制器必须负责可信时钟和真实用户授权，不能信任客户端上传的时间或同意声明。
- `intent`/`unknown` 的 write/external 操作会阻止新 writer，read 的未决项也必须保留并准确确认。不自动重放操作，也没有把未知结果改成成功的“强制继续”接口。

这些都是**控制层新增派发的阻断**，不会让 OS 上已经跑着的进程自行停止，更不能约束绕过 Hub 的外部 CLI。

## 失败与恢复

失败进入 `needs_attention`，取消进入 `cancelled`，都继续保留 Workspace 预约和旧租约。清理 `handoff.closed` 必须具备源停止观察；如果到过 bootstrapping（即目标可能已启动），还需要目标的完整模拟停止观察。

清理不会恢复旧 writer，也不会重放旧消息或操作。不确定的 bootstrap 从日志重放后仍保留原 target run/instance，不能再启动一个来“试试看”。当前没有一键恢复/强制清除未知状态入口，需要未来控制器实现有依据的显式恢复。

`node hub.mjs handoffs --project PATH` 只读展示阶段、阻塞原因、预约状态；`awaiting_final_observation` 不是已获准激活，仍需最后一轮事实核对。真实项目没有模拟交接时返回空数组。

## 与文件交接包的关系

新导出的上下文会保留 Workspace、Handoff、审批和停止观察，进程状态仍固定为 `not_verified`。pending 审批或 Workspace 预约会令检查点 `incomplete`。审批目前是项目级收录，和共享记忆一样不构成按任务保密范围过滤；分享前审阅全部元数据。

模拟状态机中的 synthetic snapshot receipt 不等于 `hub checkpoint` 的封存事实；这两层尚未由原生适配器连接。不能将假回执、字段名或哈希相等当成已经验证真实进程停止。

09-26 新增的 [Windows 自管 Job 适配层](agent-hub-runtime.md) 可以把同控制器的真实 `owned-job` 空观察关联到文件包，但不会写入此处的 `run.stop-observed` 或绕过 `simulation` 限制。导出记录是未签名历史数据，不能获得句柄或 writer 权限；全局进程状态依然 `not_verified`。

## 后续门槛

1. 自管 Node Job 的真实运行身份/停止观察已验收；继续补有界供应商传输和真实原生只读运行，不接管已有进程。
2. 已有关联 Job 观察的文件包，但仍缺排他 sealed checkpoint；补持久消息队列、原生审批、超时/重启恢复。
3. 完成独立认证/授权/路径范围等安全入口后，才暴露 HTTP/MCP 或 UI 控制。
4. 明确授权后验证原生写入/取消，再考虑双供应商手动一键接班。Kimi、额度来源和自动轮换另行验收。

具体测试及限制见 [本轮验收](validation/2026-09-26-handoff-state.md)。
