# Session Desk 关系视图验收

2026-10-28。需求：用更可视化的树状页面展示 session 之间的关系。

## 交付

正式入口：`http://127.0.0.1:4317/control?view=relations`，与原列表共用项目、筛选及详情。仅修改前端和相关测试，无须重启正式服务或各平台 agent。

树层级为「项目 / 未归类 → 完整目录 → 会话 → 记录中明确的父子会话」。Windows 路径按盘符、斜杠和大小写归一；同名但不同完整目录保持独立；未知目录不制造共享目录关系。普通 fork 保留派生会话身份，不冒称子 agent。跨项目、跨目录、未收录或被筛选的父会话使用文字上下文说明。

可用操作：列表/关系图切换、折叠单个分支、收起所有会话、展开全部、缩放、适应宽度、拖动画布、点击 session 查看详情/命名/项目归属。搜索或筛选改变会展开命中节点；普通 SSE 更新保持折叠、缩放和滚动。

## 验证

- `node --check`：control.js 与 relation-view.js 通过。
- `node --test tests/mission-*.test.mjs`：62/62 通过。完整日志 `.local/session-relations-tests.log`。
- 新增 6 项模型测试：路径身份、跨平台分组、明确 parentKey/fork、过滤/跨组父关系、未知目录、重复与循环。
- 新增 renderer 回归：相同 filterKey 的 SSE/选择更新保持折叠与缩放；筛选改变后匹配 session 可见。此项覆盖独立审查中复现并修复的问题。
- HTTP 测试确认关系模型、renderer 和样式资源均能加载。
- 浏览器隔离样例：一个教育 AI 项目、三个完整目录、Codex/Claude/DSH 三个平台、一个明确子 agent；显示 8 个节点、1 条父子虚线。点击子节点打开正确路径，切换列表保留搜索，搜索能显示此前折叠的节点。
- 缩放后图宽与 viewport 匹配，无多余横向空白；1366×900 桌面布局及 500×850 窄屏检查通过。窄屏页面宽度 500px，无页面级横向溢出，画布单独滚动。
- 正式浏览器读取真实会话：同一 `Discrete_AI_Trust_Paper` 目录下的 Codex 和 Claude 会话出现在同一文件夹分支；console 无 error。

截图：`.local/session-relations-demo.png` 为隔离合成样例，`.local/session-relations-live.png` 为真实会话。正式数据没有新增测试项目或测试别名。验收结束后关闭隔离服务，保留正式工作台。

## 范围

仅展示已知的归属、工作位置和父子关系；没有根据标题猜测任务依赖，也没有增加任意连线编辑或跨电脑同步。包含子 agent 仍需勾选对应选项。折叠和缩放在当前页面保存，刷新会重置；关系视图的 URL 可收藏。

改动前前端副本保存在 `.local/relations-before/`。使用说明见 [MVP guide](../session-tracker-mvp.md)。
