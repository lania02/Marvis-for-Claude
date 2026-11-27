# 2026-09-26 中文原生只读接班证据

仅公开合成任务。结论、失败过程和边界见 [验收报告](../../../../docs/validation/2026-09-26-chinese-native-handoff.md)。

- `stage-a.json`、`stage-a.tap`、`stage-a-jobs.mjs`：Claude 阶段 A 经控制层审核应用，5/10；未完成的函数保持 TODO。
- `input-HANDOFF.md`、`input-manifest.json`：实际输入包的阅读入口与清单。这里只保存审阅副本，不是可交给 `hub verify` 的完整导出包。
- `prompt-initial.txt` / `prompt-strict.txt`：两次实际 Codex 请求，差异只在明确机器字段格式；没有直接注入任务 ID、随机记忆标签或中文口令。
- `candidate-rejected.json`：首次模型回答。传输成功，但 `processQuiescence` 不是原始字段字符串，未应用。
- `candidate-accepted.json`：第二次回答，通过候选检查后才应用代码。
- `acceptance.json`、`acceptance.tap`、`jobs.mjs`：控制层最终验收，10/10。未知操作和 `not_verified` 未清除。
- `attempts.json`：1 次 Claude、2 次 Codex 的原生 ID、用量、时间、命令事件、前后摘要与原始结果路径/哈希。不是完整协议归档。

原始文件在 `C:\Users\User\AppData\Local\Temp\cc-hub-live-中文-4AKwFd`，没有删除。完整文件快照条目在各 `result.json` 中。审阅副本使用 LF 和末尾换行；候选 JSON 的语义值与原回复一致，代码字节和 manifest 哈希另行核对。`attempts.json` 中 `answerSha256` 指向原回复文本，不是重新排版后的 JSON 文件。

不要直接运行未审查的模型代码；这些代码仅属于预先定义的无副作用合成题。不要把目录中的 `success: true`（传输）等同于接班成功；以专用验收与明确边界为准。
