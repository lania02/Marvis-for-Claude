# 2026-09-26：自管 Windows Job 与检查点关联验收

## 结论

本轮把“停止观察”从纯 synthetic 扩展到实际 Windows 自管 Job，使用固定 Node fixture 验证；没有运行 Claude、Codex、Kimi，也没有改动现有业务会话、生产服务或全局配置。原生写权限依然禁用。完整回归 **99/99，通过，0 失败/跳过**。

本机环境：Windows `10.0.26200.0`，Node `v24.13.0`（`D:\coding\NodeJS\node.exe`），Windows PowerShell `5.1.26100.9444`。默认沙盒允许这些测试，没有使用提权、执行策略绕过或额外权限。全局 Git ignore 只读仍有沙盒警告，没有修改 Git 全局配置。

## 实测命令

- `node --test tests/owned-process.test.mjs`：早期 6 项中 4 通过、2 失败；定位并修正测试假设后 6/6。随后增加控制器突然退出用例，在最终全量回归中 7/7。
- `node --test tests/runtime-checkpoint.test.mjs`：7/7，约 10.9 秒。
- `npm test`：99/99，约 13.25 秒；此前已有 85 项，本轮新增 14 项。
- `node experiment/owned-runtime.mjs --confirm-owned-fixture`：成功；2026-09-26T05:18:35.832Z 输出证据，现场保留。
- 8 个本轮新增/修改 `.mjs` 的 `node --check` 与 `git diff --check`：通过。

## 故障与修正

最初将“一个 idle Node”等同于“Job 活跃进程数等于 1”，实际观察为 2。新增仅查询自管 Job 成员的诊断，随后按返回的两个 PID 进行只读名称查询：根 `node.exe` PID 26900，以及 `C:\WINDOWS\system32\conhost.exe` PID 23064。没有停止任何按查询结果挑选的进程；停止仍只用原 Job 句柄。停止后观察为根退出、活跃数 0、成员列表空。

回归改为断言已知 fixture PID 在本次 Job 中、心跳继续及另一 Job 不受影响，不假定 Windows 内部辅助进程的固定数量。停止条件没有放宽，反而增加“成员列表为空”。记录这些 PID 仅作为本次历史诊断，不能用于未来控制进程。

## 新增测试覆盖

1. 启动/停止分别显式确认；API key、NODE_OPTIONS 等不进入子进程环境，父环境不变。
2. 根 PID 与 fixture 自报一致，创建 FILETIME 稳定，按持有的 Job 句柄停止；复制回执/错误绑定拒绝。
3. 根进程退出、detached 子进程和孙进程仍活跃时返回 `running`；停止后 Job 空、心跳稳定。
4. 停止一个 Job，不影响另一个自行创建的 Job；后者根仍活跃、心跳继续。
5. 正常关闭监督器与控制器直接 `process.exit(77)` 均使后代心跳停止；失去所有权返回/保持 `unknown`，不产生停止证明。
6. 字面参数保留中文、emoji、空格、空字符串、引号、尾反斜杠和 shell 特殊字符。
7. 检查点只接受同控制器仍持有的已空 Job 记录；绑定 run/task/instance/epoch/Workspace 指纹，保留原生 writer 拒绝。
8. 导出/读取保留记录，但不能用历史 JSON 重新建立活句柄；所有权丢失后不能重新附加。
9. 修改 scope、权限、活跃数、成员列表、实例、checkpoint/content/policy 绑定后即使重算哈希也因字段不一致拒绝；不把这描述为数字签名或抗全部重写攻击。
10. 捕获期间其他文件写入、unknown 外部操作、其他活跃租约仍令包 incomplete；控制器失联或 task revision 改变时拒绝提交。

## 独立演示证据

[归档 JSON](../../experiment/results/20260926-owned-runtime.json)；完整现场：`C:\Users\User\AppData\Local\Temp\hub-owned-demo-cDKfFh`。

- Job 的 root PID 40464 已退出且 exit code 为 0，但活跃成员仍有 PID 34236、46996；累计进程数 4，结果仍 `running`。
- 通过同一个 Job 句柄停止后：活跃数 0，成员列表 `[]`，根仍退出；scope 仅 `owned-job`。
- 检查点 `ad66a7dd-53dc-4a8e-b72b-10bcad4fb499` 双扫描稳定、无省略，状态 `review_required`。
- manifest SHA-256：`1ded67c7c5e28c4c802246ab47f119ebb71bd2355656565c1da871b07dd3f261`。
- `processQuiescence: not_verified`；导入证据 `integrity-only`；试图获取原生 writer 返回 `NATIVE_EXECUTION_UNAVAILABLE`。

演示和测试直接控制器均已退出；测试只清理自己创建的临时目录，演示现场与归档保留。没有用宽范围进程扫描/强杀来断言系统“没有残留”。

## 仍未证明

没有真实供应商受控停止、优雅中断、只读权限初始化、审批恢复、持久消息队列、文件系统排他隔离或完整 sealed checkpoint。Job 不覆盖外部服务代启动与预先存在的进程。可执行文件 hash 来自启动前磁盘读取，不是加载映像签名。此模块尚未接生产 HTTP/SSE/UI，也未替换旧 PID 回收逻辑。见 [运行边界](../agent-hub-runtime.md)。
